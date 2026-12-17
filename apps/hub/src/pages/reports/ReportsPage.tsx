import { Alert, Badge, Button, Card, Group, Select, SimpleGrid, Stack, Table, Tabs, Text, Title } from '@mantine/core';
import { MonthPickerInput } from '@mantine/dates';
import { IconAlertTriangle, IconCheck, IconDeviceFloppy, IconDownload, IconPrinter } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { addDoc, collection, doc, getDoc, orderBy, serverTimestamp, Timestamp, updateDoc, where } from 'firebase/firestore';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../../auth/AuthContext';
import { EmptyState, ErrorAlert, LoadMore, PageHeader, SectionLoader, notifyError, notifySuccess } from '../../components/ui';
import { db } from '../../firebase';
import { hasPermission } from '../../lib/access';
import { fmtDateTime } from '../../lib/format';
import { vtoolsData, vtoolsMissingFields, vtoolsPreparationRows } from '../../lib/eventExports';
import { useCollection, useCounts, usePagedCollection, withPinned } from '../../lib/hooks';
import { downloadText, toCsv } from '../../lib/ops';
import { ACTIVE_SPONSOR_STAGES, EVENT_STATUS } from '../../lib/opsLabels';
import type { Budget, ContentRequest, EventStatus, HubEvent, ReportSnapshot, Sponsor, Task, TaskStatus, VolunteerApplication } from '../../lib/opsTypes';
import { useOrg } from '../../lib/org';
import { dayText, eventStart, inPeriod, monthInPeriod, periodKey, pickTerm, stampIn, startsIn, termPeriod, type Period } from '../../lib/periods';
import { draftReportConstraints, reportRows } from '../../lib/recordLists';
import type { Member, Petition, PetitionTemplate, TemplateVersion, Term, WithId } from '../../lib/types';
import { BRANCH } from '../../lib/types';
import { useActiveAssignments } from '../../lib/useBoards';
import { stepUnitId } from '../../lib/workflow';
import { printArea } from '../../lib/print';

const DAY = 864e5;
const tsMs = (t: { toMillis(): number } | null | undefined) => (t ? t.toMillis() : 0);

function Stat({ label, value, color }: { label: string; value: ReactNode; color?: string }) {
  return (
    <Card padding="md">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text fw={700} fz={24} c={color}>
        {value}
      </Text>
    </Card>
  );
}

function useReportAccess() {
  const { access } = useAuth();
  const can = (p: string) => hasPermission(access, p);
  return {
    tasks: can('work.manageAll') || can('reports.read'),
    petitions: can('petitions.readAll'),
    sponsors: can('sponsors.read') || can('sponsors.manage'),
    finance: can('finance.read') || can('finance.manage'),
    members: can('members.manage'),
  };
}

/** Sorguların zaman sınırı sekme açılırken sabitlenir; her çizimde yeni abonelik açılmaz. */
const useNow = () => useState(() => Date.now())[0];

const merge = (...states: { loading: boolean; error: Error | null }[]) => ({ loading: states.some((s) => s.loading), error: states.find((s) => s.error)?.error ?? null });

const OPEN_TASK_STATUSES: TaskStatus[] = ['todo', 'in_progress', 'blocked'];
const HELD_EVENT_STATUSES: EventStatus[] = ['held', 'closing', 'reported', 'archived'];
const openTaskConstraints = () => [where('status', 'in', OPEN_TASK_STATUSES)];
/** Yedi günden uzun süredir işlem görmeyen dilekçeler. */
const stuckPetitionConstraints = (now: number) => [where('status', '==', 'pending'), where('updatedAt', '<', Timestamp.fromMillis(now - 7 * DAY)), orderBy('updatedAt', 'desc')];

interface TermChoice {
  term: WithId<Term> | null;
  period: Period;
  setTermId: (id: string) => void;
}

function TermPicker({ choice }: { choice: TermChoice }) {
  const { terms } = useOrg();
  if (!choice.term)
    return (
      <Text size="sm" c="dimmed">
        Dönem tanımlı değil; son bir yıl gösteriliyor.
      </Text>
    );
  return <Select aria-label="Dönem" data={terms.map((t) => ({ value: t.id, label: t.name }))} value={choice.term.id} onChange={(id) => id && choice.setTermId(id)} allowDeselect={false} w={200} />;
}

