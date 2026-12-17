/**
 * Uçtan uca akış: gerçek istemci kodu + gerçek güvenlik kuralları (Firebase Emulator).
 * Çalıştırma: npm run test:e2e (kök dizinde)
 */
import { createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, updateProfile } from 'firebase/auth';
import { addDoc, doc, getDoc, getDocs, collection, orderBy, query, serverTimestamp, setDoc, updateDoc, where } from 'firebase/firestore';
import PizZip from 'pizzip';
import { beforeAll, describe, expect, it } from 'vitest';
import { auth, db } from '../firebase';
import { createAssignments } from '../lib/assignments';
import { calendarConstraints, datedEventConstraints, doneAheadConstraints, mergeEventLists, type EventListView } from '../lib/eventLists';
import { calendarItems, contentByStatusConstraints, contentCalendarConstraints, managedContentUnits, myContentConstraints, openContentConstraints, withAwaiting } from '../lib/contentLists';
import {
  decisionConstraints,
  decisionRows,
  draftReportConstraints,
  electionRows,
  feedbackRows,
  handoverRows,
  ledgerConstraints,
  ledgerMatches,
  ledgerOrder,
  memberDecisionConstraints,
  openElectionConstraints,
  openFeedbackConstraints,
  pointConstraints,
  reportRows,
  restrictionQueries,
  restrictionRows,
  submittedHandoverConstraints,
} from '../lib/recordLists';
import { countDocs, pageWindow, pagedQuery } from '../lib/hooks';
import { CONTENT_STATUS, EVENT_STATUS } from '../lib/opsLabels';
import type { BoardDecision } from '../lib/boards';
import type { EventPoints } from '../lib/siteWorkflow';
import type { ContentRequest, EventRestriction, Feedback, Handover, HubEvent, ReportSnapshot, SecretaryLedgerEntry } from '../lib/opsTypes';
import dayjs from 'dayjs';
import { applyAsVolunteer, decideVolunteer } from '../lib/ops';
import type { VolunteerApplication } from '../lib/opsTypes';
import {
  createDraft,
  decidePetition,
  renderPetitionDocx,
  resubmitPetition,
  submitPetition,
  withdrawPetition,
} from '../lib/petitions';
import { RoomConflictError, addDays, cancelBooking, createBooking, groupBookings, roomNow, slotId, type Room, type RoomSlot } from '../lib/rooms';
import { claimFounder, markSetupDone, seedOrganization } from '../lib/setup';
import type { Access, Assignment, Election, Petition, PetitionTemplate, PetitionVerification } from '../lib/types';

const PROJECT = 'demo-ieee-hub';
const PW = 'secret123';
const FOUNDER_EMAIL = 'techopsieee@gmail.com';
const FIRESTORE_PORT = Number(process.env.VITE_FIRESTORE_EMULATOR_PORT || 8080);
const AUTH_PORT = Number(process.env.VITE_AUTH_EMULATOR_PORT || 9099);
const run = process.env.FIRESTORE_EMULATOR_HOST ? describe : describe.skip;

const uids: Record<string, string> = {};
const emails: Record<string, string> = {};

async function register(key: string, name: string, email = `${key}@ogr.ikc.edu.tr`) {
  await signOut(auth);
  const c = await createUserWithEmailAndPassword(auth, email, PW);
  await updateProfile(c.user, { displayName: name });
  uids[key] = c.user.uid;
  emails[key] = email;
  return c.user.uid;
}

async function as(key: string) {
  await signOut(auth);
  await signInWithEmailAndPassword(auth, emails[key] ?? `${key}@ogr.ikc.edu.tr`, PW);
}

async function applyForMembership(key: string, name: string) {
  const uid = await register(key, name);
  await setDoc(doc(db, 'members', uid), {
    uid,
    displayName: name,
    email: `${key}@ogr.ikc.edu.tr`,
    photoURL: null,
    status: 'pending',
    createdAt: serverTimestamp(),
  });
}

/** Kurallar rastgele durumda kayıt açtırmaz; liste testlerinin verisi emülatörün yönetici erişimiyle yazılır. */
async function commit(writes: unknown[]) {
  const url = `http://127.0.0.1:${FIRESTORE_PORT}/v1/projects/${PROJECT}/databases/(default)/documents:commit`;
  const res = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer owner' }, body: JSON.stringify({ writes }) });
  if (!res.ok) throw new Error(await res.text());
}

const text = (v: string | null) => (v === null ? { nullValue: null } : { stringValue: v });

async function template(id: string) {
  const s = await getDoc(doc(db, 'petitionTemplates', id));
  return { id, ...(s.data() as PetitionTemplate) };
}

