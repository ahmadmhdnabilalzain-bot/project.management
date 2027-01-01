/**
 * What a main contractor sent by email to a subcontractor without an account: a record of the past,
 * and a sheet of the consultant's answer that prints on its own.
 */
import './print.css';
import { Link } from '@tanstack/react-router';
import { Button } from '../../../components/ui/button';
import { Card } from '../../../components/ui/card';
import { EmptyState } from '../../../components/ui/empty-state';
import { withNamespace } from '../../../i18n/lazy-namespace';
import { ENTERED_SUBMITTALS } from '../chat/records';
import type { PageProps } from '../define-area';
import { Facts, RecordLink, Register, ShowcaseHeader } from '../ui';
import { useViewer } from '../viewer';
import { useProjectId } from '../../../shell/use-project-id';
import { useWords } from './common';
import { useOwn, useParties, useProject, useRecords } from './data';
import { communicationStrings } from './locales';
import { seesContact } from './model';
import { workingDayUpTo, worksSaturday } from '../working-days';

const CODES = ['A', 'B', 'C', 'D'] as const;
/** The positions that answer a submittal, as the roles of the example people name them. */
const REVIEWERS = [
  'lead_consultant_design_manager',
  'resident_engineer',
  'design_engineer',
] as const;
/** The word for the stamped file, by the kind of submittal. */
const STAMPED: Readonly<Record<string, 'material' | 'method'>> = { MAS: 'material', MS: 'method' };

