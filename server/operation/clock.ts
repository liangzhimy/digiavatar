export interface OperationClock {
  now(): Date;
}

export function createSystemClock(): OperationClock {
  return {
    now: () => new Date(),
  };
}

export interface FixedOperationClock extends OperationClock {
  set(isoOrDate: string | Date): void;
  advanceMs(ms: number): void;
  advanceMinutes(minutes: number): void;
  advanceHours(hours: number): void;
  advanceDays(days: number): void;
}

export function createFixedClock(initial: string | Date): FixedOperationClock {
  let currentMs = typeof initial === 'string' ? new Date(initial).getTime() : initial.getTime();
  if (!Number.isFinite(currentMs)) {
    throw new Error(`Invalid initial clock timestamp: ${String(initial)}`);
  }
  return {
    now: () => new Date(currentMs),
    set(isoOrDate: string | Date) {
      const next = typeof isoOrDate === 'string' ? new Date(isoOrDate).getTime() : isoOrDate.getTime();
      if (!Number.isFinite(next)) throw new Error(`Invalid clock timestamp: ${String(isoOrDate)}`);
      currentMs = next;
    },
    advanceMs(ms: number) {
      currentMs += Math.round(ms);
    },
    advanceMinutes(minutes: number) {
      currentMs += Math.round(minutes * 60_000);
    },
    advanceHours(hours: number) {
      currentMs += Math.round(hours * 3_600_000);
    },
    advanceDays(days: number) {
      currentMs += Math.round(days * 86_400_000);
    },
  };
}

export function isValidTimeZone(tz: string): boolean {
  const clean = (tz || '').trim();
  if (!clean) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: clean }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

function getDatePartsInTimeZone(date: Date, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number;
} {
  const tz = isValidTimeZone(timeZone) ? timeZone : 'Asia/Shanghai';
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  });
  const parts = fmt.formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return {
    year: Number(map.year || 1970),
    month: Number(map.month || 1),
    day: Number(map.day || 1),
    hour: Number(map.hour || 0) % 24,
    minute: Number(map.minute || 0),
    second: Number(map.second || 0),
    weekday: weekdayMap[map.weekday || 'Sun'] ?? 0,
  };
}

export function toLocalDateString(date: Date, timeZone: string): string {
  const p = getDatePartsInTimeZone(date, timeZone);
  return `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

export function toLocalMonthString(date: Date, timeZone: string): string {
  const p = getDatePartsInTimeZone(date, timeZone);
  return `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}`;
}

export function toLocalWeekday(date: Date, timeZone: string): number {
  return getDatePartsInTimeZone(date, timeZone).weekday;
}

export function localDateToWeekday(localDate: string): number {
  const m = localDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return 0;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
  return d.getUTCDay();
}

export function addLocalDays(localDate: string, deltaDays: number): string {
  const m = localDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) throw new Error(`Invalid localDate format: ${localDate}`);
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays, 12, 0, 0));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

export function diffLocalDays(fromLocalDate: string, toLocalDate: string): number {
  const parse = (s: string) => {
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) throw new Error(`Invalid localDate format: ${s}`);
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0);
  };
  return Math.round((parse(toLocalDate) - parse(fromLocalDate)) / 86_400_000);
}

/**
 * 将某个时区的本地日期与时分（HH:MM）换算为 UTC ISO 时间戳。
 * 通过两次迭代消除夏令时偏移误差。
 */
export function localDateTimeToUtcIso(localDate: string, hhmm: string, timeZone: string): string {
  const dm = localDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!dm) throw new Error(`Invalid localDate: ${localDate}`);
  const tm = (hhmm || '09:00').match(/^(\d{1,2}):(\d{2})$/);
  const targetY = Number(dm[1]);
  const targetM = Number(dm[2]);
  const targetD = Number(dm[3]);
  const targetH = tm ? Math.min(23, Math.max(0, Number(tm[1]))) : 9;
  const targetMin = tm ? Math.min(59, Math.max(0, Number(tm[2]))) : 0;

  let guessMs = Date.UTC(targetY, targetM - 1, targetD, targetH, targetMin, 0);
  for (let i = 0; i < 3; i++) {
    const parts = getDatePartsInTimeZone(new Date(guessMs), timeZone);
    const actualAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    const desiredAsUtc = Date.UTC(targetY, targetM - 1, targetD, targetH, targetMin, 0);
    const delta = desiredAsUtc - actualAsUtc;
    if (delta === 0) break;
    guessMs += delta;
  }
  return new Date(guessMs).toISOString();
}

export function createSeededRandom(seed: number): () => number {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
