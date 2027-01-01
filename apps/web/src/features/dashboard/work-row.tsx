import type { WorkItemResponse, WorkKind } from '@pm/contracts';
import type { ParseKeys } from 'i18next';
import { useTranslation } from 'react-i18next';
import { RecordRow } from './record-row';
import type { WorkGroup } from './work-groups';

/** The words for each kind of work. A step without one of its own says only that it waits. */
const VERBS: Readonly<Record<WorkKind, ParseKeys<'dashboard'>>> = {
  contractorCheck: 'work.verb.contractorCheck',
  consultantReview: 'work.verb.consultantReview',
  step: 'work.verb.step',
  resubmitReturned: 'work.verb.resubmitReturned',
  resubmitRejected: 'work.verb.resubmitRejected',
  rfiAnswer: 'work.verb.rfiAnswer',
  rfiReply: 'work.verb.rfiReply',
  rfiClose: 'work.verb.rfiClose',
  rfiResend: 'work.verb.rfiResend',
};

/** Where the title goes in the sentence, so that it can be given a direction of its own. */
const HERE = '\u0000';

/** What a row says of one item: the part of a work item that a widget holds too. */
export type WorkRowItem = Pick<WorkItemResponse, 'id' | 'kind' | 'dueAt'> & {
  readonly record: Pick<
    WorkItemResponse['record'],
    'title' | 'typeLabel' | 'reference' | 'deepLink'
  > & {
    /** Left out on a page that is already about one project. */
    readonly projectName?: string;
  };
};

export interface WorkRowProps {
  readonly item: WorkRowItem;
  readonly group: WorkGroup;
  /** Whether this build has a screen for the record. */
  readonly canOpen: boolean;
  /** Whether the row also counts the days to its date, or past it. */
  readonly showsClock?: boolean;
}

/** One thing to do: the verb and what it is about, then which record, then by when. */
export function WorkRow({ item, group, canOpen, showsClock = false }: WorkRowProps) {
  const { t } = useTranslation('dashboard');
  const { record } = item;
  const [before, after] = t(VERBS[item.kind], { title: HERE }).split(HERE);

  return (
    <RecordRow
      id={item.id}
      group={group}
      dueAt={item.dueAt}
      link={record.deepLink}
      canOpen={canOpen}
      showsClock={showsClock}
      name={
        <>
          {before}
          <bdi>{record.title}</bdi>
          {after}
        </>
      }
      details={
        <>
          {record.typeLabel}
          {' · '}
          <bdi>{record.reference}</bdi>
          {record.projectName !== undefined && (
            <>
              {' · '}
              <bdi>{record.projectName}</bdi>
            </>
          )}
        </>
      }
    />
  );
}
