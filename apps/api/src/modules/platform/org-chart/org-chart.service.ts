import type {
  CreateHolder,
  CreatePosition,
  OrgChart,
  OrgChartCompany,
  OrgChartWriteResult,
  UpdateHolder,
  UpdatePosition,
} from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { isUniqueViolation } from '../../../platform/database/pg-errors.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import {
  chartForbidden,
  chartNotFound,
  chartReferenceInvalid,
  holderConflict,
  seatHeld,
} from './org-chart.errors.js';
import {
  type ChartCompany,
  type HolderRow,
  type RoleRow,
  type OrgChartRepository,
  SEAT_TIERS,
} from './org-chart.repository.js';

export interface ChartViewer {
  readonly principal: Principal;
  readonly projectId: string;
}

export interface OrgChartServiceDependencies {
  readonly repository: OrgChartRepository;
  readonly moneyGuard: MoneyGuard;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  /** The roles of the caller, asked for `position:edit`: routes check writes, the read asks here. */
  readonly mayEditSeats: (viewer: ChartViewer) => boolean;
}

/** Where the caller stands: its own appointments on the project. */
interface Standing {
  readonly companies: readonly ChartCompany[];
  /** True when the caller's company may change the seats of this one (design section 7.2). */
  readonly edits: (company: ChartCompany) => boolean;
}

const today = (now: Date): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(now);

/** Parties that do not work on the site: no chart and no seats, login or not. */
const NOT_ON_SITE: ReadonlySet<string> = new Set(['insurer_broker', 'bonding_bank']);

/** A foreman is usually a worker of the roster: only one who signs in is named (L-061). */
const SIGNS_IN_ONLY: ReadonlySet<string> = new Set(['foreman']);

/** Whether a company of this type may have a seat of this role. */
const fits = (role: RoleRow, company: ChartCompany): boolean =>
  SEAT_TIERS.some((tier) => tier === role.tier) && role.partyTypes.includes(company.partyType);

/**
 * The organisation chart. Every method runs in the caller's scoped transaction. The route checks
 * the permission; which company's seats the caller may change is decided here.
 */
export class OrgChartService {
  constructor(private readonly deps: OrgChartServiceDependencies) {}

  /** `404` for a company with no login appointment on the project. */
  private async standing(tx: TenantTransaction, viewer: ChartViewer): Promise<Standing> {
    const companies = await this.deps.repository.companies(tx, viewer.projectId);
    const own = companies.filter(
      (one) =>
        one.organisationId === viewer.principal.orgId &&
        one.accessMode === 'user' &&
        !NOT_ON_SITE.has(one.partyType),
    );
    if (own.length === 0) throw chartNotFound();
    const active = own.filter((one) => one.status === 'active');
    const writes = active.length > 0 && viewer.principal.suspended !== true;
    const isMainContractor = active.some((one) => one.partyType === 'main_contractor');
    return {
      companies,
      edits: (company) =>
        writes &&
        company.status === 'active' &&
        (company.organisationId === viewer.principal.orgId ||
          // Nobody changes another company's seats, the host included. A company without a login
          // has its people recorded by the main contractor (RULINGS §14).
          (isMainContractor && company.accessMode === 'record_only')),
    };
  }

