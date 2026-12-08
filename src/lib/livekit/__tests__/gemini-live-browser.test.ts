import {
  downsampleFloat32,
  calculateFloat32Rms,
  float32ToInt16PcmBase64,
  pcm16Base64ToFloat32,
  GeminiLiveBrowserClient,
  type GeminiLiveFunctionCall,
} from '../gemini-live-browser';

describe('GeminiLiveBrowserClient & Audio Helpers', () => {
  describe('PCM & Downsampling Utilities', () => {
    it('round-trips Float32 samples through 16-bit PCM base64 accurately', () => {
      const input = new Float32Array([0, 0.5, -0.5, 0.99, -0.99]);
      const b64 = float32ToInt16PcmBase64(input);
      const output = pcm16Base64ToFloat32(b64);

      expect(output.length).toBe(input.length);
      for (let i = 0; i < input.length; i++) {
        expect(output[i]).toBeCloseTo(input[i], 2);
      }
    });

    it('downsamples 48kHz audio cleanly to 16kHz', () => {
      const samples = new Float32Array(480).fill(0.25);
      const downsampled = downsampleFloat32(samples, 48000, 16000);
      expect(downsampled.length).toBe(160);
      expect(downsampled[0]).toBeCloseTo(0.25, 4);
    });

    it('calculates normalized RMS audio level within [0, 1]', () => {
      expect(calculateFloat32Rms(new Float32Array(0))).toBe(0);
      expect(calculateFloat32Rms(new Float32Array([0, 0, 0]))).toBe(0);
      const loud = new Float32Array([0.5, -0.5, 0.5, -0.5]);
      expect(calculateFloat32Rms(loud)).toBe(1);
    });
  });

  describe('WebSocket Lifecycle, Transcription, and Tool Execution', () => {
    const originalWebSocket = (global as any).WebSocket;
    const originalWindow = (global as any).window;

    afterEach(() => {
      (global as any).WebSocket = originalWebSocket;
      (global as any).window = originalWindow;
      jest.restoreAllMocks();
    });

    it('completes setup, handles transcriptions, executes tools, and supports bargeIn', async () => {
      const sockets: MockWebSocket[] = [];

      class MockWebSocket {
        static OPEN = 1;
        readyState = 1;
        sent: string[] = [];
        onopen: (() => void) | null = null;
        onmessage: ((ev: { data: string }) => void) | null = null;
        onerror: ((ev: any) => void) | null = null;
        onclose: ((ev: { code: number; reason: string }) => void) | null = null;

        constructor(public url: string) {
          sockets.push(this);
          setTimeout(() => {
            this.onopen?.();
          }, 0);
        }

        send(payload: string) {
          this.sent.push(payload);
          const parsed = JSON.parse(payload);
          if (parsed.setup) {
            setTimeout(() => {
              this.onmessage?.({ data: JSON.stringify({ setupComplete: {} }) });
            }, 0);
          }
        }

        close() {
          this.readyState = 3;
        }
      }

      let capturedProcessor: any = null;
      (global as any).WebSocket = MockWebSocket;
      (global as any).window = {
        AudioContext: class MockAudioContext {
          sampleRate = 16000;
          state = 'running';
          currentTime = 0;
          destination = {};
          resume = jest.fn(async () => {});
          close = jest.fn(async () => {});
          createMediaStreamSource = jest.fn(() => ({
            connect: jest.fn(),
            disconnect: jest.fn(),
          }));
          createScriptProcessor = jest.fn(() => {
            capturedProcessor = {
              connect: jest.fn(),
              disconnect: jest.fn(),
              onaudioprocess: null,
            };
            return capturedProcessor;
          });
          createGain = jest.fn(() => ({
            gain: { value: 1 },
            connect: jest.fn(),
          }));
          createBuffer = jest.fn(() => ({
            duration: 0.1,
            getChannelData: () => new Float32Array(2400),
          }));
          createBufferSource = jest.fn(() => ({
            buffer: null,
            connect: jest.fn(),
            start: jest.fn(),
            stop: jest.fn(),
            disconnect: jest.fn(),
            onended: null,
          }));
        },
      };

      const userTranscripts: Array<{ text: string; isFinal: boolean }> = [];
      const assistantTranscripts: Array<{ text: string; isFinal: boolean }> =
        [];
      const states: string[] = [];
      const onToolCall = jest.fn(async (calls: GeminiLiveFunctionCall[]) =>
        calls.map((c) => ({
          id: c.id,
          name: c.name,
          response: { revenue: 50000 },
        }))
      );

      const mockMicStream = {
        getAudioTracks: () => [{ enabled: true, stop: jest.fn() }],
        getTracks: () => [{ enabled: true, stop: jest.fn() }],
      } as unknown as MediaStream;

      const client = new GeminiLiveBrowserClient({
        wsUrl: 'wss://example.com/ws',
        model: 'models/gemini-3.1-flash-live-preview',
        voiceName: 'Aoede',
        systemPrompt: 'Be concise',
        micStream: mockMicStream,
        onToolCall,
        onStateChange: (s) => states.push(s),
        onUserTranscript: (text, isFinal) =>
          userTranscripts.push({ text, isFinal }),
        onAssistantTranscript: (text, isFinal) =>
          assistantTranscripts.push({ text, isFinal }),
      });

      await client.connect();
      const createdSocket = sockets[0];
      expect(states).toContain('listening');
      expect(createdSocket.sent.length).toBeGreaterThanOrEqual(1);

      // Simulate user partial transcript -> tool call -> assistant output -> turnComplete
      await createdSocket.onmessage?.({
        data: JSON.stringify({
          serverContent: { inputTranscription: { text: 'আজকের সেল কত?' } },
        }),
      });
      await createdSocket.onmessage?.({
        data: JSON.stringify({
          toolCall: {
            functionCalls: [
              { id: 'call-1', name: 'get_sales_analytics', args: {} },
            ],
          },
        }),
      });

      expect(onToolCall).toHaveBeenCalledWith([
        { id: 'call-1', name: 'get_sales_analytics', args: {} },
      ]);
      const sentToolResp = createdSocket.sent.find((s: string) =>
        s.includes('toolResponse')
      );
      expect(sentToolResp).toContain('50000');

      await createdSocket.onmessage?.({
        data: JSON.stringify({
          serverContent: {
            outputTranscription: { text: 'আজকের সেল ৫০,০০০ টাকা।' },
            turnComplete: true,
          },
        }),
      });

      expect(userTranscripts).toEqual([
        { text: 'আজকের সেল কত?', isFinal: false },
        { text: 'আজকের সেল কত?', isFinal: true },
      ]);
      expect(assistantTranscripts).toEqual([
        { text: 'আজকের সেল ৫০,০০০ টাকা।', isFinal: false },
        { text: 'আজকের সেল ৫০,০০০ টাকা।', isFinal: true },
      ]);

      // Verify audio frame uses realtimeInput.audio (not deprecated mediaChunks)
      capturedProcessor.onaudioprocess({
        inputBuffer: { getChannelData: () => new Float32Array(320).fill(0.1) },
      });
      const audioFrame = createdSocket.sent.find((s: string) =>
        s.includes('"realtimeInput"')
      );
      expect(audioFrame).toContain('"audio"');
      expect(audioFrame).not.toContain('mediaChunks');

      client.bargeIn();
      client.disconnect();
    });
  });
});
