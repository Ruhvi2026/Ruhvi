'use client';

/**
 * Browser-side Gemini Multimodal Live API client.
 *
 * Connects directly from the browser to Google's BidiGenerateContentConstrained
 * WebSocket using a short-lived ephemeral token minted by the server, handles
 * 16 kHz PCM16 microphone capture, 24 kHz PCM16 gapless audio playback,
 * real-time transcripts, barge-in interruption, and Co-Founder tool calls.
 */

export type GeminiLiveVoiceState =
  'connecting' | 'listening' | 'speaking' | 'error' | 'closed';

export interface GeminiLiveFunctionCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface GeminiLiveFunctionResponse {
  id: string;
  name: string;
  response: Record<string, unknown>;
}

export interface GeminiLiveBrowserConfig {
  wsUrl: string;
  model: string;
  voiceName?: string;
  systemPrompt?: string;
  tools?: Array<{ functionDeclarations: unknown[] }>;
  micStream: MediaStream;
  captureCtx?: AudioContext;
  playbackCtx?: AudioContext;
  onToolCall?: (
    calls: GeminiLiveFunctionCall[]
  ) => Promise<GeminiLiveFunctionResponse[]>;
  onStateChange?: (state: GeminiLiveVoiceState) => void;
  onUserTranscript?: (text: string, isFinal: boolean) => void;
  onAssistantTranscript?: (text: string, isFinal: boolean) => void;
  onAudioLevel?: (level: number) => void;
  onInterrupted?: () => void;
  onError?: (err: Error) => void;
  onClose?: (reason?: string) => void;
}

const INPUT_SAMPLE_RATE = 16000;
const OUTPUT_SAMPLE_RATE = 24000;
const SETUP_TIMEOUT_MS = 12000;

const PCM_WORKLET_SOURCE = `
class RuhviPcmCaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs && inputs[0] && inputs[0][0];
    if (channel && channel.length > 0) {
      this.port.postMessage(channel.slice(0));
    }
    return true;
  }
}
registerProcessor('ruhvi-pcm-capture', RuhviPcmCaptureProcessor);
`;

export function downsampleFloat32(
  input: Float32Array,
  inputRate: number,
  outputRate: number
): Float32Array {
  if (inputRate <= outputRate || inputRate <= 0 || outputRate <= 0) {
    return input;
  }
  const ratio = inputRate / outputRate;
  const outLength = Math.max(1, Math.floor(input.length / ratio));
  const output = new Float32Array(outLength);

  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < outLength) {
    const nextOffsetBuffer = Math.min(
      input.length,
      Math.round((offsetResult + 1) * ratio)
    );
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
      accum += input[i];
      count++;
    }
    output[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return output;
}

