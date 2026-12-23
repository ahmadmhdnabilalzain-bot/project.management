import type { MeetingChoicesResponse, MeetingListItem, MeetingPageResponse } from '@pm/contracts';
import { COMPANY, SECOND_COMPANY } from './support';

/** Synthetic meetings only, counted from 23 December 2026. */
const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;
const BUILD = { nameEn: 'Gulf Build', nameAr: 'خليج للبناء' };
const HARBOUR = { nameEn: 'Harbour Consult', nameAr: 'ميناء للاستشارات' };
const COAST = { nameEn: 'Coast Developments', nameAr: 'الساحل للتطوير' };

const item = (
  tail: string,
  at: string,
  changes: Partial<MeetingListItem> = {},
): MeetingListItem => ({
  id: id(tail),
  seriesId: id('0a101'),
  ref: `MOM-MT1-GB-PRG-000${tail.slice(-1)}`,
  sequenceNo: Number(tail.slice(-1)),
  date: at.slice(0, 10),
  scheduledAt: at,
  status: 'scheduled',
  needsMove: false,
  cancelReason: null,
  venueText: 'Site office, level 2',
  onlineLink: null,
  chairOrganisationId: COMPANY.organisationId,
  rowVersion: 1,
  titleEn: 'Weekly progress meeting',
  titleAr: 'اجتماع المتابعة الأسبوعي',
  chairName: BUILD,
  nonWorkingDay: false,
  ...changes,
});

export const MEETINGS: readonly MeetingListItem[] = [
  item('0a001', '2026-12-29T06:00:00.000Z', { status: 'agenda_issued' }),
  item('0a002', '2026-12-30T10:00:00.000Z', {
    titleEn: 'Design coordination: façade and roof',
    titleAr: 'التنسيق التصميمي: الواجهة والسطح',
    chairName: HARBOUR,
    venueText: null,
  }),
  item('0a003', '2027-01-01T06:00:00.000Z', { nonWorkingDay: true, needsMove: true }),
  item('0a004', '2027-01-05T06:00:00.000Z', {
    status: 'cancelled',
    cancelReason: 'Public holiday moved',
  }),
];

export const meetingPage = (changes: Partial<MeetingPageResponse> = {}): MeetingPageResponse => ({
  ...item('0a001', '2026-12-29T06:00:00.000Z'),
  onlineLink: 'https://meet.example.test/progress',
  status: 'scheduled',
  seriesStatus: 'active',
  seriesRowVersion: 2,
  actions: ['addAgendaItem', 'issueAgenda', 'reschedule', 'cancel', 'endSeries'],
  agenda: [
    { id: id('0b001'), seq: 1, titleEn: 'Safety', titleAr: 'السلامة', timeMin: 10 },
    {
      id: id('0b002'),
      seq: 2,
      titleEn: 'Progress against the programme',
      titleAr: 'التقدم مقارنة بالبرنامج الزمني',
      timeMin: 30,
    },
    {
      id: id('0b003'),
      seq: 3,
      titleEn: 'Open submittals',
      titleAr: 'التقديمات المفتوحة',
      timeMin: 2,
    },
  ],
  attendees: [
    {
      id: id('0c001'),
      organisationId: COMPANY.organisationId,
      userId: id('00c02'),
      roleLabel: 'Project manager',
      attendance: null,
      organisationName: BUILD,
      personName: 'Mariam Haddad',
      isCaller: true,
    },
    {
      id: id('0c002'),
      organisationId: SECOND_COMPANY.organisationId,
      userId: id('00c01'),
      roleLabel: null,
      attendance: null,
      organisationName: HARBOUR,
      personName: null,
      isCaller: false,
    },
    {
      id: id('0c003'),
      organisationId: id('0000c'),
      userId: null,
      roleLabel: null,
      attendance: null,
      organisationName: COAST,
      personName: null,
      isCaller: false,
    },
  ],
  ...changes,
});

export const CHOICES: MeetingChoicesResponse = {
  today: '2026-12-23',
  companies: [
    { organisationId: id('0000c'), ...COAST, isOwn: false },
    { organisationId: COMPANY.organisationId, ...BUILD, isOwn: true },
    { organisationId: SECOND_COMPANY.organisationId, ...HARBOUR, isOwn: false },
  ],
  people: [
    { userId: id('00c02'), name: 'Mariam Haddad' },
    { userId: id('00c03'), name: 'Omar Nassar' },
  ],
};
