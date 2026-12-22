import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type ModuleSwitches, PROBLEM_CODES } from '@pm/contracts';
import { decide, type DecideOptions } from '@pm/policy';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { DomainError } from '../errors/domain-error.js';
import { PRINCIPAL_SOURCE, type PrincipalSource } from './principal-source.js';
import { ModuleDisabledError } from '../modules/module-disabled.error.js';
import { MODULE_SWITCHES } from '../modules/module-switches.token.js';
import { IS_PUBLIC_KEY } from './public.decorator.js';
import { getRequestPrincipal, type PrincipalRequest, toActor } from './request-principal.js';
import {
  type PermissionRequirement,
  REQUIRE_PERMISSION_KEY,
  TAKES_A_COPY_KEY,
} from './require-permission.decorator.js';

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
 * Enforces `@RequirePermission` through the policy service (`decide`).
 * Allow passes. Hidden (the caller may not see the record, or it does not
 * exist) answers 404 and deny on a visible record answers 403 (threat model
 * D-04). A route without the decorator is refused: deny by default.
 * Every decision is logged with identifiers and the reason only, never data.
 */
@Injectable()
export class PolicyGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @InjectPinoLogger(PolicyGuard.name) private readonly logger: PinoLogger,
    @Inject(MODULE_SWITCHES) private readonly switches: ModuleSwitches,
    @Optional() @Inject(AUTHZ_OPTIONS) private readonly options: DecideOptions = {},
    @Optional() @Inject(PRINCIPAL_SOURCE) private readonly source?: PrincipalSource,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    // Order: public, then authentication, then the configuration check, then the decision.
    // Handler only: a class-level flag must never open every route of a controller.
    if (this.reflector.get<boolean | undefined>(IS_PUBLIC_KEY, context.getHandler()) === true) {
      return true;
    }
    const request = context.switchToHttp().getRequest<PrincipalRequest>();
    await this.source?.authenticate(request);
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
    const requirement = this.reflector.getAllAndOverride<PermissionRequirement | undefined>(
      REQUIRE_PERMISSION_KEY,
      targets,
    );
    if (requirement === undefined) {
      this.logger.error(
        { route: context.getHandler().name },
        'Route has no @RequirePermission and is not @Public',
      );
      throw forbidden();
    }
    // A core route can still ask for a permission of a module that is off.
    if (!this.switches.isResourceEnabled(requirement.permission.split(':')[0] ?? '')) {
      this.logger.info(
        {
          principalId: principal.userId,
          permission: requirement.permission,
          effect: 'deny',
          reason: 'MODULE_DISABLED',
        },
        'Authorization decision',
      );
      throw new ModuleDisabledError();
    }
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
      // Written before the copy leaves: if it cannot be written, nothing is handed out.
      const marked = this.reflector.get<boolean | undefined>(
        TAKES_A_COPY_KEY,
        context.getHandler(),
      );
      if (principal.suspended === true && (marked === true || takesACopy(requirement.permission))) {
        await this.source?.recordSuspendedRead(request, requirement.permission);
      }
      request.actor = toActor(principal);
      return true;
    }
    throw decision.visibility === 'hidden' ? notFound() : forbidden();
  }
}
