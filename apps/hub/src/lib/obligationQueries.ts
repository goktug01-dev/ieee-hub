import { limit, or, orderBy, Timestamp, where } from 'firebase/firestore';
import type { ListConstraint } from './hooks';
import type { Asset, HubEvent, Handover, InventoryItem, Meeting, Project, ReportSnapshot } from './opsTypes';
import { dayText, previousTermStart, startsIn, termPeriod } from './periods';
import type { ObligationSources } from './statutoryObligations';
import type { StatutoryCase } from './statutoryTypes';
import type { Assignment, Member, Term, Unit, WithId } from './types';

const DAY = 864e5;
type Spec = { path: string; constraints: ListConstraint[]; key: string } | null;

/** Dönem içinde kaç onaylı dosya olduğu sayılan süreçler. Yalnız sayı gerekir; dosyalar indirilmez. */
export const ANNUAL_CASE_KINDS = ['general_assembly', 'audit_period', 'actor_annual', 'advisory_annual', 'annual_plan'] as const;

export interface ObligationRows {
  events: WithId<HubEvent>[];
  openArchives: WithId<HubEvent>[];
  ended: WithId<Assignment>[];
  meetings: WithId<Meeting>[];
  lastYk: WithId<Meeting>[];
  projects: WithId<Project>[];
  reports: WithId<ReportSnapshot>[];
  handovers: WithId<Handover>[];
  assets: WithId<Asset>[];
  members: WithId<Member>[];
  inventory: WithId<InventoryItem>[];
  openCases: WithId<StatutoryCase>[];
  ratify: WithId<StatutoryCase>[];
}

/**
 * Yükümlülük takibinin okumaları (ADR-0049). Geçmiş kayıtlar dönemin başlangıcıyla, devir kontrolleri bir önceki dönemin
 * başlangıcıyla sınırlanır: görevler dönem sonunda bittiği için devirleri yeni dönemde tamamlanır.
 * Hâlâ açık olan işler (arşivsiz etkinlik, açık dosya, iade edilmemiş zimmet) tarihten bağımsız okunur.
 */
export function obligationScope(term: WithId<Term> | null, terms: WithId<Term>[], now: number) {
  const period = termPeriod(term, true, now);
  const handoverFrom = previousTermStart(terms, period.from);
  const k = `${period.from}`;
  const termEnded = !!term && term.endsAt.toMillis() <= now;
  const queries: Record<keyof ObligationRows, Spec> = {
    events: { path: 'events', constraints: startsIn(period), key: `ob-ev-${k}-${dayText(period.to)}` },
    openArchives: {
      path: 'events',
      constraints: [or(where('checklist.filesArchived', '==', false), where('driveLink', '==', ''), where('report.summary', '==', ''))],
      key: 'ob-archive',
    },
    ended: { path: 'assignments', constraints: [where('endedAt', '>=', Timestamp.fromMillis(handoverFrom))], key: `ob-ended-${handoverFrom}` },
    meetings: {
      path: 'meetings',
      constraints: [where('boardId', 'in', ['yk', 'ik', 'joint']), where('status', '==', 'final'), where('date', '>=', dayText(period.from)), orderBy('date', 'desc')],
      key: `ob-meet-${k}`,
    },
    lastYk: { path: 'meetings', constraints: [where('boardId', 'in', ['yk', 'joint']), where('status', '==', 'final'), orderBy('date', 'desc'), limit(1)], key: 'ob-last-yk' },
    // Yalnız dönem bittikten sonraki faaliyet değerlendirmesinde kullanılır.
    projects: termEnded ? { path: 'projects', constraints: [where('endDate', '>=', dayText(period.from - DAY))], key: `ob-pr-${k}` } : null,
    reports: { path: 'reports', constraints: [where('periodEnd', '>=', dayText(period.from))], key: `ob-rep-${k}` },
    handovers: { path: 'handovers', constraints: [where('updatedAt', '>=', Timestamp.fromMillis(handoverFrom))], key: `ob-hand-${handoverFrom}` },
    assets: { path: 'assets', constraints: [where('status', '==', 'assigned')], key: 'ob-assets' },
    members: { path: 'members', constraints: [where('status', '==', 'left')], key: 'ob-left' },
    inventory: { path: 'inventory', constraints: [where('kind', 'in', ['system', 'access'])], key: 'ob-inv' },
    openCases: { path: 'governanceCases', constraints: [where('confidential', '==', false), where('status', '==', 'open')], key: 'ob-open' },
    ratify: {
      path: 'governanceCases',
      constraints: [where('confidential', '==', false), where('kind', '==', 'emergency_access'), where('status', '==', 'approved')],
      key: 'ob-ratify',
    },
  };
  return { period, handoverFrom, queries };
}

/** Onaylı haftalık rapor ve kasa dosyaları. Son YK toplantısı dönemden eskiyse kasa kontrolü için oradan başlar. */
export function filedCaseConstraints(from: number, lastYkDate: string | undefined): ListConstraint[] {
  const last = lastYkDate ? Date.parse(lastYkDate) : from;
  return [
    where('confidential', '==', false),
    where('kind', 'in', ['weekly_report', 'finance_balance']),
    where('status', '==', 'approved'),
    where('updatedAt', '>=', Timestamp.fromMillis(Math.min(from, last))),
  ];
}

export const annualCaseConstraints = (kind: string, term: Term): ListConstraint[] => [
  where('confidential', '==', false),
  where('kind', '==', kind),
  where('status', '==', 'approved'),
  where('updatedAt', '>=', term.startsAt),
  where('updatedAt', '<=', term.endsAt),
];

/** Zimmetinde demirbaş bulunan kişiler; sona eren görevleri ne kadar eski olursa olsun ayrıca okunur. */
export const custodianUids = (assets: Asset[]) => [...new Set(assets.map((a) => a.custodianUid).filter((uid): uid is string => !!uid))].sort();

const union = <T extends { id: string }>(...lists: T[][]): T[] => [...new Map(lists.flat().map((x) => [x.id, x])).values()];

export function obligationSources(
  rows: ObligationRows,
  extra: {
    units: WithId<Unit>[];
    active: WithId<Assignment>[];
    custody: WithId<Assignment>[];
    filed: WithId<StatutoryCase>[];
    annualCounts: Record<string, number>;
    term: WithId<Term> | null;
  },
): ObligationSources {
  return {
    events: union(rows.events, rows.openArchives),
    units: extra.units,
    assignments: union(extra.active, rows.ended),
    custody: extra.custody,
    meetings: union(rows.meetings, rows.lastYk),
    projects: rows.projects,
    reports: rows.reports,
    handovers: rows.handovers,
    assets: rows.assets,
    members: rows.members,
    inventory: rows.inventory,
    cases: union(rows.openCases, rows.ratify, extra.filed),
    annualCounts: extra.annualCounts,
    term: extra.term,
  };
}
