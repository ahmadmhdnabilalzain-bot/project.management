/** The points of a submittal as of one revision, from the rows the caller's company may see. */
import type { Point } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type {
  CloseoutRepository,
  PointSource,
  StoredAnswer,
  StoredVerdict,
} from './closeout.repository.js';
import { needsAnswer, type PointHistory, pointState } from './domain/point-state.js';

export interface LoadedPoint {
  readonly source: PointSource;
  readonly history: PointHistory;
  readonly answers: readonly StoredAnswer[];
  readonly verdicts: readonly StoredVerdict[];
}

/** The codes that accept a submittal: the revision states they leave, and the outcomes that do. */
export const APPROVED = new Set(['approved', 'approved_with_comments']);

export async function loadPoints(
  tx: TenantTransaction,
  repository: CloseoutRepository,
  submittalId: string,
  revisionNo: number,
): Promise<LoadedPoint[]> {
  const revisions = await repository.revisions(tx, submittalId, revisionNo);
  const sources = await repository.sources(tx, revisions);
  if (sources.length === 0) return [];
  const answers = Map.groupBy(await repository.answers(tx, revisions), (row) => row.pointId);
  const verdicts = Map.groupBy(await repository.verdicts(tx, revisions), (row) => row.pointId);
  const approvedOn = revisions.filter((r) => APPROVED.has(r.state)).map((r) => r.revisionNo);
  const received = await repository.received(tx, revisions);
  const counted = new Set(
    revisions
      .filter((r) => r.revisionNo === revisionNo || received.has(r.id))
      .map((r) => r.revisionNo),
  );
  return sources.map((source) => {
    const own = answers.get(source.pointId) ?? [];
    const judged = verdicts.get(source.pointId) ?? [];
    return {
      source,
      answers: own,
      verdicts: judged,
      history: {
        madeOn: source.revisionNo,
        answeredOn: own.map((answer) => answer.revisionNo).filter((no) => counted.has(no)),
        verdicts: judged,
        approvedOn,
      },
    };
  });
}

/** How many points revision `revisionNo` still has to answer. */
export const unansweredOf = (points: readonly LoadedPoint[], revisionNo: number): number =>
  points.filter((point) => needsAnswer(point.history, revisionNo)).length;

export function toPoint(
  { source, history, answers, verdicts }: LoadedPoint,
  view: {
    readonly revisionNo: number;
    /** The answers of this revision may still change. */
    readonly isDraft: boolean;
    /** The caller's company: people are named to their own company only. */
    readonly orgId: string;
    readonly draftVerdict: Point['draftVerdict'];
  },
): Point {
  return {
    ...source,
    state: pointState(history, view.revisionNo),
    needsAnswer: view.isDraft && needsAnswer(history, view.revisionNo),
    answers: answers.map(({ id: _id, pointId: _point, rowVersion, authorOrgId, ...answer }) => ({
      ...answer,
      authorName: authorOrgId === view.orgId ? answer.authorName : null,
      rowVersion: view.isDraft && answer.revisionNo === view.revisionNo ? rowVersion : null,
    })),
    verdicts: verdicts.map(({ pointId: _point, stageIndex: _stage, ...verdict }) => verdict),
    draftVerdict: view.draftVerdict,
  };
}
