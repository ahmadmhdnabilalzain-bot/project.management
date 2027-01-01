import type { BallInCourtWidget } from '@pm/contracts';
import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import { useFormatters } from '../../i18n/use-formatters';
import { useLanguage } from '../../i18n/use-language';
import { RecordRow } from './record-row';
import type { WorkGroup } from './work-groups';

export interface CourtRowProps {
  readonly item: BallInCourtWidget['items'][number];
  readonly group: WorkGroup;
  readonly canOpen: boolean;
}

/**
 * One open record: which companies hold it, which of the reader's own colleagues, and since when.
 * It asks nothing of the reader.
 */
export function CourtRow({ item, group, canOpen }: CourtRowProps) {
  const { t } = useTranslation('dashboard');
  const format = useFormatters();

  return (
    <RecordRow
      id={`${item.recordId}:${item.kind}`}
      group={group}
      dueAt={item.dueAt}
      link={item.link}
      canOpen={canOpen}
      name={<bdi>{item.title}</bdi>}
      details={
        <>
          {item.typeLabel}
          {' · '}
          <bdi>{item.reference}</bdi>
          <span className="block text-ink">
            <Holders names={item.holders} />
            {item.people.length > 0 && (
              <>
                {' ('}
                <Names names={item.people} />
                {')'}
              </>
            )}
            {' · '}
            {t('board.since', { date: format.date(new Date(item.since)) })}
          </span>
        </>
      }
    />
  );
}

/** Where the names go in the sentence, so that each can be given a direction of its own. */
const HERE = '\u0000';

function Holders({ names }: { readonly names: readonly string[] }) {
  const { t } = useTranslation('dashboard');
  if (names.length === 0) return t('board.noHolder');
  const [before, after] = t('board.with', { names: HERE }).split(HERE);
  return (
    <>
      {before}
      <Names names={names} />
      {after}
    </>
  );
}

/** Names as a list of the reader's language, each in its own direction. */
function Names({ names }: { readonly names: readonly string[] }) {
  const language = useLanguage();
  const parts = new Intl.ListFormat(language, { type: 'conjunction' }).formatToParts(names);
  return parts.map((part, at) =>
    part.type === 'element' ? (
      <bdi key={at}>{part.value}</bdi>
    ) : (
      <Fragment key={at}>{part.value}</Fragment>
    ),
  );
}
