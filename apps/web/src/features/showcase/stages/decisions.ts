/** One line for each thing a stage fixed: what, who decided, when, and where its record is. */
import type { StagesView } from './view';
import type { StageId } from './model';

export type Decider = 'developer' | 'consultant' | 'authority' | 'contractor';

export interface Decision {
  readonly id:
    | 'brief'
    | 'design'
    | 'specification'
    | 'estimate'
    | 'recommendation'
    | 'approval'
    | 'contractSet'
    | 'permit'
    | 'works'
    | 'completion';
  readonly stage: StageId;
  readonly by: Decider;
  /** Absent: not decided yet. */
  readonly date: string | undefined;
  /** A showcase record, or a page of this area. */
  readonly to: string | undefined;
}

export function decisionsOf(view: StagesView): readonly Decision[] {
  const step = (id: string) => view.design.find((each) => each.id === id)?.date;
  const { evaluation, award } = view.tender;
  const built = (approval: string) =>
    view.construction.find((each) => each.approval === approval)?.date;
  const line = (
    id: Decision['id'],
    stage: StageId,
    by: Decider,
    date: string | undefined,
    to?: string,
  ): Decision => ({ id, stage, by, date, to });
  return [
    line('brief', 'design', 'developer', step('d-brief'), 'stages/design'),
    line('design', 'design', 'developer', step('d-detailed'), 'authority/register/apv-008'),
    line('specification', 'design', 'consultant', step('d-detailed'), 'systems/systems'),
    ...(view.estimate
      ? [line('estimate', 'design', 'consultant', view.estimate.date, 'stages/design')]
      : []),
    ...(evaluation
      ? [
          line(
            'recommendation',
            'tender',
            'consultant',
            evaluation.recommendation.date,
            'stages/tender',
          ),
        ]
      : []),
    line('approval', 'tender', 'developer', award.approvedDate, 'stages/tender'),
    ...(view.contractSet.length > 0
      ? [line('contractSet', 'tender', 'developer', award.date, 'stages/tender')]
      : []),
    line('permit', 'construction', 'authority', built('apv-020'), 'authority/register/apv-020'),
    line(
      'works',
      'construction',
      'contractor',
      view.construction.find((each) => each.id === 'works')?.date,
    ),
    line('completion', 'handover', 'authority', undefined, 'authority/register/apv-045'),
  ];
}
