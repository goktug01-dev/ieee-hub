import { ActionIcon, Badge, Button, Card, Group, Modal, MultiSelect, NumberInput, Paper, ScrollArea, SegmentedControl, Select, SimpleGrid, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { DateTimePicker } from '@mantine/dates';
import { modals } from '@mantine/modals';
import { IconCalendarPlus, IconCheck, IconChevronLeft, IconChevronRight, IconDownload, IconMapPin, IconX } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '../../auth/AuthContext';
import { MetaBadge } from '../../components/MetaBadge';
import { EmptyState, ErrorAlert, LoadMore, PageHeader, SectionLoader, notifyError, notifySuccess } from '../../components/ui';
import { hasPermission, hasUnitPermission } from '../../lib/access';
import { db } from '../../firebase';
import { calendarConstraints, datedEventConstraints, doneAheadConstraints, mergeEventLists, type EventListView } from '../../lib/eventLists';
import { useCollection, usePagedCollection } from '../../lib/hooks';
import { useActiveMembers } from '../../lib/members';
import { downloadText, decideEvent, proposeEvent } from '../../lib/ops';
import { EVENT_STATUS, EVENT_TYPES } from '../../lib/opsLabels';
import type { HubEvent } from '../../lib/opsTypes';
import { useOrg } from '../../lib/org';
import type { WithId } from '../../lib/types';
import { approvedEventsIcs, isApprovedCalendarEvent } from '../../lib/eventExports';
import { SiteConnection } from '../../lib/siteIntegration';

export function fmtEventDate(s: string | null) {
  return s ? dayjs(s).format('DD MMM YYYY, HH:mm') : 'Tarih belirlenmedi';
}

export function EventsPage() {
  const { access } = useAuth();
  const { units, unitOptions } = useOrg();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState<EventListView | 'calendar'>('upcoming');
  const [unit, setUnit] = useState<string | null>(params.get('birim'));
  const [open, setOpen] = useState(params.get('yeni') === '1');

  const canApprove = hasPermission(access, 'events.approve');
  const proposeUnits = units.filter(
    (u) => u.active && (hasUnitPermission(access, u.id, 'unit.events.propose', 'events.manageAll') || hasUnitPermission(access, u.id, 'unit.manage')),
  );

  // Ana liste başlangıç tarihine göre sayfalanır. Tarih aralığına girmeyen az sayıdaki kayıt (tarihsizler, bekleyen
  // öneriler, erken kapananlar) ayrı sorgularla gelir; hangi görünüme girecekleri lib/eventLists'te belirlenir.
  const now = Date.now();
  const listView = view === 'calendar' ? null : view;
  const today = dayjs(now).format('YYYY-MM-DD');
  const dated = usePagedCollection<HubEvent>(listView && 'events', listView ? datedEventConstraints(listView, unit, now) : [], `events|${view}|${unit}|${today}`);
  const undated = useCollection<HubEvent>(view === 'upcoming' || view === 'past' ? 'events' : null, [where('startsAt', '==', null)], 'events-undated');
  const proposed = useCollection<HubEvent>(canApprove || view === 'upcoming' ? 'events' : null, [where('status', '==', 'proposed')], 'events-proposed');
  const doneAhead = useCollection<HubEvent>(view === 'past' ? 'events' : null, doneAheadConstraints(now), `events-done-ahead|${today}`);
  const extras = view === 'upcoming' ? [undated, proposed] : view === 'past' ? [undated, doneAhead] : [];
  const loading = dated.loading || extras.some((s) => s.loading);
  const error = [dated, proposed, ...extras].map((s) => s.error).find(Boolean);
  const list = listView ? mergeEventLists([dated.data, ...extras.map((s) => s.data)], listView, unit, now) : [];
  const pending = [...proposed.data].sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));

  // Dosyaya tüm onaylı etkinlikler girer; bu yüzden tamamı yalnız düğmeye basılınca bir kez okunur.
  const [exporting, setExporting] = useState(false);
  const exportCalendar = async () => {
    setExporting(true);
    try {
      const snap = await getDocs(query(collection(db, 'events'), ...(unit ? [where('unitId', '==', unit)] : [])));
      const approved = snap.docs.map((d) => ({ id: d.id, ...(d.data() as HubEvent) })).filter(isApprovedCalendarEvent);
      if (!approved.length) throw new Error('Aktarılacak onaylanmış etkinlik yok.');
      downloadText(approvedEventsIcs(approved, window.location.origin), 'ieee-ikcu-onayli-etkinlikler.ics', 'text/calendar;charset=utf-8');
    } catch (e) {
      notifyError(e);
    } finally {
      setExporting(false);
    }
  };

  const decide = (e: WithId<HubEvent>, approve: boolean) => {
    let note = '';
    modals.openConfirmModal({
      title: `${e.name} ${approve ? 'onaylansın' : 'reddedilsin'} mı?`,
      children: <Textarea label="Karar notu" onChange={(x) => (note = x.currentTarget.value)} />,
      labels: { confirm: approve ? 'Onayla' : 'Reddet', cancel: 'Vazgeç' },
      confirmProps: { color: approve ? 'green' : 'red' },
      onConfirm: () => decideEvent(e.id, approve, note).then(() => notifySuccess('Karar kaydedildi.')).catch(notifyError),
    });
  };

  return (
    <Stack>
      {canApprove && <SiteConnection capability="calendar" />}
      <PageHeader
        title="Etkinlikler"
        description="Öneriden kapanış raporuna kadar tüm etkinlikler. Etkinlik, YK kararıyla veya onaylanmış etkinlik izin dilekçesiyle onaylanır."
        actions={
          proposeUnits.length > 0 && (
            <Button leftSection={<IconCalendarPlus size={18} />} onClick={() => setOpen(true)}>
              Etkinlik öner
            </Button>
          )
        }
      />

      {canApprove && pending.length > 0 && (
        <Card style={{ borderColor: 'var(--mantine-color-yellow-5)', borderWidth: 2 }}>
          <Text fw={600} mb="sm">
            Onay bekleyen öneriler ({pending.length})
          </Text>
          <Stack gap="xs">
            {pending.map((e) => (
              <Group key={e.id} justify="space-between" wrap="wrap">
                <div>
                  <Text component={Link} to={`/etkinlikler/${e.id}`} fw={500} size="sm">
                    {e.code} · {e.name}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {e.unitName} · {fmtEventDate(e.startsAt)} · öneren {e.createdByName}
                  </Text>
                </div>
                <Group gap="xs">
                  <Button size="xs" color="green" leftSection={<IconCheck size={14} />} onClick={() => decide(e, true)}>
                    Onayla
                  </Button>
                  <Button size="xs" variant="light" color="red" leftSection={<IconX size={14} />} onClick={() => decide(e, false)}>
                    Reddet
                  </Button>
                </Group>
              </Group>
            ))}
          </Stack>
        </Card>
      )}

      <Group wrap="wrap">
        <SegmentedControl
          value={view}
          onChange={(v) => setView(v as EventListView | 'calendar')}
          data={[
            { value: 'upcoming', label: 'Yaklaşan ve süreçteki' },
            { value: 'calendar', label: 'Takvim' },
            { value: 'past', label: 'Geçmiş' },
            { value: 'all', label: 'Tümü' },
          ]}
        />
        <Select placeholder="Birim" data={unitOptions({ onlyActive: false })} value={unit} onChange={(value) => { setUnit(value); const next = new URLSearchParams(params); value ? next.set('birim', value) : next.delete('birim'); setParams(next, { replace: true }); }} clearable allowDeselect searchable w={240} />
        {view === 'calendar' && <Button variant="default" leftSection={<IconDownload size={16} />} loading={exporting} onClick={exportCalendar}>Takvime aktar (.ics)</Button>}
      </Group>

      <ErrorAlert error={error} />
      {view === 'calendar' ? (
        <EventCalendar unitId={unit} />
      ) : loading ? (
        <SectionLoader />
      ) : list.length === 0 && !dated.hasMore ? (
        <EmptyState title="Etkinlik yok" />
      ) : (
        <>
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
          {list.map((e) => (
            <Card key={e.id} component={Link} to={`/etkinlikler/${e.id}`} style={{ textDecoration: 'none' }}>
              <Group justify="space-between" mb={6} wrap="nowrap">
                <MetaBadge map={EVENT_STATUS} value={e.status} />
                <Text size="xs" c="dimmed" ff="monospace">
                  {e.code}
                </Text>
              </Group>
              <Text fw={600} lineClamp={2}>
                {e.name}
              </Text>
              <Text size="sm" c="dimmed">
                {fmtEventDate(e.startsAt)}
              </Text>
              <Group gap={4} mt={6}>
                <Badge variant="light" color="gray">
                  {e.unitName}
                </Badge>
                {e.location && (
                  <Badge variant="outline" color="gray" leftSection={<IconMapPin size={10} />}>
                    {e.location.slice(0, 28)}
                  </Badge>
                )}
              </Group>
            </Card>
          ))}
        </SimpleGrid>
        <LoadMore list={dated}>
          {list.length} etkinlik gösteriliyor{dated.hasMore ? (view === 'upcoming' ? '; daha ileri tarihli etkinlikler var.' : '; daha eski etkinlikler var.') : '.'}
        </LoadMore>
        </>
      )}

      <ProposeModal opened={open} onClose={() => setOpen(false)} unitChoices={proposeUnits.map((u) => ({ value: u.id, label: u.name }))} presetUnitId={unit} onCreated={(id) => navigate(`/etkinlikler/${id}`)} />
    </Stack>
  );
}

