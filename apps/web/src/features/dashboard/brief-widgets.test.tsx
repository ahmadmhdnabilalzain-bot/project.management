import type { BlockersWidget, ClaimStatusWidget, MeetingsWidget } from '@pm/contracts';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { seriousViolations } from '../../test/axe';
import { TEST_PROJECT } from '../../test/fake-api';
import { dashboardClient, fakeDashboard, testWidget } from '../../test/fake-dashboard';
import { renderApp } from '../../test/render-app';

const PATH = `/projects/${TEST_PROJECT.projectId}/dashboard`;
const AT = `/projects/${TEST_PROJECT.projectId}`;
const id = (n: number) => `0190c7a1-0000-7000-8000-${String(n).padStart(12, '0')}`;

const meetings: MeetingsWidget = {
  meetings: [
    {
      meetingId: id(1),
      titleEn: 'Weekly progress',
      titleAr: 'التقدم الأسبوعي',
      scheduledAt: '2027-03-02T06:00:00.000Z',
      venue: 'Site office',
      link: `${AT}/meetings/${id(1)}`,
    },
  ],
  actions: [
    {
      actionId: id(2),
      reference: 'A-0001',
      textEn: 'Close the shaft',
      textAr: null,
      companyName: 'Ironbark',
      companyNameAr: null,
      dueOn: '2027-03-04',
      overdue: true,
      link: `${AT}/meetings/${id(1)}`,
    },
  ],
  hasMoreMeetings: false,
  hasMoreActions: true,
};

const blockers: BlockersWidget = {
  items: [
    {
      blockerId: id(3),
      reference: 'BLK-0001',
      titleEn: 'Ceiling not ready',
      titleAr: null,
      blockedName: 'Ironbark',
      blockedNameAr: null,
      blockingName: 'Keystone',
      blockingNameAr: null,
      since: '2027-02-01T06:00:00.000Z',
      neededBy: '2027-02-10',
      late: true,
      link: `${AT}/blockers/${id(3)}`,
    },
  ],
  hasMore: false,
};

const claims: ClaimStatusWidget = {
  items: [
    {
      claimId: id(4),
      claimNo: 7,
      contractReference: 'ORD-1',
      contractorName: 'Ironbark',
      contractorNameAr: null,
      periodTo: '2027-01-31',
      stage: 'under_review',
      holderName: 'Keystone',
      holderNameAr: null,
      dueOn: '2027-02-15',
      daysLate: 3,
      link: `${AT}/payment-claims/${id(4)}`,
    },
  ],
  hasMore: false,
};

const latest = {
  minutes: {
    meetingId: id(6),
    reference: 'MOM-WP-007',
    titleEn: 'Weekly progress',
    titleAr: 'اجتماع التقدم الأسبوعي',
    heldOn: '2027-01-03',
    versionNo: 2,
    status: 'issued_for_comment' as const,
    decisions: 3,
    // A copy the reader holds of a meeting it was not invited to.
    link: null,
  },
  actions: [
    {
      actionId: id(7),
      reference: 'MT1-ACT-0015',
      textEn: 'Issue the drawings',
      textAr: null,
      companyName: 'Keystone',
      companyNameAr: null,
      dueOn: '2099-01-09',
      overdue: false,
      link: null,
    },
  ],
  hasMoreActions: false,
};

const variations = {
  items: [
    {
      variationId: id(8),
      reference: 'MT1-VO-0003',
      titleEn: 'Relocate the substation',
      titleAr: 'نقل محطة التوزيع',
      status: 'awaiting_owner' as const,
      daysClaimed: 14,
      affectsCompletion: true,
      hasCost: true,
      link: `${AT}/variations/${id(8)}`,
    },
  ],
  hasMore: false,
};

const nocs = {
  outstanding: 7,
  met: 12,
  items: [
    {
      requirementId: id(9),
      reference: 'AR-0004',
      titleEn: 'Civil defence approval',
      titleAr: null,
      state: 'expired' as const,
      link: `${AT}/authority-requirements/${id(9)}`,
    },
  ],
  hasMore: true,
};

