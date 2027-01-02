/**
 * What a company's administrators are told about their own company (P-INSTALL). The host decides
 * who may sign in; it does not do so unseen.
 */
import {
  companyAdministratorInvitedV1,
  companyInvitationRenewedV1,
  compliancePapersUnkeptV1,
  projectSeatRemovedByHostV1,
} from '@pm/contracts';
import { and, eq, isNotNull, isNull, ne } from 'drizzle-orm';
import {
  memberships,
  organisationMemberRoles,
  organisations,
  users,
} from '../../platform/database/schema/index.js';
import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { defineNotificationType } from '../platform/notifications/domain/notification-type.js';
import type { DescribeRecords, RecordPresentation } from '../platform/notifications/ports.js';

const TYPE_LABELS = { en: 'Company', ar: 'شركة' } as const;

/** The signed-in administrators of a company, all of them or one. */
function administrators(
  tx: TenantTransaction,
  organisationId: string,
  only: { userId: string } | { not: readonly string[] },
) {
  return tx
    .select({ userId: users.id })
    .from(memberships)
    .innerJoin(users, and(eq(users.id, memberships.userId), isNull(users.deletedAt)))
    .innerJoin(organisationMemberRoles, eq(organisationMemberRoles.membershipId, memberships.id))
    .where(
      and(
        eq(memberships.organisationId, organisationId),
        eq(memberships.status, 'active'),
        isNull(memberships.deletedAt),
        eq(organisationMemberRoles.roleKey, 'organisation_admin'),
        isNotNull(users.identityId),
        'userId' in only
          ? eq(users.id, only.userId)
          : and(...only.not.map((userId) => ne(users.id, userId))),
      ),
    );
}

export const companyAdministratorInvitedNotification = defineNotificationType({
  typeKey: 'tenancy.administrator_invited',
  class: 'outcome',
  urgency: 'normal',
  eventName: companyAdministratorInvitedV1.type,
  params: {},
  messages: {
    en: { title: "The host's administrator invited an administrator into your company" },
    ar: { title: 'دعا مدير الجهة المضيفة مديرًا إلى شركتكم' },
  },
  reason: 'company_administrator',
  recipients: async ({ tx, event }) => {
    const { organisation_id: organisationId, user_id: invited } =
      companyAdministratorInvitedV1.payload.parse(event.payload);
    const actor = event.envelope.actor.id;
    const found = await administrators(tx, organisationId, {
      not: actor === null ? [invited] : [invited, actor],
    });
    return found.map(({ userId }) => ({ userId, organisationId }));
  },
  content: (event) => ({
    record: {
      type: 'organisation',
      id: companyAdministratorInvitedV1.payload.parse(event.payload).organisation_id,
    },
    params: {},
  }),
});

export const projectSeatRemovedByHostNotification = defineNotificationType({
  typeKey: 'tenancy.seat_removed_by_host',
  class: 'outcome',
  urgency: 'normal',
  eventName: projectSeatRemovedByHostV1.type,
  params: {},
  messages: {
    en: { title: "The host's administrator took a person of your company off a project" },
    ar: { title: 'أزال مدير الجهة المضيفة أحد أفراد شركتكم من مشروع' },
  },
  reason: 'company_administrator',
  recipients: async ({ tx, event }) => {
    const { organisation_id: organisationId } = projectSeatRemovedByHostV1.payload.parse(
      event.payload,
    );
    const actor = event.envelope.actor.id;
    const found = await administrators(tx, organisationId, {
      not: actor === null ? [] : [actor],
    });
    return found.map(({ userId }) => ({ userId, organisationId }));
  },
  content: (event) => ({
    record: {
      type: 'organisation',
      id: projectSeatRemovedByHostV1.payload.parse(event.payload).organisation_id,
    },
    params: {},
  }),
});

export const companyInvitationRenewedNotification = defineNotificationType({
  typeKey: 'tenancy.invitation_renewed',
  class: 'outcome',
  urgency: 'normal',
  eventName: companyInvitationRenewedV1.type,
  params: {},
  messages: {
    en: { title: 'An invitation into your company was sent again' },
    ar: { title: 'أُعيد إرسال دعوة للانضمام إلى شركتكم' },
  },
  reason: 'company_administrator',
  recipients: async ({ tx, event }) => {
    const { organisation_id: organisationId, user_id: invited } =
      companyInvitationRenewedV1.payload.parse(event.payload);
    const actor = event.envelope.actor.id;
    const found = await administrators(tx, organisationId, {
      not: actor === null ? [invited] : [invited, actor],
    });
    return found.map(({ userId }) => ({ userId, organisationId }));
  },
  content: (event) => ({
    record: {
      type: 'organisation',
      id: companyInvitationRenewedV1.payload.parse(event.payload).organisation_id,
    },
    params: {},
  }),
});

export const companyPapersUnkeptNotification = defineNotificationType({
  typeKey: 'compliance.papers_unkept',
  class: 'deadline',
  urgency: 'normal',
  eventName: compliancePapersUnkeptV1.type,
  params: {},
  messages: {
    en: { title: "Papers are due and nobody keeps your company's: appoint an HR officer" },
    ar: { title: 'وثائق مستحقة ولا أحد يتولاها في شركتكم: عيّنوا مسؤول موارد بشرية' },
  },
  reason: 'company_administrator',
  recipients: async ({ tx, event }) => {
    const organisationId = compliancePapersUnkeptV1.payload.parse(event.payload).owner_org_id;
    const found = await administrators(tx, organisationId, { not: [] });
    return found.map(({ userId }) => ({ userId, organisationId }));
  },
  content: (event) => ({
    record: {
      type: 'organisation',
      id: compliancePapersUnkeptV1.payload.parse(event.payload).owner_org_id,
    },
    params: {},
  }),
});

/** A company is shown to its own administrators only. */
export function describeCompanies(database: ScopedDatabase): DescribeRecords {
  return async ({ tenantId, userId, organisationId, locale }, refs) =>
    database.withTenant(tenantId, async (tx) => {
      const shown = new Map<string, RecordPresentation>();
      if (!refs.some((ref) => ref.id === organisationId)) return shown;
      const [isAdministrator] = await administrators(tx, organisationId, { userId });
      if (isAdministrator === undefined) return shown;
      const [company] = await tx
        .select({ name: organisations.legalNameEn, nameAr: organisations.legalNameAr })
        .from(organisations)
        .where(and(eq(organisations.id, organisationId), isNull(organisations.deletedAt)));
      if (company === undefined) return shown;
      const name = locale === 'ar' ? (company.nameAr ?? company.name) : company.name;
      shown.set(organisationId, {
        typeLabel: TYPE_LABELS[locale],
        reference: name,
        projectName: '',
        title: name,
        status: 'active',
        dueDate: null,
        deepLink: `/companies/${organisationId}`,
      });
      return shown;
    });
}
