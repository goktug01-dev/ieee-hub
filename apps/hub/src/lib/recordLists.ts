import { orderBy, where, type QueryConstraint } from 'firebase/firestore';
import { withPinned } from './hooks';
import type { SecretaryLedgerEntry } from './opsTypes';
import type { Election, ElectionStatus, WithId } from './types';

// ---------- Seçimler ----------

/** İşlem bekleyen seçimler. "Sonuçlandı" da beklemededir: kazananlar henüz görevlere işlenmemiştir. */
export const OPEN_ELECTION_STATUSES: ElectionStatus[] = ['draft', 'nominations', 'voting', 'completed'];

/** Sıralama istemcide yapılır; böylece birleşik indeks gerekmez. */
export const openElectionConstraints = (): QueryConstraint[] => [where('status', 'in', OPEN_ELECTION_STATUSES)];

/** Sayfalı listenin başına, henüz yüklenmemiş olsa da işlem bekleyen seçimleri (en yeni önce) ekler. */
export function electionRows(paged: WithId<Election>[], open: WithId<Election>[]): WithId<Election>[] {
  // Yeni yazılan kaydın sunucu zamanı kısa süre boş olabilir; o kayıt en yenidir.
  const at = (e: WithId<Election>) => e.createdAt?.toMillis() ?? Number.MAX_SAFE_INTEGER;
  return withPinned(paged, [...open].sort((a, b) => at(b) - at(a)));
}

// ---------- Sekreterlik defteri ----------

export const ledgerConstraints = (kind: string | null, unitId: string | null): QueryConstraint[] => [
  ...(kind ? [where('kind', '==', kind)] : []),
  ...(unitId ? [where('unitId', '==', unitId)] : []),
  orderBy('date', 'desc'),
];

/** `needle` küçük harfe çevrilmiş aranan metindir. */
export const ledgerMatches = (entry: Pick<SecretaryLedgerEntry, 'title' | 'referenceNo' | 'summary'>, needle: string) =>
  !needle || `${entry.title} ${entry.referenceNo} ${entry.summary}`.toLocaleLowerCase('tr').includes(needle);
