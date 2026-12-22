/**
 * `MODULES_DISABLED`, read the same way by the API, the relay and the worker. The environment is
 * one `ModuleSwitchSource`; `modules.json` of the client
 * folder is the other (`client-folder-config.ts`).
 */
import { findSwitchProblems, type ModuleSwitchSource, parseModuleList } from '@pm/contracts';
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
