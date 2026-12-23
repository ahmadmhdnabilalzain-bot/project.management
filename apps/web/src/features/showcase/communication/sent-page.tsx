/**
 * What a main contractor sent by email to a subcontractor without an account: a record of the past,
 * and a sheet of the consultant's answer that prints on its own.
 */
import './print.css';
import { Button } from '../../../components/ui/button';
import { Card } from '../../../components/ui/card';
import { EmptyState } from '../../../components/ui/empty-state';
import { withNamespace } from '../../../i18n/lazy-namespace';
import type { PageProps } from '../define-area';
import { Facts, RecordLink, Register, ShowcaseHeader } from '../ui';
import { useViewer } from '../viewer';
import { useWords } from './common';
import { useOwn, useRecords } from './data';
import { communicationStrings } from './locales';
import { seesContact } from './model';

const CODES = ['A', 'B', 'C', 'D'] as const;

function Send({ id }: { readonly id: string }) {
  const { t, day, person, company, pick } = useWords();
  const viewer = useViewer();
  const send = useOwn().provisional_subcontractor_sends.find((s) => s.id === id);
  const submittal = useRecords().submittals.find((s) => s.id === send?.submittal);
  if (!viewer || !send || !submittal) return <EmptyState title={t('noRecord')} headingLevel={2} />;
  const isSender = seesContact(viewer, send);
  const code = CODES.find((c) => c === send.answer_code);
  const answer = code ? `${code} · ${t(`code.${code}`)}` : send.answer_code;
  const files = send.attachments.map((a) => `${submittal.number} ${t(`file.${a}`)}.pdf`);
  return (
    <div className="flex flex-col gap-5">
      <ShowcaseHeader
        title={`${submittal.number} → ${company(send.subcontractor_company)}`}
        breadcrumbs={[{ label: t('sent') }, { label: submittal.number }]}
      />
      <Facts
        facts={[
          { label: t('sentOn'), value: `${day(send.day)} · ${send.time}` },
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
          { label: t('files'), value: files.join(' · ') },
        ]}
      />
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
      <div className="print-sheet">
        <Card title={t('answerFor')}>
          <div className="flex flex-col gap-4">
            <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
              {(
                [
                  [t('submittal'), `${submittal.number} · ${submittal.title}`],
                  [t('subcontractor'), company(send.subcontractor_company)],
                  [t('work'), pick(send.work, send.work_ar)],
                  [t('answerCode'), answer],
                  [t('passedOnBy'), company(send.from_company)],
                  [t('sentOn'), day(send.day)],
                ] as const
              ).map(([label, value]) => (
                <div key={label}>
                  <dt className="text-sm text-text-muted">{label}</dt>
                  <dd className="font-medium">{value}</dd>
                </div>
              ))}
            </dl>
            <div>
              <h3 className="font-medium">{t('comments')}</h3>
              {submittal.comment_actions.length === 0 ? (
                <p className="text-text-muted">{t('noComments')}</p>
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
    </div>
  );
}

function SentList() {
  const { t, day, company, pick } = useWords();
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
          { key: 'day', header: t('sentOn'), cell: (s) => day(s.day), sortBy: (s) => s.day },
        ]}
      />
    </div>
  );
}

function Page({ recordId }: PageProps) {
  return recordId ? <Send id={recordId} /> : <SentList />;
}

export const SentPage = withNamespace('showcase-communication', communicationStrings, Page);
