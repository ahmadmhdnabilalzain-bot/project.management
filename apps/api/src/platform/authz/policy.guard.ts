import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type ModuleSwitches, PROBLEM_CODES } from '@pm/contracts';
import {
  decide,
  type DecideOptions,
  type Decision,
  decideOwnData,
  decideReference,
  type OwnDataPermission,
  type Permission,
  type Principal,
  ReasonCode,
  type ReferencePermission,
  type ResourceContext,
  decideCompany,
} from '@pm/policy';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { DomainError } from '../errors/domain-error.js';
import { ALLOWED_WHILE_SUSPENDED_KEY } from './allowed-while-suspended.decorator.js';
import { BIDDER_ROUTE_KEY, type BidderWrite } from './bidder-route.decorator.js';
import { AUTHORISED_IN_SERVICE_KEY } from './authorised-in-service.decorator.js';
import { PRINCIPAL_SOURCE, type PrincipalSource } from './principal-source.js';
import { ModuleDisabledError } from '../modules/module-disabled.error.js';
import { MODULE_SWITCHES } from '../modules/module-switches.token.js';
import { ACTIVE_MEMBERSHIP, type ActiveMembership } from './active-membership.js';
import { conflictingRouteMarkers } from './route-markers.js';
import { IS_PUBLIC_KEY } from './public.decorator.js';
import {
  getRequestPrincipal,
  type PrincipalRequest,
  type RequestPrincipal,
  toActor,
} from './request-principal.js';
import { OWN_DATA_KEY } from './require-own-data.decorator.js';
import { REFERENCE_KEY } from './require-reference.decorator.js';
import {
  type PermissionRequirement,
  REQUIRE_PERMISSION_KEY,
  TAKES_A_COPY_KEY,
} from './require-permission.decorator.js';
import { COMPANY_ROUTE_KEY, REFUSAL_VISIBILITY_KEY } from './company-route.decorator.js';
import {
  type AuthenticationLevel,
  STEP_UP_CHECK,
  STEP_UP_KEY,
  type StepUpCheck,
} from './step-up.js';
import { PROJECT_STAGE_READER, type ProjectStageReader } from './project-stage-reader.js';
import { forbidden, notFound } from './authz-errors.js';
import { assertStageAllows } from './stage-check.js';

export const AUTHZ_OPTIONS = Symbol('AUTHZ_OPTIONS');

const UNAUTHORIZED = 401;

/** The permission whose module switch covers the bidder's routes. */
const BIDDER_MODULE_PERMISSION = 'tender_package:view';

const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);
/** Reads with effects: a file or a link leaves the system. */
const takesACopy = (permission: string): boolean => /:(download|export)$/.test(permission);

/**
 * Enforces `@RequirePermission` through the policy service (`decide`), and `@RequireOwnData`
 * through `decideOwnData`, and `@RequireReference` (reads only) through `decideReference`.
 * `@AuthorisedInService` only asks for a signed-in caller.
 * Allow passes. Hidden (the caller may not see the record, or it does not
 * exist) answers 404 and deny on a visible record answers 403 (threat model
 * D-04). A route without the decorator is refused: deny by default.
 * An allowed write is then checked against the project's stage (`STAGE_GATE_CLOSED`).
 * Every decision is logged with identifiers and the reason only, never data.
 */
