import { Badge, Button, Card, Group, SimpleGrid, Stack, Text, ThemeIcon } from '@mantine/core';
import { IconCalendarStar, IconFilePlus, IconListCheck, IconPlus, IconSpeakerphone, IconUsers } from '@tabler/icons-react';
import { Link } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { hasUnitPermission } from '../lib/access';
import { useCollection, useCounts } from '../lib/hooks';
import type { Assignment } from '../lib/types';
import type { HubEvent, Task } from '../lib/opsTypes';
import { useOrg } from '../lib/org';
import { unitActiveTeam, unitOpenContent, unitOpenEvents, unitOpenProjects, unitOpenTasks } from '../lib/workLists';

function Metric({ label, value, icon, color }: { label: string; value: number | string; icon: React.ReactNode; color: string }) {
  return (
    <Card padding="md">
      <Group justify="space-between" wrap="nowrap">
        <div>
          <Text size="xs" c="dimmed">{label}</Text>
          <Text fw={700} fz={24}>{value}</Text>
        </div>
        <ThemeIcon variant="light" color={color} radius="xl" size={38}>{icon}</ThemeIcon>
      </Group>
    </Card>
  );
}

export function UnitOverview({ unitId }: { unitId: string }) {
  const { access } = useAuth();
  const { unitName } = useOrg();
  const tasks = useCollection<Task>('tasks', unitOpenTasks(unitId), `unit-overview-t-${unitId}`);
  const events = useCollection<HubEvent>('events', unitOpenEvents(unitId), `unit-overview-e-${unitId}`);
  // Ekip listesi aynı sayfada gösterildiği için bu dinleyici ek okuma yapmaz.
  const team = useCollection<Assignment>('assignments', unitActiveTeam(unitId), `unit-overview-a-${unitId}`);
  const counts = useCounts(
    { projects: { path: 'projects', constraints: unitOpenProjects(unitId) }, content: { path: 'contentRequests', constraints: unitOpenContent(unitId) } },
    `unit-overview-n-${unitId}`,
  );
  const canManage = hasUnitPermission(access, unitId, 'unit.manage', 'work.manageAll');
  const canPropose = hasUnitPermission(access, unitId, 'unit.events.propose', 'events.manageAll') || canManage;
  const openTasks = tasks.data;
  const upcomingEvents = events.data;
  const size = (list: { data: unknown[]; loading: boolean; error: Error | null }) => (list.error ? '—' : list.loading ? '…' : list.data.length);
  const counted = (n: number | undefined) => n ?? (counts.error ? '—' : '…');

  return (
    <Stack gap="lg">
      <SimpleGrid cols={{ base: 2, md: 5 }}>
        <Metric label="Açık görev" value={size(tasks)} icon={<IconListCheck size={19} />} color="teal" />
        <Metric label="Aktif proje" value={counted(counts.data?.projects)} icon={<IconListCheck size={19} />} color="blue" />
        <Metric label="Etkinlik" value={size(events)} icon={<IconCalendarStar size={19} />} color="grape" />
        <Metric label="İletişim talebi" value={counted(counts.data?.content)} icon={<IconSpeakerphone size={19} />} color="orange" />
        <Metric label="Aktif ekip" value={size(team)} icon={<IconUsers size={19} />} color="cyan" />
      </SimpleGrid>

      <Card>
        <Group justify="space-between" mb="sm" wrap="wrap">
          <div>
            <Text fw={600}>Hızlı işlemler</Text>
            <Text size="sm" c="dimmed">{unitName(unitId)} bağlamı formlara hazır gelir.</Text>
          </div>
          <Group gap="xs">
            {canManage && <Button component={Link} to={`/gorevler?sekme=pano&birim=${unitId}&yeni=1`} size="xs" leftSection={<IconPlus size={14} />}>Görev oluştur</Button>}
            {canPropose && <Button component={Link} to={`/etkinlikler?birim=${unitId}&yeni=1`} size="xs" variant="light" leftSection={<IconCalendarStar size={14} />}>Etkinlik öner</Button>}
            <Button component={Link} to={`/dilekceler/yeni?birim=${unitId}`} size="xs" variant="light" leftSection={<IconFilePlus size={14} />}>Dilekçe oluştur</Button>
            {canPropose && <Button component={Link} to={`/iletisim?birim=${unitId}&yeni=1`} size="xs" variant="light" leftSection={<IconSpeakerphone size={14} />}>İçerik talep et</Button>}
          </Group>
        </Group>
      </Card>

      <SimpleGrid cols={{ base: 1, md: 2 }}>
        <Card>
          <Group justify="space-between" mb="sm"><Text fw={600}>Öncelikli görevler</Text><Button component={Link} to={`/gorevler?sekme=pano&birim=${unitId}`} variant="subtle" size="xs">Tümü</Button></Group>
          <Stack gap="xs">
            {openTasks.length ? openTasks.slice(0, 6).map((task) => (
              <Group key={task.id} justify="space-between" wrap="nowrap">
                <Text size="sm" lineClamp={1}>{task.title}</Text>
                <Badge variant="light" color={task.status === 'blocked' ? 'red' : 'blue'}>{task.assigneeName}</Badge>
              </Group>
            )) : <Text size="sm" c="dimmed">Açık görev yok.</Text>}
          </Stack>
        </Card>
        <Card>
          <Group justify="space-between" mb="sm"><Text fw={600}>Süreçteki etkinlikler</Text><Button component={Link} to={`/etkinlikler?birim=${unitId}`} variant="subtle" size="xs">Tümü</Button></Group>
          <Stack gap="xs">
            {upcomingEvents.length ? upcomingEvents.slice(0, 6).map((event) => (
              <Group key={event.id} justify="space-between" wrap="nowrap">
                <Text component={Link} to={`/etkinlikler/${event.id}`} size="sm" lineClamp={1}>{event.name}</Text>
                <Badge variant="light">{event.status}</Badge>
              </Group>
            )) : <Text size="sm" c="dimmed">Süreçte etkinlik yok.</Text>}
          </Stack>
        </Card>
      </SimpleGrid>
    </Stack>
  );
}
