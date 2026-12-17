import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  getCountFromServer,
  limit,
  onSnapshot,
  query,
  type DocumentData,
  type Query,
  type QueryCompositeFilterConstraint,
  type QueryConstraint,
} from 'firebase/firestore';
import { db } from '../firebase';
import type { WithId } from './types';

/** Sorgu kısıtı; `or()` / `and()` birleşik süzgeci de olabilir (o durumda düz `where` ile karıştırılmaz). */
export type ListConstraint = QueryConstraint | QueryCompositeFilterConstraint;

// SDK tipi birleşik süzgeci ayrı bir imzada ister; çalışma anında ikisi aynı listede verilebilir.
const buildQuery = (path: string, constraints: ListConstraint[]) => query(collection(db, path), ...(constraints as QueryConstraint[]));

interface State<T> {
  data: T;
  loading: boolean;
  error: Error | null;
}

/** Tek bir dokümanı canlı dinler. path null ise dinlemez. */
export function useDoc<T>(path: string | null): State<WithId<T> | null> {
  const [state, setState] = useState<State<WithId<T> | null>>({ data: null, loading: !!path, error: null });

  useEffect(() => {
    if (!path) {
      setState({ data: null, loading: false, error: null });
      return;
    }
    setState((s) => ({ ...s, loading: true }));
    return onSnapshot(
      doc(db, path),
      (snap) =>
        setState({
          data: snap.exists() ? ({ id: snap.id, ...(snap.data() as T) } as WithId<T>) : null,
          loading: false,
          error: null,
        }),
      (error) => setState({ data: null, loading: false, error }),
    );
  }, [path]);

  return state;
}

/**
 * Bir koleksiyonu (isteğe bağlı kısıtlarla) canlı dinler.
 * `key` kısıtlar değiştiğinde yeniden abone olmak için kullanılır.
 */
