import { Alert, Badge, Button, Card, Group, SegmentedControl, Stack, Text } from '@mantine/core';
import { where } from 'firebase/firestore';
import { useState } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { useCount, useDoc, usePagedCollection } from '../lib/hooks';
import { pointConstraints, type PointView } from '../lib/recordLists';
import { siteQrController, type EventPoints } from '../lib/siteWorkflow';
import { eventPointsStatusColor, eventPointsStatusLabel, SitePublicationStatus } from '../components/SiteWorkflows';
import { SiteConnection, useSite } from '../lib/siteIntegration';
import { EmptyState, ErrorAlert, LoadMore, PageHeader, SectionLoader } from '../components/ui';
import { useOrg } from '../lib/org';
import type { HubEvent } from '../lib/opsTypes';
import type { WithId } from '../lib/types';

export function ActorPage() {
  const { access } = useAuth();
  return siteQrController(access) ? <PointQueue /> : <EmptyState title="Bu alan ACTOR görevine aittir" />;
}

function PointQueue() {
  const [filter, setFilter] = useState<PointView>('pending');
  const requests = usePagedCollection<EventPoints>('eventPointRequests', pointConstraints(filter), `points|${filter}`);
  const items = requests.data;
  // Bekleyenlerin tamamı ekrandaysa sayı canlıdır; değilse sunucuda sayılır ve görünüm değişince yenilenir.
  const counted = useCount('eventPointRequests', [where('status', '==', 'requested')], `points-pending|${filter}`);
  const complete = filter === 'pending' && !requests.loading && !requests.error && !requests.hasMore && !requests.loadingMore;
  const pending = complete ? items.length : counted;
  return <Stack gap="lg">
    <PageHeader title="ACTOR · Aktiflik puanı ve QR" description="Önce puan önerisini değerlendirin. Doğruladığınız QR, yetkili site hesabınız bağlıyken studentbranches sitesine aktarılır." />
    <SiteConnection capability="qr" />
    <Text size="sm" c="dimmed">Sıra: öneriyi aç → puanı doğrula veya gerekçeyle geri gönder → site aktarımını kontrol et → etkinlikte puan QR’ını paylaş. Bu QR, vTools’un etkinlik bağlantısı QR’ından farklıdır.</Text>
    <SegmentedControl value={filter} onChange={value => setFilter(value as PointView)} data={[{ value: 'pending', label: pending === undefined ? 'Karar bekleyen' : `Karar bekleyen (${pending})` }, { value: 'approved', label: 'Doğrulanan / kapatılan' }, { value: 'all', label: 'Tüm öneriler' }]} />
    <ErrorAlert error={requests.error} />
    {items.map(item => <PointCard key={item.id} item={item} />)}
    {items.length > 0 && <LoadMore list={requests}>{items.length} öneri gösteriliyor</LoadMore>}
    {requests.loading && <SectionLoader />}
    {!requests.loading && !requests.error && !items.length && <EmptyState title={filter === 'pending' ? 'Kararınızı bekleyen puan önerisi yok' : 'Bu görünümde puan önerisi yok'} description="Geri gönderilen önerileri Tüm öneriler görünümünde bulabilirsiniz." />}
  </Stack>;
}

/** Etkinlik adı yalnız görünen önerilerin kendi etkinlik belgesinden okunur. */
function PointCard({ item }: { item: WithId<EventPoints> }) {
  const { can } = useAuth();
  const { unitName } = useOrg();
  const { config } = useSite();
  const event = useDoc<HubEvent>(`events/${item.eventId}`);
  const mapped = !!config?.siteUnitMap?.[item.unitId];
  return <Card withBorder><Stack gap="sm">
    <Group justify="space-between" align="flex-start" wrap="wrap"><div><Text fw={700}>{event.data?.name ?? (event.loading ? 'Etkinlik yükleniyor…' : 'Etkinlik bulunamadı')}</Text><Text size="sm" c="dimmed">{unitName(item.unitId)} · {item.points} puan{item.proposedPoints !== undefined ? ` (komite önerisi ${item.proposedPoints})` : ''}</Text></div><Badge color={eventPointsStatusColor[item.status]}>{eventPointsStatusLabel[item.status]}</Badge></Group>
    <Text size="sm">{item.note}</Text>
    {['approved', 'closed'].includes(item.status) && <SitePublicationStatus kind="qr" id={item.eventId} version={item.updatedAt} />}
    {!mapped && <Alert color="orange" title="Site komitesi eşleştirilmemiş">{unitName(item.unitId)} biriminin sitedeki komitesi seçilmeden QR aktarılamaz. {can('external.firebase.manage') ? <Button component={Link} to="/yonetim/harici-firebase?sekme=kurulum" variant="subtle" size="xs">Komite eşlemesini tamamla</Button> : 'TechOps’tan bu komiteyi site bağlantısına eklemesini isteyin.'}</Alert>}
    <Button component={Link} to={`/etkinlikler/${item.eventId}?sekme=puan`} variant="light">Etkinliği ve puan önerisini aç</Button>
  </Stack></Card>;
}
