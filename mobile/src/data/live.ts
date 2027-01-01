import type { CalendarItem } from '@/api/types';
import type { ArtId, Status } from '@/data/demo';
import { clock } from '@/state/people';

/** One row of the Week timeline, from the server or (until milestone 5) the demo. */
export type TimelineItem = {
  id: string;
  time: string;
  /** A person id (or an old demo key). */
  who: string;
  art: ArtId;
  meta: string;
  title: string;
  done?: boolean;
  pillHeight?: number;
  status?: Status[];
  href?: string;
};

export function artFor(kind: string, title: string): ArtId {
  const t = title.toLowerCase();
  if (/dent|tooth|teeth/.test(t)) return 'tooth';
  if (/hearing|ear\b|audiolog/.test(t)) return 'ear';
  if (/lens|eye|optic|vision|sight/.test(t)) return 'lens';
  if (kind === 'delivery' || /deliver/.test(t)) return 'bag';
  if (kind === 'refill' || /tablet|medicine|refill|pharm/.test(t)) return 'pills';
  if (kind === 'renewal' || /letter|form|card/.test(t)) return 'letter';
  return 'clinic';
}

const minutes = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };

export function fromCalendar(item: CalendarItem, personName: string): TimelineItem {
  const length = item.time && item.endTime ? minutes(item.endTime) - minutes(item.time) : 0;
  const status: Status[] = [];
  if (item.fromDocument) status.push({ kind: 'done', text: 'From a document' });
  if (item.repeats) status.push({ kind: 'text', text: 'Repeats' });
  return {
    id: item.id,
    time: item.time ? clock(item.time) : 'All day',
    who: item.personId,
    art: artFor(item.kind, item.title),
    meta: [personName, item.place].filter(Boolean).join(' · '),
    title: item.title,
    done: item.status === 'done',
    pillHeight: Math.min(110, Math.max(44, 44 + (length - 30))),
    status: status.length ? status : undefined,
    href: `/event/${item.eventId}`,
  };
}
