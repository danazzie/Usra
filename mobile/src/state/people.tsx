import { useQuery } from '@tanstack/react-query';
import { createContext, use, useMemo, useState, type ReactNode } from 'react';

import { api } from '@/api/client';
import type { CalendarItem, Me, Person } from '@/api/types';
import { portraits } from '@/components/art';
import { personColors } from '@/theme/colors';

type Slot = keyof typeof personColors;
export type Look = { fill: string; dot: string; /** null: show the person's initial. */ portrait: number | null };

type People = {
  me: Me;
  list: Person[];
  self: Person | undefined;
  get: (id: string) => Person | undefined;
  name: (id: string) => string;
  look: (id: string) => Look;
  /** True when both ids (or old demo keys) are the same person. */
  same: (a: string, b: string) => boolean;
  timezone: string;
};
const PeopleContext = createContext<People | null>(null);

/**
 * Each person keeps one colour and portrait everywhere: you first, then
 * children, then the adults who share with you. There are three portraits; anyone
 * after that gets their initial, so two people never share a face.
 * The old demo keys ('sara', 'omar', 'mama') still resolve to the seeded family
 * while screens move over to real data.
 */
export function PeopleProvider({ me, children }: { me: Me; children: ReactNode }) {
  const value = useMemo<People>(() => {
    const list = me.people;
    const self = list.find((p) => p.relation === 'self');
    const slots = new Map<string, Slot>();
    const adultSlots: Slot[] = ['mama', 'other'];
    const childSlots: Slot[] = ['omar', 'other'];
    let adults = 0, children = 0;
    for (const p of list) {
      slots.set(p.id, p.relation === 'self' ? 'sara' : p.isMinor ? childSlots[Math.min(children++, 1)] : adultSlots[Math.min(adults++, 1)]);
    }
    const demo: Record<string, string | undefined> = {
      sara: self?.id,
      omar: list.find((p) => p.relation === 'managed' && p.isMinor)?.id,
      mama: list.find((p) => p.relation === 'shared')?.id,
    };
    const resolve = (id: string) => demo[id] ?? id;
    const get = (id: string) => list.find((p) => p.id === resolve(id));
    return {
      me, list, self, get,
      name: (id) => get(id)?.name ?? 'Someone',
      look: (id) => {
        const slot = slots.get(resolve(id)) ?? 'other';
        return { ...personColors[slot], portrait: slot === 'other' ? null : portraits[slot] };
      },
      same: (a, b) => resolve(a) === resolve(b),
      timezone: me.household?.timezone ?? 'Asia/Qatar',
    };
  }, [me]);
  return <PeopleContext value={value}>{children}</PeopleContext>;
}

export function usePeople() {
  const p = use(PeopleContext);
  if (!p) throw new Error('usePeople must be used inside PeopleProvider');
  return p;
}

// ---------- dates in the household's time zone ------------------------------
export const isoDay = (d: Date, timeZone: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
export const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** Weeks start on Sunday, as in Qatar. */
export const weekStart = (day: string) => addDays(day, -new Date(`${day}T12:00:00Z`).getUTCDay());
export const dayParts = (day: string) => {
  const d = new Date(`${day}T12:00:00Z`);
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o }).format(d);
  return { short: f({ weekday: 'short' }), long: f({ weekday: 'long' }), date: d.getUTCDate(), month: f({ month: 'long' }), monthShort: f({ month: 'short' }) };
};
/** "2026-12-28" -> "Mon 28 Dec", or "Today" / "Tomorrow". */
export const dayLabel = (day: string, today: string) => {
  if (day === today) return 'Today';
  if (day === addDays(today, 1)) return 'Tomorrow';
  const p = dayParts(day);
  return `${p.short} ${p.date} ${p.monthShort}`;
};
/** "10:00" -> "10:00 am" */
export const clock = (time: string) => {
  const [h, m] = time.split(':').map(Number);
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m).padStart(2, '0')}\u00a0${h < 12 ? 'am' : 'pm'}`;
};

export function useToday() {
  const { timezone } = usePeople();
  return isoDay(new Date(), timezone);
}

export const useCalendar = (from: string, to: string) =>
  useQuery({ queryKey: ['week', from, to], queryFn: () => api<{ items: CalendarItem[] }>(`/week?from=${from}&to=${to}`).then((r) => r.items) });

// ---------- which day and person the Week screen shows ----------------------
type WeekView = { day: string | null; setDay: (d: string) => void; filter: string; setFilter: (f: string) => void };
const WeekViewContext = createContext<WeekView | null>(null);
export function WeekViewProvider({ children }: { children: ReactNode }) {
  const [day, setDay] = useState<string | null>(null);
  const [filter, setFilter] = useState('all');
  return <WeekViewContext value={{ day, setDay, filter, setFilter }}>{children}</WeekViewContext>;
}
export function useWeekView() {
  const v = use(WeekViewContext);
  if (!v) throw new Error('useWeekView must be used inside WeekViewProvider');
  return v;
}
