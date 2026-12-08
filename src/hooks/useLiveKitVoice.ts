'use client';

import { useState, useRef, useCallback, useEffect } from 'react';
import {
  Room,
  RoomEvent,
  Track,
  RemoteTrackPublication,
  RemoteParticipant,
} from 'livekit-client';
import { VoiceConnectionState } from '@/components/co-founder/LiveVoiceVisualizer';
import {
  GeminiLiveBrowserClient,
  type GeminiLiveFunctionCall,
  type GeminiLiveFunctionResponse,
} from '@/lib/livekit/gemini-live-browser';

export interface UseLiveKitVoiceOptions {
  onTranscript?: (
    speaker: 'user' | 'assistant',
    text: string,
    metadata?: { provider?: string; model?: string; fallbackUsed?: boolean }
  ) => void;
  onError?: (err: Error) => void;
  provider?: string;
  model?: string;
  language?: string;
  voiceURI?: string;
  speechRate?: number;
  speechPitch?: number;
  voiceStyle?: 'spoken_bengali' | 'banglish' | 'standard';
}

/**
 * Normalizes Bengali & Indian multilingual text for natural text-to-speech cadence:
 * - Converts archaic formal conjunctions ("এবং" -> "আর")
 * - Expands currency ("₹500" -> "500 টাকা")
 * - Expands percentages ("20%" -> "20 পার্সেন্ট")
 * - Formats commas/daris for comfortable breathing pauses
 */
