import { z } from 'zod';

/** Liveness: the process is up and able to serve requests. No dependency checks. */
export const healthResponseSchema = z.object({
  status: z.literal('ok'),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const dependencyStatusSchema = z.enum(['up', 'down']);
export type DependencyStatus = z.infer<typeof dependencyStatusSchema>;

/** Readiness: every dependency the service needs in order to take traffic. */
export const readinessResponseSchema = z.object({
  status: z.enum(['ready', 'not_ready']),
  checks: z.object({
    database: dependencyStatusSchema,
    /** Only where the one-tenant rule is checked (L-059). `down` leaves the status `ready`. */
    installation: dependencyStatusSchema.optional(),
    /** Present where a key provider uses the key store: down when unreachable, sealed or refused. */
    keyStore: dependencyStatusSchema.optional(),
  }),
});
export type ReadinessResponse = z.infer<typeof readinessResponseSchema>;

/** Which build of which client's copy answers. For signed-in administrators only. */
export const healthDetailsResponseSchema = z.strictObject({
  service: z.string(),
  client: z.string(),
  version: z.string(),
  commit: z.string(),
});
export type HealthDetailsResponse = z.infer<typeof healthDetailsResponseSchema>;
