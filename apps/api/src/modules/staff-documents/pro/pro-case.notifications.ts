/**
 * Who hears of a PRO case, and what they are shown. A title names no person, paper or date
 * (design 6.7), and nobody is told of their own change.
 */
import { complianceProCaseChangedV1 } from '@pm/contracts';
import { and, eq, inArray } from 'drizzle-orm';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import type { ConsumedEvent } from '../../../platform/events/consumers/handler.js';
import { defineNotificationType } from '../../platform/notifications/domain/notification-type.js';
import type {
  DescribeRecords,
  RecipientResolver,
  RecordPresentation,
} from '../../platform/notifications/ports.js';
import { companyRights } from '../company-rights.js';
import { paperKeepers } from '../expiry/paper-keepers.js';
import type { ProCaseChange } from './pro-case-notices.js';
import { isLive } from './pro-case-rules.js';
import type { ProCaseRow } from './pro-case.reads.js';
import { proCases } from './pro-case.schema.js';
import { activePros } from './pro-pool.js';

type Audience = (
  tx: Parameters<RecipientResolver>[0]['tx'],
  row: ProCaseRow,
) => Promise<readonly string[]>;

const theInitiator: Audience = (_tx, row) => Promise.resolve([row.initiatedBy]);

/** The PRO it is handed to, or the whole pool while nobody has it. */
const theWorkers: Audience = async (tx, row) =>
  row.assignedPro === null
    ? (await activePros(tx, row.ownerOrgId)).map((pro) => pro.userId)
    : [row.assignedPro];

/** Who may submit the renewal, and who asked for it. */
const theSubmitters: Audience = async (tx, row) => [
  ...(await paperKeepers(tx, row.ownerOrgId)),
  row.initiatedBy,
];

function told(database: ScopedDatabase, change: ProCaseChange, audience: Audience) {
  const recipients: RecipientResolver = async ({ tx, event }) => {
    const payload = complianceProCaseChangedV1.payload.parse(event.payload);
    if (payload.change !== change) return [];
    const organisationId = payload.owner_org_id;
    const { tenantId, actor } = event.envelope;
    // A case is the company's own: it is read in the company's scope.
    const [row] = await database.withScope({ tenantId, partyOrgId: organisationId }, (scoped) =>
      scoped.select().from(proCases).where(eq(proCases.id, payload.case_id)),
    );
    if (row === undefined) return [];
    const people = new Set(await audience(tx, row));
    people.delete(actor.id ?? '');
    return [...people].map((userId) => ({ userId, organisationId }));
  };
  return recipients;
}

const content = (event: ConsumedEvent) => ({
  record: {
    type: 'pro_case',
    id: complianceProCaseChangedV1.payload.parse(event.payload).case_id,
  },
  params: {},
});

export function proCaseNotifications(database: ScopedDatabase) {
  const of = (
    change: ProCaseChange,
    audience: Audience,
    titles: { readonly en: string; readonly ar: string },
  ) =>
    defineNotificationType({
      typeKey: `compliance.pro_case_${change}`,
      class: 'activity',
      urgency: 'normal',
      eventName: complianceProCaseChangedV1.type,
      params: {},
      messages: { en: { title: titles.en }, ar: { title: titles.ar } },
      reason: 'document_keeper',
      recipients: told(database, change, audience),
      content,
    });

  return [
    of('assigned', theWorkers, {
      en: 'A renewal case waits for the PRO',
      ar: 'معاملة تجديد بانتظار المندوب',
    }),
    of('blocked', theInitiator, {
      en: 'A renewal case is blocked',
      ar: 'معاملة تجديد متوقفة',
    }),
    of('completed', theInitiator, {
      en: 'A renewal case is complete',
      ar: 'اكتملت معاملة التجديد',
    }),
    of('paper_removed', theWorkers, {
      en: 'A paper was taken off a PRO case',
      ar: 'أُزيلت وثيقة من معاملة المندوب',
    }),
    of('renewal_ready', theSubmitters, {
      en: 'A renewed document waits to be submitted',
      ar: 'وثيقة مجددة بانتظار الاعتماد',
    }),
  ];
}

const LABEL = { en: 'PRO case', ar: 'معاملة المندوب' } as const;

/** The cases of `ids` this person reaches now: the same case grant as the routes. */
export function describeProCases(database: ScopedDatabase): DescribeRecords {
  return async (viewer, refs) => {
    const shown = new Map<string, RecordPresentation>();
    const may = await companyRights(database, viewer);
    if (!may?.('pro_case:view')) return shown;
    const { tenantId, organisationId, userId, locale } = viewer;
    const ids = refs.map((ref) => ref.id);
    const rows = await database.withScope({ tenantId, partyOrgId: organisationId }, (tx) =>
      tx
        .select()
        .from(proCases)
        .where(and(inArray(proCases.id, ids), eq(proCases.ownerOrgId, organisationId))),
    );
    for (const row of rows) {
      const reached =
        may('pro_case:assign') ||
        row.assignedPro === userId ||
        (row.assignedPro === null && isLive(row.status));
      if (!reached) continue;
      shown.set(row.id, {
        typeLabel: LABEL[locale],
        reference: LABEL[locale],
        projectName: '',
        title: LABEL[locale],
        status: row.status,
        dueDate: null,
        deepLink: `/company/pro-cases/${row.id}`,
      });
    }
    return shown;
  };
}
