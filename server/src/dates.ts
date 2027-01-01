/** Plain calendar-day arithmetic on YYYY-MM-DD strings. */
export const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "Sunday 24 January 2027" */
export const longDate = (day: string) => {
  const d = new Date(`${day}T12:00:00Z`);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};

const NAMED_DAY = new RegExp(`\\b(${WEEKDAYS.join('|')})(,? )(\\d{1,2})( (?:${MONTHS.join('|')})\\b)(?:( )(\\d{4})\\b)?`, 'g');

/** Every "Saturday 24 January 2027" in the text whose weekday is not that date's, with the right one. */
export function wrongWeekdays(text: string, today: string): { found: string; right: string }[] {
  const out: { found: string; right: string }[] = [];
  for (const m of text.matchAll(NAMED_DAY)) {
    const [found, weekday, , day, month, , year] = m;
    const of = (y: number) => {
      const d = new Date(Date.UTC(y, MONTHS.indexOf(month.trim()), Number(day), 12));
      return d.getUTCDate() === Number(day) ? { weekday: WEEKDAYS[d.getUTCDay()], away: Math.abs(d.getTime() - Date.parse(`${today}T12:00:00Z`)) } : null;
    };
    const now = Number(today.slice(0, 4));
    // With no year written, it is right if it fits last year, this year or next; otherwise the nearest one counts.
    const days = (year ? [Number(year)] : [now - 1, now, now + 1]).map(of).filter((d) => d !== null);
    if (!days.length || days.some((d) => d.weekday === weekday)) continue;
    out.push({ found, right: days.sort((a, b) => a.away - b.away)[0].weekday + found.slice(weekday.length) });
  }
  return out;
}

/** The model copies dates well but can name the wrong weekday, so the calendar has the last word. */
export const fixWeekdays = (text: string, today: string) =>
  wrongWeekdays(text, today).reduce((t, w) => t.replace(w.found, w.right), text);
