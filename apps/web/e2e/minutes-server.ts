import type {
  IssuedMinutesResponse,
  MeetingActionDetailResponse,
  MeetingMinutesResponse,
  MinuteItemInput,
} from '@pm/contracts';
import type { Page } from '@playwright/test';
import { COMPANY, fakeServer, PROJECT, SECOND_COMPANY } from './support';

/**
 * One weekly meeting over a fake API that keeps what was written, so that three companies can
 * walk the same story. Synthetic people and companies only. The rules are the server's; this only
 * answers as it would for the company that is signed in.
 */
const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;
const CONTRACTOR = { nameEn: COMPANY.name, nameAr: 'خليج للبناء' };
const CONSULTANT = { nameEn: SECOND_COMPANY.name, nameAr: 'ميناء للاستشارات' };
export const MEETING_ID = id('0a001');
export const MINUTES_ID = id('0c001');
export const ACTION_ID = id('0b001');

export type Side = 'consultant' | 'contractor' | 'client';

export interface Meeting {
  rowVersion: number;
  items: MinuteItemInput[];
  issued: boolean;
  flaggedWith: string | null;
}

export const newMeeting = (): Meeting => ({
  rowVersion: 1,
  items: [],
  issued: false,
  flaggedWith: null,
});

function actionOf(meeting: Meeting, side: Side): MeetingActionDetailResponse | null {
  const item = meeting.items.find((one) => one.kind === 'action');
  if (!meeting.issued || !item?.action) return null;
  const flagged = meeting.flaggedWith !== null;
  return {
    id: ACTION_ID,
    ref: 'ACT-MT1-HC-PRG-0001',
    meetingId: MEETING_ID,
    minutesId: MINUTES_ID,
    seriesId: id('0a101'),
    textEn: item.textEn,
    textAr: item.textAr,
    organisationId: COMPANY.organisationId,
    organisationName: CONTRACTOR,
    forOrganisationName: null,
    personName: null,
    dueOn: item.action.dueOn,
    checkOrganisationId: SECOND_COMPANY.organisationId,
    checkOrganisationName: CONSULTANT,
    checkOn: item.action.checkOn ?? item.action.dueOn,
    checker: null,
    checks: [],
    hasCost: false,
    status: 'open',
    overdue: false,
    flagged,
    rowVersion: flagged ? 2 : 1,
    history: flagged
      ? [
          {
            kind: 'flagged',
            note: meeting.flaggedWith,
            organisationName: CONSULTANT,
            at: '2027-01-12T09:00:00.000Z',
            selfChecked: false,
            changes: null,
          },
        ]
      : [],
    actions: side === 'consultant' ? ['flag'] : side === 'contractor' ? ['reportDone'] : [],
  };
}

function issuedOf(meeting: Meeting, side: Side): IssuedMinutesResponse | null {
  if (!meeting.issued) return null;
  return {
    id: MINUTES_ID,
    meetingId: MEETING_ID,
    meetingRef: 'MOM-MT1-HC-PRG-0001',
    heldOn: '2027-01-05',
    titleEn: 'Weekly progress meeting',
    titleAr: 'اجتماع المتابعة الأسبوعي',
    versionNo: 1,
    status: 'issued_for_comment',
    issuedAt: '2027-01-05T10:00:00.000Z',
    attendees: [
      {
        organisationId: COMPANY.organisationId,
        organisationName: CONTRACTOR,
        personName: 'Dina Karlsson',
        attendance: 'present',
      },
    ],
    withoutCopy: [],
    items: meeting.items.map((item, at) => ({
      itemKey: item.itemKey,
      seq: at + 1,
      kind: item.kind,
      textEn: item.textEn,
      textAr: item.textAr,
      decidedByPartyClass: item.decidedByPartyClass,
      contractualFlag: item.contractualFlag,
      visibility: item.visibility,
      hasCost: item.hasCost,
      action: item.kind === 'action' ? actionOf(meeting, side) : null,
    })),
  };
}

function minutesOf(meeting: Meeting, side: Side): MeetingMinutesResponse {
  const writes = side === 'consultant' && !meeting.issued;
  return {
    meetingId: MEETING_ID,
    draft: writes
      ? {
          rowVersion: meeting.rowVersion,
          items: meeting.items,
          companies: [
            { organisationId: COMPANY.organisationId, name: CONTRACTOR, hasLogin: true },
            { organisationId: SECOND_COMPANY.organisationId, name: CONSULTANT, hasLogin: true },
          ],
          people: [],
        }
      : null,
    issued: issuedOf(meeting, side),
    carriedActions: [],
    actions: writes ? ['editDraft', 'issue'] : [],
  };
}

/** Serves the meeting to one page as the company of `side`. Call it again to change sides. */
export async function serveMinutes(page: Page, meeting: Meeting, side: Side): Promise<void> {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await fakeServer(page, {
    signedIn: true,
    permissions: ['meeting:view', 'minutes:view'],
    displayName: 'Mariam Haddad',
  });
  const base = `/api/v1/projects/${PROJECT.projectId}`;
  await page.route(
    (url) => /\/(meetings|minutes|meeting-actions|attachments)\b/.test(url.pathname),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (!path.startsWith(`${base}/`)) return route.fallback();
      const rest = path.slice(base.length);
      if (rest === '/meetings') {
        return route.fulfill({ json: { items: [], nextCursor: null, canCreate: false } });
      }
      if (rest === `/meetings/${MEETING_ID}/minutes/draft`) {
        const body = request.postDataJSON() as { items: MinuteItemInput[] };
        meeting.items = body.items;
        meeting.rowVersion += 1;
        return route.fulfill({ json: minutesOf(meeting, side) });
      }
      if (rest === `/meetings/${MEETING_ID}/minutes/issue`) {
        meeting.issued = true;
        return route.fulfill({ json: minutesOf(meeting, side) });
      }
      if (rest === `/meetings/${MEETING_ID}/minutes`) {
        return route.fulfill({ json: minutesOf(meeting, side) });
      }
      if (rest === '/minutes/latest') {
        return route.fulfill({ json: { latest: issuedOf(meeting, side) } });
      }
      if (rest === `/minutes/${MINUTES_ID}`) {
        return route.fulfill({ json: issuedOf(meeting, side) });
      }
      const action = actionOf(meeting, side);
      if (rest === '/meeting-actions') {
        return route.fulfill({ json: { items: action ? [action] : [], nextCursor: null } });
      }
      if (rest === `/meeting-actions/${ACTION_ID}/flag`) {
        meeting.flaggedWith = (request.postDataJSON() as { note: string | null }).note;
        return route.fulfill({ json: actionOf(meeting, side) });
      }
      if (rest === `/meeting-actions/${ACTION_ID}`) return route.fulfill({ json: action });
      if (rest === '/attachments') {
        return route.fulfill({ json: { items: [], nextCursor: null } });
      }
      return route.fallback();
    },
  );
}
