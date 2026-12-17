import { Alert, Badge, Button, Card, Group, Stack, Text } from '@mantine/core';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { db } from '../firebase';
import { fmtDate } from '../lib/format';
import { useCollection, useCounts } from '../lib/hooks';
import {
  ANNUAL_CASE_KINDS,
  annualCaseConstraints,
  custodianUids,
  filedCaseConstraints,
  obligationScope,
  obligationSources,
  type ObligationRows,
} from '../lib/obligationQueries';
import { useOrg } from '../lib/org';
import { statutoryCasesLink } from '../lib/statutoryNavigation';
import { absenceAlerts, statutoryObligations } from '../lib/statutoryObligations';
import type { StatutoryCase, StatutoryPolicy } from '../lib/statutoryTypes';
import type { Assignment, WithId } from '../lib/types';
import { useActiveAssignments } from '../lib/useBoards';
import { ErrorAlert, SectionLoader } from './ui';

/** Zimmeti süren kişilerin sona ermiş görevleri. `in` süzgeci 30 değer aldığı için parça parça okunur; canlı değildir. */
function useEndedOf(uids: string[], ready: boolean) {
  const key = uids.join('|');
  const [state, setState] = useState<{ key: string; data: WithId<Assignment>[]; error: Error | null } | null>(null);
  useEffect(() => {
    if (!ready) return;
    let live = true;
    const chunks = Array.from({ length: Math.ceil(uids.length / 30) }, (_, i) => uids.slice(i * 30, i * 30 + 30));
    Promise.all(chunks.map((chunk) => getDocs(query(collection(db, 'assignments'), where('uid', 'in', chunk), where('status', '==', 'ended'))))).then(
      (snaps) => live && setState({ key, data: snaps.flatMap((s) => s.docs.map((d) => ({ id: d.id, ...(d.data() as Assignment) }))), error: null }),
      (error: Error) => live && setState({ key, data: [], error }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ready]);
  const current = state?.key === key ? state : null;
  return { data: current?.data ?? [], error: current?.error ?? null, loading: !current };
}

/** Dönem seçimi sunulmaz: takip bugünkü eksikleri gösterir ve etkin dönemi esas alır. */
export function StatutoryObligationPanel({ policy, termId }: { policy: StatutoryPolicy; termId: string | null }) {
  const { units, terms, loading: orgLoading } = useOrg();
  const [now] = useState(() => Date.now());
  const term = terms.find((t) => t.id === termId) ?? null;
  const { period, handoverFrom, queries: q } = obligationScope(term, terms, now);
  const useRows = <K extends keyof ObligationRows>(name: K) =>
    useCollection<ObligationRows[K][number]>(orgLoading ? null : (q[name]?.path ?? null), q[name]?.constraints, q[name]?.key);
  const states = {
    events: useRows('events'),
    openArchives: useRows('openArchives'),
    ended: useRows('ended'),
    meetings: useRows('meetings'),
    lastYk: useRows('lastYk'),
    projects: useRows('projects'),
    reports: useRows('reports'),
    handovers: useRows('handovers'),
    assets: useRows('assets'),
    members: useRows('members'),
    inventory: useRows('inventory'),
    openCases: useRows('openCases'),
    ratify: useRows('ratify'),
  };
  const active = useActiveAssignments();
  const lastDate = states.lastYk.data[0]?.date;
  const filed = useCollection<StatutoryCase>(
    orgLoading || states.lastYk.loading ? null : 'governanceCases',
    filedCaseConstraints(period.from, lastDate),
    `ob-filed-${period.from}-${lastDate ?? ''}`,
  );
  const custody = useEndedOf(custodianUids(states.assets.data), !states.assets.loading);
  const annual = useCounts(
    Object.fromEntries(ANNUAL_CASE_KINDS.map((kind) => [kind, term ? { path: 'governanceCases', constraints: annualCaseConstraints(kind, term) } : null])),
    `ob-annual-${term?.id}-${term?.startsAt.toMillis()}-${term?.endsAt.toMillis()}`,
  );

  const all = [...Object.values(states), active, filed, custody, annual];
  if (orgLoading || all.some((s) => s.loading)) return <SectionLoader />;
  const errors = all.map((s) => s.error).filter(Boolean);
  const rows = Object.fromEntries(Object.entries(states).map(([name, s]) => [name, s.data])) as unknown as ObligationRows;
  const items = statutoryObligations(
    obligationSources(rows, { units, active: active.data, custody: custody.data, filed: filed.data, annualCounts: annual.data ?? {}, term }),
    policy,
  );
  const attendance = absenceAlerts(
    rows.meetings.map((m) => ({
      date: m.date,
      board: m.boardId!,
      rosterUids: Object.keys(m.boardRoster || {}),
      attendeeUids: m.attendeeUids,
      excusedUids: m.excusedUids || [],
    })),
    policy.limits.boardAbsences,
    policy.limits.consecutiveAbsences,
  );

  return (
    <Stack data-testid="statutory-obligations">
      <Alert>
        Takip canlı kaynaklardan hesaplanır. Uyarı, yaptırım veya ihraç kararı değildir. Metindeki Madde 18 (üç ardışık) ve 40/42 (YK için iki)
        eşikleri birlikte gösterilir.
      </Alert>
      <Text size="sm" c="dimmed">
        {term ? `Dönem: ${term.name}. ` : 'Etkin dönem seçilmemiş; son bir yıl esas alınır. '}
        Devamsızlık ve haftalık raporlar {fmtDate(new Date(period.from))} tarihinden, sona eren görevlerin devir kontrolleri{' '}
        {fmtDate(new Date(handoverFrom))} tarihinden itibaren hesaplanır. Arşivi eksik etkinlikler, açık dosyalar ve iade edilmemiş zimmetler
        tarihe bakılmadan gösterilir.
      </Text>
      {errors.map((error, i) => (
        <ErrorAlert key={i} error={error} />
      ))}
      {errors.length > 0 && <Alert color="yellow">Bazı veri kaynaklarına erişilemiyor; bu kaynakların kontrolleri tamamlanmış sayılmaz.</Alert>}
      {attendance.map((a) => (
        <Card key={a.uid} withBorder>
          <Text fw={600}>Devamsızlık incelemesi · {a.uid}</Text>
          <Text>
            YK mazeretsiz: {a.yk} · Ardışık: {a.consecutive}
          </Text>
          <Button component={Link} to={statutoryCasesLink({ kind: 'warning', subjectUid: a.uid })} variant="light">
            Usul incelemesi / süreç aç
          </Button>
        </Card>
      ))}
      {items.map((item) => (
        <Card key={item.id} withBorder>
          <Group justify="space-between">
            <div>
              <Text fw={600}>{item.title}</Text>
              <Text size="sm">
                Md. {item.article} · {item.owner}
              </Text>
            </div>
            <Badge color={item.severity === 'overdue' ? 'red' : item.severity === 'review' ? 'yellow' : 'blue'}>
              {item.severity === 'overdue' ? 'Süre aşıldı' : item.severity === 'review' ? 'İnceleme gerekli' : new Date(item.dueAt).toLocaleDateString('tr-TR')}
            </Badge>
          </Group>
          <Text size="sm" mt="xs">
            {item.detail}
          </Text>
          <Button mt="sm" size="xs" variant="light" component={Link} to={item.link}>
            {item.link.includes('surec=') ? 'Süreç dosyalarını aç' : 'İlgili kaydı aç'}
          </Button>
        </Card>
      ))}
    </Stack>
  );
}
