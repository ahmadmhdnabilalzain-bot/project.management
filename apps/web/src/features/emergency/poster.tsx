import './poster.css';
import '../../styles/print-sheet.css';
import {
  EMERGENCY_KINDS,
  type EmergencyEntryView,
  type EmergencyKind,
  type EmergencyPlanView,
} from '@pm/contracts';
import { createFormatters } from '../../i18n/format';
import { emergencyStrings } from './namespace';
import { lineName } from './words';

const { en, ar } = emergencyStrings;

/** One date for both languages, in the digits everybody on site reads. */
const dates = createFormatters({ language: 'en' });

/** The words of the poster are in both languages whoever prints it. */
function Both({ english, arabic }: { readonly english: string; readonly arabic: string }) {
  return (
    <span className="flex justify-between gap-6">
      <span lang="en" dir="ltr">
        {english}
      </span>
      <span lang="ar" dir="rtl">
        {arabic}
      </span>
    </span>
  );
}

/** Who answers, unless the line's own label already says so. */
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
  const name = lineName(entry, view.externals, false);
  if (name === null || name === entry.labelEn || name === entry.labelAr) return null;
  return <bdi className="block">{name}</bdi>;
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
    <section className="break-inside-avoid border-t-2 border-current py-2">
      <h2 className="text-2xl font-bold">
        <Both english={en.kind[kind]} arabic={ar.kind[kind]} />
      </h2>
      <ol>
        {entries.map((entry, index) => (
          <li key={entry.id} className="flex items-baseline gap-4 py-1">
            <span className="w-6 text-xl tabular-nums">{index + 1}</span>
            <span className="flex-1">
              <span className="block text-lg font-semibold">
                <Both english={entry.labelEn ?? ''} arabic={entry.labelAr ?? ''} />
              </span>
              <Who entry={entry} view={view} />
              {[entry.instructionEn, entry.instructionAr].map(
                (words) =>
                  words !== null && (
                    <bdi key={words} className="block text-lg">
                      {words}
                    </bdi>
                  ),
              )}
              {entry.verification === 'unverified' && (
                <span className="block font-semibold">
                  {en.flag.unverified} / {ar.flag.unverified}
                </span>
              )}
            </span>
            <span dir="ltr" className="text-3xl font-bold tabular-nums">
              {entry.phone}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** What the browser prints from this page: the five lists on one wall sheet. */
export function Poster({
  view,
  plan,
}: {
  readonly view: EmergencyPlanView;
  readonly plan: NonNullable<EmergencyPlanView['plan']>;
}) {
  const isDraft = plan.status === 'draft' || plan.changedSinceConfirmation || plan.overdue;
  const address = [plan.siteAddressEn, plan.siteAddressAr].filter((one) => one !== null);
  return (
    <div className="print-sheet emergency-poster hidden print:block">
      <h1 className="text-3xl font-bold">
        <Both english={en.title} arabic={ar.title} />
      </h1>
      {isDraft && (
        <p className="my-2 border-4 border-current p-2 text-center text-3xl font-bold">
          {en.poster.draft} / {ar.poster.draft}
        </p>
      )}
      {address.map((line) => (
        <p key={line} className="text-xl">
          <bdi>{line}</bdi>
        </p>
      ))}
      {plan.siteGateNote !== null && (
        <p className="text-xl">
          <bdi>{plan.siteGateNote}</bdi>
        </p>
      )}
      {plan.confirmedAt !== null && (
        <p className="text-lg">
          {en.state.confirmed} / {ar.state.confirmed}:{' '}
          <bdi>{dates.date(new Date(plan.confirmedAt))}</bdi>
        </p>
      )}
      {EMERGENCY_KINDS.map((kind) => (
        <PosterList key={kind} kind={kind} view={view} />
      ))}
    </div>
  );
}
