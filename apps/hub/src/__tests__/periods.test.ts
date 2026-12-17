import { Timestamp } from 'firebase/firestore';
import { describe, expect, it } from 'vitest';
import { eventStart, inPeriod, monthInPeriod, pickTerm, previousTermStart, termPeriod } from '../lib/periods';
import type { Term, WithId } from '../lib/types';

const ms = (day: string) => new Date(`${day}T00:00:00`).getTime();
const term = (id: string, start: string, end: string): WithId<Term> => ({ id, name: id, status: 'active', startsAt: Timestamp.fromMillis(ms(start)), endsAt: Timestamp.fromMillis(ms(end)) }) as WithId<Term>;
const old = term('old', '2024-09-01', '2025-08-31');
const cur = term('cur', '2025-09-01', '2026-08-31');

describe('Dönem aralıkları', () => {
  it('Seçim yoksa bugünü kapsayan dönem, o da yoksa en son başlayan dönem alınır', () => {
    expect(pickTerm([old, cur], 'old', ms('2026-01-01'))?.id).toBe('old');
    expect(pickTerm([old, cur], null, ms('2025-01-01'))?.id).toBe('old');
    expect(pickTerm([old, cur], 'silinmiş', ms('2027-01-01'))?.id).toBe('cur');
    expect(pickTerm([], null, ms('2027-01-01'))).toBeNull();
  });

  it('Etkin dönem bitmiş ve yenisi açılmamışsa aralık bugüne uzar; geçmiş dönem uzamaz', () => {
    const now = ms('2026-10-10');
    expect(termPeriod(cur, true, now).to).toBe(now);
    expect(termPeriod(old, false, now).to).toBe(ms('2025-08-31'));
    expect(termPeriod(null, false, now)).toEqual({ from: now - 365 * 864e5, to: now });
  });

  it('Devir kontrolleri bir önceki dönemin başından başlar', () => {
    expect(previousTermStart([cur, old], ms('2025-09-01'))).toBe(ms('2024-09-01'));
    expect(previousTermStart([old], ms('2024-09-01'))).toBe(ms('2024-09-01') - 365 * 864e5);
  });

  it('Ay seçimi dönemin dışına çıkamaz', () => {
    const period = { from: ms('2025-09-15'), to: ms('2026-08-31') };
    expect(monthInPeriod(null, period, ms('2026-03-10'))).toBe('2026-03-01');
    expect(monthInPeriod(null, period, ms('2027-03-10'))).toBe('2026-08-01');
    expect(monthInPeriod('2025-09-01', period, ms('2026-03-10'))).toBe('2025-09-01');
    expect(monthInPeriod('2020-01-01', period, ms('2026-03-10'))).toBe('2025-09-01');
  });

  it('Etkinlik başlangıcı iki metin biçiminde de okunur; tarihsiz etkinlik aralığa girmez', () => {
    const period = { from: ms('2025-09-01'), to: ms('2025-09-30') };
    expect(inPeriod(eventStart({ startsAt: '2025-09-10 14:00:00' }), period)).toBe(true);
    expect(inPeriod(eventStart({ startsAt: '2025-09-10T14:00:00.000Z' }), period)).toBe(true);
    expect(inPeriod(eventStart({ startsAt: null }), period)).toBe(false);
  });
});
