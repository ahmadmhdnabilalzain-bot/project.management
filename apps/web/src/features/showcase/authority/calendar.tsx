/** One month of inspections. Weeks start on Monday, as the UAE working week does. */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../../components/ui/button';
import { asDate, dayFrom, uaeToday } from '../seed';
import { RecordLink } from '../ui';
import type { Inspection } from './model';
import { useAuthority } from './use-authority';

const WEEK = 7;
/** A Monday, to name the columns from. */
const A_MONDAY = '2024-01-01';

function weeksOf(month: string): string[][] {
  const first = `${month}-01`;
  const offset = (new Date(`${first}T00:00:00Z`).getUTCDay() + WEEK - 1) % WEEK;
  const weeks: string[][] = [];
  let next = dayFrom(first, -offset);
  do {
    weeks.push(Array.from({ length: WEEK }, (_, index) => dayFrom(next, index)));
    next = dayFrom(next, WEEK);
  } while (next.startsWith(month));
  return weeks;
}

export function Calendar({ inspections }: { readonly inspections: readonly Inspection[] }) {
  const { t, i18n } = useTranslation('showcase-authority');
  const { title, format } = useAuthority();
  const today = uaeToday();
  const [month, setMonth] = useState(today.slice(0, 7));
  const locale = i18n.resolvedLanguage === 'ar' ? 'ar-AE' : 'en-GB';
  const monthName = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(
    asDate(`${month}-15`),
  );
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' });
  const move = (days: number) => {
    setMonth(dayFrom(`${month}-15`, days).slice(0, 7));
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <Button
          variant="secondary"
          onClick={() => {
            move(-30);
          }}
        >
          {t('earlier')}
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            move(30);
          }}
        >
          {t('later')}
        </Button>
        <p role="status" className="font-medium">
          {monthName}
        </p>
      </div>
      <div className="scroll-edge overflow-x-auto">
        <table className="w-full min-w-128 table-fixed border-collapse text-xs lg:text-sm">
          <caption className="sr-only">{t('calendarOf', { month: monthName })}</caption>
          <thead>
            <tr>
              {Array.from({ length: WEEK }, (_, index) => (
                <th key={index} scope="col" className="p-1 text-start font-medium text-text-muted">
                  {weekday.format(asDate(dayFrom(A_MONDAY, index)))}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeksOf(month).map((week) => (
              <tr key={week[0]}>
                {week.map((date) => (
                  <td
                    key={date}
                    className="h-20 border border-divider p-1 align-top break-words"
                    aria-current={date === today ? 'date' : undefined}
                  >
                    <span
                      className={
                        date === today
                          ? 'font-medium text-accent-text'
                          : date.startsWith(month)
                            ? undefined
                            : 'text-text-muted'
                      }
                    >
                      {format.number(Number(date.slice(8)))}
                    </span>
                    <ul className="flex flex-col gap-1">
                      {inspections
                        .filter((each) => each.scheduled_date === date)
                        .map((each) => (
                          <li key={each.id} className="leading-tight">
                            <RecordLink to={`authority/inspections/${each.id}`} isWrapping>
                              {title(each)}
                            </RecordLink>
                            <span className="block text-text-muted">
                              {t(`result.${each.result}`)}
                            </span>
                          </li>
                        ))}
                    </ul>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