function EventCalendar({ unitId }: { unitId: string | null }) {
  const [month, setMonth] = useState(dayjs().startOf('month'));
  const start = month.startOf('month').subtract((month.startOf('month').day() + 6) % 7, 'day');
  const days = Array.from({ length: 42 }, (_, index) => start.add(index, 'day'));
  // Yalnız görünen ay ızgarası okunur; ay değişince aralık da değişir.
  const range = useCollection<HubEvent>('events', calendarConstraints(start), `events-calendar|${start.format('YYYY-MM-DD')}`);
  const events = range.data.filter((event) => (!unitId || event.unitId === unitId) && isApprovedCalendarEvent(event));
  return <Stack>
    <ErrorAlert error={range.error} />
    <Card withBorder>
      <Group justify="space-between">
        <ActionIcon variant="default" onClick={() => setMonth(month.subtract(1, 'month'))} aria-label="Önceki ay"><IconChevronLeft size={16} /></ActionIcon>
        <div><Text fw={700} ta="center">{month.format('MMMM YYYY')}</Text><Text size="xs" c="dimmed" ta="center">Onaylanan etkinlikler bu takvime otomatik düşer.</Text></div>
        <ActionIcon variant="default" onClick={() => setMonth(month.add(1, 'month'))} aria-label="Sonraki ay"><IconChevronRight size={16} /></ActionIcon>
      </Group>
    </Card>
    <ScrollArea type="auto">
      <SimpleGrid cols={7} spacing={4} miw={760}>
        {['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'].map((label) => <Text key={label} size="xs" c="dimmed" ta="center" fw={600}>{label}</Text>)}
        {days.map((day) => {
          const dayEvents = events.filter((event) => dayjs(event.startsAt).isSame(day, 'day')).sort((a, b) => (a.startsAt ?? '').localeCompare(b.startsAt ?? ''));
          return <Paper key={day.toString()} withBorder p={5} mih={112} opacity={day.month() === month.month() ? 1 : 0.42}>
            <Text size="xs" fw={day.isSame(dayjs(), 'day') ? 700 : 400} c={day.isSame(dayjs(), 'day') ? 'blue' : undefined}>{day.date()}</Text>
            <Stack gap={3} mt={3}>{dayEvents.map((event) => <Card key={event.id} component={Link} to={`/etkinlikler/${event.id}`} p={5} withBorder style={{ textDecoration: 'none' }}><Text size="xs" fw={600} lineClamp={2}>{dayjs(event.startsAt).format('HH:mm')} · {event.name}</Text><Text size="xs" c="dimmed" lineClamp={1}>{event.unitName}</Text></Card>)}</Stack>
          </Paper>;
        })}
      </SimpleGrid>
    </ScrollArea>
    {!range.loading && events.length === 0 && <EmptyState title="Bu ay için onaylanmış etkinlik yok" description="Tarihi bulunan bir etkinlik onaylandığında burada otomatik görünür." />}
  </Stack>;
}

