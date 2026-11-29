'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** The parts of the Web Speech API we use (Chrome, Edge and Safari ship it prefixed). */
interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult:
    | ((e: {
        resultIndex: number;
        results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
      }) => void)
    | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export type VoiceLang = 'ur-PK' | 'en-US';

const ERRORS: Record<string, string> = {
  'not-allowed':
    'Microphone permission was denied. Allow it in the browser address bar and try again.',
  'service-not-allowed':
    'Microphone permission was denied. Allow it in the browser address bar and try again.',
  'no-speech': 'I did not hear anything. Tap the mic and speak again.',
  'audio-capture': 'No microphone was found on this device.',
  network: 'Speech recognition needs an internet connection.',
};

/**
 * Speech to text with the browser's own recognizer. `onFinal` gets the full sentence once the
 * speaker stops; `transcript` updates live while they talk.
 */
export function useVoice(onFinal: (text: string) => void) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<Recognition | null>(null);
  const finalText = useRef('');
  const done = useRef(onFinal);
  done.current = onFinal;

  useEffect(() => {
    setSupported(recognitionCtor() !== null);
    return () => rec.current?.abort();
  }, []);

  const start = useCallback((lang: VoiceLang) => {
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    rec.current?.abort();
    const r = new Ctor();
    r.lang = lang;
    r.interimResults = true;
    r.continuous = false;
    r.maxAlternatives = 1;
    finalText.current = '';
    setTranscript('');
    setError(null);
    r.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const result = e.results[i];
        const text = result?.[0]?.transcript ?? '';
        if (result?.isFinal) finalText.current += text;
        else interim += text;
      }
      setTranscript((finalText.current + interim).trim());
    };
    r.onerror = (e) => {
      if (e.error !== 'aborted')
        setError(ERRORS[e.error] ?? 'Voice input stopped. Please try again.');
    };
    r.onend = () => {
      setListening(false);
      const text = finalText.current.trim();
      if (text) done.current(text);
    };
    rec.current = r;
    try {
      r.start();
      setListening(true);
    } catch {
      setError('Voice input could not start. Please try again.');
    }
  }, []);

  const stop = useCallback(() => rec.current?.stop(), []);

  return { supported, listening, transcript, error, start, stop };
}
