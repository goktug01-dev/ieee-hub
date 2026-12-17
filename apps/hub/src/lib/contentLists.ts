import dayjs, { type Dayjs } from 'dayjs';
import { or, orderBy, where, type QueryConstraint } from 'firebase/firestore';
import { unitsWithPermission } from './access';
import type { ListConstraint } from './hooks';
import type { ContentRequest, ContentStatus } from './opsTypes';
import type { Access, WithId } from './types';

/** Üretim panosunda iş bekleyen sütunlar. Tamamı okunur: sayfalama bekleyen işi gizlememelidir. */
export const OPEN_CONTENT_STATUSES: ContentStatus[] = ['requested', 'accepted', 'in_production', 'awaiting_approval', 'scheduled'];

export const openContentConstraints = (): QueryConstraint[] => [where('status', 'in', OPEN_CONTENT_STATUSES), orderBy('createdAt', 'desc')];
export const contentByStatusConstraints = (status: ContentStatus): QueryConstraint[] => [where('status', '==', status), orderBy('createdAt', 'desc')];

/** Firestore tek sorguda en çok 30 "veya" kolu kabul eder; biri `requestedBy` içindir. */
const MAX_UNITS = 29;

/**
 * Kişinin taleplerini yönetebildiği birimler; null = tüm birimler (kısıt yok).
 * Sorgu sınırını aşan sayıda birimi yöneten kişiye de hepsi gösterilir; talepler zaten her aktif üyeye açıktır.
 */
export function managedContentUnits(access: Access | null): string[] | null {
  if (access?.superAdmin) return null;
  const units = unitsWithPermission(access, 'unit.manage').sort();
  return units.length > MAX_UNITS ? null : units;
}

/** "Taleplerim ve birimim": kişinin açtığı veya yönettiği birimin talepleri, en yeni önce. */
export function myContentConstraints(uid: string, units: string[] | null): ListConstraint[] {
  const newest = orderBy('createdAt', 'desc');
  if (units === null) return [newest];
  if (!units.length) return [where('requestedBy', '==', uid), newest];
  return [or(where('requestedBy', '==', uid), where('requestingUnitId', 'in', units)), newest];
}

/** Sayfalı listenin başına, henüz yüklenmemiş olsa da kişinin birim onayını bekleyen talepleri ekler. */
export function withAwaiting(paged: WithId<ContentRequest>[], awaiting: WithId<ContentRequest>[], units: string[] | null): WithId<ContentRequest>[] {
  const loaded = new Set(paged.map((r) => r.id));
  return [...awaiting.filter((r) => !loaded.has(r.id) && (units === null || units.includes(r.requestingUnitId))), ...paged];
}

/** Takvim ızgarasındaki 42 gün için `field` tarihine göre aday kayıtlar (iki uçta birer gün pay). */
export const contentCalendarConstraints = (field: 'scheduledDate' | 'desiredPublishDate', gridStart: Dayjs): QueryConstraint[] => [
  where(field, '>=', gridStart.subtract(1, 'day').format('YYYY-MM-DD')),
  where(field, '<', gridStart.add(43, 'day').format('YYYY-MM-DD')),
];

/** İki tarih sorgusunu birleştirir ve kesin kuralı uygular: planlanmış talep, istenen tarihinde ayrıca görünmez. */
export function calendarItems(lists: WithId<ContentRequest>[][], gridStart: Dayjs): { r: WithId<ContentRequest>; date: string }[] {
  const end = gridStart.add(42, 'day');
  return [...new Map(lists.flat().map((r) => [r.id, r])).values()].flatMap((r) => {
    const date = r.scheduledDate ?? r.desiredPublishDate;
    if (!date || r.status === 'rejected' || r.status === 'cancelled') return [];
    const d = dayjs(date);
    return !d.isBefore(gridStart, 'day') && d.isBefore(end, 'day') ? [{ r, date }] : [];
  });
}
