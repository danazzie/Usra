import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';

/** Recording needs the browser for now; on a phone the keyboard's own microphone types for you. */
export const canRecordHere = Platform.OS === 'web' && typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';

/** Records from the microphone, and stops by itself at the limit. The recording stays in memory. */
export function useRecorder(maxSeconds: number, onRecorded: (file: Blob) => void) {
  const [seconds, setSeconds] = useState<number | null>(null);   // null: not recording
  const [problem, setProblem] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const keep = useRef(true);
  const starting = useRef(false);
  const done = useRef(onRecorded);
  useEffect(() => { done.current = onRecorded; });

  const stop = useCallback(() => { if (recorder.current?.state === 'recording') recorder.current.stop(); }, []);

  // Leaving the screen turns the microphone off and throws the recording away.
  useEffect(() => {
    keep.current = true;
    return () => { keep.current = false; stop(); };
  }, [stop]);

  const recording = seconds !== null;
  useEffect(() => {
    if (!recording) return;
    const from = Date.now();
    const timer = setInterval(() => {
      const s = Math.floor((Date.now() - from) / 1000);
      setSeconds(s);
      if (s >= maxSeconds) stop();
    }, 250);
    return () => clearInterval(timer);
  }, [recording, maxSeconds, stop]);

  const start = async () => {
    if (starting.current || recorder.current) return;
    starting.current = true;
    setProblem(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const off = () => stream.getTracks().forEach((t) => t.stop());
      if (!keep.current) { off(); return; }
      const r = new MediaRecorder(stream, { audioBitsPerSecond: 32_000 });   // plenty for speech, and a small file
      const parts: Blob[] = [];
      r.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
      r.onstop = () => {
        off();
        recorder.current = null;
        if (!keep.current) return;
        setSeconds(null);
        done.current(new Blob(parts, { type: r.mimeType || 'audio/webm' }));
      };
      recorder.current = r;
      r.start();
      setSeconds(0);
    } catch {
      setProblem('Usra can’t use the microphone. Allow it in the browser’s settings, or type your note.');
    } finally {
      starting.current = false;
    }
  };
  return { seconds, problem, start, stop };
}
