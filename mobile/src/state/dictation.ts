import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';

/** The part of the browser's SpeechRecognition used here; TypeScript's own types leave it out. */
type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean;
  start(): void; stop(): void; abort(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};
type Browser = { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
const engine = () => (Platform.OS === 'web' ? (globalThis as Browser).SpeechRecognition ?? (globalThis as Browser).webkitSpeechRecognition : undefined);

/** Chrome, Edge and Safari can turn speech into text themselves, with no key and at no cost. */
export const canDictateHere = !!engine();

const problems: Record<string, string> = {
  'not-allowed': 'Usra can’t use the microphone. Allow it in the browser’s settings, or type your note.',
  'audio-capture': 'Usra can’t find a microphone. Connect one, or type your note.',
  'no-speech': 'Usra didn’t hear any words. Try again, or type your note.',
  network: 'This browser couldn’t reach its speech service. Try Chrome or Safari, or type your note.',
};
problems['service-not-allowed'] = 'Speech to text is switched off in this browser or device. Switch on dictation, or type your note.';

/** Listens with the browser's own speech to text. `heard` is what it has understood so far. */
export function useDictation(maxSeconds: number, onText: (text: string) => void) {
  const [seconds, setSeconds] = useState<number | null>(null);   // null: not listening
  const [heard, setHeard] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const current = useRef<Recognition | null>(null);
  const done = useRef(onText);
  useEffect(() => { done.current = onText; });

  const stop = useCallback(() => current.current?.stop(), []);

  // Leaving the screen turns the microphone off and forgets what was said.
  useEffect(() => () => {
    const r = current.current;
    current.current = null;
    r?.abort();
  }, []);

  const listening = seconds !== null;
  useEffect(() => {
    if (!listening) return;
    const from = Date.now();
    const timer = setInterval(() => {
      const s = Math.floor((Date.now() - from) / 1000);
      setSeconds(s);
      if (s >= maxSeconds) stop();
    }, 250);
    return () => clearInterval(timer);
  }, [listening, maxSeconds, stop]);

  const start = () => {
    const Engine = engine();
    if (!Engine || current.current) return;
    setProblem(null);
    setHeard('');
    const r = new Engine();
    let text = '';
    r.lang = 'en-US';
    r.interimResults = true;
    // Chrome on Android repeats earlier words when it keeps listening, so there it takes one phrase at a time.
    r.continuous = !/Android/i.test(navigator.userAgent);
    r.onresult = (e) => {
      if (current.current !== r) return;
      text = Array.from(e.results, (x) => x[0].transcript.trim()).filter(Boolean).join(' ');
      setHeard(text);
    };
    r.onerror = (e) => {
      if (current.current === r && e.error !== 'aborted') setProblem(problems[e.error] ?? 'Usra couldn’t turn that into text just now. Try again, or type your note.');
    };
    // The end always comes, after stop, an error or a long silence. What was understood is kept.
    r.onend = () => {
      if (current.current !== r) return;
      current.current = null;
      setSeconds(null);
      setHeard('');
      if (text) done.current(text);
    };
    current.current = r;
    try {
      r.start();
      setSeconds(0);
    } catch {
      current.current = null;
      setProblem(problems['not-allowed']);
    }
  };
  return { seconds, heard, problem, start, stop };
}
