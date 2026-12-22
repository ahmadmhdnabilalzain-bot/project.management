/**
 * `MODULES_DISABLED`, read the same way by the API, the relay and the worker. The environment is
 * one `ModuleSwitchSource`; the `client/` folder of a client copy supplies another later.
 */
import {
  createModuleSwitches,
  findSwitchProblems,
  type ModuleSwitches,
  type ModuleSwitchSource,
  parseModuleList,
} from '@pm/contracts';
import { z } from 'zod';

export const MODULES_DISABLED_VARIABLE = 'MODULES_DISABLED';

export const moduleSwitchEnvShape = {
  [MODULES_DISABLED_VARIABLE]: z
    .string()
    .default('')
    .superRefine((value, context) => {
      for (const message of findSwitchProblems(parseModuleList(value))) {
        context.addIssue({ code: 'custom', message });
      }
    }),
};

export const environmentModuleSource = (value: string): ModuleSwitchSource => ({
  name: MODULES_DISABLED_VARIABLE,
  disabledModules: () => parseModuleList(value),
});

export const toModuleSwitches = (env: { readonly MODULES_DISABLED: string }): ModuleSwitches =>
  createModuleSwitches(environmentModuleSource(env.MODULES_DISABLED));
