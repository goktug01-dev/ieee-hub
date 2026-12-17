import dayjs from 'dayjs';
import { orderBy, where, type QueryConstraint } from 'firebase/firestore';
import type { EventStatus, HubEvent } from './opsTypes';
import type { WithId } from './types';

export type EventListView = 'upcoming' | 'past' | 'all';

const DAY = 864e5;

/** "Yaklaşan ve süreçteki" görünümünde yer alabilen durumlar. */
export const OPEN_EVENT_STATUSES: EventStatus[] = ['proposed', 'approved', 'planning', 'registration_open', 'held', 'closing'];
/** Tarihinden bağımsız olarak "Geçmiş" görünümünde yer alan durumlar. */
export const DONE_EVENT_STATUSES: EventStatus[] = ['held', 'closing', 'reported', 'archived'];

/** Bir etkinliğin görünüme girip girmediğine dair kesin kural; sunucu sorguları yalnız aday kayıtları getirir. */
export function eventInView(e: Pick<HubEvent, 'status' | 'startsAt'>, view: EventListView, now: number): boolean {
  const t = e.startsAt ? new Date(e.startsAt).getTime() : Infinity;
  if (view === 'upcoming') return OPEN_EVENT_STATUSES.includes(e.status) && (t >= now - DAY || e.status === 'proposed');
  if (view === 'past') return DONE_EVENT_STATUSES.includes(e.status) || (t < now - DAY && e.status !== 'proposed');
  return true;
}

/**
 * `startsAt` metindir ve hem "2026-10-15 14:00:00" hem ISO biçiminde olabilir. Sınırlar bu yüzden gün
 * hassasiyetinde ve biraz geniş tutulur; kesin eleme `eventInView` ile yapılır.
 */
const dayText = (ms: number) => dayjs(ms).format('YYYY-MM-DD');

/** Sayfalanan ana liste: tarihi olan etkinlikler, başlangıç tarihine göre. */
export function datedEventConstraints(view: EventListView, unitId: string | null, now: number): QueryConstraint[] {
  const unit = unitId ? [where('unitId', '==', unitId)] : [];
  if (view === 'upcoming') {
    return [...unit, where('status', 'in', OPEN_EVENT_STATUSES), where('startsAt', '>=', dayText(now - 2 * DAY)), orderBy('startsAt', 'asc')];
  }
  if (view === 'past') return [...unit, where('startsAt', '<', dayText(now)), orderBy('startsAt', 'desc')];
  return [...unit, orderBy('startsAt', 'desc')];
}

/** "Geçmiş" için: tarihi henüz geçmemiş olsa da gerçekleşti/kapandı işaretlenen etkinlikler. */
export const doneAheadConstraints = (now: number): QueryConstraint[] => [
  where('status', 'in', DONE_EVENT_STATUSES),
  where('startsAt', '>=', dayText(now)),
];

/** Ayrı sorgulardan gelen kayıtları tekilleştirir, görünüm kuralını uygular ve sıralar. */
export function mergeEventLists(lists: WithId<HubEvent>[][], view: EventListView, unitId: string | null, now: number): WithId<HubEvent>[] {
  const byId = new Map(lists.flat().map((e) => [e.id, e]));
  const rows = [...byId.values()].filter((e) => (!unitId || e.unitId === unitId) && eventInView(e, view, now));
  if (view === 'all') return rows.sort((a, b) => (b.startsAt ?? '').localeCompare(a.startsAt ?? ''));
  return rows.sort((a, b) => (a.startsAt ?? '9999').localeCompare(b.startsAt ?? '9999') * (view === 'past' ? -1 : 1));
}

/** Takvim ızgarasındaki 42 günün etkinlikleri (saat dilimi farkı için iki uçta birer gün pay). */
export const calendarConstraints = (gridStart: dayjs.Dayjs): QueryConstraint[] => [
  where('startsAt', '>=', gridStart.subtract(1, 'day').format('YYYY-MM-DD')),
  where('startsAt', '<', gridStart.add(43, 'day').format('YYYY-MM-DD')),
  orderBy('startsAt', 'asc'),
];