export function normalizeBengaliForSpeech(rawText: string): string {
  if (!rawText) return '';
  const text = rawText
    // Remove markdown symbols and links
    .replace(/[*#_`~>]/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    // Replace archaic formal conjunction "এবং" with natural spoken "আর"
    .replace(/\bএবং\b/g, 'আর')
    .replace(/ এবং /g, ' আর ')
    // Currency normalization for natural speech
    .replace(/₹\s*([0-9,]+)/g, '$1 টাকা')
    .replace(/INR\s*([0-9,]+)/gi, '$1 টাকা')
    // Percentage normalization
    .replace(/([0-9]+)\s*%/g, '$1 পার্সেন্ট')
    // Clean excessive punctuation & spaces
    .replace(/([।!?.,])\1+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  return text;
}

export function useLiveKitVoice(options: UseLiveKitVoiceOptions = {}) {
  const [state, setState] = useState<VoiceConnectionState>('idle');
  const [isMuted, setIsMuted] = useState(false);
  const [roomName, setRoomName] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [audioLevel, setAudioLevel] = useState<number>(0);
  const [interimTranscript, setInterimTranscript] = useState<string>('');
  const [availableVoices, setAvailableVoices] = useState<
    SpeechSynthesisVoice[]
  >([]);
  const [hasBengaliVoice, setHasBengaliVoice] = useState<boolean>(false);
  const [isFallback, setIsFallback] = useState<boolean>(false);
  const [voiceMode, setVoiceMode] = useState<
    'idle' | 'gemini-live' | 'livekit' | 'fallback'
  >('idle');
  const [fallbackReason, setFallbackReason] = useState<string>('');

  const selectedProviderRef = useRef<string | undefined>(options.provider);
  const selectedModelRef = useRef<string | undefined>(options.model);
  const selectedLangRef = useRef<string | undefined>(
    options.language || 'en-IN'
  );
  const selectedVoiceURIRef = useRef<string | undefined>(options.voiceURI);
  const speechRateRef = useRef<number>(options.speechRate ?? 0.94);
  const speechPitchRef = useRef<number>(options.speechPitch ?? 1.0);
  const voiceStyleRef = useRef<string>(options.voiceStyle || 'spoken_bengali');

  useEffect(() => {
    selectedProviderRef.current = options.provider;
    selectedModelRef.current = options.model;
    selectedLangRef.current = options.language || 'en-IN';
    selectedVoiceURIRef.current = options.voiceURI;
    speechRateRef.current = options.speechRate ?? 0.94;
    speechPitchRef.current = options.speechPitch ?? 1.0;
    voiceStyleRef.current = options.voiceStyle || 'spoken_bengali';
  }, [
    options.provider,
    options.model,
    options.language,
    options.voiceURI,
    options.speechRate,
    options.speechPitch,
    options.voiceStyle,
  ]);

  // Load browser speech synthesis voices dynamically
  useEffect(() => {
    if (typeof window === 'undefined' || !window.speechSynthesis) return;

    const loadVoices = () => {
      const vList = window.speechSynthesis.getVoices();
      if (vList && vList.length > 0) {
        setAvailableVoices(vList);
        const hasBn = vList.some(
          (v) =>
            v.lang.toLowerCase().startsWith('bn') ||
            v.name.toLowerCase().includes('bengali') ||
            v.name.toLowerCase().includes('bangla')
        );
        setHasBengaliVoice(hasBn);
      }
    };

    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;

    return () => {
      if (window.speechSynthesis) {
        window.speechSynthesis.onvoiceschanged = null;
      }
    };
  }, []);

  const roomRef = useRef<Room | null>(null);
  const geminiLiveRef = useRef<GeminiLiveBrowserClient | null>(null);
  const audioElementsRef = useRef<HTMLAudioElement[]>([]);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const recognitionRef = useRef<any>(null);
  const isSpeakingRef = useRef<boolean>(false);
  const conversationHistoryRef = useRef<
    Array<{ sender: string; text: string }>
  >([]);

  // Cleanup audio elements helper
  const cleanupAudio = useCallback(() => {
    if (geminiLiveRef.current) {
      try {
        geminiLiveRef.current.disconnect();
      } catch {}
      geminiLiveRef.current = null;
    }

    audioElementsRef.current.forEach((el) => {
      try {
        el.pause();
        el.srcObject = null;
        el.remove();
      } catch {}
    });
    audioElementsRef.current = [];

    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }

    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }

    if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
      try {
        audioContextRef.current.close();
      } catch {}
      audioContextRef.current = null;
    }

    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {}
      recognitionRef.current = null;
    }

    if (typeof window !== 'undefined' && window.speechSynthesis) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }

    setAudioLevel(0);
    setInterimTranscript('');
  }, []);

  /**
   * Disconnect from current voice session
   */
  const disconnect = useCallback(() => {
    if (roomRef.current) {
      try {
        roomRef.current.disconnect();
      } catch {}
      roomRef.current = null;
    }
    cleanupAudio();
    setState('idle');
    setRoomName('');
    setIsFallback(false);
    setVoiceMode('idle');
    setFallbackReason('');
  }, [cleanupAudio]);

  /**
   * Speak a response aloud using high-quality browser Web Speech Synthesis
   */
  const speakResponse = useCallback((text: string) => {
    if (typeof window === 'undefined' || !window.speechSynthesis) return;

    window.speechSynthesis.cancel();

    // Clean markdown and apply spoken Bengali normalizations
    const cleanText = normalizeBengaliForSpeech(text);

    if (!cleanText) return;

    const utterance = new SpeechSynthesisUtterance(cleanText);
    utterance.pitch = speechPitchRef.current ?? 1.0;

    // Detect language of response: Bengali (বাংলা), Hindi (हिन्दी), or English
    const isBengali = /[\u0980-\u09FF]/.test(cleanText);
    const isHindi = /[\u0900-\u097F]/.test(cleanText);

    const voices = window.speechSynthesis.getVoices();
    let preferredVoice: SpeechSynthesisVoice | null = null;

    // 1. Explicitly configured voice URI from Voice Studio
    if (selectedVoiceURIRef.current && selectedVoiceURIRef.current !== 'auto') {
      preferredVoice =
        voices.find((v) => v.voiceURI === selectedVoiceURIRef.current) ||
        voices.find((v) => v.name === selectedVoiceURIRef.current) ||
        null;
    }

    // 2. Intelligent Auto-Detection & High-Fidelity Match
    if (!preferredVoice) {
      if (isBengali) {
        // Look for true Bengali voices (Google বাংলা, Microsoft Bashkar, Microsoft Sabina)
        preferredVoice =
          voices.find((v) => v.lang.toLowerCase().startsWith('bn')) ||
          voices.find(
            (v) =>
              v.name.toLowerCase().includes('bengali') ||
              v.name.toLowerCase().includes('bangla')
          ) ||
          null;

        // Fallback for systems without native Bengali pack
        if (!preferredVoice) {
          preferredVoice =
            voices.find(
              (v) =>
                v.lang.includes('IN') &&
                (v.name.includes('Natural') ||
                  v.name.includes('Neural') ||
                  v.name.includes('Google'))
            ) ||
            voices.find((v) => v.lang.includes('IN')) ||
            null;
        }
      } else if (isHindi) {
        preferredVoice =
          voices.find((v) => v.lang.startsWith('hi')) ||
          voices.find(
            (v) => v.lang.includes('IN') && v.name.includes('Hindi')
          ) ||
          voices.find((v) => v.lang.includes('IN')) ||
          null;
      } else {
        preferredVoice =
          voices.find(
            (v) =>
              (v.lang.includes('en') || v.lang.includes('IN')) &&
              (v.name.includes('Natural') ||
                v.name.includes('Neural') ||
                v.name.includes('Google') ||
                v.name.includes('Online'))
          ) ||
          voices.find((v) => v.lang.startsWith('en')) ||
          voices[0] ||
          null;
      }
    }

    if (preferredVoice) {
      utterance.voice = preferredVoice;
      utterance.lang = preferredVoice.lang;
    } else {
      utterance.lang = isBengali ? 'bn-IN' : isHindi ? 'hi-IN' : 'en-IN';
    }

    // Speech Rate: Bengali syllables & conjuncts sound vastly more articulate at 0.90x - 0.94x tempo
    if (
      isBengali &&
      (!speechRateRef.current || speechRateRef.current === 1.05)
    ) {
      utterance.rate = 0.92;
    } else {
      utterance.rate = speechRateRef.current ?? 0.94;
    }

    utterance.onstart = () => {
      isSpeakingRef.current = true;
      setState('speaking');
    };

    utterance.onend = () => {
      isSpeakingRef.current = false;
      setState('listening');
      setAudioLevel(0);
    };

    utterance.onerror = () => {
      isSpeakingRef.current = false;
      setState('listening');
      setAudioLevel(0);
    };

    window.speechSynthesis.speak(utterance);
  }, []);

  /**
   * Preview/test the current voice settings with an articulate sample sentence
   */
  const testVoice = useCallback(
    (customText?: string) => {
      const sample =
        customText ||
        (selectedLangRef.current === 'bn-IN' ||
        voiceStyleRef.current === 'spoken_bengali'
          ? 'নমস্কার Founder! আমি রূহভির কোফাউন্ডার। আজকের ব্যবসার পরিস্থিতি আর অর্ডারগুলো দেখতে চান?'
          : voiceStyleRef.current === 'banglish'
            ? 'Nomoshkar Founder! Ami Ruhvi co-founder. Aajker sales aar orders dekhbo ki?'
            : 'Hello Founder! I am your AI Co-Founder at Ruhvi. Ready to review sales and stock.');
      speakResponse(sample);
    },
    [speakResponse]
  );

  /**
   * Send recognized user speech to AI Co-Founder Brain
   */
  const processUserInput = useCallback(
    async (userText: string) => {
      if (!userText.trim()) return;

      const trimmed = userText.trim();
      options.onTranscript?.('user', trimmed);

      conversationHistoryRef.current.push({ sender: 'user', text: trimmed });

      // If AI was speaking, barge-in immediately
      if (typeof window !== 'undefined' && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }

      try {
        setState('speaking'); // Indicate thinking/answering
        setInterimTranscript('Thinking...');

        const res = await fetch('/api/admin/co-founder/chat', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream, application/json',
          },
          body: JSON.stringify({
            messages: conversationHistoryRef.current,
            channel: 'voice',
            stream: true,
            provider: selectedProviderRef.current,
            model: selectedModelRef.current,
            language: selectedLangRef.current,
            voiceStyle: voiceStyleRef.current,
          }),
        });

        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(
            errData.error ||
              errData.response ||
              `Co-Founder brain returned status ${res.status}`
          );
        }

        let responseText = '';
        let metaProvider: string | undefined;
        let metaModel: string | undefined;
        let metaFallback: boolean | undefined;

        const contentType = res.headers.get('content-type') || '';
        if (contentType.includes('text/event-stream') && res.body) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';

          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const blocks = buffer.split('\n\n');
            buffer = blocks.pop() || '';

            for (const block of blocks) {
              let eventName = 'token';
              let dataStr = '';
              for (const line of block.split('\n')) {
                if (line.startsWith('event:')) eventName = line.slice(6).trim();
                else if (line.startsWith('data:'))
                  dataStr = line.slice(5).trim();
              }
              if (!dataStr) continue;
              try {
                const payload = JSON.parse(dataStr);
                if (eventName === 'start') {
                  metaProvider = payload.provider;
                  metaModel = payload.model;
                } else if (
                  eventName === 'token' &&
                  typeof payload === 'string'
                ) {
                  responseText += payload;
                } else if (
                  eventName === 'token' &&
                  typeof payload?.token === 'string'
                ) {
                  responseText += payload.token;
                } else if (eventName === 'done') {
                  if (payload.responseText) responseText = payload.responseText;
                  metaProvider = payload.provider || metaProvider;
                  metaModel = payload.model || metaModel;
                } else if (eventName === 'error' && payload?.message) {
                  throw new Error(payload.message);
                }
              } catch (parseErr) {
                if (parseErr instanceof Error && eventName === 'error') {
                  throw parseErr;
                }
              }
            }
          }
        } else {
          const data = await res.json();
          responseText = data.response || '';
          metaProvider = data.provider;
          metaModel = data.model;
          metaFallback = data.fallbackUsed;
        }

        if (!responseText) {
          responseText = "I'm reviewing that now, Founder.";
        }

        conversationHistoryRef.current.push({
          sender: 'assistant',
          text: responseText,
        });

        options.onTranscript?.('assistant', responseText, {
          provider: metaProvider,
          model: metaModel,
          fallbackUsed: metaFallback,
        });
        setInterimTranscript('');
        speakResponse(responseText);
      } catch (err: any) {
        console.error('Co-Founder brain error:', err);
        const errMsg =
          err?.message && !err.message.includes('status')
            ? err.message
            : 'I had trouble processing that request. Could you please repeat?';
        options.onTranscript?.('assistant', errMsg);
        speakResponse(errMsg);
      }
    },
    [options, speakResponse]
  );

  /**
   * Start microphone audio analysis loop
   */
  const startAudioAnalyser = (stream: MediaStream) => {
    try {
      const AudioCtx =
        window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      audioContextRef.current = ctx;

      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.5;
      source.connect(analyser);
      analyserRef.current = analyser;

      const dataArray = new Uint8Array(analyser.frequencyBinCount);

      const updateLevel = () => {
        if (!analyserRef.current) return;

        if (isSpeakingRef.current) {
          // Organic speech pulsation when Co-Founder speaks
          const wave =
            0.35 + Math.sin(Date.now() / 120) * 0.25 + Math.random() * 0.2;
          setAudioLevel(wave);
        } else {
          analyserRef.current.getByteFrequencyData(dataArray);
          let sum = 0;
          for (let i = 0; i < dataArray.length; i++) {
            sum += dataArray[i];
          }
          const avg = sum / dataArray.length;
          // Normalize level between 0 and 1 with sensitivity boost
          const level = Math.min(1, Math.max(0, (avg - 10) / 70));
          setAudioLevel(level);
        }

        animFrameRef.current = requestAnimationFrame(updateLevel);
      };

      updateLevel();
    } catch (err) {
      console.warn('AudioAnalyser setup warning:', err);
    }
  };

  /**
   * Start continuous browser speech recognition
   */
  const startSpeechRecognition = useCallback(() => {
    if (typeof window === 'undefined') return;

    const SpeechRec =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;

    if (!SpeechRec) {
      console.warn('SpeechRecognition not supported in this browser.');
      return;
    }

    try {
      const recognition = new SpeechRec();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = selectedLangRef.current || 'en-IN'; // Dynamic multilingual language (en-IN, bn-IN, hi-IN)
      recognition.maxAlternatives = 1;

      recognition.onresult = (event: any) => {
        let finalTranscript = '';
        let currentInterim = '';

        for (let i = event.resultIndex; i < event.results.length; i++) {
          const trans = event.results[i][0].transcript;
          if (event.results[i].isFinal) {
            finalTranscript += trans;
          } else {
            currentInterim += trans;
          }
        }

        if (currentInterim) {
          setInterimTranscript(currentInterim);
          // If assistant is speaking and user begins talking, barge-in!
          if (isSpeakingRef.current && window.speechSynthesis) {
            window.speechSynthesis.cancel();
            isSpeakingRef.current = false;
            setState('listening');
          }
        }

        if (finalTranscript.trim()) {
          setInterimTranscript('');
          processUserInput(finalTranscript);
        }
      };

      recognition.onerror = (e: any) => {
        if (e.error !== 'no-speech') {
          console.warn('Speech recognition warning:', e.error);
        }
      };

      recognition.onend = () => {
        // Automatically keep listening if session is still active
        if (roomRef.current || micStreamRef.current) {
          try {
            recognition.start();
          } catch {}
        }
      };

      recognition.start();
      recognitionRef.current = recognition;
    } catch (err) {
      console.warn('SpeechRecognition start failed:', err);
    }
  }, [processUserInput]);

  /**
   * Connect to LiveKit Room & Initialize Multimodal Voice Loop
   */
  const startSession = useCallback(async () => {
    try {
      setState('connecting');
      setErrorMessage('');
      setInterimTranscript('');

      // Pre-unlock AudioContexts synchronously inside the user tap gesture (required by mobile Safari/Chrome)
      let preCaptureCtx: AudioContext | undefined;
      let prePlaybackCtx: AudioContext | undefined;
      if (typeof window !== 'undefined') {
        const AudioCtx =
          window.AudioContext || (window as any).webkitAudioContext;
        if (AudioCtx) {
          try {
            preCaptureCtx = new AudioCtx({ sampleRate: 16000 });
          } catch {
            try {
              preCaptureCtx = new AudioCtx();
            } catch {}
          }
          try {
            prePlaybackCtx = new AudioCtx({ sampleRate: 24000 });
          } catch {
            try {
              prePlaybackCtx = new AudioCtx();
            } catch {}
          }
          preCaptureCtx?.resume?.().catch(() => {});
          prePlaybackCtx?.resume?.().catch(() => {});
        }
      }

      // 1. Acquire microphone stream directly with permission error categorization
      let micStream: MediaStream;
      try {
        if (
          typeof navigator === 'undefined' ||
          !navigator.mediaDevices?.getUserMedia
        ) {
          throw new Error(
            'MediaDevices API not supported in this browser environment'
          );
        }
        micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        micStreamRef.current = micStream;
      } catch (micErr: any) {
        let errorMsg = 'Failed to access microphone';
        if (
          micErr.name === 'NotAllowedError' ||
          micErr.name === 'PermissionDeniedError'
        ) {
          errorMsg =
            'Microphone access denied. Please allow microphone permissions in your browser to speak with the AI Co-Founder.';
        } else if (
          micErr.name === 'NotFoundError' ||
          micErr.name === 'DevicesNotFoundError'
        ) {
          errorMsg =
            'No microphone detected. Please connect an audio input device to use voice mode.';
        } else if (micErr.message) {
          errorMsg = micErr.message;
        }
        setErrorMessage(errorMsg);
        setState('error');
        options.onError?.(new Error(errorMsg));
        cleanupAudio();
        return;
      }

      // 2. Primary Path: Gemini Multimodal Live Direct Audio WebSocket
      let geminiConnected = false;
      let geminiFailureReason = '';

      try {
        const liveRes = await fetch('/api/admin/co-founder/live-token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: selectedModelRef.current,
            language: selectedLangRef.current,
            voiceStyle: voiceStyleRef.current,
          }),
        });

        if (!liveRes.ok) {
          const errJson = await liveRes.json().catch(() => ({}));
          throw new Error(
            errJson.error || `Gemini Live session failed (${liveRes.status})`
          );
        }

        const liveSession = await liveRes.json();
        if (!liveSession?.wsUrl || !liveSession?.model) {
          throw new Error('Incomplete Gemini Live session payload');
        }

        const executeLiveTools = async (
          calls: GeminiLiveFunctionCall[]
        ): Promise<GeminiLiveFunctionResponse[]> => {
          setInterimTranscript(
            `Running ${calls.map((c) => c.name).join(', ')}...`
          );
          const results = await Promise.all(
            calls.map(async (call) => {
              try {
                const toolRes = await fetch(
                  '/api/admin/co-founder/tools/execute',
                  {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      toolName: call.name,
                      args: call.args,
                    }),
                  }
                );
                const payload = await toolRes.json().catch(() => ({}));
                return {
                  id: call.id,
                  name: call.name,
                  response: toolRes.ok
                    ? (payload as Record<string, unknown>)
                    : { error: payload?.error || 'Tool execution failed' },
                };
              } catch (err: any) {
                return {
                  id: call.id,
                  name: call.name,
                  response: { error: err?.message || 'Tool execution failed' },
                };
              }
            })
          );
          setInterimTranscript('');
          return results;
        };

        const client = new GeminiLiveBrowserClient({
          wsUrl: liveSession.wsUrl,
          model: liveSession.model,
          voiceName: liveSession.voiceName,
          systemPrompt: liveSession.systemPrompt,
          tools: liveSession.tools,
          micStream,
          captureCtx: preCaptureCtx,
          playbackCtx: prePlaybackCtx,
          onToolCall: executeLiveTools,
          onStateChange: (nextState) => {
            if (nextState === 'closed') return;
            setState(nextState);
          },
          onAudioLevel: (lvl) => {
            setAudioLevel(lvl);
          },
          onUserTranscript: (text, isFinal) => {
            if (!isFinal) {
              setInterimTranscript(text);
            } else {
              setInterimTranscript('');
              conversationHistoryRef.current.push({ sender: 'user', text });
              options.onTranscript?.('user', text);
            }
          },
          onAssistantTranscript: (text, isFinal) => {
            if (isFinal && text) {
              conversationHistoryRef.current.push({
                sender: 'assistant',
                text,
              });
              options.onTranscript?.('assistant', text, {
                provider: 'gemini-live',
                model: liveSession.model,
              });
            }
          },
          onInterrupted: () => {
            setInterimTranscript('');
          },
          onError: (err) => {
            console.warn('[GeminiLive] Runtime warning:', err.message);
          },
          onClose: (reason) => {
            const wasActive = geminiLiveRef.current !== null;
            geminiLiveRef.current = null;
            if (wasActive) {
              setErrorMessage(
                reason || 'Gemini Live connection closed unexpectedly'
              );
              setState('error');
            }
          },
        });

        await client.connect();
        geminiLiveRef.current = client;
        geminiConnected = true;
        setIsFallback(false);
        setVoiceMode('gemini-live');
        setFallbackReason('');
        setRoomName('gemini-live-realtime');
        setIsMuted(false);
        setState('listening');

        const greetingPrompt =
          selectedLangRef.current === 'bn-IN' ||
          voiceStyleRef.current === 'spoken_bengali'
            ? 'Greet the Founder warmly in 1 brief spoken Bengali sentence (like "নমস্কার ফাউন্ডার! আমি রেডি, আজ কী নিয়ে আলোচনা করবেন?") and wait.'
            : voiceStyleRef.current === 'banglish'
              ? 'Greet the Founder warmly in 1 brief Banglish sentence and ask how you can help today.'
              : 'Greet the Founder in 1 brief energetic sentence and ask how you can help today.';
        client.sendText(greetingPrompt);
        return;
      } catch (geminiErr: any) {
        geminiFailureReason = geminiErr?.message || 'Gemini Live unavailable';
        console.warn(
          'Gemini Live connection unavailable, falling back to LiveKit / Web Speech:',
          geminiErr
        );
        if (geminiLiveRef.current) {
          try {
            geminiLiveRef.current.disconnect();
          } catch {}
          geminiLiveRef.current = null;
        }
      }

      if (geminiConnected) return;

      // 3. Fallback Path: LiveKit WebRTC + Browser Speech Recognition / Streaming Chat
      startAudioAnalyser(micStream);
      startSpeechRecognition();

      let connectedToLiveKit = false;
      let failureReason = geminiFailureReason;

      try {
        const res = await fetch('/api/admin/co-founder/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        });

        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(
            errData.error ||
              `Voice session authentication failed: ${res.status}`
          );
        }

        const { token, url, roomName: serverRoom } = await res.json();
        setRoomName(serverRoom);

        const room = new Room({
          adaptiveStream: true,
          dynacast: true,
        });

        roomRef.current = room;

        room.on(RoomEvent.Connected, () => {
          setState('listening');
        });

        room.on(RoomEvent.Disconnected, () => {
          disconnect();
        });

        room.on(
          RoomEvent.TrackSubscribed,
          (
            track: Track,
            _publication: RemoteTrackPublication,
            _participant: RemoteParticipant
          ) => {
            if (track.kind === Track.Kind.Audio) {
              const el = track.attach();
              audioElementsRef.current.push(el);
              setState('speaking');
            }
          }
        );

        await room.connect(url, token);
        await room.localParticipant.setMicrophoneEnabled(true);

        connectedToLiveKit = true;
        setIsFallback(false);
        setVoiceMode('livekit');
        setFallbackReason('');

        fetch('/api/admin/co-founder/agent/dispatch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ roomName: serverRoom }),
        }).catch(() => {});
      } catch (liveKitErr: any) {
        failureReason =
          liveKitErr?.message ||
          geminiFailureReason ||
          'LiveKit Cloud connection unavailable';
        console.warn(
          'LiveKit Cloud connection unavailable, falling back to Web Speech API:',
          liveKitErr
        );
        connectedToLiveKit = false;
        setIsFallback(true);
        setVoiceMode('fallback');
        setFallbackReason(failureReason);
        setRoomName('local-fallback-session');
      }

      setIsMuted(false);
      setState('listening');

      setTimeout(() => {
        if (connectedToLiveKit) {
          speakResponse(
            'Hello Founder! LiveKit Realtime Voice is active. How can I help you today?'
          );
        } else {
          speakResponse(
            'Hello Founder! Web Speech fallback is active. How can I help you today?'
          );
        }
      }, 600);
    } catch (err: any) {
      console.error('Voice Session Error:', err);
      const msg = err.message || 'Failed to connect to voice session';
      setErrorMessage(msg);
      setState('error');
      options.onError?.(err);
      cleanupAudio();
    }
  }, [
    cleanupAudio,
    disconnect,
    options,
    speakResponse,
    startSpeechRecognition,
  ]);

  /**
   * Toggle local microphone mute
   */
  const toggleMute = useCallback(async () => {
    const newMuted = !isMuted;
    if (geminiLiveRef.current) {
      geminiLiveRef.current.setMuted(newMuted);
      setIsMuted(newMuted);
      return;
    }
    if (roomRef.current?.localParticipant) {
      await roomRef.current.localParticipant.setMicrophoneEnabled(!newMuted);
      setIsMuted(newMuted);
    } else if (micStreamRef.current) {
      micStreamRef.current.getAudioTracks().forEach((t) => {
        t.enabled = !newMuted;
      });
      setIsMuted(newMuted);
    }
  }, [isMuted]);

  const bargeIn = useCallback(() => {
    if (geminiLiveRef.current) {
      geminiLiveRef.current.bargeIn();
      return;
    }
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    isSpeakingRef.current = false;
    setState('listening');
    setAudioLevel(0);
  }, []);

  // Clean up on component unmount
  useEffect(() => {
    return () => {
      disconnect();
    };
  }, [disconnect]);

  return {
    state,
    isMuted,
    roomName,
    errorMessage,
    audioLevel,
    interimTranscript,
    availableVoices,
    hasBengaliVoice,
    isFallback,
    voiceMode,
    fallbackReason,
    startSession,
    disconnect,
    toggleMute,
    bargeIn,
    speakResponse,
    testVoice,
  };
}
