// IN10: a spoken or typed note ("Mama saw Dr. Karim today…"). It becomes an ordinary Inbox item: the
// same reader, the same check by a person before anything is filed. Here: turning speech into text,
// and the made-up notes of the demo, whose readings are written down so they cost nothing.
import { config } from './config.ts';
import { addDays, longDate } from './dates.ts';
import type { Reading } from './agents/reader.ts';
import { bad } from './errors.ts';
import { holdUsd, limitText } from './live-chat.ts';

export const MAX_SECONDS = 60;
export const MAX_NOTE = 2000;
const MAX_AUDIO_BYTES = 2 * 1024 * 1024;
const MODEL = 'gpt-4o-mini-transcribe';
const USD_PER_MINUTE = 0.003;

/** Recorders add a codec ("audio/webm;codecs=opus"); only the first part says what the file is. */
const audioExtension: Record<string, string> = {
  'audio/webm': 'webm', 'video/webm': 'webm', 'audio/mp4': 'mp4', 'video/mp4': 'mp4', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a',
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/ogg': 'ogg', 'audio/flac': 'flac',
};

export const canTranscribe = () => !!config.openaiKey;

/** Speech to text with OpenAI. The recording is passed on and forgotten: only the words come back. */
export async function transcribe(userId: string, file: File): Promise<string> {
  if (!config.openaiKey) throw bad('Recording isn’t set up on this server. Type your note instead.');
  const extension = audioExtension[file.type.split(';')[0].trim().toLowerCase()];
  if (!extension) throw bad('Usra can’t listen to that kind of file. Try MP3, M4A or WAV.');
  if (file.size === 0) throw bad('That recording is empty. Try again.');
  if (file.size > MAX_AUDIO_BYTES) throw bad('That recording is too long. Keep it under a minute.');

  // The length isn't known here, so the cost is counted high: as if it were recorded at 16 kbit/s.
  const most = (file.size / 2000 / 60) * USD_PER_MINUTE;
  const hold = await holdUsd(userId, most);
  if ('reached' in hold) throw bad(limitText[hold.reached]);

  const form = new FormData();
  form.append('file', new Blob([await file.arrayBuffer()], { type: file.type }), `note.${extension}`);
  form.append('model', MODEL);
  let response: Response;
  try {
    response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST', headers: { authorization: `Bearer ${config.openaiKey}` }, body: form, signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw bad('Usra couldn’t turn that into text just now. Try again, or type your note.');
  }
  if (!response.ok) {
    console.error('transcription failed:', response.status);
    await hold.settle(0);
    throw bad('Usra couldn’t turn that into text just now. Try again, or type your note.');
  }
  const text = ((await response.json()) as { text?: string }).text?.trim() ?? '';
  if (!text) throw bad('Usra didn’t hear any words. Try again, or type your note.');
  return text.slice(0, MAX_NOTE);
}

// ---------- The demo's notes ----------
type Item = Reading['items'][number];
type Said = Pick<Item, 'kind' | 'label' | 'source_quote'> & Partial<Item>;
type Sample = { label: string; who: string; title: string; field: Reading['medical_field']; text: (today: string) => string; found: (today: string) => Said[] };

/** "Wednesday 20 January" */
const day = (iso: string) => longDate(iso).replace(/ \d{4}$/, '');
/** A Wednesday about two weeks on: clinics in Qatar are mostly closed on Friday. */
const again = (today: string) => {
  let d = addDays(today, 10);
  while (!longDate(d).startsWith('Wednesday')) d = addDays(d, 1);
  return d;
};

export const voiceSamples = {
  mama_visit: {
    label: 'After Mama’s heart visit', who: 'Mama', title: 'Voice note: Mama’s heart visit', field: 'cardiology',
    text: (today) => `Mama saw Dr. Karim at Pearl Family Clinic today. Her blood pressure was 132 over 80. He wants to see her again on ${day(again(today))} at 10 in the morning.`,
    found: (today) => [
      { kind: 'visit', label: 'Heart clinic visit', date: today, place: 'Pearl Family Clinic', details: 'Seen by Dr. Karim.', source_quote: 'Mama saw Dr. Karim at Pearl Family Clinic today.' },
      { kind: 'test_result', label: 'Blood pressure', date: today, details: 'As said: 132 over 80.', result_type: 'heart_test', source_quote: 'Her blood pressure was 132 over 80.' },
      { kind: 'appointment', label: 'Follow-up with Dr. Karim', date: again(today), time: '10:00', place: 'Pearl Family Clinic', source_quote: `He wants to see her again on ${day(again(today))} at 10 in the morning.` },
    ],
  },
  omar_school: {
    label: 'The school nurse called about Omar', who: 'Omar', title: 'Voice note: the school nurse called', field: 'paediatrics',
    text: () => 'The school nurse called. Omar had two puffs of his blue inhaler after football and felt fine afterwards. She asked us to send a new spacer.',
    // A dose already given is something that happened, not a medicine to take.
    found: (today) => [
      { kind: 'visit', label: 'Inhaler given at school', date: today, place: 'School', details: 'Two puffs of the blue inhaler after football, already given. Felt fine afterwards.', source_quote: 'Omar had two puffs of his blue inhaler after football and felt fine afterwards.' },
      { kind: 'instruction', label: 'Send a new spacer to school', source_quote: 'She asked us to send a new spacer.' },
    ],
  },
  sara_medicine: {
    label: 'Sara’s new medicine', who: 'Sara', title: 'Voice note: new medicine', field: 'general',
    text: () => 'This one is for me, Sara. Dr. Lina started me on vitamin D once a day with breakfast. She didn’t say how strong. She wants another blood test in three months.',
    found: () => [
      { kind: 'medication', label: 'Vitamin D', details: 'Once a day with breakfast. Strength not said. Check with the prescriber or the pharmacy label.', confidence: 'medium', source_quote: 'Dr. Lina started me on vitamin D once a day with breakfast.' },
      { kind: 'check_up', label: 'Blood test', recommended: true, due_within_days: 90, source_quote: 'She wants another blood test in three months.' },
    ],
  },
} satisfies Record<string, Sample>;
export type VoiceSampleId = keyof typeof voiceSamples;

/** The written-down reading of a demo note, or null for anyone's own words. */
export function sampleReading(text: string, today: string, people: { id: string; name: string }[]): Reading | null {
  const s = (Object.values(voiceSamples) as Sample[]).find((x) => x.text(today) === text);
  if (!s) return null;
  const person = people.find((p) => p.name === s.who);
  return {
    is_health_document: true, legible: true, title: s.title, document_date: today, medical_field: s.field,
    for_name_as_written: s.who, for_person_id: person?.id ?? null, summary: 'From a made-up voice note.',
    items: s.found(today).map((f) => ({
      date: null, time: null, end_time: null, place: null, details: null, recommended: false, due_within_days: null, result_type: null,
      source_page: 1, confidence: 'high', ...f,
    })),
  };
}