export function calculateFloat32Rms(samples: Float32Array): number {
  if (!samples || samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.min(1, Math.sqrt(sum / samples.length) * 4);
}

export function float32ToInt16PcmBase64(float32: Float32Array): string {
  const buffer = new ArrayBuffer(float32.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < float32.length; i++) {
    const clamped = Math.max(-1, Math.min(1, float32[i]));
    const int16 = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    view.setInt16(i * 2, int16, true);
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function pcm16Base64ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const byteLen = binary.length;
  const sampleCount = Math.floor(byteLen / 2);
  const bytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const float32 = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    float32[i] = view.getInt16(i * 2, true) / 32768;
  }
  return float32;
}

export class GeminiLiveBrowserClient {
  private config: GeminiLiveBrowserConfig;
  private ws: WebSocket | null = null;
  private isReady = false;
  private isMuted = false;
  private isDisposed = false;

  private captureCtx: AudioContext | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptNode: ScriptProcessorNode | null = null;
  private workletBlobUrl: string | null = null;

  private playbackCtx: AudioContext | null = null;
  private nextPlayTime = 0;
  private activeSources: Set<AudioBufferSourceNode> = new Set();
  private levelAnimFrame: number | null = null;

  private pendingUserText = '';
  private pendingAssistantText = '';
  private pendingAssistantFallbackText = '';
  private currentTurnComplete = true;

  constructor(config: GeminiLiveBrowserConfig) {
    this.config = config;
    if (config.captureCtx) this.captureCtx = config.captureCtx;
    if (config.playbackCtx) this.playbackCtx = config.playbackCtx;
  }

  async connect(): Promise<void> {
    if (this.isDisposed) {
      throw new Error('Cannot connect disposed GeminiLiveBrowserClient');
    }

    this.config.onStateChange?.('connecting');

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const failOnce = (err: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        reject(err);
      };

      const timeout = setTimeout(() => {
        failOnce(new Error('Gemini Live setup timed out'));
        this.disconnect();
      }, SETUP_TIMEOUT_MS);

      try {
        const ws = new WebSocket(this.config.wsUrl);
        this.ws = ws;

        ws.onopen = () => {
          this.sendSetup();
        };

        ws.onmessage = async (event) => {
          try {
            const raw =
              typeof event.data === 'string'
                ? event.data
                : event.data instanceof Blob
                  ? await event.data.text()
                  : String(event.data);
            const message = JSON.parse(raw);

            if (!this.isReady && message.setupComplete !== undefined) {
              try {
                await this.startMicCapture();
              } catch (micErr) {
                const err =
                  micErr instanceof Error
                    ? micErr
                    : new Error('Failed to start microphone capture');
                failOnce(err);
                this.disconnect();
                return;
              }
              this.isReady = true;
              settled = true;
              clearTimeout(timeout);
              this.startPlaybackVisualizerLoop();
              this.config.onStateChange?.('listening');
              resolve();
              return;
            }

            await this.handleServerMessage(message);
          } catch (err) {
            const error =
              err instanceof Error ? err : new Error('Invalid Gemini message');
            this.config.onError?.(error);
          }
        };

        ws.onerror = () => {
          const err = new Error('Gemini Live WebSocket connection failed');
          if (!this.isReady) {
            failOnce(err);
          } else {
            this.config.onError?.(err);
          }
        };

        ws.onclose = (event) => {
          const reason = event.reason || `WebSocket closed (${event.code})`;
          if (!this.isReady) {
            failOnce(new Error(reason));
            return;
          }
          if (!this.isDisposed) {
            this.stopPlayback();
            this.config.onStateChange?.('closed');
            this.config.onClose?.(reason);
          }
        };
      } catch (err) {
        failOnce(
          err instanceof Error ? err : new Error('Failed to create WebSocket')
        );
      }
    });
  }

  private sendSetup(): void {
    const setup: Record<string, unknown> = {
      model: this.config.model,
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: this.config.voiceName || 'Aoede',
            },
          },
        },
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
    };

    if (this.config.systemPrompt) {
      setup.systemInstruction = {
        parts: [{ text: this.config.systemPrompt }],
      };
    }

    if (this.config.tools && this.config.tools.length > 0) {
      setup.tools = this.config.tools;
    }

    this.sendJson({ setup });
  }

  private sendJson(payload: unknown): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  private async startMicCapture(): Promise<void> {
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) {
      throw new Error('Web Audio API is not supported in this browser');
    }

    let ctx = this.captureCtx;
    if (!ctx || ctx.state === 'closed') {
      try {
        ctx = new AudioCtx({ sampleRate: INPUT_SAMPLE_RATE });
      } catch {
        ctx = new AudioCtx();
      }
      this.captureCtx = ctx;
    }
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }

    const source = ctx.createMediaStreamSource(this.config.micStream);
    this.micSource = source;

    const handlePcmFrame = (rawSamples: Float32Array) => {
      if (this.isDisposed || !this.isReady || this.isMuted) return;

      const rms = calculateFloat32Rms(rawSamples);
      if (this.activeSources.size === 0) {
        this.config.onAudioLevel?.(rms);
      }

      const samples =
        ctx.sampleRate !== INPUT_SAMPLE_RATE
          ? downsampleFloat32(rawSamples, ctx.sampleRate, INPUT_SAMPLE_RATE)
          : rawSamples;

      const base64Pcm = float32ToInt16PcmBase64(samples);
      this.sendJson({
        realtimeInput: {
          audio: {
            mimeType: `audio/pcm;rate=${INPUT_SAMPLE_RATE}`,
            data: base64Pcm,
          },
        },
      });
    };

    if (ctx.audioWorklet && typeof Blob !== 'undefined') {
      try {
        const blob = new Blob([PCM_WORKLET_SOURCE], {
          type: 'application/javascript',
        });
        const blobUrl = URL.createObjectURL(blob);
        this.workletBlobUrl = blobUrl;
        await ctx.audioWorklet.addModule(blobUrl);

        const worklet = new AudioWorkletNode(ctx, 'ruhvi-pcm-capture');
        worklet.port.onmessage = (ev) => {
          if (ev.data instanceof Float32Array) {
            handlePcmFrame(ev.data);
          }
        };
        source.connect(worklet);
        this.workletNode = worklet;
        return;
      } catch {
        // Fallback to ScriptProcessorNode below if AudioWorklet is blocked.
      }
    }

    const processor = ctx.createScriptProcessor(2048, 1, 1);
    processor.onaudioprocess = (ev) => {
      const channel = ev.inputBuffer.getChannelData(0);
      handlePcmFrame(new Float32Array(channel));
    };
    source.connect(processor);
    // Keep node alive without routing mic audio back to speakers.
    const silentGain = ctx.createGain();
    silentGain.gain.value = 0;
    processor.connect(silentGain);
    silentGain.connect(ctx.destination);
    this.scriptNode = processor;
  }

  private startPlaybackVisualizerLoop(): void {
    if (typeof requestAnimationFrame === 'undefined') return;
    const tick = () => {
      if (this.isDisposed) return;
      if (this.activeSources.size > 0) {
        const pulse =
          0.38 + Math.sin(Date.now() / 110) * 0.24 + Math.random() * 0.16;
        this.config.onAudioLevel?.(Math.min(1, pulse));
      }
      this.levelAnimFrame = requestAnimationFrame(tick);
    };
    this.levelAnimFrame = requestAnimationFrame(tick);
  }

  private ensurePlaybackContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.playbackCtx || this.playbackCtx.state === 'closed') {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return null;
      try {
        this.playbackCtx = new AudioCtx({ sampleRate: OUTPUT_SAMPLE_RATE });
      } catch {
        this.playbackCtx = new AudioCtx();
      }
    }
    if (this.playbackCtx.state === 'suspended') {
      this.playbackCtx.resume().catch(() => {});
    }
    return this.playbackCtx;
  }

  private enqueueAudioOutput(base64Pcm: string): void {
    const ctx = this.ensurePlaybackContext();
    if (!ctx) return;

    const float32 = pcm16Base64ToFloat32(base64Pcm);
    if (float32.length === 0) return;

    const audioBuffer = ctx.createBuffer(1, float32.length, OUTPUT_SAMPLE_RATE);
    audioBuffer.getChannelData(0).set(float32);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.02, this.nextPlayTime);
    this.nextPlayTime = startAt + audioBuffer.duration;

    this.activeSources.add(source);
    this.config.onStateChange?.('speaking');

    source.onended = () => {
      this.activeSources.delete(source);
      if (
        !this.isDisposed &&
        this.activeSources.size === 0 &&
        this.currentTurnComplete
      ) {
        this.config.onStateChange?.('listening');
        this.config.onAudioLevel?.(0);
      }
    };

    source.start(startAt);
  }

  stopPlayback(): void {
    for (const src of this.activeSources) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already-stopped nodes.
      }
    }
    this.activeSources.clear();
    this.nextPlayTime = 0;
  }

  private commitPendingUserTranscript(): void {
    const text = this.pendingUserText.trim();
    if (!text) return;
    this.pendingUserText = '';
    this.config.onUserTranscript?.(text, true);
  }

  private async handleServerMessage(message: any): Promise<void> {
    const serverContent = message?.serverContent;

    if (serverContent?.interrupted) {
      this.stopPlayback();
      this.currentTurnComplete = true;
      this.pendingAssistantText = '';
      this.pendingAssistantFallbackText = '';
      this.config.onStateChange?.('listening');
      this.config.onInterrupted?.();
    }

    if (serverContent?.inputTranscription?.text) {
      this.pendingUserText += serverContent.inputTranscription.text;
      this.config.onUserTranscript?.(this.pendingUserText.trim(), false);
    }

    if (serverContent?.outputTranscription?.text) {
      this.commitPendingUserTranscript();
      this.currentTurnComplete = false;
      this.pendingAssistantText += serverContent.outputTranscription.text;
      this.config.onAssistantTranscript?.(
        this.pendingAssistantText.trim(),
        false
      );
    }

    const parts = serverContent?.modelTurn?.parts || [];
    for (const part of parts) {
      if (part?.inlineData?.data) {
        this.commitPendingUserTranscript();
        this.currentTurnComplete = false;
        this.enqueueAudioOutput(part.inlineData.data);
      }
      if (part?.text) {
        this.pendingAssistantFallbackText += part.text;
      }
    }

    if (message?.toolCall?.functionCalls?.length) {
      this.commitPendingUserTranscript();
      const calls: GeminiLiveFunctionCall[] =
        message.toolCall.functionCalls.map((fc: any) => ({
          id: String(fc.id || ''),
          name: String(fc.name || ''),
          args: (fc.args && typeof fc.args === 'object'
            ? fc.args
            : {}) as Record<string, unknown>,
        }));

      if (this.config.onToolCall) {
        const responses = await this.config.onToolCall(calls);
        this.sendJson({
          toolResponse: {
            functionResponses: responses.map((res) => ({
              id: res.id,
              name: res.name,
              response: res.response,
            })),
          },
        });
      }
    }

    if (serverContent?.turnComplete) {
      this.commitPendingUserTranscript();
      this.currentTurnComplete = true;
      const finalAssistant = (
        this.pendingAssistantText || this.pendingAssistantFallbackText
      ).trim();
      this.pendingAssistantText = '';
      this.pendingAssistantFallbackText = '';

      if (finalAssistant) {
        this.config.onAssistantTranscript?.(finalAssistant, true);
      }
      if (this.activeSources.size === 0) {
        this.config.onStateChange?.('listening');
        this.config.onAudioLevel?.(0);
      }
    }
  }

  sendText(text: string): void {
    const trimmed = text.trim();
    if (!trimmed || !this.isReady) return;
    this.bargeIn();
    this.sendJson({
      clientContent: {
        turns: [{ role: 'user', parts: [{ text: trimmed }] }],
        turnComplete: true,
      },
    });
  }

  bargeIn(): void {
    this.stopPlayback();
    this.currentTurnComplete = true;
    this.config.onStateChange?.('listening');
    this.config.onAudioLevel?.(0);
    this.config.onInterrupted?.();
  }

  setMuted(muted: boolean): void {
    this.isMuted = muted;
    this.config.micStream.getAudioTracks().forEach((track) => {
      track.enabled = !muted;
    });
    if (muted) {
      this.config.onAudioLevel?.(0);
    }
  }

  disconnect(): void {
    this.isDisposed = true;
    this.isReady = false;
    this.stopPlayback();

    if (this.levelAnimFrame && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(this.levelAnimFrame);
      this.levelAnimFrame = null;
    }

    if (this.workletNode) {
      try {
        this.workletNode.disconnect();
      } catch {}
      this.workletNode = null;
    }

    if (this.scriptNode) {
      try {
        this.scriptNode.disconnect();
      } catch {}
      this.scriptNode = null;
    }

    if (this.micSource) {
      try {
        this.micSource.disconnect();
      } catch {}
      this.micSource = null;
    }

    if (this.workletBlobUrl) {
      URL.revokeObjectURL(this.workletBlobUrl);
      this.workletBlobUrl = null;
    }

    if (this.captureCtx && this.captureCtx.state !== 'closed') {
      this.captureCtx.close().catch(() => {});
      this.captureCtx = null;
    }

    if (this.playbackCtx && this.playbackCtx.state !== 'closed') {
      this.playbackCtx.close().catch(() => {});
      this.playbackCtx = null;
    }

    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        this.ws.close();
      } catch {}
      this.ws = null;
    }
  }
}
