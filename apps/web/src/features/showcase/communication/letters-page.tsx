/** Letters and notices between the parties, with the reply that is due. */
import { Card } from '../../../components/ui/card';
import { withNamespace } from '../../../i18n/lazy-namespace';
import type { PageProps } from '../define-area';
import { Facts, RecordLink, Register, ShowcaseHeader, StatusPill } from '../ui';
import { useViewer } from '../viewer';
import { useWords } from './common';
import { useOwn, useRecords } from './data';
import { communicationStrings } from './locales';
import { seesLetter } from './model';

type Letter = ReturnType<typeof useOwn>['provisional_letters'][number];
type ReplyState = 'none' | 'waiting' | 'late' | 'replied';

const TONE = { none: 'neutral', waiting: 'warning', late: 'danger', replied: 'success' } as const;
const STATES: readonly ReplyState[] = ['late', 'waiting', 'replied', 'none'];

function replyState(letter: Letter): ReplyState {
  if (letter.replied_day !== null) return 'replied';
  if (letter.reply_due_day === null) return 'none';
  return letter.reply_due_day < 0 ? 'late' : 'waiting';
}

function ReplyPill({ letter }: { readonly letter: Letter }) {
  const { t } = useWords();
  const state = replyState(letter);
  return <StatusPill tone={TONE[state]}>{t(`reply.${state}`)}</StatusPill>;
}

function LetterRecord({ letter }: { readonly letter: Letter }) {
  const { t, day, company, pick } = useWords();
  const rfi = useRecords().rfis.find((r) => `rfis:${r.id}` === letter.related);
  return (
    <div className="flex flex-col gap-5">
      <ShowcaseHeader
        title={`${letter.ref} · ${pick(letter.subject, letter.subject_ar)}`}
        subtitle={<ReplyPill letter={letter} />}
        breadcrumbs={[{ label: t('letters') }, { label: letter.ref }]}
      />
      <Facts
        facts={[
          { label: t('kind'), value: t(`kinds.${letter.kind}`) },
          { label: t('from'), value: company(letter.from_company) },
          { label: t('to'), value: company(letter.to_company) },
          {
            label: t('copy'),
            value: letter.cc_companies.map((c) => company(c)).join(' · ') || '—',
          },
          { label: t('sentOn'), value: day(letter.sent_day) },
          {
            label: t('replyDue'),
            value: letter.reply_due_day === null ? '—' : day(letter.reply_due_day),
          },
          {
            label: t('repliedOn'),
            value: letter.replied_day === null ? '—' : day(letter.replied_day),
          },
          {
            label: t('related'),
            value: rfi ? (
              <RecordLink to={`communication/rfis/${rfi.id}`}>{rfi.number}</RecordLink>
            ) : (
              '—'
            ),
          },
        ]}
      />
      <Card>
        <p>{pick(letter.body, letter.body_ar)}</p>
      </Card>
    </div>
  );
}

function Page({ recordId }: PageProps) {
  const { t, day, company, pick } = useWords();
  const viewer = useViewer();
  const all = useOwn().provisional_letters;
  const rows = viewer ? all.filter((l) => seesLetter(viewer, l)) : [];
  const record = rows.find((l) => l.id === recordId);
  if (record) return <LetterRecord letter={record} />;
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={t('letters')} />
      <Register
        caption={t('letters')}
        rows={[...rows].sort((a, b) => b.sent_day - a.sent_day)}
        getRowId={(l) => l.id}
        searchText={(l) => `${l.ref} ${l.subject} ${l.subject_ar}`}
        filters={[
          {
            key: 'reply',
            label: t('replyLabel'),
            options: STATES.map((s) => ({ value: s, label: t(`reply.${s}`) })),
            valueOf: replyState,
          },
        ]}
        columns={[
          {
            key: 'ref',
            header: t('number'),
            cell: (l) => <RecordLink to={`communication/letters/${l.id}`}>{l.ref}</RecordLink>,
            sortBy: (l) => l.ref,
          },
          { key: 'subject', header: t('subject'), cell: (l) => pick(l.subject, l.subject_ar) },
          { key: 'from', header: t('from'), cell: (l) => company(l.from_company) },
          { key: 'to', header: t('to'), cell: (l) => company(l.to_company) },
          {
            key: 'sent',
            header: t('sentOn'),
            cell: (l) => day(l.sent_day),
            sortBy: (l) => l.sent_day,
          },
          { key: 'reply', header: t('replyLabel'), cell: (l) => <ReplyPill letter={l} /> },
        ]}
      />
    </div>
  );
}

export const LettersPage = withNamespace('showcase-communication', communicationStrings, Page);