run('uçtan uca dilekçe akışı', () => {
  beforeAll(async () => {
    await fetch(`http://127.0.0.1:${FIRESTORE_PORT}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
    await fetch(`http://127.0.0.1:${AUTH_PORT}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
  });

  it('kurulum: kurucu yönetici, roller, birimler, örnek şablonlar', async () => {
    await register('baskan', 'Ayşe Başkan', FOUNDER_EMAIL);
    await claimFounder('Ayşe Başkan');
    await seedOrganization(
      {
        orgName: 'IEEE İKÇÜ Öğrenci Kolu',
        orgShortName: 'IEEE İKÇÜ',
        founderRoleId: 'baskan',
        includeSampleUnits: true,
        includeSampleTemplates: true,
      },
      () => undefined,
    );
    await markSetupDone();
    const t = await template('etkinlik-izin');
    expect(t.currentVersion).toBe(1);
    expect(t.active).toBe(true);
  });

  it('ikinci kişi kurucu olamaz; başvurular onay bekler', async () => {
    await applyForMembership('gs', 'Mehmet Sekreter');
    await expect(claimFounder('Mehmet Sekreter')).rejects.toThrow();
    await applyForMembership('cs', 'Zeynep CS Başkanı');
    await applyForMembership('uye', 'Can Üye');
    // Onaylanmamış üye organizasyon verisini okuyamaz
    await expect(getDocs(collection(db, 'units'))).rejects.toThrow();
  });

  it('yönetici üyeleri onaylar ve görev atar', async () => {
    await as('baskan');
    for (const k of ['gs', 'cs', 'uye']) await updateDoc(doc(db, 'members', uids[k]), { status: 'active' });
    const now = new Date();
    const start = { startsAt: (await import('firebase/firestore')).Timestamp.fromDate(now), endsAt: null, termId: null };
    const res = await createAssignments([
      { uid: uids.gs, memberName: 'Mehmet Sekreter', roleId: 'genel-sekreter', roleName: 'Genel Sekreter', unitId: 'branch', unitName: 'Kol Geneli', ...start },
      { uid: uids.cs, memberName: 'Zeynep CS Başkanı', roleId: 'birim-baskani', roleName: 'Başkan', unitId: 'cs', unitName: 'Computer Society', ...start },
    ]);
    expect(res.failed).toEqual([]);
    const acc = (await getDoc(doc(db, 'access', uids.cs))).data() as Access;
    expect(acc.tokens).toEqual(expect.arrayContaining(['role:cs__birim-baskani', 'unit:cs']));
  });

  it('sayfalı liste: kural filtresiyle pencere büyür, sıra korunur, son sayfada devamı yoktur', async () => {
    await as('uye');
    for (let i = 1; i <= 5; i++) {
      await addDoc(collection(db, 'feedback'), {
        byUid: uids.uye,
        byName: 'Can Üye',
        page: '/test',
        category: 'oneri',
        text: `Geri bildirim ${i}`,
        status: 'open',
        at: serverTimestamp(),
      });
    }
    const mine = [where('byUid', '==', uids.uye), orderBy('at', 'desc')];
    const read = async (pages: number) =>
      pageWindow((await getDocs(pagedQuery('feedback', mine, pages, 2))).docs.map((d) => d.data().text as string), pages, 2);

    // Art arda yazılan kayıtların sunucu zamanı eşit olabilir; Firestore eşitleri belge kimliğiyle sıralar.
    // Bu yüzden sabit bir sıra yerine her pencerenin tam sıralı sonucun başı olduğu doğrulanır.
    const full = await read(3);
    expect(full.hasMore).toBe(false);
    expect([...full.items].sort()).toEqual(['Geri bildirim 1', 'Geri bildirim 2', 'Geri bildirim 3', 'Geri bildirim 4', 'Geri bildirim 5']);
    expect(await read(1)).toEqual({ items: full.items.slice(0, 2), hasMore: true });
    expect(await read(2)).toEqual({ items: full.items.slice(0, 4), hasMore: true });
    // Kural filtresi olmadan aynı sayfalı sorgu reddedilir (limit yetki aşmaz).
    await expect(getDocs(pagedQuery('feedback', [orderBy('at', 'desc')], 1, 2))).rejects.toThrow();
  });

  it('üye listesi: durum filtresi sunucuda sayfalanır, sayaçlar listeyle tutarlıdır', async () => {
    await as('baskan');
    const active = [where('status', '==', 'active'), orderBy('createdAt', 'desc')];
    const read = async (pages: number) => pageWindow((await getDocs(pagedQuery('members', active, pages, 2))).docs.map((d) => d.id), pages, 2);
    expect((await read(1)).hasMore).toBe(true);
    const full = await read(2);
    expect([...full.items].sort()).toEqual([uids.baskan, uids.gs, uids.cs, uids.uye].sort());
    expect(full.hasMore).toBe(false);
    expect(await countDocs('members', [where('status', '==', 'active')])).toBe(4);
    expect(await countDocs('members', [where('status', '==', 'pending')])).toBe(0);
  });

  it('etkinlik görünümleri: sayfalı sorguların birleşimi tüm koleksiyonu süzmekle aynı sonucu verir', async () => {
    await as('uye');
    const now = Date.now();
    const name = (id: string) => `projects/${PROJECT}/databases/(default)/documents/events/${id}`;
    const seeds = Object.keys(EVENT_STATUS).flatMap((status, i) =>
      [-400, -30, -2, -1.2, -0.8, -0.1, 0.1, 1, 30, null].map((days, j) => {
        const at = days === null ? null : dayjs(now + days * 864e5);
        return { id: `view-${status}-${j}`, status, unitId: j % 2 ? 'cs' : 'ras', startsAt: at && ((i + j) % 2 ? at.format('YYYY-MM-DD HH:mm:ss') : at.toISOString()) };
      }),
    );
    await commit(
      seeds.map((e) => ({
        update: { name: name(e.id), fields: { status: text(e.status), unitId: text(e.unitId), startsAt: text(e.startsAt), createdAt: { timestampValue: new Date(now).toISOString() } } },
      })),
    );
    try {
      const rowsOf = async (q: Parameters<typeof getDocs>[0]) => (await getDocs(q)).docs.map((d) => ({ id: d.id, ...(d.data() as HubEvent) }));
      const col = collection(db, 'events');
      const everything = await rowsOf(col);
      const undated = await rowsOf(query(col, where('startsAt', '==', null)));
      const proposed = await rowsOf(query(col, where('status', '==', 'proposed')));
      const doneAhead = await rowsOf(query(col, ...doneAheadConstraints(now)));
      // Sayfalamadan önceki ekranın süzgeci (davranışın değişmediğini göstermek için aynen).
      const legacy = (view: EventListView, unit: string | null) =>
        everything
          .filter((e) => !unit || e.unitId === unit)
          .filter((e) => {
            const t = e.startsAt ? new Date(e.startsAt).getTime() : Infinity;
            if (view === 'upcoming') return !['rejected', 'cancelled', 'archived', 'reported'].includes(e.status) && (t >= now - 864e5 || e.status === 'proposed');
            if (view === 'past') return ['held', 'closing', 'reported', 'archived'].includes(e.status) || (t < now - 864e5 && e.status !== 'proposed');
            return true;
          })
          .map((e) => e.id)
          .sort();

      for (const unit of [null, 'cs']) {
        for (const view of ['upcoming', 'past', 'all'] as const) {
          const constraints = datedEventConstraints(view, unit, now);
          let pages = 1;
          let win = pageWindow(await rowsOf(pagedQuery('events', constraints, pages)), pages);
          while (win.hasMore) win = pageWindow(await rowsOf(pagedQuery('events', constraints, ++pages)), pages);
          const extras = view === 'upcoming' ? [undated, proposed] : view === 'past' ? [undated, doneAhead] : [];
          const ids = mergeEventLists([win.items, ...extras], view, unit, now).map((e) => e.id);
          expect(new Set(ids).size).toBe(ids.length);
          expect([...ids].sort(), `${view} / ${unit}`).toEqual(legacy(view, unit));
        }
      }

      const grid = dayjs(now).startOf('month').subtract(7, 'day');
      const month = (await rowsOf(query(col, ...calendarConstraints(grid)))).map((e) => e.id);
      const inGrid = everything.filter((e) => e.startsAt && dayjs(e.startsAt).valueOf() >= grid.valueOf() && dayjs(e.startsAt).valueOf() < grid.add(42, 'day').valueOf());
      expect(inGrid.length).toBeGreaterThan(0);
      expect(month).toEqual(expect.arrayContaining(inGrid.map((e) => e.id)));
      expect(month.length).toBeLessThan(everything.length);
    } finally {
      await commit(seeds.map((e) => ({ delete: name(e.id) })));
    }
  });

  it('içerik talepleri: pano, "taleplerim" ve takvim sorguları tüm koleksiyonu süzmekle aynı sonucu verir', async () => {
    const now = dayjs();
    const name = (id: string) => `projects/${PROJECT}/databases/(default)/documents/contentRequests/${id}`;
    const day = (n: number | null) => (n === null ? null : now.add(n, 'day').format('YYYY-MM-DD'));
    const dates: [number | null, number | null][] = [[null, null], [null, 0], [0, null], [0, 200], [200, 0], [-200, 1], [1, -200], [null, -200]];
    const seeds = Object.keys(CONTENT_STATUS).flatMap((status, i) =>
      dates.map(([scheduled, desired], j) => ({
        id: `cr-${status}-${j}`,
        fields: {
          status: text(status),
          requestedBy: text(j % 3 === 0 ? uids.uye : j % 3 === 1 ? uids.cs : 'baska'),
          requestingUnitId: text(['cs', 'ras', 'branch'][(i + j) % 3]),
          scheduledDate: text(day(scheduled)),
          desiredPublishDate: text(day(desired)),
          createdAt: { timestampValue: now.subtract(i * 10 + j, 'hour').toISOString() },
        },
      })),
    );
    await commit(seeds.map((s) => ({ update: { name: name(s.id), fields: s.fields } })));
    try {
      const rowsOf = async (q: Parameters<typeof getDocs>[0]) => (await getDocs(q)).docs.map((d) => ({ id: d.id, ...(d.data() as ContentRequest) }));
      const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
      for (const who of ['uye', 'cs', 'baskan']) {
        await as(who);
        const access = (await getDoc(doc(db, 'access', uids[who]))).data() as Access | undefined;
        const col = collection(db, 'contentRequests');
        const everything = await rowsOf(query(col, orderBy('createdAt', 'desc')));
        const units = managedContentUnits(access ?? null);
        expect(units, who).toEqual(who === 'baskan' ? null : who === 'cs' ? ['cs'] : []);

        // Sayfalamadan önceki ekranın süzgeci, aynı sırayla.
        const manages = (r: ContentRequest) => units === null || units.includes(r.requestingUnitId);
        const legacyMine = everything.filter((r) => r.requestedBy === uids[who] || manages(r));
        const constraints = myContentConstraints(uids[who], units);
        const read = async (pages: number) => pageWindow(await rowsOf(pagedQuery('contentRequests', constraints, pages, 5)), pages, 5);
        const first = await read(1);
        expect(ids(first.items), who).toEqual(ids(legacyMine.slice(0, 5)));
        expect(first.hasMore).toBe(true);
        let pages = 1;
        let win = first;
        while (win.hasMore) win = await read(++pages);
        expect(ids(win.items), who).toEqual(ids(legacyMine));
        expect(await countDocs('contentRequests', constraints)).toBe(legacyMine.length);

        // Yönetilen birimin onay bekleyen talepleri ilk sayfada olmasa da görünür ve yinelenmez.
        const awaiting = await rowsOf(query(col, ...contentByStatusConstraints('awaiting_approval')));
        const shown = ids(withAwaiting(first.items, awaiting, units));
        expect(new Set(shown).size).toBe(shown.length);
        expect(shown).toEqual(expect.arrayContaining(ids(legacyMine.filter((r) => r.status === 'awaiting_approval' && manages(r)))));
        expect(ids(legacyMine)).toEqual(expect.arrayContaining(shown));

        const board = [...(await rowsOf(query(col, ...openContentConstraints()))), ...(await rowsOf(query(col, ...contentByStatusConstraints('published'))))];
        expect(ids(board).sort()).toEqual(ids(everything.filter((r) => !['rejected', 'cancelled'].includes(r.status))).sort());

        const month = now.startOf('month');
        const grid = month.subtract((month.day() + 6) % 7, 'day');
        const fields = ['scheduledDate', 'desiredPublishDate'] as const;
        const items = calendarItems(await Promise.all(fields.map((f) => rowsOf(query(col, ...contentCalendarConstraints(f, grid))))), grid);
        const gridDays = Array.from({ length: 42 }, (_, i) => grid.add(i, 'day').format('YYYY-MM-DD'));
        const legacyCalendar = everything
          .filter((r) => !['rejected', 'cancelled'].includes(r.status) && gridDays.includes((r.scheduledDate ?? r.desiredPublishDate) as string))
          .map((r) => `${r.id}@${r.scheduledDate ?? r.desiredPublishDate}`);
        expect(legacyCalendar.length).toBeGreaterThan(0);
        expect(items.map((x) => `${x.r.id}@${x.date}`).sort()).toEqual(legacyCalendar.sort());
      }
    } finally {
      await commit(seeds.map((s) => ({ delete: name(s.id) })));
    }
  });

  it('seçimler: işlem bekleyen eski seçim ilk sayfada görünür, tamamı yüklenince sıra ve kayıtlar aynıdır', async () => {
    const name = (id: string) => `projects/${PROJECT}/databases/(default)/documents/elections/${id}`;
    const statuses = ['applied', 'cancelled', 'applied', 'applied', 'cancelled', 'applied', 'draft', 'nominations', 'voting', 'completed', 'applied'];
    const seeds = statuses.map((status, i) => ({ id: `el-${i}`, status, createdAt: { timestampValue: dayjs().subtract(i, 'day').toISOString() } }));
    await commit(seeds.map((e) => ({ update: { name: name(e.id), fields: { status: text(e.status), title: text(e.id), createdAt: e.createdAt } } })));
    try {
      await as('baskan');
      const rowsOf = async (q: Parameters<typeof getDocs>[0]) => (await getDocs(q)).docs.map((d) => ({ id: d.id, ...(d.data() as Election) }));
      const open = await rowsOf(query(collection(db, 'elections'), ...openElectionConstraints()));
      const read = async (pages: number) => pageWindow(await rowsOf(pagedQuery('elections', [orderBy('createdAt', 'desc')], pages, 4)), pages, 4);
      const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
      const first = await read(1);
      expect(first.hasMore).toBe(true);
      expect(ids(electionRows(first.items, open))).toEqual(['el-6', 'el-7', 'el-8', 'el-9', 'el-0', 'el-1', 'el-2', 'el-3']);
      const last = await read(3);
      expect(last.hasMore).toBe(false);
      expect(ids(electionRows(last.items, open))).toEqual(ids(seeds));
    } finally {
      await commit(seeds.map((e) => ({ delete: name(e.id) })));
    }
  });

  it('sekreterlik defteri: sunucu filtreleri eski süzgeçle aynı sonucu verir, yetkisiz kişi okuyamaz', async () => {
    const name = (id: string) => `projects/${PROJECT}/databases/(default)/documents/secretaryLedger/${id}`;
    const kinds = ['meeting', 'incoming', 'note'];
    const units = ['branch', 'cs'];
    const seeds = Array.from({ length: 24 }, (_, i) => ({
      id: `lg-${i}`,
      kind: kinds[i % 3],
      unitId: units[Math.floor(i / 3) % 2],
      date: dayjs('2026-01-01').add((i * 7) % 24, 'day').format('YYYY-MM-DD'),
      title: i % 4 ? `Kayıt ${i}` : `İÇERİK ${i}`,
      referenceNo: `S-${i}`,
      summary: i % 5 ? '' : 'Özel IŞIK notu',
    }));
    await commit(seeds.map(({ id, ...f }) => ({ update: { name: name(id), fields: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, text(v)])) } })));
    try {
      await as('gs');
      const rowsOf = async (q: Parameters<typeof getDocs>[0]) => (await getDocs(q)).docs.map((d) => ({ id: d.id, ...(d.data() as SecretaryLedgerEntry) }));
      const everything = await rowsOf(query(collection(db, 'secretaryLedger'), orderBy('date', 'desc')));
      expect(everything.length).toBe(seeds.length);
      for (const kind of [null, ...kinds]) {
        for (const unit of [null, ...units]) {
          const constraints = ledgerConstraints(kind, unit);
          let pages = 1;
          let win = pageWindow(await rowsOf(pagedQuery('secretaryLedger', constraints, pages, 3)), pages, 3);
          while (win.hasMore) win = pageWindow(await rowsOf(pagedQuery('secretaryLedger', constraints, ++pages, 3)), pages, 3);
          for (const needle of ['', 'içerik', 'ışık', 's-1']) {
            // Sayfalamadan önceki ekranın süzgeci.
            const legacy = everything.filter((e) => (!kind || e.kind === kind) && (!unit || e.unitId === unit)
              && (!needle || `${e.title} ${e.referenceNo} ${e.summary}`.toLocaleLowerCase('tr').includes(needle)));
            expect(win.items.filter((e) => ledgerMatches(e, needle)).map((e) => e.id), `${kind}/${unit}/${needle}`).toEqual(legacy.map((e) => e.id));
          }
        }
      }
      await as('uye');
      await expect(getDocs(pagedQuery('secretaryLedger', ledgerConstraints(null, null), 1))).rejects.toThrow();
    } finally {
      await commit(seeds.map((e) => ({ delete: name(e.id) })));
    }
  });

  it('etkinlik kısıtlamaları: görünüm sorguları eski süzgeçle aynı sonucu verir, yetkisiz kişi okuyamaz', async () => {
    const name = (id: string) => `projects/${PROJECT}/databases/(default)/documents/eventRestrictions/${id}`;
    const today = new Date().toISOString().slice(0, 10);
    const day = (n: number) => dayjs(today).add(n, 'day').format('YYYY-MM-DD');
    const seeds = [true, false].flatMap((active) =>
      ['blocked', 'watch'].flatMap((level) =>
        [null, null, null, day(-400), day(-1), day(0), day(1), day(400)].map((endsOn) => ({ active, level, endsOn })),
      ),
    ).map((r, i) => ({ ...r, id: `er-${i}`, createdAt: dayjs().subtract((i * 13) % 32, 'day').toISOString() }));
    await commit(
      seeds.map((r) => ({
        update: {
          name: name(r.id),
          fields: { active: { booleanValue: r.active }, level: text(r.level), endsOn: text(r.endsOn), personName: text(r.id), email: text('a@b.c'), reason: text('x'), createdAt: { timestampValue: r.createdAt } },
        },
      })),
    );
    try {
      await as('baskan');
      const rowsOf = async (q: Parameters<typeof getDocs>[0]) => (await getDocs(q)).docs.map((d) => ({ id: d.id, ...(d.data() as EventRestriction) }));
      const col = collection(db, 'eventRestrictions');
      const everything = await rowsOf(query(col, orderBy('createdAt', 'desc')));
      expect(everything.length).toBe(seeds.length);
      for (const view of ['active', 'blocked', 'watch', 'history', 'all'] as const) {
        // Sayfalamadan önceki ekranın süzgeci.
        const legacy = everything.filter((item) => {
          const isCurrent = item.active && (!item.endsOn || item.endsOn >= today);
          if (view === 'active' && !isCurrent) return false;
          if (view === 'blocked' && (!isCurrent || item.level !== 'blocked')) return false;
          if (view === 'watch' && (!isCurrent || item.level !== 'watch')) return false;
          return !(view === 'history' && isCurrent);
        });
        const { main, extra } = restrictionQueries(view, today);
        const dated = extra ? await rowsOf(query(col, ...extra)) : [];
        let pages = 1;
        let win = pageWindow(await rowsOf(pagedQuery('eventRestrictions', main, pages, 2)), pages, 2);
        expect(win.hasMore, view).toBe(true);
        // İlk sayfada da süreli kayıtların tamamı görünür.
        expect(restrictionRows(win.items, dated, view, today).map((r) => r.id)).toEqual(expect.arrayContaining(view === 'all' ? [] : legacy.filter((r) => r.active && r.endsOn).map((r) => r.id)));
        while (win.hasMore) win = pageWindow(await rowsOf(pagedQuery('eventRestrictions', main, ++pages, 2)), pages, 2);
        expect(restrictionRows(win.items, dated, view, today).map((r) => r.id), view).toEqual(legacy.map((r) => r.id));
      }
      await as('uye');
      await expect(getDocs(pagedQuery('eventRestrictions', restrictionQueries('active', today).main, 1))).rejects.toThrow();
    } finally {
      await commit(seeds.map((r) => ({ delete: name(r.id) })));
    }
  });

  it('devir paketleri ve rapor arşivi: işlem bekleyen eski kayıt ilk sayfada görünür, tamamı yüklenince sıra aynıdır', async () => {
    const name = (id: string) => `projects/${PROJECT}/databases/(default)/documents/${id}`;
    const at = (i: number) => ({ timestampValue: dayjs().subtract(i, 'day').toISOString() });
    const handovers = ['accepted', 'draft', 'accepted', 'accepted', 'submitted', 'accepted', 'submitted'].map((status, i) => ({ id: `ho-${i}`, status, time: at(i) }));
    const reports = ['approved', 'approved', 'draft', 'approved', 'approved', 'draft', 'approved'].map((status, i) => ({ id: `rp-${i}`, status, time: at(i) }));
    await commit([
      ...handovers.map((h) => ({ update: { name: name(`handovers/${h.id}`), fields: { status: text(h.status), authorUid: text('x'), visibleTo: { arrayValue: {} }, updatedAt: h.time } } })),
      ...reports.map((r) => ({ update: { name: name(`reports/${r.id}`), fields: { status: text(r.status), title: text(r.id), generatedAt: r.time } } })),
    ]);
    try {
      await as('baskan');
      const rowsOf = async <T,>(q: Parameters<typeof getDocs>[0]) => (await getDocs(q)).docs.map((d) => ({ id: d.id, ...(d.data() as T) }));
      const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
      const page = async <T,>(path: string, field: string, pages: number) => pageWindow(await rowsOf<T>(pagedQuery(path, [orderBy(field, 'desc')], pages, 3)), pages, 3);

      const submitted = await rowsOf<Handover>(query(collection(db, 'handovers'), ...submittedHandoverConstraints()));
      expect(ids(handoverRows((await page<Handover>('handovers', 'updatedAt', 1)).items, submitted))).toEqual(['ho-4', 'ho-6', 'ho-0', 'ho-1', 'ho-2']);
      expect(ids(handoverRows((await page<Handover>('handovers', 'updatedAt', 3)).items, submitted))).toEqual(ids(handovers));

      const drafts = await rowsOf<ReportSnapshot>(query(collection(db, 'reports'), ...draftReportConstraints()));
      expect(ids(reportRows((await page<ReportSnapshot>('reports', 'generatedAt', 1)).items, drafts))).toEqual(['rp-5', 'rp-0', 'rp-1', 'rp-2']);
      expect(ids(reportRows((await page<ReportSnapshot>('reports', 'generatedAt', 3)).items, drafts))).toEqual(ids(reports));

      // Yönetici olmayan kişi sayfalı sorguyla da tüm paketleri veya raporları okuyamaz.
      await as('uye');
      await expect(getDocs(pagedQuery('handovers', [orderBy('updatedAt', 'desc')], 1))).rejects.toThrow();
      await expect(getDocs(pagedQuery('reports', [orderBy('generatedAt', 'desc')], 1))).rejects.toThrow();
    } finally {
      await commit([...handovers.map((h) => ({ delete: name(`handovers/${h.id}`) })), ...reports.map((r) => ({ delete: name(`reports/${r.id}`) }))]);
    }
  });

  it('karar defteri: yönetici sayfaları ve üye sorguları eski süzgeçle aynı kayıtları, yazdırma aynı sırayı verir', async () => {
    const name = (id: string) => `projects/${PROJECT}/databases/(default)/documents/boardDecisions/${id}`;
    const seeds = ([2024, 2025, 2026] as const).flatMap((year, y) =>
      (['yk', 'ik', 'joint'] as const).flatMap((board, b) =>
        [1, 2, 3, 4].map((seq) => ({
          id: `bd-${year}-${board}-${seq}`, year, board, seq, hidden: (seq + b) % 2 === 0, mine: seq === 4,
          createdAt: dayjs('2024-01-01').add(y * 365 + seq * 10 + b, 'day').toISOString(),
        })),
      ),
    );
    await commit(
      seeds.map((d) => ({
        update: {
          name: name(d.id),
          fields: {
            year: { integerValue: String(d.year) }, seq: { integerValue: String(d.seq) }, board: text(d.board), number: text(`${d.board}-${d.year}/${d.seq}`),
            title: text(`BÜTÇE ${d.seq}`), text: text('metin'), visibility: text(d.hidden ? 'board' : 'members'),
            visibleUids: { arrayValue: { values: d.mine ? [text(uids.uye)] : [] } }, createdAt: { timestampValue: d.createdAt },
          },
        },
      })),
    );
    try {
      const rowsOf = async (q: Parameters<typeof getDocs>[0]) => (await getDocs(q)).docs.map((d) => ({ id: d.id, ...(d.data() as BoardDecision) }));
      const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
      const col = collection(db, 'boardDecisions');
      // Sayfalamadan önceki ekranın süzgeci ve sırası.
      const legacy = (all: (BoardDecision & { id: string })[], board: string, year: number | null, q: string) =>
        all
          .filter((item) => (board === 'all' || item.board === board) && (!year || item.year === year))
          .filter((item) => !q || `${item.number} ${item.title} ${item.text}`.toLocaleLowerCase('tr-TR').includes(q))
          .sort((a, b) => (a.board === b.board ? a.year - b.year || a.seq - b.seq : a.board.localeCompare(b.board)));
      const cases = ['all', 'yk', 'ik', 'joint'].flatMap((board) => [null, 2025, 2026].flatMap((year) => ['', 'bütçe 2'].map((q) => ({ board, year, q }))));

      await as('gs');
      const everything = await rowsOf(col);
      expect(everything.length).toBe(seeds.length);
      for (const { board, year, q } of cases) {
        const constraints = decisionConstraints(board, year);
        let pages = 1;
        let win = pageWindow(await rowsOf(pagedQuery('boardDecisions', constraints, pages, 3)), pages, 3);
        expect(win.hasMore).toBe(true);
        while (win.hasMore) win = pageWindow(await rowsOf(pagedQuery('boardDecisions', constraints, ++pages, 3)), pages, 3);
        expect(ids(ledgerOrder(decisionRows([win.items], board, q))), `${board}/${year}/${q}`).toEqual(ids(legacy(everything, board, year, q)));
      }
      // Ekranda en son işlenen karar önce gelir.
      expect(ids(decisionRows([everything], 'yk', ''))[0]).toBe('bd-2026-yk-4');

      await as('uye');
      const allowed = everything.filter((d) => d.visibility === 'members' || d.visibleUids.includes(uids.uye));
      expect(allowed.length).toBeLessThan(everything.length);
      for (const { board, year, q } of cases) {
        const { open, own } = memberDecisionConstraints(uids.uye, year);
        const rows = decisionRows([await rowsOf(query(col, ...open)), await rowsOf(query(col, ...own))], board, q);
        expect(ids(ledgerOrder(rows)), `üye ${board}/${year}/${q}`).toEqual(ids(legacy(allowed, board, year, q)));
      }
      await expect(getDocs(pagedQuery('boardDecisions', decisionConstraints('all', 2026), 1))).rejects.toThrow();
    } finally {
      await commit(seeds.map((d) => ({ delete: name(d.id) })));
    }
  });

  it('puan önerileri ve destek talepleri: görünümler eski süzgeçle aynıdır, yanıt bekleyen eski talep ilk sayfadadır', async () => {
    const name = (id: string) => `projects/${PROJECT}/databases/(default)/documents/${id}`;
    const at = (i: number) => ({ timestampValue: dayjs().add(1, 'hour').subtract(i, 'day').toISOString() });
    const points = Array.from({ length: 12 }, (_, i) => ({ id: `pt-${i}`, status: ['requested', 'returned', 'approved', 'closed'][i % 4], time: at((i * 5) % 12) }));
    const tickets = ['resolved', 'resolved', 'resolved', 'open', 'resolved', 'open'].map((status, i) => ({ id: `fb-${i}`, status, time: at(i) }));
    await commit([
      ...points.map((p) => ({ update: { name: name(`eventPointRequests/${p.id}`), fields: { status: text(p.status), eventId: text(p.id), updatedAt: p.time } } })),
      ...tickets.map((t) => ({ update: { name: name(`feedback/${t.id}`), fields: { status: text(t.status), byUid: text('x'), at: t.time } } })),
    ]);
    try {
      await as('baskan');
      const rowsOf = async <T,>(q: Parameters<typeof getDocs>[0]) => (await getDocs(q)).docs.map((d) => ({ id: d.id, ...(d.data() as T) }));
      const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
      const everything = await rowsOf<EventPoints>(collection(db, 'eventPointRequests'));
      for (const view of ['pending', 'approved', 'all'] as const) {
        const legacy = everything
          .filter((item) => view === 'all' || (view === 'pending' ? item.status === 'requested' : ['approved', 'closed'].includes(item.status)))
          .sort((a, b) => b.updatedAt.toMillis() - a.updatedAt.toMillis());
        const read = async (pages: number) => pageWindow(await rowsOf<EventPoints>(pagedQuery('eventPointRequests', pointConstraints(view), pages, 2)), pages, 2);
        expect(await read(1).then((w) => [ids(w.items), w.hasMore]), view).toEqual([ids(legacy.slice(0, 2)), true]);
        expect(ids((await read(6)).items), view).toEqual(ids(legacy));
      }
      expect(await countDocs('eventPointRequests', [where('status', '==', 'requested')])).toBe(3);

      const newest = (pages: number) => rowsOf<Feedback>(pagedQuery('feedback', [orderBy('at', 'desc')], pages, 2));
      const open = await rowsOf<Feedback>(query(collection(db, 'feedback'), ...openFeedbackConstraints()));
      const first = ids(feedbackRows(pageWindow(await newest(1), 1, 2).items, open));
      expect(first).toEqual(expect.arrayContaining(['fb-3', 'fb-5']));
      expect(new Set(first).size).toBe(first.length);
      // Önceki testin kayıtlarıyla birlikte tamamı yüklenince sıra yalnız tarihe göredir.
      const full = pageWindow(await newest(20), 20, 2);
      expect(full.hasMore).toBe(false);
      expect(ids(feedbackRows(full.items, open))).toEqual(ids(full.items));
    } finally {
      await commit([...points.map((p) => ({ delete: name(`eventPointRequests/${p.id}`) })), ...tickets.map((t) => ({ delete: name(`feedback/${t.id}`) }))]);
    }
  });

  let petitionId = '';

  it('üye komite dilekçesi oluşturur ve gönderir (evrak no atanır)', async () => {
    await as('uye');
    const t = await template('etkinlik-izin');
    petitionId = await createDraft({
      template: t,
      unitId: 'cs',
      unitName: 'Computer Society',
      title: 'Yapay Zekâ Günü',
      data: { etkinlik_adi: 'Yapay Zekâ Günü', etkinlik_tarihi: '2026-10-12', etkinlik_yeri: 'A Blok', aciklama: 'Açıklama' },
    });
    const no = await submitPetition(
      petitionId,
      { etkinlik_adi: 'Yapay Zekâ Günü', etkinlik_tarihi: '2026-10-12', etkinlik_yeri: 'A Blok', aciklama: 'Açıklama' },
      'Yapay Zekâ Günü',
    );
    expect(no).toBe(`IEEEIKCU-${new Date().getUTCFullYear()}-ETK-0001`);
  });

  it('dilekçe sahibi kendi dilekçesini onaylayamaz; sıra dışı rol onaylayamaz', async () => {
    await expect(
      decidePetition({ petitionId, decision: 'approve', roleId: 'birim-baskani', roleName: 'Başkan', unitName: 'CS', comment: '' }),
    ).rejects.toThrow();
    await as('gs');
    await expect(
      decidePetition({ petitionId, decision: 'approve', roleId: 'genel-sekreter', roleName: 'Genel Sekreter', unitName: 'Kol Geneli', comment: '' }),
    ).rejects.toThrow();
  });

  it('komite başkanı onay kutusunda görür ve onaylar', async () => {
    await as('cs');
    const acc = (await getDoc(doc(db, 'access', uids.cs))).data() as Access;
    const inbox = await getDocs(
      query(collection(db, 'petitions'), where('visibleTo', 'array-contains-any', acc.tokens), where('status', '==', 'pending')),
    );
    expect(inbox.docs.map((d) => d.id)).toContain(petitionId);
    await decidePetition({ petitionId, decision: 'approve', roleId: 'birim-baskani', roleName: 'Başkan', unitName: 'Computer Society', comment: 'Uygundur' });
  });

  it('GS ve Başkan onaylar; belge ve doğrulama kaydı tutarlı', async () => {
    await as('gs');
    await decidePetition({ petitionId, decision: 'approve', roleId: 'genel-sekreter', roleName: 'Genel Sekreter', unitName: 'Kol Geneli', comment: '' });
    await as('baskan');
    await decidePetition({ petitionId, decision: 'approve', roleId: 'baskan', roleName: 'Öğrenci Kolu Başkanı', unitName: 'Kol Geneli', comment: '' });

    const p = (await getDoc(doc(db, 'petitions', petitionId))).data() as Petition;
    expect(p.status).toBe('approved');
    expect(p.approvals).toHaveLength(3);

    const blob = await renderPetitionDocx(p, { orgName: 'IEEE İKÇÜ', settings: null });
    const xml = new PizZip(await blob.arrayBuffer()).file('word/document.xml')!.asText();
    expect(xml).toContain(p.documentNo!);
    expect(xml).toContain('Zeynep CS Başkanı');
    expect(xml).toContain('12.10.2026');

    await signOut(auth);
    const v = (await getDoc(doc(db, 'petitionVerifications', p.verificationCode!))).data() as PetitionVerification;
    expect(v.status).toBe('approved');
    expect(v.approvals).toHaveLength(3);
    expect(v.documentNo).toBe(p.documentNo);
  });

  it('iade → düzeltme → aynı numarayla yeniden gönderim → geri çekme', async () => {
    await as('uye');
    const t = await template('etkinlik-izin');
    const data = { etkinlik_adi: 'Atölye', etkinlik_tarihi: '2026-11-01', etkinlik_yeri: 'B Blok', aciklama: 'x' };
    const id = await createDraft({ template: t, unitId: 'cs', unitName: 'Computer Society', title: 'Atölye', data });
    const no = await submitPetition(id, data, 'Atölye');
    expect(no.endsWith('-0002')).toBe(true);

    await as('cs');
    await expect(
      decidePetition({ petitionId: id, decision: 'return', roleId: 'birim-baskani', roleName: 'Başkan', unitName: 'CS', comment: '' }),
    ).rejects.toThrow();
    await decidePetition({ petitionId: id, decision: 'return', roleId: 'birim-baskani', roleName: 'Başkan', unitName: 'CS', comment: 'Tarihi düzeltin' });

    await as('uye');
    await resubmitPetition(id, { ...data, etkinlik_tarihi: '2026-11-08' }, 'Atölye');
    let p = (await getDoc(doc(db, 'petitions', id))).data() as Petition;
    expect(p.status).toBe('pending');
    expect(p.revision).toBe(2);
    expect(p.documentNo).toBe(no);

    await withdrawPetition(id);
    p = (await getDoc(doc(db, 'petitions', id))).data() as Petition;
    expect(p.status).toBe('withdrawn');
  });

  it('gönüllü başvurusu: birim başkanı kabul eder; rol, birim panosu ve oryantasyon görevleri oluşur', async () => {
    await applyForMembership('vol', 'Vera Gönüllü');
    await as('baskan');
    await updateDoc(doc(db, 'members', uids.vol), { status: 'active' });
    await as('vol');
    await applyAsVolunteer({ unitId: 'cs', unitName: 'Computer Society', motivation: 'Etkinlik organizasyonunda görev almak istiyorum.', availability: '' });
    await expect(getDocs(query(collection(db, 'tasks'), where('unitId', '==', 'cs')))).rejects.toThrow();

    await as('cs');
    const apps = await getDocs(query(collection(db, 'volunteerApplications'), where('unitId', '==', 'cs')));
    const app = { id: apps.docs[0].id, ...(apps.docs[0].data() as VolunteerApplication) };
    const r = await decideVolunteer(app, true, 'Hoş geldin', 'CS');
    expect(r.orientationTasks).toBe(4);

    await as('vol');
    const acc = (await getDoc(doc(db, 'access', uids.vol))).data() as Access;
    expect(acc.tokens).toContain('role:cs__gonullu');
    expect(acc.perms).toEqual({});
    const board = await getDocs(query(collection(db, 'tasks'), where('unitId', '==', 'cs')));
    expect(board.size).toBeGreaterThanOrEqual(4);
    const mine = await getDocs(query(collection(db, 'tasks'), where('assigneeUid', '==', uids.vol)));
    expect(mine.size).toBe(4);
  });

  it('görev, proje ve etkinlik seçimleri: durumla daraltılan okuma üye yetkisiyle çalışır ve kayıt kaçırmaz', async () => {
    const w = await import('../lib/workLists');
    const { countDocs, pagedQuery } = await import('../lib/hooks');
    const DAY = 864e5;
    const now = Date.now();
    const stamp = (days: number) => ({ timestampValue: new Date(now + days * DAY).toISOString() });
    const put = (path: string, fields: object) => ({ update: { name: `projects/${PROJECT}/databases/(default)/documents/${path}`, fields } });
    const task = (id: string, status: string, owner: string, helpers: string[], days: number, projectId: string | null = null) =>
      put(`tasks/wl-${id}`, { code: text(id), title: text(id), unitId: text('cs'), status: text(status), assigneeUid: text(owner), supporterUids: { arrayValue: { values: helpers.map(text) } }, projectId: text(projectId), updatedAt: stamp(days) });
    const event = (id: string, status: string, startsAt: string | null, unitId = 'cs') => put(`events/wl-${id}`, { code: text(id), name: text(id), unitId: text(unitId), status: text(status), startsAt: text(startsAt), createdAt: stamp(-1) });
    const fixtures = [
      ...(['todo', 'in_progress', 'blocked', 'done', 'cancelled'] as const).map((s, i) => task(`benim-${s}`, s, uids.uye, [], -i, 'wl-p1')),
      task('destek-acik', 'todo', uids.cs, [uids.uye], -900),
      task('destek-biten', 'done', uids.cs, [uids.uye], -1),
      task('ikisi', 'done', uids.uye, [uids.uye], -2),
      task('baskasi', 'todo', uids.cs, [], -3),
      ...['planning', 'active', 'completed', 'cancelled'].map((s, i) => put(`projects/wl-p${i}`, { name: text(s), unitId: text('cs'), ownerUid: text('x'), status: text(s), updatedAt: stamp(-i) })),
      event('eski-biten', 'archived', '2019-05-01 10:00:00'),
      event('eski-acik', 'closing', '2019-05-01 10:00:00'),
      event('tarihsiz', 'proposed', null),
      event('donemde', 'reported', new Date(now - 5 * DAY).toISOString()),
      event('baska-birim', 'planning', new Date(now).toISOString(), 'ras'),
    ];
    await commit(fixtures);

    await as('uye');
    type Row = { id: string; status: string; projectId?: string | null };
    const read = async (path: string, constraints: Parameters<typeof query>[1][]) => (await getDocs(query(collection(db, path), ...constraints))).docs.map((d) => ({ id: d.id, ...d.data() }) as Row);
    const ids = (rows: Row[]) => rows.map((r) => r.id).filter((id) => id.startsWith('wl-')).sort();
    const pick = (rows: Row[], statuses: string[]) => ids(rows.filter((r) => statuses.includes(r.status)));

    // Kişinin görevleri: açık + biten, eski tam okumanın aynısıdır.
    const every = { assignee: await read('tasks', [where('assigneeUid', '==', uids.uye)]), supporter: await read('tasks', [where('supporterUids', 'array-contains', uids.uye)]) };
    for (const link of ['assignee', 'supporter'] as const) {
      expect(ids(await read('tasks', w.openTasksOf(link, uids.uye)))).toEqual(pick(every[link], w.OPEN_TASK_STATUSES));
      expect(ids(await read('tasks', w.closedTasksOf(link, uids.uye)))).toEqual(pick(every[link], w.CLOSED_TASK_STATUSES));
    }
    expect(every.assignee.length).toBeGreaterThan(5);
    const closedPage = await getDocs(pagedQuery('tasks', w.closedTasksOf('assignee', uids.uye), 1, 2));
    expect(closedPage.docs.map((d) => d.id)).toEqual(['wl-ikisi', 'wl-benim-done', 'wl-benim-cancelled']);

    // Birim panosu, projeler ve proje ilerlemesi: birim üyesi olmayana kapalı, izinsiz birim gönüllüsüne açıktır.
    await expect(read('tasks', w.unitOpenTasks('cs'))).rejects.toThrow();
    await as('vol');
    const board = await read('tasks', [where('unitId', '==', 'cs')]);
    expect(ids(await read('tasks', w.unitOpenTasks('cs')))).toEqual(pick(board, w.OPEN_TASK_STATUSES));
    expect(ids(await read('tasks', w.unitDoneTasks('cs')))).toEqual(pick(board, ['done']));
    expect(ids(await read('projects', w.unitOpenProjects('cs')))).toEqual(['wl-p0', 'wl-p1']);
    expect(ids(await read('projects', w.unitClosedProjects('cs')))).toEqual(['wl-p2', 'wl-p3']);
    expect(await countDocs('tasks', w.projectTasks('cs', 'wl-p1', ['done']))).toBe(1);
    expect(await countDocs('tasks', w.projectTasks('cs', 'wl-p1', w.OPEN_TASK_STATUSES))).toBe(3);
    expect(await countDocs('projects', w.unitOpenProjects('cs'))).toBe(2);
    expect(await countDocs('contentRequests', w.unitOpenContent('cs'))).toBeGreaterThanOrEqual(0);

    // Etkinlik seçimi: dönem içindekiler ve süreci kapanmamış olanlar; kapanmış eski etkinlik yalnız istenince gelir.
    const period = { from: now - 100 * DAY, to: now + 100 * DAY };
    const choices = async (unitId: string | null) => [...new Set([...ids(await read('events', w.eventChoicesInTerm(unitId, period))), ...ids(await read('events', w.eventChoicesOpen(unitId)))])].sort();
    expect(await choices('cs')).toEqual(['wl-donemde', 'wl-eski-acik', 'wl-tarihsiz']);
    expect(await choices(null)).toEqual(['wl-baska-birim', 'wl-donemde', 'wl-eski-acik', 'wl-tarihsiz']);
    await commit(fixtures.map((f) => ({ delete: f.update.name }))); // sonraki testler tüm koleksiyonu okur
  });

  it('oda rezervasyonu: komite başkanı alır, çakışan istek reddedilir, iptal edilen saat yeniden alınır', async () => {
    const date = addDays(roomNow().date, 1);
    const request = (startSlot: number, endSlot: number, unitId: string, unitName: string, room: Room & { id: string }) => ({
      room, date, startSlot, endSlot, unitId, unitName, kind: 'interview' as const, title: 'Mülakat', note: '', byName: 'Test',
    });
    await as('cs');
    const room = { id: 'kulup-odasi', ...((await getDoc(doc(db, 'rooms', 'kulup-odasi'))).data() as Room) };
    expect(room.active).toBe(true);
    await createBooking(request(20, 24, 'cs', 'Computer Society', room)); // 10:00–12:00
    await expect(createBooking(request(20, 21, 'ras', 'RAS', room))).rejects.toThrow(); // başka birim adına alamaz

    await as('baskan'); // kurucu yönetici her birim adına deneyebilir; dolu saat yine de alınamaz
    await expect(createBooking(request(22, 26, 'ras', 'RAS', room))).rejects.toBeInstanceOf(RoomConflictError);
    expect((await getDoc(doc(db, 'roomSlots', slotId(room.id, date, 24)))).exists()).toBe(false);

    await as('uye');
    await expect(createBooking(request(30, 32, 'cs', 'Computer Society', room))).rejects.toThrow();
    const seen = await getDocs(query(collection(db, 'roomSlots'), where('date', '==', date)));
    const bookings = groupBookings(seen.docs.map((d) => ({ id: d.id, ...(d.data() as RoomSlot) })));
    expect(bookings).toHaveLength(1);
    expect([bookings[0].startSlot, bookings[0].endSlot, bookings[0].unitId]).toEqual([20, 24, 'cs']);
    await expect(cancelBooking(bookings[0])).rejects.toThrow(); // üye iptal edemez

    await as('cs');
    expect(await cancelBooking(bookings[0])).toBe(4);
    await as('baskan');
    await createBooking(request(22, 26, 'ras', 'RAS', room));
  });

  it('görev sonlandırılınca onay yetkisi hemen kalkar', async () => {
    await as('baskan');
    const asg = await getDocs(query(collection(db, 'assignments'), where('uid', '==', uids.cs), where('status', '==', 'active')));
    const { endAssignments } = await import('../lib/assignments');
    await endAssignments(asg.docs.map((d) => ({ id: d.id, ...(d.data() as Assignment) })));

    await as('uye');
    const t = await template('etkinlik-izin');
    const data = { etkinlik_adi: 'Söyleşi', etkinlik_tarihi: '2026-12-01', etkinlik_yeri: 'C', aciklama: 'y' };
    const id = await createDraft({ template: t, unitId: 'cs', unitName: 'Computer Society', title: 'Söyleşi', data });
    await submitPetition(id, data, 'Söyleşi');

    await as('cs');
    await expect(
      decidePetition({ petitionId: id, decision: 'approve', roleId: 'birim-baskani', roleName: 'Başkan', unitName: 'CS', comment: '' }),
    ).rejects.toThrow();
  });

  it('kişiye imza: rolü olmayan aktif üye alır, iade eder ve revizyonu kendi adına imzalar', async () => {
    const { createTemplate, saveBuilderDraft, saveDraftContent, publishTemplate } = await import('../lib/templates');
    const { DEFAULT_BUILDER } = await import('../lib/docx');
    const { eligibleRoles } = await import('../lib/inbox');
    await applyForMembership('imzaci', 'İmza Alıcısı');
    await as('baskan');
    await updateDoc(doc(db, 'members', uids.imzaci), { status: 'active' });
    await createTemplate('kisisel', { name: 'Kişisel imza isteği', description: '', category: 'Genel', scope: 'branch', unitIds: [], series: 'KSI' });
    const { content } = await saveBuilderDraft('kisisel', null, { ...DEFAULT_BUILDER, body: '{aciklama}' });
    await saveDraftContent('kisisel', { ...content, steps: [{ name: 'Kişisel imza', recipientMode: 'person', roleIds: [], unitMode: 'branch', unitId: null }] });
    await publishTemplate('kisisel', 'Kişiye imza testi');
    await as('uye');
    const data = { aciklama: 'Bireysel bir yazışmanın imza isteği.' };
    const id = await createDraft({ template: await template('kisisel'), unitId: 'branch', unitName: 'Kol Geneli', title: 'Kişisel yazışma', data, stepRecipients: { '0': uids.imzaci } });
    await submitPetition(id, data, 'Kişisel yazışma');
    await as('imzaci');
    const inbox = await getDocs(query(collection(db, 'petitions'), where('visibleTo', 'array-contains', `uid:${uids.imzaci}`), where('status', '==', 'pending')));
    expect(inbox.docs.map((item) => item.id)).toContain(id);
    const p = (await getDoc(doc(db, 'petitions', id))).data() as Petition;
    expect(eligibleRoles(p, null, uids.imzaci)).toEqual([`uid:${uids.imzaci}`]);
    await decidePetition({ petitionId: id, decision: 'return', roleId: '', roleName: '', unitName: 'Kol Geneli', comment: 'Açıklamayı genişletin.' });
    await as('uye');
    await resubmitPetition(id, { aciklama: 'Düzeltilmiş bireysel yazışma.' }, 'Kişisel yazışma');
    await as('imzaci');
    await decidePetition({ petitionId: id, decision: 'approve', roleId: '', roleName: '', unitName: 'Kol Geneli', comment: '' });
    const approved = (await getDoc(doc(db, 'petitions', id))).data() as Petition;
    expect(approved.status).toBe('approved');
    expect(approved.revision).toBe(2);
    expect(approved.approvals?.at(-1)?.roleName).toBe('Kişisel imza');
    const blob = await renderPetitionDocx(approved, { orgName: 'IEEE', settings: null });
    const xml = new PizZip(await blob.arrayBuffer()).file('word/document.xml')!.asText();
    expect(xml).toContain('İmza Alıcısı');
  });

  it('tüzük: gerçek istemciyle atomik tedbir, otomatik takip dosyası, gizli itiraz ve açık erişim iadesi', async()=>{
    const { Timestamp }=await import('firebase/firestore');
    const { initialStatutoryPolicy,publishStatutoryPolicy,createStatutoryCase,decideStatutoryCase }=await import('../lib/statutory');
    await as('baskan');
    for(const [roleId,name] of [['denetleme-baskani','Denetleme'],['akademik-danisman','Danışman']]) await setDoc(doc(db,'roles',roleId),{name,scope:'branch',permissions:['governance.read'],active:true,order:12});
    await createAssignments([
      {uid:uids.cs,memberName:'Denetleme',roleId:'denetleme-baskani',roleName:'Denetleme',unitId:'branch',unitName:'Kol',startsAt:Timestamp.now(),endsAt:null,termId:null},
      {uid:uids.gs,memberName:'Danışman',roleId:'akademik-danisman',roleName:'Danışman',unitId:'branch',unitName:'Kol',startsAt:Timestamp.now(),endsAt:null,termId:null},
    ]);
    const policy=initialStatutoryPolicy();await publishStatutoryPolicy(policy);
    const policyId=(await getDoc(doc(db,'settings','statutory'))).data()!.policyId;
    const proposal={termId:'',threshold:0,inclusive:false,spendPercent:0,affectedArticles:[]};
    const id=await createStatutoryCase({kind:'emergency_access',title:'Acil erişim',summary:'İspat ve tebliğ kaydı',subjectUid:uids.uye,unitId:'branch',proposal},policyId,policy as never);
    await decideStatutoryCase(id,true,'Başkan kararı','','https://example.org/teblig');
    await as('gs');await decideStatutoryCase(id,true,'Ayrı ortak onay','','https://example.org/onay');
    expect((await getDoc(doc(db,'governanceCases',`${id}-review`))).data()!.kind).toBe('emergency_ratification');
    await as('uye');
    expect((await getDoc(doc(db,'governanceHolds',uids.uye,'scopes','all'))).data()!.caseId).toBe(id);
    await expect(getDocs(collection(db,'events'))).rejects.toThrow();
    const appeal=await createStatutoryCase({kind:'confidential_complaint',title:'Bağımsız itiraz',summary:'Gizlilik şartıyla yazılı başvuru',subjectUid:null,unitId:'branch',proposal},policyId,policy as never);
    expect((await getDocs(query(collection(db,'governanceCases'),where('createdBy','==',uids.uye)))).docs.some(d=>d.id===appeal)).toBe(true);
    await as('baskan');await expect(getDoc(doc(db,'governanceCases',appeal))).rejects.toThrow();
    const restore=await createStatutoryCase({kind:'access_restore',title:'Tedbir iadesi',summary:'İtirazın gerekçeli değerlendirilmesi',subjectUid:uids.uye,unitId:'branch',proposal},policyId,policy as never);
    await as('cs');await decideStatutoryCase(restore,true,'Denetleme görüşü','','https://example.org/dk');
    await as('gs');await decideStatutoryCase(restore,true,'Danışman açık onayı','','https://example.org/danisman');
    await as('uye');await expect(getDocs(collection(db,'events'))).resolves.toBeDefined();
  });

  it('yükümlülük takibi: döneme göre sınırlı okuma, tam okumayla aynı eksikleri bulur', async () => {
    const { Timestamp } = await import('firebase/firestore');
    const { countDocs } = await import('../lib/hooks');
    const q = await import('../lib/obligationQueries');
    const { statutoryObligations } = await import('../lib/statutoryObligations');
    const { DEFAULT_STATUTORY_POLICY } = await import('../lib/statuteCatalog');
    const DAY = 864e5;
    const now = Date.now();
    const at = (days: number) => new Date(now + days * DAY);
    const day = (days: number) => at(days).toISOString().slice(0, 10);
    const val = (v: unknown): unknown =>
      v === null ? { nullValue: null } : typeof v === 'boolean' ? { booleanValue: v } : typeof v === 'number' ? { integerValue: String(v) } : typeof v === 'string' ? { stringValue: v }
        : v instanceof Date ? { timestampValue: v.toISOString() } : Array.isArray(v) ? { arrayValue: { values: v.map(val) } } : { mapValue: { fields: fields(v as object) } };
    const fields = (o: object) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, val(v)]));
    const writes: unknown[] = [];
    const put = (path: string, data: object) => writes.push({ update: { name: `projects/${PROJECT}/databases/(default)/documents/${path}`, fields: fields(data) } });

    const terms = [
      { id: 'onceki', name: 'Önceki', status: 'closed', startsAt: Timestamp.fromMillis(now - 400 * DAY), endsAt: Timestamp.fromMillis(now - 41 * DAY) },
      { id: 'simdi', name: 'Şimdi', status: 'active', startsAt: Timestamp.fromMillis(now - 40 * DAY), endsAt: Timestamp.fromMillis(now + 300 * DAY) },
    ] as never as Parameters<typeof q.obligationScope>[1];
    const term = terms[1];
    const event = (id: string, start: string, done: boolean, extra = {}) =>
      put(`events/ob-${id}`, { code: id, name: id, unitId: 'cs', status: 'held', startsAt: start, endsAt: start, checklist: { filesArchived: done }, driveLink: done ? 'https://example.org' : '', report: { summary: done ? 'Özet' : '' }, ...extra });
    event('eski-arsivsiz', day(-900), false);
    event('eski-tam', day(-900), true);
    event('eski-ozetsiz', day(-800), true, { report: { summary: '' } });
    event('yeni-iso', at(-10).toISOString(), false);
    const ended = (id: string, days: number) => put(`assignments/ob-${id}`, { uid: `ob-${id}`, memberName: id, roleId: 'sayman', roleName: 'Sayman', unitId: 'branch', unitName: 'Kol', status: 'ended', startsAt: at(days - 100), endsAt: null, endedAt: at(days) });
    ended('donem-sonu', -45); // önceki dönemin sonunda bitti, devri yok
    ended('devretti', -44);
    put('handovers/ob-h', { authorUid: 'ob-devretti', roleId: 'sayman', unitId: 'branch', status: 'accepted', updatedAt: at(-30), visibleTo: [] });
    ended('cok-eski', -900);
    ended('zimmetli', -950);
    put('assets/ob-a', { name: 'Kamera', status: 'assigned', custodianUid: 'ob-zimmetli' });
    put('assets/ob-b', { name: 'Depoda', status: 'available', custodianUid: null });
    const meeting = (id: string, days: number, data: object) => put(`meetings/ob-${id}`, { unitId: 'branch', title: id, date: day(days), status: 'final', attendeeUids: [], ...data });
    meeting('yk', -60, { boardId: 'yk' }); // son YK toplantısı dönemden eski
    meeting('ik', -5, { boardId: 'ik' });
    meeting('birim', -1, {});
    const filed = (id: string, kind: string, status: string, days: number, extra = {}) =>
      put(`governanceCases/ob-${id}`, { kind, title: id, summary: 's', subjectUid: null, unitId: 'branch', confidential: false, step: 0, status, createdBy: 'x', createdAt: at(days), updatedAt: at(days), stageStartedAt: at(days), ...extra });
    const timed = Object.entries(DEFAULT_STATUTORY_POLICY.flows).find(([, f]) => !f.confidential && f.stages[0].days)![0];
    filed('eski-acik', timed, 'open', -700);
    filed('eski-tedbir', 'emergency_access', 'approved', -700);
    filed('denetim', 'audit_period', 'approved', -20);
    filed('eski-kurul', 'general_assembly', 'approved', -300);
    filed('kasa', 'finance_balance', 'approved', -55); // son YK toplantısından sonra, dönemden önce
    filed('haftalik', 'weekly_report', 'approved', -9, { unitId: 'cs' });
    put('members/ob-ayrilan', { uid: 'ob-ayrilan', displayName: 'Ayrılan', email: 'a@example.org', status: 'left', createdAt: at(-900), updatedAt: at(-800) });
    put('inventory/ob-i', { kind: 'system', title: 'Alan adı', fields: { eposta: 'kisi@example.org' } });
    await commit(writes);

    await as('baskan');
    const rowsOf = async (path: string, constraints: Parameters<typeof query>[1][] = []) => (await getDocs(query(collection(db, path), ...constraints))).docs.map((d) => ({ id: d.id, ...d.data() })) as never[];
    const policy = { ...DEFAULT_STATUTORY_POLICY, publishedBy: 'u', publishedAt: Timestamp.now() } as never;
    const units = await rowsOf('units');
    const notSecret = [where('confidential', '==', false)];
    const full = statutoryObligations(
      {
        events: await rowsOf('events'), units, assignments: await rowsOf('assignments'), meetings: await rowsOf('meetings'), projects: await rowsOf('projects'), reports: await rowsOf('reports'),
        handovers: await rowsOf('handovers'), assets: await rowsOf('assets'), members: await rowsOf('members'), inventory: await rowsOf('inventory'), cases: await rowsOf('governanceCases', notSecret), term,
      },
      policy, now,
    );

    const scope = q.obligationScope(term, terms, now);
    const rows = Object.fromEntries(await Promise.all(Object.entries(scope.queries).map(async ([name, spec]) => [name, spec ? await rowsOf(spec.path, spec.constraints as never[]) : []]))) as Parameters<typeof q.obligationSources>[0];
    expect(rows.lastYk).toHaveLength(1);
    expect(rows.meetings.map((m) => m.id)).toEqual(['ob-ik']);
    expect(rows.events.map((e) => e.id)).not.toContain('ob-eski-tam');
    expect(rows.openArchives.map((e) => e.id)).not.toContain('ob-eski-tam');
    const annualCounts = Object.fromEntries(await Promise.all(q.ANNUAL_CASE_KINDS.map(async (kind) => [kind, await countDocs('governanceCases', q.annualCaseConstraints(kind, term))])));
    expect(annualCounts).toMatchObject({ audit_period: 1, general_assembly: 0 });
    const bounded = statutoryObligations(
      q.obligationSources(rows, {
        units, term, annualCounts,
        active: await rowsOf('assignments', [where('status', '==', 'active')]),
        custody: await rowsOf('assignments', [where('uid', 'in', q.custodianUids(rows.assets)), where('status', '==', 'ended')]),
        filed: await rowsOf('governanceCases', q.filedCaseConstraints(scope.period.from, rows.lastYk[0]?.date) as never[]),
      }),
      policy, now,
    );

    const brief = (list: typeof full) => list.map((o) => `${o.id} ${o.severity} ${o.dueAt}`).sort();
    // Tek bilinçli fark: iki dönemden eski, devri yapılmamış görevler listelenmez.
    const dropped = ['digital-ob-cok-eski', 'handover-ob-cok-eski', 'digital-ob-zimmetli', 'handover-ob-zimmetli'];
    expect(full.filter((o) => dropped.includes(o.id))).toHaveLength(4);
    expect(brief(bounded)).toEqual(brief(full.filter((o) => !dropped.includes(o.id))));
    for (const id of ['archive-ob-eski-arsivsiz', 'archive-ob-eski-ozetsiz', 'archive-ob-yeni-iso', 'digital-ob-donem-sonu', 'assets-ob-zimmetli', 'case-ob-eski-acik', 'ratify-ob-eski-tedbir', 'retention-ob-ayrilan', 'ownership-ob-i'])
      expect(bounded.map((o) => o.id)).toContain(id);
    for (const id of ['digital-ob-devretti', 'cash-meeting', 'archive-ob-eski-tam']) expect(bounded.map((o) => o.id)).not.toContain(id);
  });
});