const handover = {
  coverage: 'partial' as const,
  outstanding: 1,
  met: 3,
  items: [
    {
      requirementId: id(10),
      titleEn: 'Building completion certificate',
      titleAr: null,
      state: 'missing' as const,
      link: `${AT}/authority-requirements/${id(10)}`,
    },
  ],
  hasMore: false,
};

const organisation = {
  companies: 2,
  items: [
    {
      participantId: id(11),
      nameEn: 'Ironbark Contracting',
      nameAr: null,
      leadName: 'Rami Invented',
      leadRoleEn: 'Project manager',
      leadRoleAr: 'مدير المشروع',
      positionsHeld: 6,
    },
    {
      participantId: id(12),
      nameEn: 'Keystone',
      nameAr: null,
      leadName: null,
      leadRoleEn: null,
      leadRoleAr: null,
      positionsHeld: 0,
    },
  ],
  hasMore: false,
  link: `${AT}/organisation`,
};

const TITLES = {
  W40: 'Project organisation',
  W34: 'Handover prerequisites',
  W12: 'NOC and permit tracker',
  W15: 'Variations',
  W22: 'Meetings and actions',
  W35: 'Blocking issues',
  W14: 'Payment claim status',
  W43: 'Latest weekly minutes',
};

const open = (
  lists: Parameters<typeof fakeDashboard>[1] = {
    W22: meetings,
    W35: blockers,
    W14: claims,
    W43: latest,
    W15: variations,
    W40: organisation,
    W12: nocs,
    W34: handover,
  },
  language: 'en' | 'ar' = 'en',
) =>
  renderApp({
    path: PATH,
    language,
    permissions: ['dashboard:view'],
    apiClient: dashboardClient(
      fakeDashboard(
        Object.entries(TITLES).map(([widget, title]) => testWidget(widget, title)),
        lists,
      ),
    ),
  });

const region = async (name: string) => within(await screen.findByRole('region', { name }));

describe('the meetings card', () => {
  it('lists the coming meetings and the open actions, and says that there are more', async () => {
    await open();

    const card = await region(TITLES.W22);
    expect(await card.findByRole('link', { name: 'Weekly progress' })).toHaveAttribute(
      'href',
      `${AT}/meetings/${id(1)}`,
    );
    expect(card.getByText('Site office', { exact: false })).toBeVisible();
    expect(card.getByRole('link', { name: 'Close the shaft' })).toBeVisible();
    expect(card.getByText(/^Overdue/)).toBeVisible();
    expect(card.getByText('The first 1 are shown.')).toBeVisible();
    expect(
      card.getByRole('link', { name: 'Open the register: Meetings and actions' }),
    ).toHaveAttribute('href', `${AT}/meetings`);
  });
});

describe('the latest minutes card', () => {
  it('says which meeting, how many decisions and who is to act, and links nothing closed', async () => {
    await open();

    const card = await region(TITLES.W43);
    expect(await card.findByText('Weekly progress')).toBeVisible();
    expect(card.getByText(/MOM-WP-007/)).toBeVisible();
    expect(card.getByText(/version 2 · 3 decisions/)).toBeVisible();
    expect(card.getByText('Issue the drawings')).toBeVisible();
    expect(card.queryByRole('link', { name: 'Weekly progress' })).not.toBeInTheDocument();
    expect(card.queryByRole('link', { name: 'Issue the drawings' })).not.toBeInTheDocument();
  });

  it('says that nothing was issued', async () => {
    await open({ W43: { minutes: null, actions: [], hasMoreActions: false } });

    const card = await region(TITLES.W43);
    expect(await card.findByText('No issued minutes yet')).toBeVisible();
  });
});

describe('the variations card', () => {
  it('says the status and the days, that there is a price and never how much', async () => {
    await open();

    const card = await region(TITLES.W15);
    expect(await card.findByText('Relocate the substation')).toBeVisible();
    expect(card.getByText(/Awaiting the owner/)).toBeVisible();
    expect(card.getByText(/14 days claimed · Affects completion · Has a price/)).toBeVisible();
    expect(card.queryByText(/AED|\d,\d{3}/)).not.toBeInTheDocument();
    // No screen for variations yet.
    expect(card.queryByRole('link')).not.toBeInTheDocument();
  });
});

