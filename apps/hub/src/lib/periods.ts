import dayjs from 'dayjs';
import { Timestamp, where, type QueryConstraint } from 'firebase/firestore';
import type { Term, WithId } from './types';

const DAY = 864e5;

/** Okuma aralığı (ms, iki uç dahil). Toplu hesap yapan ekranlar geçmiş kayıtları bununla sınırlar (ADR-0049). */
export interface Period {
  from: number;
  to: number;
}

/** Seçilen dönem; seçim yoksa bugünü kapsayan, o da yoksa en son başlayan dönem. */
export function pickTerm(terms: WithId<Term>[], id: string | null, now: number): WithId<Term> | null {
  const started = [...terms].sort((a, b) => b.startsAt.toMillis() - a.startsAt.toMillis());
  return (
    started.find((t) => t.id === id) ??
    started.find((t) => t.startsAt.toMillis() <= now && t.endsAt.toMillis() >= now) ??
    started.find((t) => t.startsAt.toMillis() <= now) ??
    started[0] ??
    null
  );
}

/**
 * Dönemin tarih aralığı. Etkin dönemin bitişi geçtiği hâlde yenisi açılmadıysa aralık bugüne uzar; yeni kayıtlar raporsuz kalmaz.
 * Hiç dönem yoksa son bir yıl kullanılır: sınırsız okumaya dönülmez.
 */
export function termPeriod(term: Term | null, isActive: boolean, now: number): Period {
  if (!term) return { from: now - 365 * DAY, to: now };
  const to = term.endsAt.toMillis();
  return { from: term.startsAt.toMillis(), to: isActive ? Math.max(to, now) : to };
}

/** Verilen dönemden hemen önce başlayan dönemin başlangıcı; yoksa bir yıl öncesi. */
export function previousTermStart(terms: WithId<Term>[], from: number): number {
  const earlier = terms.map((t) => t.startsAt.toMillis()).filter((ms) => ms < from);
  return earlier.length ? Math.max(...earlier) : from - 365 * DAY;
}

export const inPeriod = (ms: number, p: Period) => ms >= p.from && ms <= p.to;
export const periodKey = (p: Period) => `${p.from}-${p.to}`;
export const dayText = (ms: number) => dayjs(ms).format('YYYY-MM-DD');

/** Zaman damgası alanı için aralık. */
export const stampIn = (field: string, p: Period): QueryConstraint[] => [
  where(field, '>=', Timestamp.fromMillis(p.from)),
  where(field, '<=', Timestamp.fromMillis(p.to)),
];

/**
 * Etkinliğin `startsAt` alanı metindir ve yerel ya da ISO (UTC) biçiminde olabilir. Sınırlar birer gün geniş tutulur;
 * kesin karşılaştırmayı çağıran `inPeriod(eventStart(e), …)` ile yapar.
 */
export const startsIn = (p: Period): QueryConstraint[] => [where('startsAt', '>=', dayText(p.from - DAY)), where('startsAt', '<', dayText(p.to + 2 * DAY))];
export const eventStart = (e: { startsAt: string | null }) => (e.startsAt ? new Date(e.startsAt).getTime() : NaN);

/** Ay seçimini döneme sığdırır. Seçim yoksa içinde bulunulan ay, dönem dışındaysa dönemin en yakın ayı (YYYY-MM-01). */
export function monthInPeriod(month: string | null, p: Period, now: number): string {
  const ms = Math.min(Math.max(month ? dayjs(month).endOf('month').valueOf() : now, p.from), p.to);
  return dayjs(ms).startOf('month').format('YYYY-MM-DD');
}
