import { createModuleSwitches, type ModuleSwitches } from '@pm/contracts';

/** The switches of an installation with the given modules off, for tests that build one module. */
export function switchesWithOff(...disabled: string[]): ModuleSwitches {
  return createModuleSwitches({ name: 'test', disabledModules: () => disabled });
}
