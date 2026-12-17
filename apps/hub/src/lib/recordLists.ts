import { orderBy, where, type QueryConstraint, type Timestamp } from 'firebase/firestore';
import { withPinned } from './hooks';
import type { EventRestriction, Handover, ReportSnapshot, SecretaryLedgerEntry } from './opsTypes';
import type { Election, ElectionStatus, WithId } from './types';

/** Kayıtları en yeniden eskiye sıralar. Yeni yazılan kaydın sunucu zamanı kısa süre boş olabilir; o kayıt en yenidir. */
const newestFirst = <T>(rows: T[], time: (row: T) => Timestamp | null | undefined): T[] => {
  const at = (row: T) => time(row)?.toMillis() ?? Number.MAX_SAFE_INTEGER;
  return [...rows].sort((a, b) => at(b) - at(a));
};

// ---------- Seçimler ----------

/** İşlem bekleyen seçimler. "Sonuçlandı" da beklemededir: kazananlar henüz görevlere işlenmemiştir. */
export const OPEN_ELECTION_STATUSES: ElectionStatus[] = ['draft', 'nominations', 'voting', 'completed'];

/** Sıralama istemcide yapılır; böylece birleşik indeks gerekmez. */
export const openElectionConstraints = (): QueryConstraint[] => [where('status', 'in', OPEN_ELECTION_STATUSES)];

/** Sayfalı listenin başına, henüz yüklenmemiş olsa da işlem bekleyen seçimleri (en yeni önce) ekler. */
export const electionRows = (paged: WithId<Election>[], open: WithId<Election>[]) => withPinned(paged, newestFirst(open, (e) => e.createdAt));

// ---------- Sekreterlik defteri ----------

export const ledgerConstraints = (kind: string | null, unitId: string | null): QueryConstraint[] => [
  ...(kind ? [where('kind', '==', kind)] : []),
  ...(unitId ? [where('unitId', '==', unitId)] : []),
  orderBy('date', 'desc'),
];

/** `needle` küçük harfe çevrilmiş aranan metindir. */
export const ledgerMatches = (entry: Pick<SecretaryLedgerEntry, 'title' | 'referenceNo' | 'summary'>, needle: string) =>
  !needle || `${entry.title} ${entry.referenceNo} ${entry.summary}`.toLocaleLowerCase('tr').includes(needle);

// ---------- Devir paketleri ve rapor arşivi ----------

/** Teslim edilmiş, yöneticinin incelemesini bekleyen paketler. */
export const submittedHandoverConstraints = (): QueryConstraint[] => [where('status', '==', 'submitted')];
export const handoverRows = (paged: WithId<Handover>[], submitted: WithId<Handover>[]) => withPinned(paged, newestFirst(submitted, (h) => h.updatedAt));

/** Onay bekleyen taslak raporlar. */
export const draftReportConstraints = (): QueryConstraint[] => [where('status', '==', 'draft')];
export const reportRows = (paged: WithId<ReportSnapshot>[], drafts: WithId<ReportSnapshot>[]) => withPinned(paged, newestFirst(drafts, (r) => r.generatedAt));

// ---------- Etkinlik kısıtlamaları ----------

export type RestrictionView = 'active' | 'blocked' | 'watch' | 'history' | 'all';

/** Kaldırılmamış ve süresi dolmamış kısıtlama. `today` YYYY-MM-DD biçimindedir; bitiş günü dahildir. */
export const restrictionIsActive = (item: Pick<EventRestriction, 'active' | 'endsOn'>, today: string) => item.active && (!item.endsOn || item.endsOn >= today);

/**
 * Görünümün sorguları. `main` sayfalanır: süresiz etkin kayıtlar ya da kaldırılmış kayıtlar.
 * `extra` tarihe bağlı küçük kümedir ve tamamı okunur: etkin görünümlerde süresi dolmamış, geçmişte süresi dolmuş süreli kayıtlar.
 * Böylece bir kaydın etkin olup olmadığı ilk sayfaya sığmasına bağlı kalmaz.
 */
export function restrictionQueries(view: RestrictionView, today: string): { main: QueryConstraint[]; extra: QueryConstraint[] | null } {
  const newest = orderBy('createdAt', 'desc');
  if (view === 'all') return { main: [newest], extra: null };
  if (view === 'history') return { main: [where('active', '==', false), newest], extra: [where('active', '==', true), where('endsOn', '<', today)] };
  const level = view === 'active' ? [] : [where('level', '==', view)];
  return { main: [where('active', '==', true), ...level, where('endsOn', '==', null), newest], extra: [where('active', '==', true), where('endsOn', '>=', today)] };
}

/** İki sorguyu birleştirir, görünümün kesin kuralını uygular ve en yeniden eskiye sıralar. */
export function restrictionRows(main: WithId<EventRestriction>[], extra: WithId<EventRestriction>[], view: RestrictionView, today: string): WithId<EventRestriction>[] {
  const inView = (item: EventRestriction) => {
    if (view === 'all') return true;
    const active = restrictionIsActive(item, today);
    return view === 'history' ? !active : active && (view === 'active' || item.level === view);
  };
  return newestFirst(withPinned(main, extra).filter(inView), (item) => item.createdAt);
}

/** `needle` küçük harfe çevrilmiş aranan metindir. */
export const restrictionMatches = (item: Pick<EventRestriction, 'personName' | 'email' | 'reason'>, needle: string) =>
  !needle || `${item.personName} ${item.email} ${item.reason}`.toLocaleLowerCase('tr-TR').includes(needle);
