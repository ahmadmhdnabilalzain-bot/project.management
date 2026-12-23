/** Small parts that several people pages share. */
import type { ReactNode } from 'react';
import { asDate, uaeToday } from '../seed';
import { StatusPill } from '../ui';
import { siteDaysUpTo } from './calendar';
import type { DocumentState } from './model';
import { STATE_TONE } from './use-people';
import { useWords } from './words';

export function StatePill({ state }: { readonly state: DocumentState }) {
  const { t } = useWords();
  return <StatusPill tone={STATE_TONE[state]}>{t(`state.${state}`)}</StatusPill>;
}

export function Section({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-medium">{title}</h2>
      {children}
    </section>
  );
}

const LETTERS = { P: 'present', L: 'late', A: 'absent', X: 'blocked' } as const;
const CELL = {
  P: 'border-positive-line bg-positive-tint text-positive',
  L: 'border-attention-line bg-attention-tint text-attention',
  A: 'border-critical-line bg-critical-tint text-critical',
  X: 'border-critical-line bg-critical-tint text-critical',
} as const;
const isLetter = (value: string): value is keyof typeof LETTERS => value in LETTERS;

/** One person's last thirty site days: a letter in each cell, and the totals in words. */
export function AttendanceStrip({ attendance }: { readonly attendance: string }) {
  const { t, number, format } = useWords();
  const dates = siteDaysUpTo(uaeToday(), attendance.length);
  const days = Array.from(attendance);
  const count = (letter: string) => number(days.filter((day) => day === letter).length);
  const totals = t('attendance.totals', {
    present: count('P'),
    late: count('L'),
    absent: count('A'),
    blocked: count('X'),
  });
  return (
    <Section title={t('attendance.last30')}>
      <p className="text-sm text-text-muted">{totals}</p>
      <ol className="flex flex-wrap gap-1" aria-label={t('attendance.last30')}>
        {days.map((day, index) => {
          const label = isLetter(day) ? t(`attendance.${LETTERS[day]}`) : t('attendance.notYet');
          return (
            // A day's position in the string is its identity.
            <li
              key={index}
              title={`${format.date(asDate(dates[index] ?? uaeToday()))}: ${label}`}
              className={`flex size-7 items-center justify-center rounded-control border text-xs font-medium ${
                isLetter(day) ? CELL[day] : 'border-divider text-text-muted'
              }`}
            >
              <span aria-hidden="true">{isLetter(day) ? t(`attendance.letter.${day}`) : '·'}</span>
              <span className="sr-only">{label}</span>
            </li>
          );
        })}
      </ol>
    </Section>
  );
}
