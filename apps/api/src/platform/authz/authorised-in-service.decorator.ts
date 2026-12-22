import { SetMetadata } from '@nestjs/common';

export const AUTHORISED_IN_SERVICE_KEY = 'authz:in-service';

/**
 * For a route whose permission depends on the record and the body, so no single
 * `@RequirePermission` is right: the guard still requires a signed-in caller, and the service MUST
 * call `decide()` on the record before it does anything, answering 404 for what the caller may not
 * see. A step-up it needs is asked with `StepUpCheck` after that decision, never with
 * `@RequireStepUp`, which the guard refuses here. `route-authorisation.test.ts` lists every such route with where that decision is made.
 * Method-only, like `@Public`, so it never opens the other handlers of a controller.
 */
export const AuthorisedInService = (): MethodDecorator =>
  SetMetadata(AUTHORISED_IN_SERVICE_KEY, true);