  async chart(tx: TenantTransaction, viewer: ChartViewer): Promise<OrgChart> {
    const { repository } = this.deps;
    const standing = await this.standing(tx, viewer);
    const may = this.deps.mayEditSeats(viewer);
    const mayEdit = (company: ChartCompany) => may && standing.edits(company);
    const [roles, requirements, seats, holders] = [
      await repository.roles(tx),
      await repository.requirements(tx),
      await repository.seats(tx, viewer.projectId),
      await repository.currentHolders(tx, viewer.projectId),
    ];
    const editable = standing.companies.filter(mayEdit);
    const members = await repository.members(
      tx,
      viewer.projectId,
      editable.map((one) => one.participantId),
    );
    const role = new Map(roles.map((one) => [one.id, one]));
    const named = (id: string) => {
      const found = role.get(id);
      if (found === undefined) throw new Error('A seat names a role that is not there.');
      return { roleCode: found.code, roleNameEn: found.nameEn, roleNameAr: found.nameAr };
    };

    const companies = standing.companies.map((company): OrgChartCompany => {
      const edits = mayEdit(company);
      const sameCompany = company.organisationId === viewer.principal.orgId;
      const own = seats
        .filter((seat) => seat.participantId === company.participantId)
        .sort(
          (a, b) =>
            (role.get(a.staffRoleId)?.sortOrder ?? 0) - (role.get(b.staffRoleId)?.sortOrder ?? 0),
        );
      const shown = own.map((seat) => ({
        id: seat.id,
        ...named(seat.staffRoleId),
        titleEn: seat.titleEn,
        titleAr: seat.titleAr,
        slotLabel: seat.slotLabel,
        rowVersion: seat.rowVersion,
        contactAllowed: !SIGNS_IN_ONLY.has(named(seat.staffRoleId).roleCode),
        holders: holders
          .filter(({ holder }) => holder.positionId === seat.id)
          .map(({ holder, userName }) => holderView(holder, userName, { edits, sameCompany })),
      }));
      const gaps =
        company.accessMode === 'user' && company.status === 'active'
          ? requirements
              .filter((one) => one.partyType === company.partyType)
              .flatMap((one) => {
                const filled = own
                  .filter((seat) => seat.staffRoleId === one.staffRoleId)
                  .filter((seat) => holders.some(({ holder }) => holder.positionId === seat.id));
                const missing = one.minCount - filled.length;
                const basis = one.basis === 'law' ? ('law' as const) : ('practice' as const);
                return missing > 0 ? [{ ...named(one.staffRoleId), missing, basis }] : [];
              })
          : [];
      return {
        participantId: company.participantId,
        nameEn: company.nameEn,
        nameAr: company.nameAr,
        partyType: company.partyType,
        recordOnly: company.accessMode === 'record_only',
        mayEdit: edits,
        roleIds: edits ? roles.filter((one) => fits(one, company)).map((one) => one.id) : [],
        seats: shown,
        gaps,
        members: members
          .filter((one) => one.participantId === company.participantId)
          .map(({ userId, name }) => ({ userId, name })),
      };
    });

    return {
      companies,
      roles:
        editable.length === 0
          ? []
          : roles
              .filter((one) => SEAT_TIERS.some((tier) => tier === one.tier))
              .map(({ id, code, nameEn, nameAr }) => ({ id, code, nameEn, nameAr })),
    };
  }

  /** Also asked before a stored answer is replayed. */
  async assertMayEditCompany(
    tx: TenantTransaction,
    viewer: ChartViewer,
    participantId: string,
  ): Promise<ChartCompany> {
    const standing = await this.standing(tx, viewer);
    const company = standing.companies.find((one) => one.participantId === participantId);
    if (company === undefined) throw chartReferenceInvalid('participantId');
    if (!standing.edits(company)) throw chartForbidden();
    return company;
  }

  /** The seat, locked, and the company it belongs to, for a caller who may change it. */
  private async editableSeat(tx: TenantTransaction, viewer: ChartViewer, positionId: string) {
    const standing = await this.standing(tx, viewer);
    const seat = await this.deps.repository.seat(tx, viewer.projectId, positionId);
    if (seat === undefined) throw chartNotFound();
    const company = standing.companies.find((one) => one.participantId === seat.participantId);
    if (company === undefined) throw chartNotFound();
    if (!standing.edits(company)) throw chartForbidden();
    return { seat, company };
  }

  async assertMayEditSeat(tx: TenantTransaction, viewer: ChartViewer, positionId: string) {
    await this.editableSeat(tx, viewer, positionId);
  }

