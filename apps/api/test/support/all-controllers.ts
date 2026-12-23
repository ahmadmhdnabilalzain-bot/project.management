/** Every controller that can serve a request, for the rules that must hold for all routes. */
import type { Type } from '@nestjs/common';
import { AccountController } from '../../src/modules/auth-session/account.controller.js';
import { AuthController } from '../../src/modules/auth-session/auth.controller.js';
import { BackchannelLogoutController } from '../../src/modules/auth-session/backchannel-logout.controller.js';
import { InvitationController } from '../../src/modules/auth-session/invitation.controller.js';
import { MODULES, REGISTRY } from '../../src/modules/registry.js';

/** A dynamic module lists its controllers in `register()`, not in metadata, so they are named here. */
const DYNAMIC_CONTROLLERS: readonly Type<unknown>[] = [
  AccountController,
  AuthController,
  InvitationController,
  BackchannelLogoutController,
];

// The stand-ins of switched-off modules serve real routes too.
const offModules = REGISTRY.flatMap(({ whenOff }) => (whenOff ? [whenOff] : []));

export const allControllers: readonly Type<unknown>[] = [
  ...[...MODULES, ...offModules].flatMap(
    (module) => (Reflect.getMetadata('controllers', module) as Type<unknown>[] | undefined) ?? [],
  ),
  ...DYNAMIC_CONTROLLERS,
];