describe('the NOC and permit card', () => {
  it('says how many wait, how many are in place and where each stands', async () => {
    await open();

    const card = await region(TITLES.W12);
    expect(await card.findByText('Civil defence approval')).toBeVisible();
    expect(card.getByText('7 still waiting')).toBeVisible();
    expect(card.getByText(/12 in place/)).toBeVisible();
    expect(card.getByText(/Expired/)).toBeVisible();
    expect(card.getByText('The first 1 are shown.')).toBeVisible();
  });
});

describe('the handover prerequisites card', () => {
  it('says what waits, what is in place and that not every rule is verified', async () => {
    await open();

    const card = await region(TITLES.W34);
    expect(await card.findByText('Building completion certificate')).toBeVisible();
    expect(card.getByText('1 still waiting')).toBeVisible();
    expect(card.getByText('3 in place')).toBeVisible();
    expect(card.getByText('Not every rule behind this list is verified yet')).toBeVisible();
  });
});

describe('the project organisation card', () => {
  it('says each company, who leads it and how many positions are held', async () => {
    await open();

    const card = await region(TITLES.W40);
    expect(await card.findByText('Ironbark Contracting')).toBeVisible();
    expect(card.getByText(/Project manager:/)).toHaveTextContent('Project manager: Rami Invented');
    expect(card.getByText('6 positions held')).toBeVisible();
    expect(card.getByText('No position is held yet')).toBeVisible();
    expect(card.getByRole('link', { name: `Open the register: ${TITLES.W40}` })).toHaveAttribute(
      'href',
      `${AT}/organisation`,
    );
  });
});

describe('the blocking issues card', () => {
  it('says who holds up whom and that it is late', async () => {
    await open();

    const card = await region(TITLES.W35);
    expect(await card.findByText('Keystone is holding up Ironbark')).toBeVisible();
    expect(card.getByRole('link', { name: 'Ceiling not ready' })).toBeVisible();
    expect(card.getByText(/^Needed by/)).toBeVisible();
  });
});

describe('the claim status card', () => {
  it('says the stage, the holder and the days late, and no amount', async () => {
    await open();

    const card = await region(TITLES.W14);
    expect(await card.findByText('Claim 7, ORD-1')).toBeVisible();
    expect(card.getByText(/Under review/)).toBeVisible();
    expect(card.getByText(/With Keystone/)).toBeVisible();
    expect(card.getByText('3 days late')).toBeVisible();
    expect(card.queryByText(/AED|\d,\d{3}/)).not.toBeInTheDocument();
    expect(card.getByRole('link', { name: 'Claim 7, ORD-1' })).toHaveAttribute(
      'href',
      `${AT}/payment-claims/${id(4)}`,
    );
    expect(
      card.getByRole('link', { name: 'Open the register: Payment claim status' }),
    ).toHaveAttribute('href', `${AT}/payment-claims`);
  });
});

describe('the short lists', () => {
  it('each say that there is nothing', async () => {
    await open({
      W22: { meetings: [], actions: [], hasMoreMeetings: false, hasMoreActions: false },
      W35: { items: [], hasMore: false },
      W14: { items: [], hasMore: false },
    });

    expect(await screen.findByText('No meetings or open actions')).toBeVisible();
    expect(await screen.findByText('Nothing is blocked')).toBeVisible();
    expect(await screen.findByText('No claim is waiting to be paid')).toBeVisible();
  });

  it('read in Arabic, with the record’s Arabic words where it has them', async () => {
    await open({ W22: meetings, W35: blockers, W14: claims }, 'ar');

    expect(await screen.findByRole('link', { name: 'التقدم الأسبوعي' })).toBeVisible();
    expect(await screen.findByText(/متأخر 3 أيام/)).toBeVisible();
    expect(screen.getByText(/قيد المراجعة/)).toBeVisible();
  });

  it('have no serious accessibility finding', async () => {
    await open();
    await screen.findByText('Claim 7, ORD-1');

    expect(await seriousViolations()).toEqual([]);
  });
});