  async createSeat(
    tx: TenantTransaction,
    viewer: ChartViewer,
    input: CreatePosition,
  ): Promise<OrgChartWriteResult> {
    const company = await this.assertMayEditCompany(tx, viewer, input.participantId);
    const role = (await this.deps.repository.roles(tx)).find((one) => one.id === input.staffRoleId);
    if (role === undefined || !fits(role, company)) {
      throw chartReferenceInvalid('staffRoleId');
    }
    const { slotLabel, titleEn, titleAr } = input;
    this.deps.moneyGuard.checkAll({ slotLabel, titleEn, titleAr });
    const row = await this.deps.repository.insertSeat(tx, {
      tenantId: viewer.principal.tenantId,
      projectId: viewer.projectId,
      participantId: company.participantId,
      staffRoleId: role.id,
      slotLabel: slotLabel ?? null,
      titleEn: titleEn ?? null,
      titleAr: titleAr ?? null,
      createdBy: viewer.principal.userId,
      updatedBy: viewer.principal.userId,
    });
    await this.record(tx, viewer, 'org_chart.seat_added', 'project_position', row.id, {
      participantId: company.participantId,
      role: role.code,
    });
    return { id: row.id, rowVersion: row.rowVersion };
  }

  async updateSeat(
    tx: TenantTransaction,
    viewer: ChartViewer,
    positionId: string,
    expected: number,
    change: UpdatePosition,
  ): Promise<OrgChartWriteResult> {
    await this.editableSeat(tx, viewer, positionId);
    this.deps.moneyGuard.checkAll({
      slotLabel: change.slotLabel ?? undefined,
      titleEn: change.titleEn ?? undefined,
      titleAr: change.titleAr ?? undefined,
    });
    const rowVersion = await this.deps.repository.updateSeat(tx, positionId, expected, {
      ...change,
      ...this.stamp(viewer),
    });
    await this.record(tx, viewer, 'org_chart.seat_changed', 'project_position', positionId, change);
    return { id: positionId, rowVersion };
  }

  async removeSeat(
    tx: TenantTransaction,
    viewer: ChartViewer,
    positionId: string,
    expected: number,
  ): Promise<OrgChartWriteResult> {
    await this.editableSeat(tx, viewer, positionId);
    const holders = await this.deps.repository.currentHolders(tx, viewer.projectId, positionId);
    if (holders.length > 0) throw seatHeld();
    const rowVersion = await this.deps.repository.updateSeat(tx, positionId, expected, {
      deletedAt: this.deps.clock.now(),
      ...this.stamp(viewer),
    });
    await this.record(tx, viewer, 'org_chart.seat_removed', 'project_position', positionId, {});
    return { id: positionId, rowVersion };
  }

