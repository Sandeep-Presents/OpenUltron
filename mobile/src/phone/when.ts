/** Times as people type them: "6:30 pm", "tomorrow 9 am", "in 20 minutes", "25 Dec 18:00". */
import { nextClock } from './commands.ts';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAY = 24 * 3600_000;
const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
const shift = (d: Date, days: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);

export function parseWhen(typed: string, now = new Date()): Date | null {
  const t = typed.trim().toLowerCase().replace(/,/g, ' ').replace(/\bat\b/g, ' ').replace(/\s+/g, ' ');
  const span = t.match(/^in (\d{1,4}) ?(m|h|d)[a-z]*$/);
  if (span) return new Date(now.getTime() + Number(span[1]) * { m: 60_000, h: 3600_000, d: DAY }[span[2] as 'm' | 'h' | 'd']);

  const m = t.match(/^(?:(today|tomorrow)|(\d{1,2}) ([a-z]{3})[a-z]*(?: (\d{4}))?) (.+)$/);
  if (!m) return nextClock(t, now);
  let day: Date;
  if (m[1]) day = shift(now, m[1] === 'tomorrow' ? 1 : 0);
  else {
    const month = MONTHS.indexOf(m[3]);
    if (month < 0) return null;
    const on = (year: number) => new Date(year, month, Number(m[2]));
    day = on(Number(m[4] ?? now.getFullYear()));
    if (day.getDate() !== Number(m[2])) return null; // 31 Feb
    if (!m[4] && day < shift(now, 0)) day = on(now.getFullYear() + 1);
  }
  // Read the clock from just before that day, so "9" means its morning.
  const at = nextClock(m[5], new Date(day.getTime() - 1), true);
  return at && same(at, day) && at > now ? at : null;
}

/** The same form back, so a saved time can be edited and read again. */
export function sayWhen(d: Date, now = new Date()): string {
  const clock = `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'am' : 'pm'}`;
  if (same(d, now)) return `today ${clock}`;
  if (same(d, shift(now, 1))) return `tomorrow ${clock}`;
  const month = MONTHS[d.getMonth()];
  const year = d.getFullYear() === now.getFullYear() ? '' : ` ${d.getFullYear()}`;
  return `${d.getDate()} ${month[0].toUpperCase()}${month.slice(1)}${year} ${clock}`;
}