export function ReportsPage() {
  const { terms, loading } = useOrg();
  const { orgSettings } = useAuth();
  const now = useNow();
  const [tab, setTab] = useState<string | null>('haftalik');
  const [termId, setTermId] = useState<string | null>(null);
  if (loading) return <SectionLoader />;
  const term = pickTerm(terms, termId ?? orgSettings.activeTermId, now);
  const choice: TermChoice = { term, period: termPeriod(term, term?.id === orgSettings.activeTermId, now), setTermId };
  return (
    <Stack>
      <PageHeader
        title="Raporlar"
        description="Operasyon verilerinden anlık hesaplanan raporlar. Raporlar Genel Sekreter onayından geçmeden resmî kabul edilmez; onaylanan rapor yalnızca toplamlarla arşivlenir."
      />
      <Tabs value={tab} onChange={setTab} keepMounted={false}>
        <Tabs.List mb="md">
          <Tabs.Tab value="haftalik">Haftalık operasyon</Tabs.Tab>
          <Tabs.Tab value="aylik">Aylık yönetim</Tabs.Tab>
          <Tabs.Tab value="dilekce">Dilekçe metrikleri</Tabs.Tab>
          <Tabs.Tab value="kalite">Veri kalitesi</Tabs.Tab>
          <Tabs.Tab value="vtools">vTools</Tabs.Tab>
          <Tabs.Tab value="devir">Devir ve onaycılar</Tabs.Tab>
          <Tabs.Tab value="arsiv">Arşiv</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="haftalik">
          <Weekly />
        </Tabs.Panel>
        <Tabs.Panel value="aylik">
          <Monthly choice={choice} />
        </Tabs.Panel>
        <Tabs.Panel value="dilekce">
          <PetitionMetrics choice={choice} />
        </Tabs.Panel>
        <Tabs.Panel value="kalite">
          <Quality />
        </Tabs.Panel>
        <Tabs.Panel value="vtools">
          <VTools choice={choice} />
        </Tabs.Panel>
        <Tabs.Panel value="devir">
          <Handover />
        </Tabs.Panel>
        <Tabs.Panel value="arsiv">
          <Archive />
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}

function SnapshotBar({ type, title, periodStart, periodEnd, data, incomplete = false }: { type: ReportSnapshot['type']; title: string; periodStart: string; periodEnd: string; data: Record<string, unknown>; incomplete?: boolean }) {
  const { user } = useAuth();
  const save = () =>
    addDoc(collection(db, 'reports'), {
      type,
      title,
      periodStart,
      periodEnd,
      data,
      status: 'draft',
      generatedBy: user!.uid,
      generatedByName: user!.displayName ?? '',
      generatedAt: serverTimestamp(),
    })
      .then(() => notifySuccess('Rapor taslak olarak arşive kaydedildi; Genel Sekreter onayına hazır.'))
      .catch(notifyError);
  return (
    <Group justify="flex-end">
      <Button variant="default" leftSection={<IconPrinter size={16} />} onClick={() => printArea()}>
        Yazdır / PDF
      </Button>
      <Button leftSection={<IconDeviceFloppy size={16} />} disabled={incomplete} title={incomplete ? 'Bazı veriler okunamadı; eksik rapor arşive kaydedilmez.' : undefined} onClick={() => void save()}>
        Arşive kaydet
      </Button>
    </Group>
  );
}

// ---------------- Haftalık operasyon ----------------

/** Bugünkü durum: açık işler tarihten bağımsız, tamamlananlar yalnız son yedi gün için okunur. Dönem seçimi uygulanmaz. */
function Weekly() {
  const { unitName } = useOrg();
  const has = useReportAccess();
  const now = useNow();
  const open = useCollection<Task>(has.tasks ? 'tasks' : null, openTaskConstraints(), 'r-open-tasks');
  const recent = useCollection<Task>(has.tasks ? 'tasks' : null, [where('completedAt', '>', Timestamp.fromMillis(now - 7 * DAY))], `r-done-${now}`);
  const actionable = useCollection<HubEvent>('events', [where('status', 'in', ['proposed', 'held', 'closing'])], 'r-ev-action');
  const soon: Period = { from: now, to: now + 14 * DAY };
  const dated = useCollection<HubEvent>('events', startsIn(soon), `r-ev-soon-${now}`);
  const stuck = useCollection<Petition>(has.petitions ? 'petitions' : null, stuckPetitionConstraints(now), `r-stuck-${now}`);
  const content = useCollection<ContentRequest>('contentRequests', [where('status', 'in', ['requested', 'accepted', 'awaiting_approval'])], 'r-content-open');
  const sponsors = useCollection<Sponsor>(has.sponsors ? 'sponsors' : null, [where('stage', 'in', ACTIVE_SPONSOR_STAGES)], 'r-sp-active');
  const counts = useCounts(
    {
      pendingPetitions: has.petitions ? { path: 'petitions', constraints: [where('status', '==', 'pending')] } : null,
      pendingMembers: { path: 'members', constraints: [where('status', '==', 'pending')] },
    },
    `r-weekly-${has.petitions}`,
  );
  const state = merge(open, recent, actionable, dated, stuck, content, sponsors, counts);

  const openTasks = open.data;
  const overdue = openTasks.filter((t) => t.dueDate && new Date(t.dueDate).getTime() < now - DAY / 2);
  const noDue = openTasks.filter((t) => !t.dueDate);
  const doneWeek = recent.data.filter((t) => t.status === 'done');
  const upcoming = dated.data.filter((e) => inPeriod(eventStart(e), soon) && !['cancelled', 'rejected'].includes(e.status));
  const proposed = actionable.data.filter((e) => e.status === 'proposed');
  const staleClosing = actionable.data.filter((e) => e.status !== 'proposed' && e.endsAt && new Date(e.endsAt).getTime() < now - 7 * DAY);
  const stuckPetitions = stuck.data;
  const waitingContent = content.data.filter((c) => c.status !== 'awaiting_approval');
  const awaitingApproval = content.data.filter((c) => c.status === 'awaiting_approval');
  const sponsorsOverdue = sponsors.data.filter((s) => s.nextActionDate && new Date(s.nextActionDate).getTime() < now - DAY);
  const { pendingPetitions = 0, pendingMembers = 0 } = counts.data ?? {};

  const byUnit = useMemo(() => {
    const m = new Map<string, { open: number; overdue: number; done: number }>();
    for (const t of [...openTasks, ...doneWeek]) {
      const x = m.get(t.unitId) ?? { open: 0, overdue: 0, done: 0 };
      if (t.status === 'done') x.done++;
      else x.open++;
      if (overdue.includes(t)) x.overdue++;
      m.set(t.unitId, x);
    }
    return [...m.entries()];
  }, [openTasks, overdue, doneWeek]);
  if (state.loading) return <SectionLoader />;

  const start = dayjs().subtract(7, 'day').format('YYYY-MM-DD');
  const end = dayjs().format('YYYY-MM-DD');

  return (
    <Stack className="print-area">
      <ErrorAlert error={state.error} />
      <Title order={4}>
        Haftalık operasyon raporu · {dayjs(start).format('DD.MM')} – {dayjs(end).format('DD.MM.YYYY')}
      </Title>
      <SimpleGrid cols={{ base: 2, sm: 3, lg: 6 }}>
        {has.tasks && <Stat label="Açık görev" value={openTasks.length} />}
        {has.tasks && <Stat label="Geciken görev" value={overdue.length} color={overdue.length ? 'red' : undefined} />}
        {has.tasks && <Stat label="Bu hafta tamamlanan" value={doneWeek.length} color="green" />}
        <Stat label="14 gün içindeki etkinlik" value={upcoming.length} />
        {has.petitions && <Stat label="Onay sürecindeki dilekçe" value={pendingPetitions} />}
        <Stat label="Onay bekleyen üye" value={pendingMembers} color={pendingMembers ? 'orange' : undefined} />
      </SimpleGrid>

      {!has.tasks && (
        <Alert color="gray" variant="light">
          Görev verileri için "Raporları gör" veya "Tüm görev ve projeleri yönet" yetkisi gerekir.
        </Alert>
      )}

      <Section title="Yönetim kararı bekleyen konular">
        <List
          rows={[
            ...proposed.map((e) => ({ k: `ev-${e.id}`, a: `Etkinlik önerisi: ${e.name}`, b: e.unitName, link: `/etkinlikler/${e.id}` })),
            ...stuckPetitions.map((p) => ({ k: `p-${p.id}`, a: `7 günden uzun bekleyen dilekçe: ${p.documentNo}`, b: p.steps?.[p.currentStep ?? 0]?.name ?? '', link: `/dilekceler/${p.id}` })),
            ...awaitingApproval.map((c) => ({ k: `c-${c.id}`, a: `Birim onayı bekleyen içerik: ${c.eventName ?? c.brief.slice(0, 40)}`, b: c.requestingUnitName, link: '/iletisim' })),
          ]}
        />
      </Section>

      {has.tasks && (
        <Section title="Geciken görevler (sorumluya hatırlatın)">
          <List rows={overdue.map((t) => ({ k: t.id, a: `${t.code} · ${t.title}`, b: `${t.assigneeName} · ${dayjs(t.dueDate).format('DD.MM')}`, link: `/gorevler?sekme=pano&birim=${t.unitId}` }))} />
        </Section>
      )}

      {has.tasks && (
        <Section title="Birim bazında görevler">
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Birim</Table.Th>
                <Table.Th>Açık</Table.Th>
                <Table.Th>Geciken</Table.Th>
                <Table.Th>Bu hafta tamamlanan</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {byUnit.map(([u, x]) => (
                <Table.Tr key={u}>
                  <Table.Td>{unitName(u)}</Table.Td>
                  <Table.Td>{x.open}</Table.Td>
                  <Table.Td c={x.overdue ? 'red' : undefined}>{x.overdue}</Table.Td>
                  <Table.Td>{x.done}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Section>
      )}

      <Section title="Yaklaşan etkinlikler (14 gün)">
        <List rows={upcoming.map((e) => ({ k: e.id, a: `${e.code} · ${e.name}`, b: `${dayjs(e.startsAt).format('DD.MM HH:mm')} · ${EVENT_STATUS[e.status].label}`, link: `/etkinlikler/${e.id}` }))} />
      </Section>
      <Section title="Kapanışı geciken etkinlikler">
        <List rows={staleClosing.map((e) => ({ k: e.id, a: `${e.code} · ${e.name}`, b: EVENT_STATUS[e.status].label, link: `/etkinlikler/${e.id}` }))} />
      </Section>
      <Section title="Bekleyen içerik talepleri">
        <List rows={waitingContent.map((c) => ({ k: c.id, a: c.eventName ?? c.brief.slice(0, 50), b: c.requestingUnitName, link: '/iletisim' }))} />
      </Section>
      {has.sponsors && (
        <Section title="Sonraki işlem tarihi geçmiş sponsor görüşmeleri">
          <List rows={sponsorsOverdue.map((s) => ({ k: s.id, a: s.companyName, b: `${s.ownerName} · ${s.nextAction}`, link: '/sponsorluk' }))} />
        </Section>
      )}
      {noDue.length > 0 && has.tasks && (
        <Text size="sm" c="dimmed">
          Son tarihi olmayan açık görev: {noDue.length} (hedef: görevlerin en az %90'ında son tarih).
        </Text>
      )}
      <SnapshotBar
        incomplete={!!state.error}
        type="weekly"
        title={`Haftalık operasyon raporu ${dayjs(end).format('DD.MM.YYYY')}`}
        periodStart={start}
        periodEnd={end}
        data={{
          acikGorev: openTasks.length,
          gecikenGorev: overdue.length,
          tamamlananGorev: doneWeek.length,
          sonTarihsizGorev: noDue.length,
          yaklasanEtkinlik: upcoming.length,
          onayBekleyenEtkinlik: proposed.length,
          surectekiDilekce: pendingPetitions,
          yediGundenUzunBekleyenDilekce: stuckPetitions.length,
          bekleyenIcerik: waitingContent.length,
          onayBekleyenUye: pendingMembers,
          birimler: Object.fromEntries(byUnit.map(([u, x]) => [unitName(u), x])),
        }}
      />
    </Stack>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <Text fw={600} mb="xs">
        {title}
      </Text>
      {children}
    </Card>
  );
}

function List({ rows }: { rows: { k: string; a: string; b: string; link?: string }[] }) {
  if (!rows.length)
    return (
      <Text size="sm" c="dimmed">
        Yok.
      </Text>
    );
  return (
    <Stack gap={4}>
      {rows.map((r) => (
        <Group key={r.k} justify="space-between" wrap="nowrap" gap="xs">
          {r.link ? (
            <Text size="sm" component={Link} to={r.link} truncate>
              {r.a}
            </Text>
          ) : (
            <Text size="sm" truncate>
              {r.a}
            </Text>
          )}
          <Text size="xs" c="dimmed" ta="right">
            {r.b}
          </Text>
        </Group>
      ))}
    </Stack>
  );
}

// ---------------- Aylık yönetim ----------------

function Monthly({ choice }: { choice: TermChoice }) {
  const now = useNow();
  const [picked, setPicked] = useState<string | null>(null);
  const month = monthInPeriod(picked, choice.period, now);
  const changeTerm = (id: string) => {
    setPicked(null);
    choice.setTermId(id);
  };
  return (
    <Stack className="print-area">
      <Group justify="space-between">
        <Title order={4}>Aylık yönetim raporu · {dayjs(month).format('MMMM YYYY')}</Title>
        <Group gap="xs">
          <TermPicker choice={{ ...choice, setTermId: changeTerm }} />
          <MonthPickerInput
            aria-label="Ay"
            value={month}
            onChange={setPicked}
            minDate={dayjs(choice.period.from).startOf('month').format('YYYY-MM-DD')}
            maxDate={dayText(choice.period.to)}
            valueFormat="MMMM YYYY"
            w={200}
          />
        </Group>
      </Group>
      <MonthlyBody key={`${month}-${choice.term?.id}`} month={month} term={choice.term} />
    </Stack>
  );
}

function MonthlyBody({ month, term }: { month: string; term: WithId<Term> | null }) {
  const has = useReportAccess();
  const m0 = dayjs(month);
  const range: Period = { from: m0.valueOf(), to: m0.endOf('month').valueOf() };
  const completed = useCollection<Petition>(has.petitions ? 'petitions' : null, stampIn('completedAt', range), `r-m-pet-${month}`);
  const events = useCollection<HubEvent>('events', startsIn(range), `r-m-ev-${month}`);
  // Bütçe belgelerinde güvenilir bir tarih yoktur; dönem kaydın `termId` alanından gelir.
  const budgets = useCollection<Budget>(has.finance ? 'budgets' : null, [where('termId', '==', term?.id ?? null)], `r-m-bud-${term?.id}`);
  const counts = useCounts(
    {
      opened: has.petitions ? { path: 'petitions', constraints: stampIn('submittedAt', range) } : null,
      tasksCreated: has.tasks ? { path: 'tasks', constraints: stampIn('createdAt', range) } : null,
      tasksDone: has.tasks ? { path: 'tasks', constraints: [where('status', '==', 'done'), ...stampIn('completedAt', range)] } : null,
      published: { path: 'contentRequests', constraints: [where('status', '==', 'published'), ...stampIn('updatedAt', range)] },
      agreed: has.sponsors ? { path: 'sponsors', constraints: [where('stage', '==', 'agreed')] } : null,
    },
    `r-monthly-${month}-${has.petitions}-${has.tasks}-${has.sponsors}`,
  );
  const state = merge(completed, events, budgets, counts);
  if (state.loading) return <SectionLoader />;

  const { opened = 0, tasksCreated = 0, tasksDone = 0, published = 0, agreed = 0 } = counts.data ?? {};
  const approved = completed.data.filter((p) => p.status === 'approved');
  const rejected = completed.data.filter((p) => p.status === 'rejected');
  const avgDays = approved.length ? approved.reduce((a, p) => a + (tsMs(p.completedAt) - tsMs(p.submittedAt)), 0) / approved.length / DAY : 0;
  const held = events.data.filter((e) => inPeriod(eventStart(e), range) && HELD_EVENT_STATUSES.includes(e.status));
  const participants = held.reduce((a, e) => a + (e.report?.participantCount ?? 0), 0);
  const planned = budgets.data.reduce((a, b) => a + b.plannedTotal, 0);
  const actual = budgets.data.reduce((a, b) => a + b.actualTotal, 0);

  const data = {
    acilanDilekce: opened,
    onaylananDilekce: approved.length,
    reddedilenDilekce: rejected.length,
    ortalamaOnayGun: Number(avgDays.toFixed(1)),
    gerceklesenEtkinlik: held.length,
    katilimci: participants,
    olusturulanGorev: tasksCreated,
    tamamlananGorev: tasksDone,
    yayimlananIcerik: published,
    anlasilanSponsor: agreed,
    butcePlanlanan: planned,
    butceGerceklesen: actual,
  };

  return (
    <Stack>
      <ErrorAlert error={state.error} />
      <SimpleGrid cols={{ base: 2, sm: 3, lg: 4 }}>
        {has.petitions && <Stat label="Açılan dilekçe" value={opened} />}
        {has.petitions && <Stat label="Onaylanan / reddedilen" value={`${approved.length} / ${rejected.length}`} />}
        {has.petitions && <Stat label="Ortalama onay süresi" value={`${avgDays.toFixed(1)} gün`} />}
        <Stat label="Gerçekleşen etkinlik" value={held.length} />
        <Stat label="Toplam katılımcı" value={participants} />
        {has.tasks && <Stat label="Görev (açılan / biten)" value={`${tasksCreated} / ${tasksDone}`} />}
        <Stat label="Yayımlanan içerik" value={published} />
        {has.sponsors && <Stat label="Anlaşılan sponsor (toplam)" value={agreed} />}
        {has.finance && <Stat label="Dönem bütçesi (planlanan / gerçekleşen)" value={`${planned.toLocaleString('tr-TR')} / ${actual.toLocaleString('tr-TR')} ₺`} />}
      </SimpleGrid>
      <Section title="Bu ay gerçekleşen etkinlikler">
        <List rows={held.map((e) => ({ k: e.id, a: `${e.code} · ${e.name}`, b: `${e.unitName} · ${e.report?.participantCount ?? '—'} katılımcı`, link: `/etkinlikler/${e.id}` }))} />
      </Section>
      <SnapshotBar incomplete={!!state.error} type="monthly" title={`Aylık yönetim raporu ${m0.format('MMMM YYYY')}`} periodStart={m0.format('YYYY-MM-DD')} periodEnd={m0.endOf('month').format('YYYY-MM-DD')} data={data} />
    </Stack>
  );
}

// ---------------- Dilekçe metrikleri ----------------

function PetitionMetrics({ choice }: { choice: TermChoice }) {
  const has = useReportAccess();
  const petitions = useCollection<Petition>(has.petitions ? 'petitions' : null, stampIn('submittedAt', choice.period), `r-pet-${periodKey(choice.period)}`);
  if (!has.petitions) return <EmptyState title="Bu rapor için tüm dilekçeleri görme yetkisi gerekir" />;
  const byTemplate = new Map<string, { n: number; approved: number; rejected: number; pending: number; days: number[] }>();
  const stepTimes = new Map<string, number[]>();
  for (const p of petitions.data) {
    const x = byTemplate.get(p.templateName) ?? { n: 0, approved: 0, rejected: 0, pending: 0, days: [] };
    x.n++;
    if (p.status === 'approved') {
      x.approved++;
      x.days.push((tsMs(p.completedAt) - tsMs(p.submittedAt)) / DAY);
    }
    if (p.status === 'rejected') x.rejected++;
    if (p.status === 'pending' || p.status === 'returned') x.pending++;
    byTemplate.set(p.templateName, x);
    const rev = (p.approvals ?? []).filter((a) => a.revision === (p.revision ?? 1));
    let prev = tsMs(p.submittedAt);
    for (const a of rev) {
      const key = `${p.templateName} · ${a.stepName}`;
      stepTimes.set(key, [...(stepTimes.get(key) ?? []), (tsMs(a.at) - prev) / DAY]);
      prev = tsMs(a.at);
    }
  }
  const avg = (xs: number[]) => (xs.length ? (xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(1) : '—');
  const rows = [...byTemplate.entries()];
  const header = (
    <Group justify="space-between">
      <Text size="sm" c="dimmed">
        Seçili dönemde gönderilen dilekçeler
      </Text>
      <TermPicker choice={choice} />
    </Group>
  );
  if (petitions.loading)
    return (
      <Stack>
        {header}
        <SectionLoader />
      </Stack>
    );
  return (
    <Stack>
      {header}
      <ErrorAlert error={petitions.error} />
      <Card>
        <Group justify="space-between" mb="xs">
          <Text fw={600}>Şablon bazında</Text>
          <Button
            size="xs"
            variant="default"
            leftSection={<IconDownload size={14} />}
            onClick={() => downloadText(toCsv([['Şablon', 'Toplam', 'Onaylı', 'Ret', 'Süreçte', 'Ort. gün'], ...rows.map(([k, x]) => [k, x.n, x.approved, x.rejected, x.pending, avg(x.days)])]), 'dilekce_metrikleri.csv')}
          >
            CSV
          </Button>
        </Group>
        <Table>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Şablon</Table.Th>
              <Table.Th>Toplam</Table.Th>
              <Table.Th>Onaylı</Table.Th>
              <Table.Th>Ret</Table.Th>
              <Table.Th>Süreçte</Table.Th>
              <Table.Th>Ort. onay (gün)</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map(([k, x]) => (
              <Table.Tr key={k}>
                <Table.Td>{k}</Table.Td>
                <Table.Td>{x.n}</Table.Td>
                <Table.Td>{x.approved}</Table.Td>
                <Table.Td>{x.rejected}</Table.Td>
                <Table.Td>{x.pending}</Table.Td>
                <Table.Td>{avg(x.days)}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Card>
      <Card>
        <Text fw={600} mb="xs">
          Adım bazında ortalama karar süresi (gün)
        </Text>
        <Table>
          <Table.Tbody>
            {[...stepTimes.entries()].map(([k, xs]) => (
              <Table.Tr key={k}>
                <Table.Td>{k}</Table.Td>
                <Table.Td>{avg(xs)}</Table.Td>
                <Table.Td c="dimmed">{xs.length} karar</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Card>
    </Stack>
  );
}

// ---------------- Veri kalitesi ----------------

/** Yalnız açık işleri okur; eski dönemden kalmış bir eksik de uyarı verir. */
function Quality() {
  const now = useNow();
  const has = useReportAccess();
  const tasks = useCollection<Task>(has.tasks ? 'tasks' : null, openTaskConstraints(), 'r-open-tasks');
  const stuck = useCollection<Petition>(has.petitions ? 'petitions' : null, stuckPetitionConstraints(now), `r-stuck-${now}`);
  const events = useCollection<HubEvent>('events', [where('status', 'in', ['approved', 'planning', 'registration_open', 'held', 'closing'])], 'r-ev-open');
  const sponsors = useCollection<Sponsor>(has.sponsors ? 'sponsors' : null, [where('stage', 'in', ACTIVE_SPONSOR_STAGES)], 'r-sp-active');
  const members = useCollection<Member>('members', [where('status', '==', 'pending')], 'r-mem-pending');
  const vapps = useCollection<VolunteerApplication>(has.members ? 'volunteerApplications' : null, [where('status', '==', 'pending')], 'r-va');
  const assignments = useActiveAssignments();
  const state = merge(tasks, stuck, events, sponsors, members, vapps, assignments);
  const { units } = useOrg();
  const warnings: { level: 'red' | 'orange' | 'yellow'; text: string; link?: string }[] = [];
  if (state.loading) return <SectionLoader />;
  if (has.tasks) {
    const open = tasks.data;
    const noDue = open.filter((t) => !t.dueDate);
    if (open.length && noDue.length / open.length > 0.1) warnings.push({ level: 'orange', text: `Açık görevlerin %${Math.round((noDue.length / open.length) * 100)}'inde son tarih yok (hedef ≤ %10).`, link: '/gorevler?sekme=pano' });
    open.filter((t) => t.dueDate && new Date(t.dueDate).getTime() < now - DAY).forEach((t) => warnings.push({ level: 'red', text: `Geciken görev: ${t.code} ${t.title} (${t.assigneeName})` }));
  }
  if (has.petitions) {
    stuck.data.forEach((p) => warnings.push({ level: 'red', text: `7 günden uzun bekleyen dilekçe adımı: ${p.documentNo} (${p.steps?.[p.currentStep ?? 0]?.name})`, link: `/dilekceler/${p.id}` }));
  }
  events.data.filter((e) => ['approved', 'planning', 'registration_open'].includes(e.status) && !e.startsAt).forEach((e) => warnings.push({ level: 'orange', text: `Tarihi belirsiz etkinlik: ${e.code} ${e.name}`, link: `/etkinlikler/${e.id}` }));
  events.data.filter((e) => ['held', 'closing'].includes(e.status) && e.endsAt && new Date(e.endsAt).getTime() < now - 14 * DAY).forEach((e) => warnings.push({ level: 'orange', text: `14 günü geçmiş, raporlanmamış etkinlik: ${e.code} ${e.name}`, link: `/etkinlikler/${e.id}` }));
  sponsors.data.filter((s) => !s.nextActionDate).forEach((s) => warnings.push({ level: 'yellow', text: `Sonraki işlemi olmayan aktif sponsor görüşmesi: ${s.companyName} (${s.ownerName})`, link: '/sponsorluk' }));
  members.data.filter((m) => tsMs(m.createdAt) < now - 7 * DAY).forEach((m) => warnings.push({ level: 'yellow', text: `7 günden uzun onay bekleyen üyelik: ${m.displayName}`, link: '/yonetim/uyeler' }));
  vapps.data.filter((a) => tsMs(a.createdAt) < now - 7 * DAY).forEach((a) => warnings.push({ level: 'yellow', text: `7 günden uzun bekleyen gönüllü başvurusu: ${a.name} → ${a.unitName}` }));
  const chairRoles = ['birim-baskani'];
  units.filter((u) => u.active && u.type === 'committee' && !assignments.data.some((a) => a.unitId === u.id && chairRoles.includes(a.roleId))).forEach((u) => warnings.push({ level: 'orange', text: `Başkanı atanmamış komite: ${u.name}`, link: '/yonetim/atamalar' }));

  if (!warnings.length && state.error) return <ErrorAlert error={state.error} />;
  if (!warnings.length) return <Alert color="green" icon={<IconCheck size={18} />}>Veri kalitesi uyarısı yok.</Alert>;
  return (
    <Stack gap="xs">
      <ErrorAlert error={state.error} />
      <Text size="sm" c="dimmed">
        {warnings.length} uyarı
      </Text>
      {warnings.map((w, i) => (
        <Alert key={i} color={w.level} variant="light" icon={<IconAlertTriangle size={16} />} p="xs">
          {w.link ? (
            <Text size="sm" component={Link} to={w.link}>
              {w.text}
            </Text>
          ) : (
            <Text size="sm">{w.text}</Text>
          )}
        </Alert>
      ))}
    </Stack>
  );
}

// ---------------- vTools ----------------

function VTools({ choice }: { choice: TermChoice }) {
  const { access, user, orgSettings } = useAuth();
  const { period } = choice;
  const dated = useCollection<HubEvent>('events', startsIn(period), `r-vt-${periodKey(period)}`);
  // Bildirilmemiş eski etkinlik dönem değişince kaybolmamalıdır.
  const backlog = useCollection<HubEvent>('events', [where('vtoolsStatus', '==', 'pending'), where('status', 'in', HELD_EVENT_STATUSES)], 'r-vt-pending');
  const state = merge(dated, backlog);
  const list = withPinned(
    dated.data.filter((e) => inPeriod(eventStart(e), period)),
    backlog.data.filter((e) => !e.startsAt || eventStart(e) <= period.to),
  )
    .filter((e) => HELD_EVENT_STATUSES.includes(e.status) && e.vtoolsStatus !== 'not_required')
    .sort((x, y) => (y.startsAt ?? '').localeCompare(x.startsAt ?? ''));
  const missing = (e: HubEvent) => vtoolsMissingFields(e, orgSettings);
  const canMark = (e: HubEvent) => e.ownerUids.includes(user!.uid) || hasPermission(access, 'events.manageAll');
  return (
    <Stack>
      <Group justify="space-between">
        <Text size="sm" c="dimmed">
          IEEE vTools Events / L31 için form-hazırlık paketi. Eksik alanları etkinlikte tamamlayın; resmî gönderimi vTools'ta insan
          kontrolüyle yapın. CSV doğrudan toplu yükleme dosyası değildir.
        </Text>
        <Button
          size="xs"
          variant="default"
          disabled={state.loading || !!state.error}
          leftSection={<IconDownload size={14} />}
          onClick={() =>
            downloadText(
              toCsv(vtoolsPreparationRows(list, orgSettings)),
              'vtools_l31_hazirlik_paketi.csv',
            )
          }
        >
          vTools hazırlık paketi (CSV)
        </Button>
      </Group>
      <Group justify="space-between">
        <Text size="sm" c="dimmed">
          Seçili dönemin etkinlikleri ve önceki dönemlerden bildirilmemiş olanlar
        </Text>
        <TermPicker choice={choice} />
      </Group>
      <ErrorAlert error={state.error} />
      {state.loading ? (
        <SectionLoader />
      ) : list.length === 0 ? (
        <EmptyState title="Bildirilecek etkinlik yok" />
      ) : (
        <Table.ScrollContainer minWidth={700}>
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Etkinlik</Table.Th>
                <Table.Th>Eksik alanlar</Table.Th>
                <Table.Th>Durum</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {list.map((e) => {
                const m = missing(e);
                return (
                  <Table.Tr key={e.id}>
                    <Table.Td>
                      <Text component={Link} to={`/etkinlikler/${e.id}`} size="sm">
                        {e.code} · {e.name}
                      </Text>
                    </Table.Td>
                    <Table.Td>{m.length ? <Badge color="orange">{m.join(', ')}</Badge> : <Badge color="green">tam</Badge>}</Table.Td>
                    <Table.Td>{e.vtoolsStatus === 'reported' ? <Badge color="green">Bildirildi</Badge> : <Badge color="yellow">Bildirilecek</Badge>}</Table.Td>
                    <Table.Td>
                      {e.vtoolsStatus !== 'reported' && canMark(e) && (
                        <Button
                          component={Link}
                          to={`/etkinlikler/${e.id}`}
                          size="compact-xs"
                          variant="light"
                        >
                          {m.length ? 'Eksikleri tamamla' : vtoolsData(e).eventId ? 'Kontrol et ve bildir' : 'vTools kimliği gir'}
                        </Button>
                      )}
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Stack>
  );
}

// ---------------- Devir ve onaycılar (RBAC) ----------------

function Handover() {
  const assignments = useActiveAssignments();
  const templates = useCollection<PetitionTemplate>('petitionTemplates', [where('active', '==', true)], 'r-tpl');
  const { roleName, unitName, units } = useOrg();
  const [versions, setVersions] = useState<Record<string, TemplateVersion>>({});
  useEffect(() => {
    Promise.all(
      templates.data.map(async (t) => {
        const s = await getDoc(doc(db, 'petitionTemplates', t.id, 'versions', String(t.currentVersion)));
        return [t.id, s.exists() ? (s.data() as TemplateVersion) : null] as const;
      }),
    ).then((pairs) => setVersions(Object.fromEntries(pairs.filter(([, v]) => v).map(([k, v]) => [k, v!]))));
  }, [templates.data]);

  const holders = (unit: string, role: string) => assignments.data.filter((a) => a.unitId === unit && a.roleId === role);
  const rows: { tpl: string; step: string; unit: string; roles: string; count: number }[] = [];
  for (const t of templates.data) {
    const v = versions[t.id];
    if (!v) continue;
    const unitScope = t.scope === 'branch' ? [BRANCH] : (t.unitIds.length ? t.unitIds : units.filter((u) => u.active).map((u) => u.id));
    for (const s of v.steps) {
      if (s.recipientMode === 'person') continue;
      const targetUnits = s.unitMode === 'petition' ? unitScope : [stepUnitId(s, BRANCH)];
      for (const u of targetUnits) {
        const count = new Set(s.roleIds.flatMap((r) => holders(u, r).map((a) => a.uid))).size;
        rows.push({ tpl: t.name, step: s.name, unit: unitName(u), roles: s.roleIds.map(roleName).join(' / '), count });
      }
    }
  }
  const soon = assignments.data.filter((a) => a.endsAt && a.endsAt.toMillis() < Date.now() + 30 * DAY);
  const problems = rows.filter((r) => r.count < 2);
  const state = merge(assignments, templates);
  if (state.loading) return <SectionLoader />;

  return (
    <Stack>
      <ErrorAlert error={state.error} />
      <Alert color={problems.some((r) => r.count === 0) ? 'red' : 'blue'} variant="light">
        Onaylayacak kimsesi olmayan adımlar dilekçeleri kilitler. Her adımda en az iki onaycı (asıl + ikame) olması önerilir.
      </Alert>
      <Card>
        <Text fw={600} mb="xs">
          Onaycı sayısı 2'nin altında olan adımlar ({problems.length})
        </Text>
        {problems.length === 0 ? (
          <Text size="sm" c="dimmed">
            Yok.
          </Text>
        ) : (
          <Table.ScrollContainer minWidth={640}>
            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Şablon</Table.Th>
                  <Table.Th>Adım</Table.Th>
                  <Table.Th>Birim</Table.Th>
                  <Table.Th>Roller</Table.Th>
                  <Table.Th>Onaycı</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {problems.map((r, i) => (
                  <Table.Tr key={i}>
                    <Table.Td>{r.tpl}</Table.Td>
                    <Table.Td>{r.step}</Table.Td>
                    <Table.Td>{r.unit}</Table.Td>
                    <Table.Td>{r.roles}</Table.Td>
                    <Table.Td>
                      <Badge color={r.count === 0 ? 'red' : 'orange'}>{r.count}</Badge>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
      </Card>
      <Card>
        <Text fw={600} mb="xs">
          30 gün içinde sona erecek görevler ({soon.length})
        </Text>
        <List rows={soon.map((a) => ({ k: a.id, a: `${a.memberName} · ${a.roleName}`, b: `${a.unitName} · ${a.endsAt ? dayjs(a.endsAt.toDate()).format('DD.MM.YYYY') : ''}`, link: '/yonetim/atamalar' }))} />
      </Card>
    </Stack>
  );
}

// ---------------- Arşiv ----------------

function Archive() {
  const { access, user } = useAuth();
  const canApprove = hasPermission(access, 'reports.approve');
  const list = usePagedCollection<ReportSnapshot>('reports', [orderBy('generatedAt', 'desc')], 'reports');
  // Onay bekleyen eski bir taslak ilk sayfaya sığmasa da onaylayacak kişiye görünmelidir.
  const drafts = useCollection<ReportSnapshot>(canApprove ? 'reports' : null, draftReportConstraints(), 'reports-draft');
  const [open, setOpen] = useState<WithId<ReportSnapshot> | null>(null);
  if (list.loading || drafts.loading) return <SectionLoader />;
  const error = list.error ?? drafts.error;
  const rows = reportRows(list.data, drafts.data);
  if (!rows.length) return error ? <ErrorAlert error={error} /> : <EmptyState title="Arşivde rapor yok" description="Haftalık veya aylık raporda 'Arşive kaydet'e basın." />;
  return (
    <Stack>
      <ErrorAlert error={error} />
      <Table highlightOnHover>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Rapor</Table.Th>
            <Table.Th>Hazırlayan</Table.Th>
            <Table.Th>Durum</Table.Th>
            <Table.Th />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((r) => (
            <Table.Tr key={r.id} onClick={() => setOpen(r)} style={{ cursor: 'pointer' }}>
              <Table.Td>{r.title}</Table.Td>
              <Table.Td>
                {r.generatedByName} · {fmtDateTime(r.generatedAt)}
              </Table.Td>
              <Table.Td>{r.status === 'approved' ? <Badge color="green">Onaylı · {r.approvedByName}</Badge> : <Badge color="gray">Taslak</Badge>}</Table.Td>
              <Table.Td>
                {canApprove && r.status === 'draft' && (
                  <Button
                    size="compact-xs"
                    color="green"
                    onClick={(e) => {
                      e.stopPropagation();
                      updateDoc(doc(db, 'reports', r.id), { status: 'approved', approvedBy: user!.uid, approvedByName: user!.displayName ?? '', approvedAt: serverTimestamp() })
                        .then(() => notifySuccess('Rapor resmî olarak onaylandı.'))
                        .catch(notifyError);
                    }}
                  >
                    Onayla
                  </Button>
                )}
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      <LoadMore list={list}>{rows.length} rapor gösteriliyor</LoadMore>
      {open && (
        <Card className="print-area">
          <Group justify="space-between">
            <Title order={5}>{open.title}</Title>
            <Button size="xs" variant="default" leftSection={<IconPrinter size={14} />} onClick={() => printArea()}>
              Yazdır
            </Button>
          </Group>
          <Table mt="sm">
            <Table.Tbody>
              {Object.entries(open.data).map(([k, v]) => (
                <Table.Tr key={k}>
                  <Table.Td>{k}</Table.Td>
                  <Table.Td>{typeof v === 'object' ? JSON.stringify(v) : String(v)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Card>
      )}
    </Stack>
  );
}
