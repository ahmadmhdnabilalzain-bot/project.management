import { type Page } from '@playwright/test';
import { PROJECT } from './support';

const card = (id: string, en: string, ar: string, status: 'ready' | 'not_built') => ({
  id,
  version: 2,
  class: 'list',
  title: { en, ar },
  status,
});

const WIDGETS = [
  card('W01', 'My Work', 'أعمالي', 'ready'),
  card('W02', 'Ball in court', 'الطرف المسؤول عن الإجراء التالي', 'ready'),
  card('W06', 'Submittals status', 'حالة طلبات الاعتماد', 'ready'),
  card('W05', 'Open RFIs', 'طلبات المعلومات المفتوحة', 'ready'),
  card('W32', 'Waiting for your approval', 'بانتظار اعتمادكم', 'ready'),
  card('W07', 'Inspections (WIR, MIR)', 'طلبات الفحص', 'ready'),
  card('W08', 'NCRs', 'تقارير عدم المطابقة', 'ready'),
  card('W27', 'Drawing register status', 'حالة سجل المخططات', 'ready'),
  card('W22', 'Meetings and actions', 'الاجتماعات والإجراءات', 'ready'),
  card('W35', 'Blocking issues', 'المشكلات المعطِّلة', 'ready'),
  card('W14', 'Payment claim status', 'حالة طلبات الدفع', 'ready'),
  card('W43', 'Latest weekly minutes', 'أحدث محضر أسبوعي', 'ready'),
  card('W15', 'Variations', 'أوامر التغيير', 'ready'),
  card('W40', 'Project organisation', 'الهيكل التنظيمي للمشروع', 'ready'),
  card('W34', 'Handover prerequisites', 'متطلبات التسليم', 'ready'),
  card('W12', 'NOC and permit tracker', 'متابعة شهادات عدم الممانعة والتصاريح', 'ready'),
  card('W33', 'Authority approvals', 'موافقات الجهات', 'not_built'),
];

const row = (number: number, title: string, dueAt: string | null, overdue = false) => ({
  recordId: `0190c7a1-0000-7000-8000-${String(number).padStart(12, '0')}`,
  recordType: 'submittal',
  kind: 'consultantReview',
  typeLabel: 'Submittal',
  reference: `MT1-MAS-${String(number).padStart(4, '0')}`,
  title,
  status: 'in_review',
  dueAt,
  overdue,
  link: `/projects/${PROJECT.projectId}/document-control/submittals/0190c7a1-0000-7000-8000-${String(number).padStart(12, '0')}`,
});

type Row = ReturnType<typeof row> & { holders?: string[]; people?: string[]; since?: string };

const LISTS: Record<string, { items: Row[]; hasMore: boolean }> = {
  W01: {
    items: [
      row(1, 'Lobby floor stone', '2000-01-01T06:00:00.000000Z', true),
      row(2, 'Curtain wall mock-up', '2099-01-01T06:00:00.000000Z'),
    ],
    hasMore: true,
  },
  W02: {
    items: [
      {
        ...row(3, 'Chilled water pipe supports', null),
        holders: ['Gulf Design Consultants'],
        people: [],
        since: '2026-12-10T06:00:00.000000Z',
      },
    ],
    hasMore: false,
  },
};

const figures = (value: number, entries: Record<string, number>) => ({
  value,
  figures: Object.entries(entries).map(([key, each]) => ({ key, value: each })),
});

const AT = `/projects/${PROJECT.projectId}`;
const uuid = (number: number) => `0190c7a1-0000-7000-8000-${String(number).padStart(12, '0')}`;
const company = (en: string, ar: string) => ({ en, ar });
const KEYSTONE = company('Keystone Engineering Consultants', 'كيستون للاستشارات الهندسية');
const IRONBARK = company('Ironbark Contracting', 'أيرنبارك للمقاولات');

