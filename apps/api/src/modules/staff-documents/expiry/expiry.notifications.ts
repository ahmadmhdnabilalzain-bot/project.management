/**
 * Who hears that a document is about to expire or has, and what they are shown. The people told
 * are those who hold a staff-paper role in the company that holds the document; `describe` is the
 * one check of what each of them may see. A title says neither whose paper it is nor its date.
 *
 * Design ruling B1 (staff documents 5.4): the name of the paper type is shown in the app only and
 * stays out of any mail. Nothing here is mailed yet; whoever adds mail sends the generic line, and
 * never what `describeDocuments` answers.
 */
import { complianceExpiryAlertDueV1 } from '@pm/contracts';
import { COMPANY_STAFF_ROLE_IDS, decideCompany, type Permission } from '@pm/policy';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import { memberships, organisationMemberRoles } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { companySeatFor, ParticipationRepository } from '../../auth-session/index.js';
import { defineNotificationType } from '../../platform/notifications/domain/notification-type.js';
import type {
  DescribeRecords,
  NotificationViewer,
  RecipientResolver,
  RecordPresentation,
} from '../../platform/notifications/ports.js';
import { companyDocuments } from '../company-document.schema.js';
import { documentAccess } from '../document-access.js';
import { personDocuments } from '../person.schema.js';
import { documentTypes } from '../staff-documents.schema.js';
import type { DocumentKind } from './expiry-notice.schema.js';

const RECORD_TYPES = { person: 'person_document', company: 'company_document' } as const;
const EXPIRY_PAGE = '/company/expiry';

const LABELS = {
  person: { en: 'Staff document', ar: 'وثيقة عامل' },
  company: { en: 'Company document', ar: 'وثيقة شركة' },
} as const;

type State = 'expiring' | 'expired';

const keepers =
  (state: State): RecipientResolver =>
  async ({ tx, event }) => {
    const payload = complianceExpiryAlertDueV1.payload.parse(event.payload);
    if (payload.state !== state) return [];
    const organisationId = payload.owner_org_id;
    const found = await tx
      .selectDistinct({ userId: memberships.userId })
      .from(memberships)
      .innerJoin(organisationMemberRoles, eq(organisationMemberRoles.membershipId, memberships.id))
      .where(
        and(
          eq(memberships.organisationId, organisationId),
          eq(memberships.status, 'active'),
          isNull(memberships.deletedAt),
          inArray(organisationMemberRoles.roleKey, [...COMPANY_STAFF_ROLE_IDS]),
        ),
      );
    return found.map(({ userId }) => ({ userId, organisationId }));
  };

function expiryType(state: State, titles: { readonly en: string; readonly ar: string }) {
  return defineNotificationType({
    typeKey: `compliance.document_${state}`,
    class: 'deadline',
    urgency: 'normal',
    eventName: complianceExpiryAlertDueV1.type,
    params: {},
    messages: { en: { title: titles.en }, ar: { title: titles.ar } },
    reason: 'document_keeper',
    recipients: keepers(state),
    content: (event) => {
      const payload = complianceExpiryAlertDueV1.payload.parse(event.payload);
      return {
        record: { type: RECORD_TYPES[payload.document_kind], id: payload.document_id },
        params: {},
      };
    },
  });
}

export const expiryNotifications = [
  expiryType('expiring', {
    en: 'A staff or company document expires soon',
    ar: 'وثيقة لعامل أو لشركة يقترب موعد انتهائها',
  }),
  expiryType('expired', {
    en: 'A staff or company document has expired',
    ar: 'انتهت صلاحية وثيقة لعامل أو لشركة',
  }),
];

/** What the person may do with the papers of the company they are told as, or `undefined`. */
async function paperRights(
  database: ScopedDatabase,
  { tenantId, userId, organisationId }: NotificationViewer,
): Promise<((permission: Permission) => boolean) | undefined> {
  const grant = await database.withTenant(tenantId, (tx) =>
    new ParticipationRepository().findCompanyGrant(tx, userId, organisationId),
  );
  if (grant === null || grant.awaitingAppointment === true) return undefined;
  const seat = companySeatFor({ tenantId, userId, organisationId }, grant);
  return (permission) =>
    decideCompany(seat, permission, { tenantId, ownerOrgId: organisationId }).effect === 'allow';
}

/** The documents of `ids` this person may see, each with the name of its type. */
async function visibleDocuments(
  tx: TenantTransaction,
  kind: DocumentKind,
  may: (permission: Permission) => boolean,
  ids: string[],
) {
  const table = kind === 'person' ? personDocuments : companyDocuments;
  const rows = await tx
    .select({
      id: table.id,
      domain: documentTypes.domain,
      health: documentTypes.health,
      nameEn: documentTypes.nameEn,
      nameAr: documentTypes.nameAr,
    })
    .from(table)
    .innerJoin(documentTypes, eq(documentTypes.id, table.documentTypeId))
    .where(and(inArray(table.id, ids), isNull(table.deletedAt)));
  return rows.filter((row) =>
    kind === 'company'
      ? may('company_document:view')
      : documentAccess(may, row, 'view') === 'allowed',
  );
}

export function describeDocuments(database: ScopedDatabase, kind: DocumentKind): DescribeRecords {
  return async (viewer, refs) => {
    const shown = new Map<string, RecordPresentation>();
    const may = await paperRights(database, viewer);
    if (may === undefined) return shown;
    const { tenantId, organisationId, locale } = viewer;
    const rows = await database.withScope({ tenantId, partyOrgId: organisationId }, (tx) =>
      visibleDocuments(
        tx,
        kind,
        may,
        refs.map((ref) => ref.id),
      ),
    );
    for (const row of rows) {
      // A health paper is not named, even to somebody who may open it.
      const title = row.health ? LABELS[kind][locale] : locale === 'ar' ? row.nameAr : row.nameEn;
      shown.set(row.id, {
        typeLabel: LABELS[kind][locale],
        reference: title,
        projectName: '',
        title,
        status: 'submitted',
        // The expiry date is not a value a notification may carry.
        dueDate: null,
        deepLink: EXPIRY_PAGE,
      });
    }
    return shown;
  };
}