  async addHolder(
    tx: TenantTransaction,
    viewer: ChartViewer,
    positionId: string,
    input: CreateHolder,
  ): Promise<OrgChartWriteResult> {
    const { company, seat } = await this.editableSeat(tx, viewer, positionId);
    const role = (await this.deps.repository.roles(tx)).find((one) => one.id === seat.staffRoleId);
    if (input.kind === 'contact' && role !== undefined && SIGNS_IN_ONLY.has(role.code)) {
      throw chartReferenceInvalid('kind');
    }
    if (input.kind === 'user') {
      const members = await this.deps.repository.members(tx, viewer.projectId, [
        company.participantId,
      ]);
      // Only the company's own staff on this project.
      if (!members.some((one) => one.userId === input.userId))
        throw chartReferenceInvalid('userId');
    } else {
      this.deps.moneyGuard.checkAll({ contactName: input.contactName });
    }
    const who =
      input.kind === 'user'
        ? { holderKind: 'user', userId: input.userId }
        : {
            holderKind: 'contact',
            contactName: input.contactName,
            contactWorkPhone: input.contactWorkPhone ?? null,
            contactWorkEmail: input.contactWorkEmail ?? null,
            contactVisibility: input.contactVisibility ?? 'project',
          };
    let row: HolderRow;
    try {
      row = await this.deps.repository.insertHolder(tx, {
        tenantId: viewer.principal.tenantId,
        projectId: viewer.projectId,
        positionId,
        ...who,
        validFrom: today(this.deps.clock.now()),
        createdBy: viewer.principal.userId,
        updatedBy: viewer.principal.userId,
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw holderConflict();
      throw error;
    }
    // The audit names the seat and the kind, never the contact details.
    await this.record(tx, viewer, 'org_chart.holder_added', 'position_holder', row.id, {
      positionId,
      kind: row.holderKind,
    });
    return { id: row.id, rowVersion: row.rowVersion };
  }

  async updateHolder(
    tx: TenantTransaction,
    viewer: ChartViewer,
    positionId: string,
    holderId: string,
    expected: number,
    change: UpdateHolder,
  ): Promise<OrgChartWriteResult> {
    await this.editableSeat(tx, viewer, positionId);
    const holder = await this.requireHolder(tx, viewer, positionId, holderId);
    const { contactName, contactWorkPhone, contactWorkEmail, contactVisibility, validTo } = change;
    const contactOnly = [contactName, contactWorkPhone, contactWorkEmail];
    if (holder.holderKind === 'user' && contactOnly.some((value) => value !== undefined)) {
      throw new RequestValidationError([
        { path: 'contactName', message: 'A person who signs in keeps their own details.' },
      ]);
    }
    if (
      validTo !== undefined &&
      (validTo < holder.validFrom || validTo > today(this.deps.clock.now()))
    ) {
      throw new RequestValidationError([
        { path: 'validTo', message: 'A holding ends between its first day and today.' },
      ]);
    }
    this.deps.moneyGuard.checkAll({ contactName });
    const rowVersion = await this.deps.repository.updateHolder(tx, holderId, expected, {
      ...change,
      ...this.stamp(viewer),
    });
    await this.record(tx, viewer, 'org_chart.holder_changed', 'position_holder', holderId, {
      changed: Object.keys(change),
      ...(validTo === undefined ? {} : { validTo }),
      ...(contactVisibility === undefined ? {} : { contactVisibility }),
    });
    return { id: holderId, rowVersion };
  }

  async removeHolder(
    tx: TenantTransaction,
    viewer: ChartViewer,
    positionId: string,
    holderId: string,
    expected: number,
  ): Promise<OrgChartWriteResult> {
    await this.editableSeat(tx, viewer, positionId);
    await this.requireHolder(tx, viewer, positionId, holderId);
    const rowVersion = await this.deps.repository.updateHolder(tx, holderId, expected, {
      deletedAt: this.deps.clock.now(),
      ...this.stamp(viewer),
    });
    await this.record(tx, viewer, 'org_chart.holder_removed', 'position_holder', holderId, {});
    return { id: holderId, rowVersion };
  }

  private async requireHolder(
    tx: TenantTransaction,
    viewer: ChartViewer,
    positionId: string,
    holderId: string,
  ): Promise<HolderRow> {
    const holder = await this.deps.repository.holder(tx, viewer.projectId, positionId, holderId);
    if (holder === undefined) throw chartNotFound();
    return holder;
  }

  private stamp(viewer: ChartViewer) {
    return { updatedBy: viewer.principal.userId, updatedAt: this.deps.clock.now() };
  }

  private record(
    tx: TenantTransaction,
    { principal }: ChartViewer,
    action: `org_chart.${string}`,
    recordType: 'project_position' | 'position_holder',
    recordId: string,
    after: object,
  ): Promise<unknown> {
    return this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action,
      recordType,
      recordId,
      after: { ...after },
    });
  }
}

/** The work contact as far as the holder lets this reader see it (design section 7.3). */
function holderView(
  holder: HolderRow,
  userName: string | null,
  reader: { readonly edits: boolean; readonly sameCompany: boolean },
) {
  const sees =
    reader.edits ||
    holder.contactVisibility === 'project' ||
    (holder.contactVisibility === 'organisation' && reader.sameCompany);
  const visibility = holder.contactVisibility as 'project' | 'organisation' | 'hidden';
  return {
    id: holder.id,
    kind: holder.holderKind === 'user' ? ('user' as const) : ('contact' as const),
    name: (holder.holderKind === 'user' ? userName : holder.contactName) ?? '',
    workPhone: sees ? holder.contactWorkPhone : null,
    workEmail: sees ? holder.contactWorkEmail : null,
    validFrom: holder.validFrom,
    contactVisibility: reader.edits ? visibility : null,
    rowVersion: holder.rowVersion,
  };
}