const BRIEFS: Record<string, unknown> = {
  W22: {
    meetings: [
      {
        meetingId: uuid(11),
        titleEn: 'Weekly progress',
        titleAr: 'اجتماع التقدم الأسبوعي',
        scheduledAt: '2099-01-05T06:00:00.000Z',
        venue: 'Site office, block B',
        link: `${AT}/meetings/${uuid(11)}`,
      },
    ],
    actions: [
      {
        actionId: uuid(12),
        reference: 'MT1-ACT-0012',
        textEn: 'Close the open shaft on level 3 before the screed',
        textAr: 'إغلاق الفتحة في الطابق الثالث قبل صب الأرضية',
        companyName: IRONBARK.en,
        companyNameAr: IRONBARK.ar,
        dueOn: '2000-01-02',
        overdue: true,
        link: `${AT}/meetings/${uuid(11)}`,
      },
    ],
    hasMoreMeetings: false,
    hasMoreActions: false,
  },
  W12: {
    outstanding: 7,
    met: 12,
    items: [
      {
        requirementId: uuid(18),
        reference: 'AR-0004',
        titleEn: 'Civil defence approval of the fire drawings',
        titleAr: 'موافقة الدفاع المدني على مخططات الحريق',
        state: 'expired',
        link: `${AT}/authority-requirements/${uuid(18)}`,
      },
    ],
    hasMore: true,
  },
  W34: {
    coverage: 'partial',
    outstanding: 2,
    met: 3,
    items: [
      {
        requirementId: uuid(19),
        titleEn: 'Building completion certificate',
        titleAr: 'شهادة إنجاز المبنى',
        state: 'missing',
        link: `${AT}/authority-requirements/${uuid(19)}`,
      },
    ],
    hasMore: false,
  },
  W40: {
    companies: 4,
    items: [
      {
        participantId: uuid(20),
        nameEn: 'Ironbark Contracting',
        nameAr: 'أيرونبارك للمقاولات',
        leadName: 'Rami Invented',
        leadRoleEn: 'Project manager',
        leadRoleAr: 'مدير المشروع',
        positionsHeld: 6,
      },
    ],
    hasMore: false,
    link: `${AT}/organisation`,
  },
  W15: {
    items: [
      {
        variationId: uuid(17),
        reference: 'MT1-VO-0003',
        titleEn: 'Relocate the substation',
        titleAr: 'نقل محطة التوزيع',
        status: 'awaiting_owner',
        daysClaimed: 14,
        affectsCompletion: true,
        hasCost: true,
        link: `${AT}/variations/${uuid(17)}`,
      },
    ],
    hasMore: false,
  },
  W43: {
    minutes: {
      meetingId: uuid(15),
      reference: 'MOM-WP-007',
      titleEn: 'Weekly progress',
      titleAr: 'اجتماع التقدم الأسبوعي',
      heldOn: '2026-12-28',
      versionNo: 1,
      status: 'issued_for_comment',
      decisions: 3,
      link: `${AT}/meetings/${uuid(15)}`,
    },
    actions: [
      {
        actionId: uuid(16),
        reference: 'MT1-ACT-0015',
        textEn: 'Issue the revised ceiling layout',
        textAr: 'إصدار مخطط السقف المعدل',
        companyName: KEYSTONE.en,
        companyNameAr: KEYSTONE.ar,
        dueOn: '2099-01-09',
        overdue: false,
        link: `${AT}/meetings/${uuid(15)}`,
      },
    ],
    hasMoreActions: false,
  },
  W35: {
    items: [
      {
        blockerId: uuid(13),
        reference: 'MT1-BLK-0004',
        titleEn: 'Ceiling void not ready for ductwork',
        titleAr: 'فراغ السقف غير جاهز لمجاري الهواء',
        blockedName: IRONBARK.en,
        blockedNameAr: IRONBARK.ar,
        blockingName: KEYSTONE.en,
        blockingNameAr: KEYSTONE.ar,
        since: '2026-12-01T06:00:00.000Z',
        neededBy: '2000-01-02',
        late: true,
        link: `${AT}/blockers/${uuid(13)}`,
      },
    ],
    hasMore: true,
  },
  W14: {
    items: [
      {
        claimId: uuid(14),
        claimNo: 7,
        contractReference: 'MT1-MAIN-01',
        contractorName: IRONBARK.en,
        contractorNameAr: IRONBARK.ar,
        periodTo: '2026-11-30',
        stage: 'under_review',
        holderName: KEYSTONE.en,
        holderNameAr: KEYSTONE.ar,
        dueOn: '2026-12-15',
        daysLate: 12,
        link: `${AT}/payment-claims/${uuid(14)}`,
      },
    ],
    hasMore: false,
  },
};

const ANSWERS: Record<string, unknown> = {
  ...BRIEFS,
  ...LISTS,
  W05: figures(7, { awaitingAnswer: 4, clarification: 1, answered: 2, overdue: 2 }),
  W06: figures(12, { sentBack: 3, approved: 41, reviewLate: 0 }),
  W07: figures(3, { toBook: 1, booked: 2, sentBack: 1, approved: 24, rejected: 2 }),
  W08: figures(4, {
    toAnswer: 1,
    answerLate: 1,
    toAccept: 1,
    toRectify: 1,
    toClose: 1,
    critical: 0,
  }),
  W27: figures(1284, { published: 1102, inProgress: 96 }),
  W32: LISTS['W01'],
};

/** Answers the dashboard's routes. Call it after `signIn`: the later route wins. */
export async function serveDashboard(page: Page): Promise<void> {
  const base = `/api/v1/projects/${PROJECT.projectId}`;
  await page.route(
    (url) =>
      url.pathname.startsWith(`${base}/dashboards/`) || url.pathname.startsWith(`${base}/widgets/`),
    (route) => {
      const path = new URL(route.request().url()).pathname.slice(base.length);
      if (path === '/dashboards/default') return route.fulfill({ json: { widgets: WIDGETS } });
      const widgetId = path.split('/')[2] ?? '';
      return route.fulfill({
        json: {
          widgetId,
          widgetVersion: 2,
          status: 'ready',
          data: ANSWERS[widgetId],
          meta: { source: 'live', computedAt: '2026-12-22T10:00:00.000Z', durationMs: 4 },
        },
      });
    },
  );
}