@Injectable()
export class PolicyGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @InjectPinoLogger(PolicyGuard.name) private readonly logger: PinoLogger,
    @Inject(MODULE_SWITCHES) private readonly switches: ModuleSwitches,
    @Optional() @Inject(AUTHZ_OPTIONS) private readonly options: DecideOptions = {},
    @Optional() @Inject(ACTIVE_MEMBERSHIP) private readonly membership?: ActiveMembership,
    @Optional() @Inject(PROJECT_STAGE_READER) private readonly stages?: ProjectStageReader,
    @Optional() @Inject(PRINCIPAL_SOURCE) private readonly source?: PrincipalSource,
    @Optional() @Inject(STEP_UP_CHECK) private readonly stepUp?: StepUpCheck,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (conflictingRouteMarkers(context.getHandler(), context.getClass()) !== null) {
      throw this.misconfigured(context);
    }
    // Order: public, then authentication, then the configuration check, then the decision.
    // Handler only: a class-level flag must never open every route of a controller.
    if (this.reflector.get<boolean | undefined>(IS_PUBLIC_KEY, context.getHandler()) === true) {
      return true;
    }
    const request = context.switchToHttp().getRequest<PrincipalRequest>();
    const requirement = this.reflector.getAllAndOverride<PermissionRequirement | undefined>(
      REQUIRE_PERMISSION_KEY,
      targets,
    );
    const ownData = this.reflector.get<OwnDataPermission | undefined>(
      OWN_DATA_KEY,
      context.getHandler(),
    );
    const reference = this.reflector.get<ReferencePermission | undefined>(
      REFERENCE_KEY,
      context.getHandler(),
    );
    const company =
      this.reflector.get<boolean | undefined>(COMPANY_ROUTE_KEY, context.getHandler()) === true;
    const visibleTo = this.reflector.get<ReferencePermission | undefined>(
      REFUSAL_VISIBILITY_KEY,
      context.getHandler(),
    );
    const bidderRoute = this.reflector.get<true | BidderWrite | undefined>(
      BIDDER_ROUTE_KEY,
      context.getHandler(),
    );
    const bidder = bidderRoute !== undefined;
    await this.source?.authenticate(request, {
      bidder,
      ownData: requirement === undefined && ownData !== undefined,
      company,
      reference:
        visibleTo !== undefined ||
        (requirement === undefined && ownData === undefined && reference !== undefined),
    });
    const principal = getRequestPrincipal(request);
    if (principal === undefined) {
      throw new DomainError(
        PROBLEM_CODES.unauthorized,
        UNAUTHORIZED,
        'Authentication is required.',
      );
    }
    // Taking access away stays open to a suspended company; the decision below still applies.
    const mayShed =
      company &&
      this.reflector.get<boolean | undefined>(ALLOWED_WHILE_SUSPENDED_KEY, context.getHandler()) ===
        true;
    // The policy refuses write permissions too; this also covers a route whose permission reads.
    if (principal.suspended === true && !SAFE_METHODS.has(request.method) && !mayShed) {
      this.logger.info(
        { principalId: principal.userId, effect: 'deny', reason: 'PARTY_SUSPENDED' },
        'Authorization decision',
      );
      throw forbidden();
    }

    // Handler only, and only for a signed-in caller: the service decides on the record itself.
    if (
      this.reflector.get<boolean | undefined>(AUTHORISED_IN_SERVICE_KEY, context.getHandler()) ===
      true
    ) {
      request.actor = toActor(principal);
      return true;
    }
    if (bidder) {
      // A write opens only where the route names what it writes.
      const write = bidderRoute === true ? undefined : bidderRoute;
      if (!SAFE_METHODS.has(request.method) && write === undefined) {
        throw this.misconfigured(context);
      }
      const permission = write ?? BIDDER_MODULE_PERMISSION;
      this.assertModuleOn(principal, permission);
      this.logDecision(principal, permission, {
        effect: 'allow',
        visibility: 'visible',
        reason: ReasonCode.Allowed,
        maskedFields: [],
      });
      request.actor = toActor(principal);
      return true;
    }
    const declared = [requirement, ownData, reference].filter((value) => value !== undefined);
    if (
      declared.length !== 1 ||
      (reference !== undefined && !SAFE_METHODS.has(request.method)) ||
      (company && requirement === undefined)
    ) {
      throw this.misconfigured(context);
    }
    if (ownData !== undefined) {
      return this.allowByMembership(context, request, principal, ownData, decideOwnData);
    }
    if (reference !== undefined) {
      return this.allowByMembership(context, request, principal, reference, decideReference);
    }
    if (requirement === undefined) throw forbidden();
    this.assertModuleOn(principal, requirement.permission);
    const resource = await requirement.resolve(request);
    if (resource === undefined) {
      this.logger.info(
        {
          principalId: principal.userId,
          permission: requirement.permission,
          effect: 'deny',
          reason: 'RESOURCE_NOT_FOUND',
        },
        'Authorization decision',
      );
      throw notFound();
    }
    const decision = company
      ? this.decideForCompany(request, requirement.permission, resource, mayShed)
      : decide({ principal, permission: requirement.permission, resource, options: this.options });
    this.logger[decision.effect === 'allow' ? 'debug' : 'info'](
      {
        principalId: principal.userId,
        permission: requirement.permission,
        resourceType: requirement.permission.split(':')[0],
        resourceId: resource.id,
        effect: decision.effect,
        visibility: decision.visibility,
        reason: decision.reason,
      },
      'Authorization decision',
    );
    if (decision.effect === 'allow') {
      const { stages } = this;
      await assertStageAllows({
        principalId: principal.userId,
        permission: requirement.permission,
        resource,
        readStage:
          stages && ((projectId) => stages.stateOf({ tenantId: principal.tenantId, projectId })),
        logger: this.logger,
      });
      // Written before the copy leaves: if it cannot be written, nothing is handed out.
      const marked = this.reflector.get<boolean | undefined>(
        TAKES_A_COPY_KEY,
        context.getHandler(),
      );
      if (principal.suspended === true && (marked === true || takesACopy(requirement.permission))) {
        await this.source?.recordSuspendedRead(request, requirement.permission);
      }
      await this.assertSteppedUp(context, request);
      request.actor = toActor(principal);
      return true;
    }
    // A suspended caller's refused write is a 403 on every route, this one included.
    if (mayShed && principal.suspended === true) throw forbidden();
    const visibility =
      visibleTo === undefined
        ? decision.visibility
        : await this.visibilityByList(request, principal, visibleTo);
    throw visibility === 'hidden' ? notFound() : forbidden();
  }

  /** Whoever may read the list sees what is in it: the read's own decision, asked again. */
  private async visibilityByList(
    request: PrincipalRequest,
    principal: RequestPrincipal,
    permission: ReferencePermission,
  ): Promise<Decision['visibility']> {
    const activeMember = (await this.membership?.isActive(principal)) === true;
    const seats = request.referenceSeats;
    const read = decideReference({ principal, permission, activeMember, seats });
    return read.effect === 'allow' ? 'visible' : 'hidden';
  }

  private misconfigured(context: ExecutionContext): DomainError {
    this.logger.error(
      { route: context.getHandler().name },
      'Route needs exactly one of @Public, @RequirePermission, @RequireOwnData, @AuthorisedInService and, for reads, @RequireReference',
    );
    return forbidden();
  }

  /** Fails closed: a company route whose source gave no company is a wiring fault. */
  private decideForCompany(
    request: PrincipalRequest,
    permission: Permission,
    resource: ResourceContext,
    mayShed: boolean,
  ): Decision {
    if (request.company === undefined) {
      this.logger.error({ permission }, 'No company was resolved for a company route');
      throw forbidden();
    }
    const seat = mayShed ? { ...request.company, suspended: false } : request.company;
    return decideCompany(seat, permission, resource);
  }

  /**
   * No resource to judge: the route serves the principal's own data or a shared reference list,
   * and a live membership is what the decision starts from.
   */
  private async allowByMembership<P extends string>(
    context: ExecutionContext,
    request: PrincipalRequest,
    principal: RequestPrincipal,
    permission: P,
    judge: (input: {
      principal: RequestPrincipal;
      permission: P;
      activeMember: boolean;
      seats?: readonly Principal[] | undefined;
    }) => Decision,
  ): Promise<boolean> {
    this.assertModuleOn(principal, permission);
    if (this.membership === undefined) {
      this.logger.error({ permission }, 'No membership check is wired for this route');
      throw forbidden();
    }
    const activeMember = await this.membership.isActive(principal);
    const decision = judge({ principal, permission, activeMember, seats: request.referenceSeats });
    this.logDecision(principal, permission, decision);
    if (decision.effect !== 'allow') {
      throw forbidden();
    }
    await this.assertSteppedUp(context, request);
    request.actor = toActor(principal);
    return true;
  }

  /** Only for a caller the decision has already allowed. */
  private async assertSteppedUp(
    context: ExecutionContext,
    request: PrincipalRequest,
  ): Promise<void> {
    const level = this.reflector.get<AuthenticationLevel | undefined>(
      STEP_UP_KEY,
      context.getHandler(),
    );
    if (level === undefined) {
      return;
    }
    if (this.stepUp === undefined) {
      this.logger.error(
        { route: context.getHandler().name },
        'No step-up check is wired for this route',
      );
      throw forbidden();
    }
    await this.stepUp.require(request, level);
  }

  /** A core route can still ask for a permission of a module that is off. */
  private assertModuleOn(principal: RequestPrincipal, permission: string): void {
    if (this.switches.isResourceEnabled(permission.split(':')[0] ?? '')) {
      return;
    }
    this.logger.info(
      { principalId: principal.userId, permission, effect: 'deny', reason: 'MODULE_DISABLED' },
      'Authorization decision',
    );
    throw new ModuleDisabledError();
  }

  private logDecision(
    principal: RequestPrincipal,
    permission: string,
    { effect, reason }: Decision,
  ): void {
    this.logger[effect === 'allow' ? 'debug' : 'info'](
      {
        principalId: principal.userId,
        permission,
        resourceType: permission.split(':')[0],
        effect,
        reason,
      },
      'Authorization decision',
    );
  }
}
