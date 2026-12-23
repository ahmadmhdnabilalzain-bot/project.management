import { createModuleSwitches, type ModuleSwitches, PRODUCT_MODULES } from '@pm/contracts';

/** The switches of an installation with the given modules off, for tests that build one module. */
export function switchesWithOff(...disabled: string[]): ModuleSwitches {
  return createModuleSwitches({
    name: 'test',
    disabledModules: () => disabled,
    // "Nothing off" includes the modules an installation has to name to have them.
    enabledModules: () =>
      Object.entries(PRODUCT_MODULES)
        .filter(
          ([id, m]) => m.kind === 'switchable' && 'offByDefault' in m && !disabled.includes(id),
        )
        .map(([id]) => id),
  });
}