function ProposeModal({
  opened,
  onClose,
  unitChoices,
  presetUnitId,
  onCreated,
}: {
  opened: boolean;
  onClose: () => void;
  unitChoices: { value: string; label: string }[];
  presetUnitId: string | null;
  onCreated: (id: string) => void;
}) {
  const { user } = useAuth();
  const { unitName } = useOrg();
  const { options, nameOf } = useActiveMembers(opened);
  const [f, setF] = useState({
    name: '',
    unitId: presetUnitId && unitChoices.some((choice) => choice.value === presetUnitId) ? presetUnitId : '',
    type: EVENT_TYPES[0],
    description: '',
    startsAt: null as string | null,
    endsAt: null as string | null,
    location: '',
    expectedParticipants: null as number | null,
    ownerUids: [] as string[],
  });
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!f.name.trim() || !f.unitId) return notifyError(new Error('Ad ve birim zorunludur.'), 'Eksik bilgi');
    setBusy(true);
    const owners = f.ownerUids.length ? f.ownerUids : [user!.uid];
    try {
      const id = await proposeEvent({ ...f, unitName: unitName(f.unitId), ownerUids: owners, ownerNames: owners.map(nameOf) });
      notifySuccess('Öneri YK onayına sunuldu.', 'Etkinlik önerildi');
      onClose();
      onCreated(id);
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal opened={opened} onClose={onClose} title="Etkinlik öner" size="lg">
      <Stack>
        <TextInput label="Etkinlik adı" required value={f.name} onChange={(e) => setF({ ...f, name: e.currentTarget.value })} />
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <Select label="Düzenleyen birim" required data={unitChoices} value={f.unitId || null} onChange={(v) => setF({ ...f, unitId: v ?? '' })} />
          <Select label="Tür" data={EVENT_TYPES} value={f.type} onChange={(v) => setF({ ...f, type: v ?? EVENT_TYPES[0] })} />
          <DateTimePicker label="Başlangıç" valueFormat="DD.MM.YYYY HH:mm" value={f.startsAt} onChange={(v) => setF({ ...f, startsAt: v })} clearable />
          <DateTimePicker label="Bitiş" valueFormat="DD.MM.YYYY HH:mm" value={f.endsAt} onChange={(v) => setF({ ...f, endsAt: v })} clearable />
          <TextInput label="Yer" value={f.location} onChange={(e) => setF({ ...f, location: e.currentTarget.value })} />
          <NumberInput label="Tahmini katılımcı" min={0} value={f.expectedParticipants ?? ''} onChange={(v) => setF({ ...f, expectedParticipants: v === '' ? null : Number(v) })} />
        </SimpleGrid>
        <MultiSelect label="Etkinlik sorumluları" description="Boş bırakılırsa siz sorumlu olursunuz" data={options} value={f.ownerUids} onChange={(v) => setF({ ...f, ownerUids: v })} searchable />
        <Textarea label="Açıklama ve amaç" autosize minRows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.currentTarget.value })} />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Vazgeç
          </Button>
          <Button onClick={save} loading={busy}>
            Öneriyi gönder
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
