import {
  type EmergencyEntryView,
  type EmergencyExternalView,
  type EmergencyPlanView,
  EMERGENCY_PUBLIC_NUMBERS,
} from '@pm/contracts';
import type { CivilDate } from '../../platform/calendar/civil-date.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { OrgChartRepository } from '../platform/org-chart/org-chart.repository.js';
import type { EmergencyViewer, Standing } from './emergency.access.js';
import { byPresence } from './emergency.departed.js';
import type {
  EmergencyRepository,
  EntryRow,
  ExternalRow,
  PlanRow,
} from './emergency.repository.js';

const MONTHS_A_NUMBER_STAYS_CHECKED = 12;

/** Verified, and the source was read more than a year before `today`. */
function needsRecheck(verification: string, checkedOn: string | null, today: CivilDate): boolean {
  if (verification !== 'verified' || checkedOn === null) return false;
  const until = new Date(`${checkedOn}T00:00:00Z`);
  until.setUTCMonth(until.getUTCMonth() + MONTHS_A_NUMBER_STAYS_CHECKED);
  return until.toISOString().slice(0, 10) < today;
}

const dialled = (external: ExternalRow): string =>
  external.phone ??
  EMERGENCY_PUBLIC_NUMBERS.find(({ code }) => code === external.publicNumberCode)?.phone ??
  '';

function externalView(row: ExternalRow, today: CivilDate): EmergencyExternalView {
  return {
    ...(row as Pick<EmergencyExternalView, 'serviceKind' | 'publicNumberCode' | 'verification'>),
    id: row.id,
    labelEn: row.labelEn,
    labelAr: row.labelAr,
    phone: dialled(row),
    addressEn: row.addressEn,
    addressAr: row.addressAr,
    sourceUrl: row.sourceUrl,
    sourceCheckedOn: row.sourceCheckedOn,
    recheck: needsRecheck(row.verification, row.sourceCheckedOn, today),
    rowVersion: row.rowVersion,
  };
}

function planView(
  plan: PlanRow,
  today: CivilDate,
  hasDepartedLines: boolean,
): NonNullable<EmergencyPlanView['plan']> {
  return {
    status: plan.status as 'draft' | 'confirmed',
    confirmedAt: plan.confirmedAt?.toISOString() ?? null,
    nextReviewOn: plan.nextReviewOn,
    overdue: plan.nextReviewOn !== null && plan.nextReviewOn < today,
    // A company that left changes the tree without anybody writing to the plan.
    changedSinceConfirmation:
      plan.changedSinceConfirmation || (plan.status === 'confirmed' && hasDepartedLines),
    siteAddressEn: plan.siteAddressEn,
    siteAddressAr: plan.siteAddressAr,
    siteGateNote: plan.siteGateNote,
    rowVersion: plan.rowVersion,
  };
}

export interface ReadDependencies {
  readonly repository: EmergencyRepository;
  readonly chart: Pick<OrgChartRepository, 'seats' | 'currentHolders' | 'roles'>;
}

/** The whole tree in a fixed number of queries, whatever the number of lines. */
export async function readTree(
  { repository, chart }: ReadDependencies,
  tx: TenantTransaction,
  { projectId }: EmergencyViewer,
  standing: Standing,
  today: CivilDate,
): Promise<EmergencyPlanView> {
  const plan = await repository.plan(tx, projectId);
  const rows = await repository.entries(tx, projectId);
  const externals = (await repository.externals(tx, projectId)).map((row) =>
    externalView(row, today),
  );
  const seats = await chart.seats(tx, projectId);
  const { present, departed } = byPresence(rows, seats, standing.companies);
  // The chart is read as it is now: a change of holder shows on the next read.
  const held = await chart.currentHolders(tx, projectId);
  const roles = new Map((await chart.roles(tx)).map((role) => [role.id, role]));
  const holderOf = (seatId: string): string | null => {
    const theirs = held.filter(({ holder }) => holder.positionId === seatId);
    const first = theirs.find(({ holder }) => holder.isPrimary) ?? theirs[0];
    return first === undefined ? null : (first.userName ?? first.holder.contactName);
  };
  const entryView = (row: EntryRow): EmergencyEntryView => {
    const external = externals.find(({ id }) => id === row.externalId);
    const seated = row.positionId === null ? null : holderOf(row.positionId);
    return {
      ...(row as Pick<EmergencyEntryView, 'emergencyKind' | 'entryKind' | 'status' | 'phoneBasis'>),
      id: row.id,
      labelEn: row.labelEn,
      labelAr: row.labelAr,
      instructionEn: row.instructionEn,
      instructionAr: row.instructionAr,
      showNameOnKiosk: row.showNameOnKiosk,
      positionId: row.positionId,
      participantId: row.participantId,
      externalId: row.externalId,
      name: row.positionId === null ? row.contactName : seated,
      phone: external?.phone ?? row.phone,
      verification: external?.verification ?? 'tenant_entered',
      vacant: row.positionId !== null && seated === null,
      recheck: external?.recheck ?? false,
      rowVersion: row.rowVersion,
    };
  };
  const names = new Map(standing.companies.map((company) => [company.participantId, company]));
  return {
    plan: plan === undefined ? null : planView(plan, today, departed.length > 0),
    entries: present.map(entryView),
    externals,
    mayEdit: standing.mayEdit,
    choices: {
      seats: standing.mayEdit
        ? seats
            .filter((seat) => names.has(seat.participantId))
            .map((seat) => ({
              id: seat.id,
              titleEn: seat.titleEn ?? roles.get(seat.staffRoleId)?.nameEn ?? null,
              titleAr: seat.titleAr ?? roles.get(seat.staffRoleId)?.nameAr ?? null,
              companyEn: names.get(seat.participantId)?.nameEn ?? '',
              companyAr: names.get(seat.participantId)?.nameAr ?? null,
              holder: holderOf(seat.id),
            }))
        : [],
      companies: standing.mayEdit
        ? standing.companies.map(({ participantId, nameEn, nameAr }) => ({
            participantId,
            nameEn,
            nameAr,
          }))
        : [],
    },
  };
}
