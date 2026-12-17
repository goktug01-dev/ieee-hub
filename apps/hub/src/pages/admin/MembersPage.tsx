import { ActionIcon, Avatar, Badge, Button, Group, Menu, SegmentedControl, Stack, Table, Text, TextInput } from '@mantine/core';
import { modals } from '@mantine/modals';
import { IconCheck, IconDoorExit, IconDots, IconPlayerPause, IconPlayerPlay, IconSearch, IconUserShield, IconX } from '@tabler/icons-react';
import { deleteDoc, doc, orderBy, serverTimestamp, updateDoc, where } from 'firebase/firestore';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AssignmentModal } from '../../components/AssignmentModal';
import { EmptyState, ErrorAlert, LoadMore, PageHeader, SectionLoader, notifyError, notifySuccess } from '../../components/ui';
import { db } from '../../firebase';
import { endAssignments } from '../../lib/assignments';
import { logAudit } from '../../lib/audit';
import { createTask } from '../../lib/ops';
import { useOrg } from '../../lib/org';
import { fmtDate } from '../../lib/format';
import { countDocs, useCollection, usePagedCollection } from '../../lib/hooks';
import type { Assignment, Member, MemberStatus } from '../../lib/types';
import { useAuth } from '../../auth/AuthContext';
import { SiteMembersPanel } from '../../components/SiteWorkflows';

const STATUS: Record<MemberStatus, { label: string; color: string }> = {
  pending: { label: 'Onay bekliyor', color: 'yellow' },
  active: { label: 'Aktif', color: 'green' },
  suspended: { label: 'Askıda', color: 'red' },
  left: { label: 'Ayrıldı', color: 'gray' },
};

const STATUSES = Object.keys(STATUS) as MemberStatus[];

