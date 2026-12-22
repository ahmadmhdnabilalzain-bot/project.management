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
  isExemptFromStageGate,
  isStageGated,
  type OwnDataPermission,
  type Permission,
  type ReferencePermission,
  type ResourceContext,
  stageAllows,
} from '@pm/policy';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { DomainError } from '../errors/domain-error.js';
import { AUTHORISED_IN_SERVICE_KEY } from './authorised-in-service.decorator.js';
import { PRINCIPAL_SOURCE, type PrincipalSource } from './principal-source.js';
import { ModuleDisabledError } from '../modules/module-disabled.error.js';
import { MODULE_SWITCHES } from '../modules/module-switches.token.js';
import { ACTIVE_MEMBERSHIP, type ActiveMembership } from './active-membership.js';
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
import {
  type AuthenticationLevel,
  STEP_UP_CHECK,
  STEP_UP_KEY,
  type StepUpCheck,
} from './step-up.js';
import { PROJECT_STAGE_READER, type ProjectStageReader } from './project-stage-reader.js';
import { StageGateClosedError } from './stage-gate-closed.error.js';

export const AUTHZ_OPTIONS = Symbol('AUTHZ_OPTIONS');

const NOT_FOUND = 404;
const FORBIDDEN = 403;
const UNAUTHORIZED = 401;

const forbidden = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.forbidden,
    FORBIDDEN,
    'You are not permitted to perform this action.',
  );

/** The same wording for "missing" and "not allowed to know it exists" (D-04). */
const notFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, NOT_FOUND, 'The requested resource was not found.');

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
    // A reference read names no project either, so it signs in like own data: a company, no roles.
    await this.source?.authenticate(request, {
      ownData: requirement === undefined && (ownData !== undefined || reference !== undefined),
    });
    const principal = getRequestPrincipal(request);
    if (principal === undefined) {
      throw new DomainError(
        PROBLEM_CODES.unauthorized,
        UNAUTHORIZED,
        'Authentication is required.',
      );
    }
    // The policy refuses write permissions too; this also covers a route whose permission reads.
    if (principal.suspended === true && !SAFE_METHODS.has(request.method)) {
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
      // A second way named on the handler or the class would be silently ignored, so it is refused.
      // So is a step-up: only the service knows who may act, so it asks `StepUpCheck` itself.
      if (
        requirement !== undefined ||
        reference !== undefined ||
        this.reflector.get<AuthenticationLevel | undefined>(STEP_UP_KEY, context.getHandler()) !==
          undefined ||
        this.reflector.getAllAndOverride<OwnDataPermission | undefined>(OWN_DATA_KEY, targets) !==
          undefined
      ) {
        throw this.misconfigured(context);
      }
      request.actor = toActor(principal);
      return true;
    }
    const declared = [requirement, ownData, reference].filter((value) => value !== undefined);
    if (declared.length !== 1 || (reference !== undefined && !SAFE_METHODS.has(request.method))) {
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
    const decision = decide({
      principal,
      permission: requirement.permission,
      resource,
      options: this.options,
    });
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
      await this.assertStageAllows(principal, requirement.permission, resource);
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
    throw decision.visibility === 'hidden' ? notFound() : forbidden();
  }

  private misconfigured(context: ExecutionContext): DomainError {
    this.logger.error(
      { route: context.getHandler().name },
      'Route needs exactly one of @Public, @RequirePermission, @RequireOwnData, @AuthorisedInService and, for reads, @RequireReference',
    );
    return forbidden();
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
    }) => Decision,
  ): Promise<boolean> {
    this.assertModuleOn(principal, permission);
    if (this.membership === undefined) {
      this.logger.error({ permission }, 'No membership check is wired for this route');
      throw forbidden();
    }
    const activeMember = await this.membership.isActive(principal);
    const decision = judge({ principal, permission, activeMember });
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

  /** Fails closed: a gated write needs a project and a way to read its stage. */
  private async assertStageAllows(
    principal: RequestPrincipal,
    permission: Permission,
    { projectId, resourceType }: ResourceContext,
  ): Promise<void> {
    if (!isStageGated(permission) || isExemptFromStageGate(permission, resourceType)) {
      return;
    }
    if (projectId === undefined || this.stages === undefined) {
      this.logger.error(
        { permission, hasProject: projectId !== undefined },
        'A stage-gated permission needs a project and a stage reader',
      );
      throw forbidden();
    }
    const state = await this.stages.stateOf({ tenantId: principal.tenantId, projectId });
    if (state === undefined) {
      throw notFound();
    }
    const { stage, earlyWorks } = state;
    if (stageAllows(permission, stage, earlyWorks)) {
      return;
    }
    this.logger.info(
      {
        principalId: principal.userId,
        permission,
        stage,
        effect: 'deny',
        reason: 'STAGE_GATE_CLOSED',
      },
      'Authorization decision',
    );
    throw new StageGateClosedError(permission.split(':')[0] ?? '', stage);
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
