import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'authz:public';
export const STEP_UP_KEY = 'authz:stepUp';

/**
 * Sets one of the two marks and refuses a handler that carries both, when its class is defined:
 * the guard lets a public route through before it looks at any level.
 */
export function markUnlessContradicted(key: string, value: unknown): MethodDecorator {
  const other = key === IS_PUBLIC_KEY ? STEP_UP_KEY : IS_PUBLIC_KEY;
  return (target, name, descriptor) => {
    // Absent only when the decorator is forced onto a class, which the type checker refuses.
    const handler = (descriptor as { value?: object } | undefined)?.value;
    if (handler !== undefined && Reflect.hasMetadata(other, handler)) {
      throw new Error(`${String(name)} cannot be both @Public and @RequireStepUp.`);
    }
    SetMetadata(key, value)(target, name, descriptor);
  };
}