export function MembersPage() {
  const { user, orgSettings } = useAuth();
  const { units } = useOrg();
  const [filter, setFilter] = useState<string>('pending');
  const [membershipSystem, setMembershipSystem] = useState('hub');
  const [q, setQ] = useState('');
  const [assignFor, setAssignFor] = useState<string | null>(null);
  // Durum filtresi sunucuda uygulanır. Arama ise seçili durumdaki tüm üyelerde yapılmalıdır (Firestore alt metin
  // araması yapmaz); tamamı yalnız arama kutusu doluyken okunur.
  const search = q.trim().toLocaleLowerCase('tr');
  const constraints = [...(filter === 'all' ? [] : [where('status', '==', filter)]), orderBy('createdAt', 'desc')];
  const paged = usePagedCollection<Member>(search ? null : 'members', constraints, `members|${filter}`);
  const searched = useCollection<Member>(search ? 'members' : null, constraints, `members-search|${filter}`);
  const members = search ? searched : paged;
  const asg = useCollection<Assignment>('assignments', [where('status', '==', 'active')], 'active-asg');

  const rolesOf = useMemo(() => {
    const m = new Map<string, Assignment[]>();
    asg.data.forEach((a) => m.set(a.uid, [...(m.get(a.uid) ?? []), a]));
    return m;
  }, [asg.data]);

  // Sayaçlar canlı değildir: açılışta, filtre değişince ve bu sayfadaki işlemlerden sonra yenilenir.
  const [counts, setCounts] = useState<Partial<Record<MemberStatus, number>>>({});
  const refreshCounts = useCallback(async () => {
    try {
      const values = await Promise.all(STATUSES.map((s) => countDocs('members', [where('status', '==', s)])));
      setCounts(Object.fromEntries(STATUSES.map((s, i) => [s, values[i]])));
    } catch (e) {
      console.warn('Üye sayıları alınamadı', e); // Sayaç yardımcı bilgidir; liste çalışmaya devam eder.
    }
  }, []);
  useEffect(() => void refreshCounts(), [refreshCounts, filter]);
  const countLabel = (label: string, s: MemberStatus) => (counts[s] === undefined ? label : `${label} (${counts[s]})`);

  const rows = search ? members.data.filter((m) => `${m.displayName} ${m.email}`.toLocaleLowerCase('tr').includes(search)) : members.data;

  const domainOk = (email: string) =>
    !orgSettings.allowedEmailDomains.length || orgSettings.allowedEmailDomains.some((d) => email.toLowerCase().endsWith(`@${d.toLowerCase()}`));

  const setStatus = async (m: Member, status: MemberStatus) => {
    try {
      await updateDoc(doc(db, 'members', m.uid), { status, updatedAt: serverTimestamp() });
      void refreshCounts();
      await logAudit(`member.${status}`, `members/${m.uid}`, { name: m.displayName, email: m.email });
      notifySuccess(`${m.displayName}: ${STATUS[status].label}`);
    } catch (e) {
      notifyError(e);
    }
  };

  const reject = (m: Member) =>
    modals.openConfirmModal({
      title: 'Başvuru silinsin mi?',
      children: <Text size="sm">{m.displayName} ({m.email}) kaydı silinir. Kişi tekrar giriş yaparsa yeni başvuru oluşur.</Text>,
      labels: { confirm: 'Sil', cancel: 'Vazgeç' },
      confirmProps: { color: 'red' },
      onConfirm: async () => {
        try {
          await deleteDoc(doc(db, 'members', m.uid));
          void refreshCounts();
          await logAudit('member.delete', `members/${m.uid}`, { name: m.displayName, email: m.email });
        } catch (e) {
          notifyError(e);
        }
      },
    });

  // Ayrılış (WP04-T07): görevler sonlanır, üyelik kapanır, harici erişimlerin kapatılması için kontrol listesi görevleri açılır.
  const offboard = (m: Member) =>
    modals.openConfirmModal({
      title: `${m.displayName} için ayrılış işlemi`,
      children: (
        <Text size="sm">
          Kişinin tüm aktif görevleri bugün itibarıyla sona erer, Hub üyeliği "Ayrıldı" olur ve Hub'a erişimi kapanır. Discord,
          Google Grupları, Drive ve diğer harici erişimlerin kapatılması için size kontrol listesi görevleri açılır (7 gün içinde).
        </Text>
      ),
      labels: { confirm: 'Ayrılışı başlat', cancel: 'Vazgeç' },
      confirmProps: { color: 'red' },
      onConfirm: async () => {
        try {
          const list = asg.data.filter((a) => a.uid === m.uid);
          if (list.length) await endAssignments(list, 'Ayrılış işlemi');
          await updateDoc(doc(db, 'members', m.uid), { status: 'left', updatedAt: serverTimestamp() });
          void refreshCounts();
          const home = list.find((a) => a.unitId !== 'branch');
          if (home) {
            const short = units.find((u) => u.id === home.unitId)?.shortCode ?? 'GRV';
            for (const sys of ['Discord sunucusu ve kanalları', 'Google Grupları', 'Drive paylaşımları', 'Diğer sistem hesapları (HeptaCert, WordPress, sosyal medya)']) {
              await createTask(
                {
                  title: `Erişim kapat: ${m.displayName} — ${sys}`,
                  description: 'Ayrılış işlemiyle otomatik oluşturuldu.',
                  unitId: home.unitId,
                  unitName: home.unitName,
                  projectId: null,
                  eventId: null,
                  assigneeUid: user!.uid,
                  assigneeName: user!.displayName ?? '',
                  supporterUids: [],
                  supporterNames: [],
                  startDate: new Date().toISOString().slice(0, 10),
                  dueDate: new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10),
                  priority: 'high',
                  status: 'todo',
                  doneCriteria: 'Erişim kaldırıldı ve envanterde işaretlendi',
                  fileLink: '',
                },
                short,
              ).catch(() => undefined);
            }
          }
          await logAudit('member.offboard', `members/${m.uid}`, { name: m.displayName, endedAssignments: list.length });
          notifySuccess(`${m.displayName}: ${list.length} görev sonlandırıldı, üyelik kapatıldı.`, 'Ayrılış tamamlandı');
        } catch (e) {
          notifyError(e);
        }
      },
    });

  return (
    <Stack>
      <PageHeader title="Üyeler" description="Hub’a giriş yapan kişiler önce onay bekler. Onaylanan üyeler dilekçe oluşturabilir ve görev alabilir." />
      <SegmentedControl value={membershipSystem} onChange={setMembershipSystem} data={[{ value: 'hub', label: 'Hub üyeleri' }, { value: 'site', label: 'Web sitesi üyeleri' }]} />
      {membershipSystem === 'site' ? <SiteMembersPanel /> : <>
      <Group wrap="wrap">
        <SegmentedControl
          value={filter}
          onChange={setFilter}
          data={[
            { value: 'pending', label: countLabel('Onay bekleyen', 'pending') },
            { value: 'active', label: countLabel('Aktif', 'active') },
            { value: 'suspended', label: countLabel('Askıda', 'suspended') },
            { value: 'left', label: countLabel('Ayrılan', 'left') },
            { value: 'all', label: 'Tümü' },
          ]}
        />
        <TextInput placeholder="Ad veya e-posta…" leftSection={<IconSearch size={16} />} value={q} onChange={(e) => setQ(e.currentTarget.value)} style={{ flex: '1 1 220px' }} />
      </Group>
      <ErrorAlert error={members.error} />
      {members.loading ? (
        <SectionLoader />
      ) : rows.length === 0 ? (
        <EmptyState title={search ? 'Aramayla eşleşen üye yok' : filter === 'pending' ? 'Onay bekleyen başvuru yok' : 'Üye bulunamadı'} />
      ) : (
        <>
        <Table.ScrollContainer minWidth={760}>
          <Table highlightOnHover verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Kişi</Table.Th>
                <Table.Th>Görevleri</Table.Th>
                <Table.Th>Kayıt</Table.Th>
                <Table.Th>Durum</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((m) => (
                <Table.Tr key={m.uid}>
                  <Table.Td>
                    <Group gap="sm" wrap="nowrap">
                      <Avatar src={m.photoURL ?? undefined} name={m.displayName} color="initials" radius="xl" />
                      <div>
                        <Text size="sm" fw={500}>
                          {m.displayName}
                        </Text>
                        <Text size="xs" c={domainOk(m.email) ? 'dimmed' : 'orange'}>
                          {m.email}
                          {!domainOk(m.email) && ' · izin verilen alan adı dışında'}
                        </Text>
                      </div>
                    </Group>
                  </Table.Td>
                  <Table.Td>
                    <Group gap={4}>
                      {(rolesOf.get(m.uid) ?? []).map((a) => (
                        <Badge key={a.roleId + a.unitId} size="sm" variant="outline">
                          {a.roleName}
                          {a.unitId !== 'branch' ? ` · ${a.unitName}` : ''}
                        </Badge>
                      ))}
                    </Group>
                  </Table.Td>
                  <Table.Td>
                    <Text size="sm">{fmtDate(m.createdAt)}</Text>
                  </Table.Td>
                  <Table.Td>
                    <Badge color={STATUS[m.status].color}>{STATUS[m.status].label}</Badge>
                  </Table.Td>
                  <Table.Td>
                    <Group gap={4} justify="flex-end" wrap="nowrap">
                      {m.status === 'pending' && (
                        <>
                          <Button size="xs" color="green" leftSection={<IconCheck size={14} />} onClick={() => void setStatus(m, 'active')}>
                            Onayla
                          </Button>
                          <Button size="xs" variant="subtle" color="red" leftSection={<IconX size={14} />} onClick={() => reject(m)}>
                            Reddet
                          </Button>
                        </>
                      )}
                      {m.status !== 'pending' && m.uid !== user?.uid && (
                        <Menu position="bottom-end">
                          <Menu.Target>
                            <ActionIcon variant="subtle" aria-label="İşlemler">
                              <IconDots size={16} />
                            </ActionIcon>
                          </Menu.Target>
                          <Menu.Dropdown>
                            {m.status === 'active' && (
                              <Menu.Item leftSection={<IconUserShield size={16} />} onClick={() => setAssignFor(m.uid)}>
                                Görev ata
                              </Menu.Item>
                            )}
                            {m.status === 'active' && (
                              <Menu.Item color="red" leftSection={<IconDoorExit size={16} />} onClick={() => offboard(m)}>
                                Ayrılış işlemi
                              </Menu.Item>
                            )}
                            {m.status === 'active' ? (
                              <Menu.Item color="red" leftSection={<IconPlayerPause size={16} />} onClick={() => void setStatus(m, 'suspended')}>
                                Üyeliği askıya al
                              </Menu.Item>
                            ) : (
                              <Menu.Item leftSection={<IconPlayerPlay size={16} />} onClick={() => void setStatus(m, 'active')}>
                                Yeniden etkinleştir
                              </Menu.Item>
                            )}
                          </Menu.Dropdown>
                        </Menu>
                      )}
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        {!search && (
          <LoadMore list={paged}>
            {rows.length} üye yüklendi{paged.hasMore ? '; daha eski kayıtlar var.' : '.'}
          </LoadMore>
        )}
        </>
      )}
      </>}
      <AssignmentModal opened={!!assignFor} onClose={() => setAssignFor(null)} presetUid={assignFor ?? undefined} />
    </Stack>
  );
}
