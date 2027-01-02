import './poster.css';
import '../../styles/print-sheet.css';
import {
  EMERGENCY_KINDS,
  type EmergencyEntryView,
  type EmergencyKind,
  type EmergencyPlanView,
} from '@pm/contracts';
import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { createFormatters } from '../../i18n/format';
import { emergencyStrings } from './namespace';

const { en, ar } = emergencyStrings;

/** One date for both languages, in the digits everybody on site reads. */
const dates = createFormatters({ language: 'en' });

type Plan = NonNullable<EmergencyPlanView['plan']>;

/** The moment of printing, also when the page has been open since yesterday. */
function usePrintedOn(): Date {
  const [printedOn, setPrintedOn] = useState(() => new Date());
  useEffect(() => {
    const stamp = () => {
      flushSync(() => {
        setPrintedOn(new Date());
      });
    };
    window.addEventListener('beforeprint', stamp);
    return () => {
      window.removeEventListener('beforeprint', stamp);
    };
  }, []);
  return printedOn;
}

/** The words of the poster are in both languages whoever prints it. */
function Both({ english, arabic }: { readonly english: string; readonly arabic: string }) {
  return (
    <span className="flex justify-between gap-4">
      <span lang="en" dir="ltr">
        {english}
      </span>
      <span lang="ar" dir="rtl">
        {arabic}
      </span>
    </span>
  );
}

/**
 * What was written in English and in Arabic, side by side and each in its own direction, so that
 * the whole plan stays on one sheet. The same words are printed once.
 */
function Written({ words }: { readonly words: readonly (string | null)[] }) {
  const distinct = [...new Set(words.filter((one) => one !== null && one !== ''))];
  if (distinct.length === 0) return null;
  return (
    <span className="grid auto-cols-fr grid-flow-col gap-x-3">
      {distinct.map((one) => (
        <bdi key={one} className="min-w-0 break-words">
          {one}
        </bdi>
      ))}
    </span>
  );
}

/** Who answers the line: an outside service by name and address, a person only where it says so. */
function Who({
  entry,
  view,
}: {
  readonly entry: EmergencyEntryView;
  readonly view: EmergencyPlanView;
}) {
  if (entry.vacant) {
    return (
      <bdi className="block">
        {en.flag.vacant} / {ar.flag.vacant}
      </bdi>
    );
  }
  const service = view.externals.find(({ id }) => id === entry.externalId);
  if (!service) return <Written words={[entry.showNameOnKiosk ? entry.name : null]} />;
  const alreadySaid = (name: string | null) =>
    name === entry.labelEn || name === entry.labelAr ? null : name;
  return (
    <>
      <Written words={[alreadySaid(service.labelEn), alreadySaid(service.labelAr)]} />
      <Written words={[service.addressEn, service.addressAr]} />
    </>
  );
}

function PosterLine({
  entry,
  order,
  view,
}: {
  readonly entry: EmergencyEntryView;
  readonly order: number;
  readonly view: EmergencyPlanView;
}) {
  return (
    <li className="flex break-inside-avoid gap-2 py-1">
      <span className="w-4 shrink-0 font-semibold tabular-nums">{order}</span>
      {/* A long word breaks here, so that it never pushes the number off the sheet. */}
      <span className="min-w-0 flex-1 break-words">
        <span className="flex items-baseline justify-between gap-2 font-semibold">
          <span className="min-w-0 flex-1">
            <Written words={[entry.labelEn, entry.labelAr]} />
          </span>
          <span dir="ltr" className="shrink-0 text-xl font-bold tabular-nums">
            {entry.phone}
          </span>
        </span>
        <Who entry={entry} view={view} />
        <Written words={[entry.instructionEn, entry.instructionAr]} />
        {entry.verification !== 'verified' && (
          <span className="block text-xs font-semibold">
            {en.flag.unverified} / {ar.flag.unverified}
          </span>
        )}
      </span>
    </li>
  );
}

function PosterList({
  kind,
  view,
}: {
  readonly kind: EmergencyKind;
  readonly view: EmergencyPlanView;
}) {
  const entries = view.entries.filter((entry) => entry.emergencyKind === kind);
  return (
    <section className="mb-3 border-t-2 border-current pt-1">
      <h2 className="break-after-avoid text-xl font-bold">
        <Both english={en.kind[kind]} arabic={ar.kind[kind]} />
      </h2>
      <ol>
        {entries.map((entry, index) => (
          <PosterLine key={entry.id} entry={entry} order={index + 1} view={view} />
        ))}
      </ol>
    </section>
  );
}

/** Title, project, DRAFT band, where the site is, confirmed and printed when: on every page. */
function PosterHeader({
  plan,
  projectName,
}: {
  readonly plan: Plan;
  readonly projectName: string;
}) {
  const printedOn = usePrintedOn();
  const isDraft = plan.status === 'draft' || plan.changedSinceConfirmation || plan.overdue;
  return (
    <div className="pb-2">
      <h1 className="text-3xl font-bold">
        <Both english={en.title} arabic={ar.title} />
      </h1>
      <p className="break-words text-xl font-semibold">
        <bdi>{projectName}</bdi>
      </p>
      {isDraft && (
        <p className="my-1 border-4 border-current p-1 text-center text-2xl font-bold">
          {en.poster.draft} / {ar.poster.draft}
        </p>
      )}
      <div className="break-words text-lg">
        <Written words={[plan.siteAddressEn, plan.siteAddressAr]} />
        <Written words={[plan.siteGateNote]} />
      </div>
      {plan.confirmedAt !== null && (
        <p>
          {en.state.confirmed} / {ar.state.confirmed}:{' '}
          <bdi>{dates.date(new Date(plan.confirmedAt))}</bdi>
        </p>
      )}
      <p>
        {en.poster.printedOn} / {ar.poster.printedOn}: <bdi>{dates.date(printedOn)}</bdi>
      </p>
    </div>
  );
}

/** What the browser prints from this page: the five lists on one wall sheet. */
export function Poster({
  view,
  plan,
  projectName,
}: {
  readonly view: EmergencyPlanView;
  readonly plan: Plan;
  readonly projectName: string;
}) {
  // Left to right whoever prints it: one wall sheet, the same in every hand.
  return (
    <div
      dir="ltr"
      lang="en"
      className="print-sheet emergency-poster hidden leading-tight print:block"
    >
      {/* A table only for its header group, which a browser prints again on every page. */}
      <table role="presentation" className="w-full table-fixed">
        <thead>
          <tr>
            <td>
              <PosterHeader plan={plan} projectName={projectName} />
            </td>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className="align-top">
              <div className="columns-2 gap-6 text-sm">
                {EMERGENCY_KINDS.map((kind) => (
                  <PosterList key={kind} kind={kind} view={view} />
                ))}
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
