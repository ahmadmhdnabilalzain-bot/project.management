/**
 * `MODULES_DISABLED`, read the same way by the API, the relay and the worker. The environment is
 * one `ModuleSwitchSource`; `modules.json` of the client
 * folder is the other (`client-folder-config.ts`).
 */
import {
  findEnableProblems,
  findSwitchProblems,
  type ModuleSwitchSource,
  parseModuleList,
} from '@pm/contracts';
import { z } from 'zod';

export const MODULES_DISABLED_VARIABLE = 'MODULES_DISABLED';

/** The modules that are off by default and on for this installation. */
export const MODULES_ENABLED_VARIABLE = 'MODULES_ENABLED';

export const moduleSwitchEnvShape = {
  [MODULES_ENABLED_VARIABLE]: z
    .string()
    .default('')
    .superRefine((value, context) => {
      for (const message of findEnableProblems(parseModuleList(value))) {
        context.addIssue({ code: 'custom', message });
      }
    }),
  [MODULES_DISABLED_VARIABLE]: z
    .string()
    .default('')
    .superRefine((value, context) => {
      for (const message of findSwitchProblems(parseModuleList(value))) {
        context.addIssue({ code: 'custom', message });
      }
    }),
};

export const environmentModuleSource = (value: string, enabled = ''): ModuleSwitchSource => ({
  name: MODULES_DISABLED_VARIABLE,
  disabledModules: () => parseModuleList(value),
  enabledModules: () => parseModuleList(enabled),
});