export function useCollection<T>(
  path: string | null,
  constraints: ListConstraint[] = [],
  key = '',
): State<WithId<T>[]> {
  const [state, setState] = useState<State<WithId<T>[]>>({ data: [], loading: !!path, error: null });

  const q = useMemo<Query<DocumentData> | null>(
    () => (path ? buildQuery(path, constraints) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [path, key],
  );

  useEffect(() => {
    if (!q) {
      setState({ data: [], loading: false, error: null });
      return;
    }
    setState((s) => ({ ...s, loading: true }));
    return onSnapshot(
      q,
      (snap) =>
        setState({
          data: snap.docs.map((d) => ({ id: d.id, ...(d.data() as T) }) as WithId<T>),
          loading: false,
          error: null,
        }),
      (error) => {
        console.error(path, error);
        setState({ data: [], loading: false, error });
      },
    );
  }, [q, path]);

  return state;
}

/** Kayıtları indirmeden sunucuda sayar (1.000 kayıt başına 1 okuma). Canlı değildir. */
export async function countDocs(path: string, constraints: ListConstraint[] = []): Promise<number> {
  return (await getCountFromServer(buildQuery(path, constraints))).data().count;
}

/** `countDocs` sonucunu tutar; `key` değişince yeniden sayar. Sayı yardımcı bilgidir: alınamazsa undefined kalır. */
export function useCount(path: string, constraints: ListConstraint[], key: string): number | undefined {
  const [count, setCount] = useState<number>();
  useEffect(() => {
    let live = true;
    countDocs(path, constraints).then(
      (n) => live && setCount(n),
      (e) => console.warn('Kayıt sayısı alınamadı', path, e),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, key]);
  return count;
}

/**
 * Birden çok sayımı birlikte tutar; hepsi gelmeden `data` null kalır. Rapor gibi sayının kendisinin sonuç olduğu yerler içindir:
 * hata gizlenmez, eksik sayım sıfır sanılmaz. Tanımı null olan sayım (yetki yok) 0 döner. Canlı değildir; `key` değişince yenilenir.
 */
export function useCounts<K extends string>(specs: Record<K, { path: string; constraints: ListConstraint[] } | null>, key: string): State<Record<K, number> | null> {
  const [state, setState] = useState<{ key: string; data: Record<K, number> | null; error: Error | null } | null>(null);
  useEffect(() => {
    let live = true;
    const names = Object.keys(specs) as K[];
    Promise.all(
      names.map((name) => {
        const spec = specs[name];
        return spec ? countDocs(spec.path, spec.constraints) : 0;
      }),
    ).then(
      (counts) => live && setState({ key, data: Object.fromEntries(names.map((name, i) => [name, counts[i]])) as Record<K, number>, error: null }),
      (error: Error) => {
        console.error('Kayıt sayısı alınamadı', key, error);
        if (live) setState({ key, data: null, error });
      },
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const current = state?.key === key ? state : null;
  return { data: current?.data ?? null, error: current?.error ?? null, loading: !current };
}

/** Sayfalı listelerde bir "sayfa"nın varsayılan kayıt sayısı. */
export const DEFAULT_PAGE_SIZE = 25;

/**
 * Sayfalı canlı liste sorgusu: görünen pencere (sayfa × boyut) + 1 kayıt.
 * Fazladan okunan tek kayıt yalnızca "devamı var mı?" sorusunu yanıtlar.
 * Kısıtlar sıralamayı (`orderBy`) belirlemelidir; `limit` bu fonksiyon tarafından eklenir.
 */
export function pagedQuery(
  path: string,
  constraints: ListConstraint[],
  pages: number,
  pageSize: number = DEFAULT_PAGE_SIZE,
): Query<DocumentData> {
  if (constraints.some((c) => c.type === 'limit' || c.type === 'limitToLast')) {
    throw new Error('pagedQuery: limit kısıtı verilmez; pencereyi sayfa sayısı belirler.');
  }
  return buildQuery(path, [...constraints, limit(windowSize(pages, pageSize) + 1)]);
}

/** Sorgudan dönen kayıtları görünen pencereye kırpar ve devamı olup olmadığını söyler. */
export function pageWindow<T>(docs: T[], pages: number, pageSize: number = DEFAULT_PAGE_SIZE): { items: T[]; hasMore: boolean } {
  const size = windowSize(pages, pageSize);
  return { items: docs.slice(0, size), hasMore: docs.length > size };
}

function windowSize(pages: number, pageSize: number): number {
  return Math.max(1, Math.floor(pages)) * Math.max(1, Math.floor(pageSize));
}

/** Sayfalamanın gizlememesi gereken kayıtları (`pinned`), henüz yüklenmemişlerse listenin başına ekler. */
export function withPinned<T extends { id: string }>(items: T[], pinned: T[]): T[] {
  const loaded = new Set(items.map((x) => x.id));
  return [...pinned.filter((x) => !loaded.has(x.id)), ...items];
}

export interface PagedState<T> extends State<WithId<T>[]> {
  /** Sunucuda gösterilenden fazla kayıt var. */
  hasMore: boolean;
  /** Bir sonraki sayfa yükleniyor; o sırada önceki kayıtlar gösterilmeye devam eder. */
  loadingMore: boolean;
  /** Pencereyi bir sayfa büyütür. Devamı yoksa veya yükleme sürüyorsa bir şey yapmaz. */
  loadMore: () => void;
}

/**
 * `useCollection`'ın sayfalı karşılığı: ilk `pageSize` kaydı canlı dinler,
 * `loadMore` pencereyi bir sayfa büyütür ve tüm pencere canlı kalır.
 *
 * Neden pencere büyütülüyor: eski sayfaları tek seferlik okumak, listenin başına
 * kayıt eklenince sayfa sınırındaki kaydı kaybettirir. Bedeli, her `loadMore`
 * çağrısında pencerenin tamamının yeniden okunmasıdır (25 + 50 + 75 ...).
 * Yol (path) veya `key` değişince pencere ilk sayfaya döner.
 * Büyütülen pencere sunucu yanıtıyla gösterilir; çevrim dışıyken `loadingMore` sürer
 * ve önceki kayıtlar görünür kalır.
 */
export function usePagedCollection<T>(
  path: string | null,
  constraints: ListConstraint[] = [],
  key = '',
  pageSize: number = DEFAULT_PAGE_SIZE,
): PagedState<T> {
  const scope = `${path ?? ''}|${key}|${pageSize}`;
  const [paging, setPaging] = useState({ scope, pages: 1 });
  const pages = paging.scope === scope ? paging.pages : 1;
  const [snapshot, setSnapshot] = useState<{
    scope: string;
    pages: number;
    items: WithId<T>[];
    hasMore: boolean;
    error: Error | null;
  } | null>(null);

  const q = useMemo<Query<DocumentData> | null>(
    () => (path ? pagedQuery(path, constraints, pages, pageSize) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [path, key, pages, pageSize],
  );

  useEffect(() => {
    if (!q) {
      setSnapshot(null);
      return;
    }
    return onSnapshot(
      q,
      // Önbellekten sunucuya geçiş yalnız meta veriyi değiştirebilir; o olayı da almak gerekir.
      { includeMetadataChanges: true },
      (snap) => {
        // Büyütülen pencerede önbellek, yalnız önceden okunmuş kayıtları içeren eksik bir ara sonuç verir.
        // Onu göstermek "devamı yok" sanılmasına yol açar; önceki pencere görünürken sunucu yanıtı beklenir.
        if (pages > 1 && snap.metadata.fromCache) return;
        const visible = pageWindow(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as T) }) as WithId<T>),
          pages,
          pageSize,
        );
        setSnapshot({ scope, pages, items: visible.items, hasMore: visible.hasMore, error: null });
      },
      (error) => {
        console.error(path, error);
        setSnapshot({ scope, pages, items: [], hasMore: false, error });
      },
    );
  }, [q, scope, pages, pageSize, path]);

  const current = snapshot && snapshot.scope === scope ? snapshot : null;
  const loadingMore = !!current && current.pages < pages;
  const hasMore = !!current && current.hasMore && !loadingMore;

  const loadMore = useCallback(() => {
    if (!hasMore) return;
    setPaging((p) => ({ scope, pages: (p.scope === scope ? p.pages : 1) + 1 }));
  }, [hasMore, scope]);

  return {
    data: current?.items ?? [],
    loading: !!path && !current,
    error: current?.error ?? null,
    hasMore,
    loadingMore,
    loadMore,
  };
}