/** The first sheet of the stamped file, drawn: the document, and the consultant's stamp on it. */
function StampedSheet({
  title,
  revision,
  stamp,
}: {
  readonly title: string;
  readonly revision: number;
  readonly stamp: readonly (readonly [string, string])[];
}) {
  const { t } = useWords();
  return (
    <Card title={title}>
      <div className="flex flex-col gap-3">
        <p className="text-sm text-text-muted">{`${t('revisionNumber')} ${String(revision)}`}</p>
        <svg
          viewBox="0 0 320 180"
          role="img"
          aria-label={t('sheetSketch')}
          className="max-w-xl rounded-control border border-card-line bg-surface-2 text-text-muted"
          fill="none"
          stroke="currentColor"
        >
          <path d="M12 12H308V168H12Z M220 12V168 M220 132H308" />
          <path d="M34 40H190V140H34Z M34 90H190 M96 40V140 M140 90V140" strokeWidth="2" />
          <path d="M230 144H298 M230 154H280" />
        </svg>
        <dl className="max-w-xl rounded-control border-2 border-accent-text p-3">
          {stamp.map(([label, value]) => (
            <div key={label} className="flex flex-wrap gap-x-2">
              <dt className="text-sm text-text-muted">{label}</dt>
              <dd className="font-medium">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="text-sm text-text-muted">{t('exampleSheet')}</p>
      </div>
    </Card>
  );
}

function Send({ id, view }: { readonly id: string; readonly view: string | undefined }) {
  const { t, day, person, company, pick, today } = useWords();
  const viewer = useViewer();
  const project = useProject();
  const projectId = useProjectId() ?? '';
  const { personas } = useParties();
  const send = useOwn().provisional_subcontractor_sends.find((s) => s.id === id);
  const submittal = useRecords().submittals.find((s) => s.id === send?.submittal);
  if (!viewer || !send || !submittal) return <EmptyState title={t('noRecord')} headingLevel={2} />;
  const isSender = seesContact(viewer, send);
  const code = CODES.find((c) => c === send.answer_code);
  const answer = code ? `${code} · ${t(`code.${code}`)}` : send.answer_code;
  const fileWord = (a: (typeof send.attachments)[number]) =>
    a === 'stamped_drawing'
      ? t(`file.stamped.${STAMPED[submittal.kind] ?? 'drawing'}`)
      : t('file.review_sheet');
  const position = REVIEWERS.find((role) =>
    personas.some((p) => p.company === submittal.reviewer_company && p.role === role),
  );
  // Nobody answers or sends on a day off.
  const answeredOn = day(workingDayUpTo(send.answered_day, today, worksSaturday('consultant')));
  const sentOn = day(workingDayUpTo(send.day, today, true));
  const linkClass = 'text-accent-text underline';
  const submittalName = `${submittal.number} · ${pick(submittal.title, submittal.title_ar)}`;
  const printButton = (
    <div>
      <Button
        variant="secondary"
        onClick={() => {
          window.print();
        }}
      >
        {t('print')}
      </Button>
    </div>
  );
  const facts: readonly (readonly [string, string])[] = [
    [t('project'), project.name],
    [t('submittal'), submittalName],
    [t('revisionNumber'), String(submittal.revision)],
    [t('consultant'), company(submittal.reviewer_company)],
    [t('reviewerPosition'), position ? t(`position.${position}`) : '—'],
    [t('subcontractor'), company(send.subcontractor_company)],
    [t('work'), pick(send.work, send.work_ar)],
    [t('answerCode'), answer],
    [t('answeredOn'), answeredOn],
    [t('passedOnBy'), company(send.from_company)],
    [t('sentOn'), sentOn],
  ];
  const sheet = (
    <div className="print-sheet">
      <Card title={t('answerFor')}>
        <div className="flex flex-col gap-4">
          <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
            {facts.map(([label, value]) => (
              <div key={label}>
                <dt className="text-sm text-text-muted">{label}</dt>
                <dd className="font-medium">{value}</dd>
              </div>
            ))}
          </dl>
          <div>
            <h3 className="font-medium">{t('comments')}</h3>
            {submittal.comment_actions.length === 0 ? (
              <p className="text-text-muted">
                {send.answer_code === 'A' ? t('noComments') : t('seeReviewSheet')}
              </p>
            ) : (
              <ol className="list-decimal ps-5">
                {submittal.comment_actions.map((c) => (
                  <li key={c.id}>{c.text}</li>
                ))}
              </ol>
            )}
          </div>
          <p className="border-t border-divider pt-2 text-sm text-text-muted">
            {t('exampleSheet')}
          </p>
        </div>
      </Card>
    </div>
  );
  const crumbs = [{ label: t('sent') }, { label: submittal.number }];

  if (view === 'review-sheet' && send.attachments.includes('review_sheet')) {
    return (
      <div className="flex flex-col gap-5">
        <ShowcaseHeader
          title={`${t('file.review_sheet')} · ${submittal.number}`}
          breadcrumbs={crumbs}
        />
        {printButton}
        {sheet}
      </div>
    );
  }
  if (view === 'stamped' && send.attachments.includes('stamped_drawing')) {
    return (
      <div className="flex flex-col gap-5">
        <ShowcaseHeader
          title={`${fileWord('stamped_drawing')} · ${submittal.number}`}
          breadcrumbs={crumbs}
        />
        {printButton}
        <div className="print-sheet">
          <StampedSheet
            title={submittalName}
            revision={submittal.revision}
            stamp={[
              [t('answerCode'), answer],
              [t('consultant'), company(submittal.reviewer_company)],
              [t('reviewerPosition'), position ? t(`position.${position}`) : '—'],
              [t('answeredOn'), answeredOn],
            ]}
          />
        </div>
      </div>
    );
  }
  if (view === 'submittal') {
    return (
      <div className="flex flex-col gap-5">
        <ShowcaseHeader title={submittalName} breadcrumbs={crumbs} />
        <Facts
          facts={facts
            .slice(1, 4)
            .concat([[t('answerCode'), answer]])
            .map(([label, value]) => ({ label, value }))}
        />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-5">
      <ShowcaseHeader
        title={`${submittal.number} → ${company(send.subcontractor_company)}`}
        breadcrumbs={crumbs}
      />
      <Facts
        facts={[
          { label: t('sentOn'), value: `${sentOn} · ${send.time}` },
          {
            label: t('sentBy'),
            value: `${person(send.sent_by)} · ${company(send.from_company)}`,
          },
          {
            label: t('sentTo'),
            value: isSender
              ? `${send.contact_name} <${send.contact_email}>`
              : company(send.subcontractor_company),
          },
          { label: t('work'), value: pick(send.work, send.work_ar) },
        ]}
      />
      <Card title={t('files')}>
        <ul className="flex flex-col gap-2">
          {send.attachments.map((attachment) => (
            <li key={attachment}>
              <RecordLink
                to={`communication/sent/${send.id}/${attachment === 'stamped_drawing' ? 'stamped' : 'review-sheet'}`}
              >
                {`${submittal.number} ${fileWord(attachment)}.pdf`}
              </RecordLink>
            </li>
          ))}
          <li>
            {ENTERED_SUBMITTALS.has(submittal.id) ? (
              <Link
                to={`/projects/${encodeURIComponent(projectId)}/document-control/submittals`}
                search={() => ({ view: 'all', q: submittal.title })}
                className={linkClass}
              >
                {`${t('submittal')} ${submittalName}`}
              </Link>
            ) : (
              <RecordLink to={`communication/sent/${send.id}/submittal`} isWrapping>
                {`${t('submittal')} ${submittalName}`}
              </RecordLink>
            )}
          </li>
        </ul>
      </Card>
      {printButton}
      {sheet}
    </div>
  );
}

function SentList() {
  const { t, day, company, pick, today } = useWords();
  const sentDay = (offset: number) => day(workingDayUpTo(offset, today, true));
  const sends = useOwn().provisional_subcontractor_sends;
  const { submittals } = useRecords();
  const number = (id: string) => submittals.find((s) => s.id === id)?.number ?? id;
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={t('sent')} description={t('sentHint')} />
      <Register
        caption={t('sent')}
        rows={[...sends].sort((a, b) => b.day - a.day)}
        getRowId={(s) => s.id}
        searchText={(s) => `${number(s.submittal)} ${company(s.subcontractor_company)} ${s.work}`}
        columns={[
          {
            key: 'submittal',
            header: t('submittal'),
            cell: (s) => (
              <RecordLink to={`communication/sent/${s.id}`}>{number(s.submittal)}</RecordLink>
            ),
          },
          {
            key: 'sub',
            header: t('subcontractor'),
            cell: (s) => company(s.subcontractor_company),
          },
          { key: 'work', header: t('work'), cell: (s) => pick(s.work, s.work_ar) },
          { key: 'code', header: t('answerCode'), cell: (s) => s.answer_code },
          { key: 'day', header: t('sentOn'), cell: (s) => sentDay(s.day), sortBy: (s) => s.day },
        ]}
      />
    </div>
  );
}

function Page({ recordId }: PageProps) {
  const [id, view] = (recordId ?? '').split('/');
  return id ? <Send id={id} view={view} /> : <SentList />;
}

export const SentPage = withNamespace('showcase-communication', communicationStrings, Page);
