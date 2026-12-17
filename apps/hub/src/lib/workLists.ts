import { orderBy, where, type QueryConstraint } from 'firebase/firestore';
import { OPEN_EVENT_STATUSES } from './eventLists';
import type { ContentStatus, ProjectStatus, Task, TaskStatus } from './opsTypes';
import { startsIn, type Period } from './periods';
import type { WithId } from './types';

// Açık işler durumla sınırlanır ve tamamı okunur; biten işler dönemler boyunca biriktiği için ayrıca, sayfalı okunur (ADR-0049).

export const OPEN_TASK_STATUSES: TaskStatus[] = ['todo', 'in_progress', 'blocked'];
export const CLOSED_TASK_STATUSES: TaskStatus[] = ['done', 'cancelled'];
export const OPEN_PROJECT_STATUSES: ProjectStatus[] = ['planning', 'active'];
export const CLOSED_PROJECT_STATUSES: ProjectStatus[] = ['completed', 'cancelled'];
const OPEN_CONTENT_STATUSES: ContentStatus[] = ['requested', 'accepted', 'in_production', 'awaiting_approval', 'scheduled'];

const statusIn = (statuses: string[]) => where('status', 'in', statuses);
const latest = orderBy('updatedAt', 'desc');

// ---------- Kişinin görevleri ----------

export type TaskLink = 'assignee' | 'supporter';
const linkedTo = (link: TaskLink, uid: string) => (link === 'assignee' ? where('assigneeUid', '==', uid) : where('supporterUids', 'array-contains', uid));

export const openTasksOf = (link: TaskLink, uid: string): QueryConstraint[] => [linkedTo(link, uid), statusIn(OPEN_TASK_STATUSES)];
/** Biten ve iptal edilen görevler, en son güncellenen önce. */
export const closedTasksOf = (link: TaskLink, uid: string): QueryConstraint[] => [linkedTo(link, uid), statusIn(CLOSED_TASK_STATUSES), latest];

/** Kişi bir görevde hem sorumlu hem destek veren olabilir; görev bir kez gösterilir. */
export const uniqueTasks = (...lists: WithId<Task>[][]): WithId<Task>[] => [...new Map(lists.flat().map((t) => [t.id, t])).values()];

// ---------- Birim ----------

export const unitOpenTasks = (unitId: string): QueryConstraint[] => [where('unitId', '==', unitId), statusIn(OPEN_TASK_STATUSES)];
export const unitDoneTasks = (unitId: string): QueryConstraint[] => [where('unitId', '==', unitId), where('status', '==', 'done'), latest];
export const unitOpenProjects = (unitId: string): QueryConstraint[] => [where('unitId', '==', unitId), statusIn(OPEN_PROJECT_STATUSES)];
export const unitClosedProjects = (unitId: string): QueryConstraint[] => [where('unitId', '==', unitId), statusIn(CLOSED_PROJECT_STATUSES), latest];
export const unitOpenEvents = (unitId: string): QueryConstraint[] => [where('unitId', '==', unitId), statusIn(OPEN_EVENT_STATUSES)];
export const unitOpenContent = (unitId: string): QueryConstraint[] => [where('requestingUnitId', '==', unitId), statusIn(OPEN_CONTENT_STATUSES)];
export const unitActiveTeam = (unitId: string): QueryConstraint[] => [where('unitId', '==', unitId), where('status', '==', 'active')];

/** Projenin görevleri; iptal edilenler ilerlemeye katılmaz. `unitId` okuma kuralının gerektirdiği süzgeçtir. */
export const projectTasks = (unitId: string, projectId: string, statuses: TaskStatus[]): QueryConstraint[] => [
  where('unitId', '==', unitId),
  where('projectId', '==', projectId),
  statusIn(statuses),
];

// ---------- Etkinlik seçim kutuları ----------

const ofUnit = (unitId: string | null) => (unitId ? [where('unitId', '==', unitId)] : []);
/** Dönem içinde başlayan etkinlikler. */
export const eventChoicesInTerm = (unitId: string | null, period: Period): QueryConstraint[] => [...ofUnit(unitId), ...startsIn(period), orderBy('startsAt', 'desc')];
/** Tarihi belirsiz ya da başka döneme ait olsa da süreci kapanmamış etkinlikler. */
export const eventChoicesOpen = (unitId: string | null): QueryConstraint[] => [...ofUnit(unitId), statusIn(OPEN_EVENT_STATUSES)];
