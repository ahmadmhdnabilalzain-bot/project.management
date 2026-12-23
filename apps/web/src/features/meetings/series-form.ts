import {
  type MEETING_SERIES_TYPES,
  SERIES_CODE_PATTERN,
  type CreateMeetingSeriesRequest,
} from '@pm/contracts';

export const REPEATS = {
  none: null,
  weekly: 'FREQ=WEEKLY',
  fortnightly: 'FREQ=WEEKLY;INTERVAL=2',
  monthly: 'FREQ=MONTHLY',
} as const;
export type Repeats = keyof typeof REPEATS;
export const DURATIONS = [30, 45, 60, 90, 120, 180] as const;

export interface SeriesValues {
  readonly code: string;
  readonly type: (typeof MEETING_SERIES_TYPES)[number];
  readonly titleEn: string;
  readonly titleAr: string;
  readonly repeats: Repeats;
  readonly firstDate: string;
  readonly time: string;
  readonly durationMin: number;
  readonly venueText: string;
  readonly onlineLink: string;
  readonly companies: ReadonlySet<string>;
  readonly people: ReadonlySet<string>;
}

export const EMPTY_SERIES: SeriesValues = {
  code: '',
  type: 'weekly_progress',
  titleEn: '',
  titleAr: '',
  repeats: 'weekly',
  firstDate: '',
  time: '10:00',
  durationMin: 60,
  venueText: '',
  onlineLink: '',
  companies: new Set(),
  people: new Set(),
};

export type SeriesError =
  'required' | 'title' | 'code' | 'link' | 'invitees' | 'past' | 'codeTaken';
export type SeriesErrors = Partial<
  Record<'code' | 'titleEn' | 'firstDate' | 'time' | 'onlineLink' | 'invitees', SeriesError>
>;

/** The request, or what is wrong with the form. The server checks everything again. */
export function newSeries(
  values: SeriesValues,
  today: string,
  ownOrganisationId: string,
): { readonly body: CreateMeetingSeriesRequest } | { readonly errors: SeriesErrors } {
  const text = (value: string) => (value.trim() === '' ? null : value.trim());
  const link = text(values.onlineLink);
  const invitees = [
    ...[...values.companies].map((organisationId) => ({ organisationId })),
    ...[...values.people].map((userId) => ({ organisationId: ownOrganisationId, userId })),
  ].map((invitee) => ({ userId: null, roleLabel: null, ...invitee }));
  const errors: SeriesErrors = {
    ...(values.code === ''
      ? { code: 'required' }
      : new RegExp(SERIES_CODE_PATTERN).test(values.code)
        ? {}
        : { code: 'code' }),
    ...((text(values.titleEn) ?? text(values.titleAr)) ? {} : { titleEn: 'title' }),
    ...(values.firstDate === ''
      ? { firstDate: 'required' }
      : values.firstDate < today
        ? { firstDate: 'past' }
        : {}),
    ...(values.time === '' ? { time: 'required' } : {}),
    ...(link === null || link.startsWith('https://') ? {} : { onlineLink: 'link' }),
    ...(invitees.length === 0 ? { invitees: 'invitees' } : {}),
  };
  if (Object.keys(errors).length > 0) return { errors };
  return {
    body: {
      code: values.code,
      type: values.type,
      titleEn: text(values.titleEn),
      titleAr: text(values.titleAr),
      recurrenceRrule: REPEATS[values.repeats],
      firstDate: values.firstDate,
      time: values.time,
      durationMin: values.durationMin,
      venueText: text(values.venueText),
      onlineLink: link,
      invitees,
    },
  };
}
