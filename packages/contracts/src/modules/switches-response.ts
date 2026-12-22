import { z } from 'zod';

/** Only the ids of switched-off modules: no version, no client name (design module-switch.md). */
export const disabledModulesResponseSchema = z.object({ disabled: z.array(z.string()) });
export type DisabledModulesResponse = z.infer<typeof disabledModulesResponseSchema>;
