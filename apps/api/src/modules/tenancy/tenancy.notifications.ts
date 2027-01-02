/**
 * What a company's administrators are told about their own company (P-INSTALL). The host decides
 * who may sign in; it does not do so unseen.
 */
import {
  companyAdministratorInvitedV1,
  companyInvitationRenewedV1,
  participantReinstatedV1,
  participantSuspendedV1,
  projectSeatRemovedByHostV1,
} from '@pm/contracts';
import { and, eq, inArray, isNotNull, isNull, ne } from 'drizzle-orm';
import {
  memberships,
  organisationMemberRoles,
  organisations,
  participants,
  projects,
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

/** The host suspended the company on a project, or took it back. The reason is on the project. */
const standingNotification = (
  typeKey: string,
  contract: typeof participantSuspendedV1 | typeof participantReinstatedV1,
  en: string,
  ar: string,
) =>
  defineNotificationType({
    typeKey,
    class: 'outcome',
    urgency: 'normal',
    eventName: contract.type,
    params: {},
    messages: { en: { title: en }, ar: { title: ar } },
    reason: 'company_administrator',
    recipients: async ({ tx, event }) => {
      const { organisation_id: organisationId } = contract.payload.parse(event.payload);
      const actor = event.envelope.actor.id;
      const found = await administrators(tx, organisationId, {
        not: actor === null ? [] : [actor],
      });
      return found.map(({ userId }) => ({ userId, organisationId }));
    },
    // The appointment asked about, so that the notice can name its project.
    content: (event) => {
      const [participantId] = contract.payload.parse(event.payload).participant_ids;
      if (participantId === undefined) throw new Error('A change of standing names its parts.');
      return { record: { type: 'participant', id: participantId }, params: {} };
    },
  });

export const companySuspendedNotification = standingNotification(
  'tenancy.company_suspended',
  participantSuspendedV1,
  'The host suspended your company on a project',
  'أوقفت الجهة المضيفة شركتكم في أحد المشاريع',
);

export const companyReinstatedNotification = standingNotification(
  'tenancy.company_reinstated',
  participantReinstatedV1,
  'The host reinstated your company on a project',
  'أعادت الجهة المضيفة تفعيل شركتكم في أحد المشاريع',
);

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

/** An appointment is shown to the administrators of the appointed company, with its project. */
export function describeAppointments(database: ScopedDatabase): DescribeRecords {
  return async ({ tenantId, userId, organisationId, locale }, refs) =>
    database.withTenant(tenantId, async (tx) => {
      const shown = new Map<string, RecordPresentation>();
      const [isAdministrator] = await administrators(tx, organisationId, { userId });
      if (isAdministrator === undefined) return shown;
      const found = await tx
        .select({
          id: participants.id,
          status: participants.status,
          projectName: projects.name,
          name: organisations.legalNameEn,
          nameAr: organisations.legalNameAr,
        })
        .from(participants)
        .innerJoin(projects, eq(projects.id, participants.projectId))
        .innerJoin(organisations, eq(organisations.id, participants.organisationId))
        .where(
          and(
            inArray(
              participants.id,
              refs.map((ref) => ref.id),
            ),
            eq(participants.organisationId, organisationId),
            isNull(participants.deletedAt),
          ),
        );
      for (const row of found) {
        shown.set(row.id, {
          typeLabel: TYPE_LABELS[locale],
          reference: locale === 'ar' ? (row.nameAr ?? row.name) : row.name,
          projectName: row.projectName,
          title: row.projectName,
          status: row.status,
          dueDate: null,
          deepLink: `/companies/${organisationId}`,
        });
      }
      return shown;
    });
}
