import { z } from 'zod';

/** Payload fields shared by the workflow events. S0 and S1 only, ids and codes, no free text (ADR-0013 D6). */
export const workflowInstanceIdField = z.uuid().meta({ sensitivity: 'S0' });

export const workflowRecordRefField = z
  .strictObject({
    type: z
      .string()
      .max(64)
      .regex(/^[a-z][a-z0-9_]*$/)
      .meta({ sensitivity: 'S0' }),
    id: z.uuid().meta({ sensitivity: 'S0' }),
  })
  .meta({ sensitivity: 'S0' });

export const workflowTemplateKeyField = z
  .string()
  .max(96)
  .regex(/^[a-z0-9][a-z0-9_.]*$/)
  .meta({ sensitivity: 'S0' });

export const workflowCycleField = z.number().int().min(1).max(1000).meta({ sensitivity: 'S0' });

export const workflowStepKeyField = z
  .string()
  .max(40)
  .regex(/^[a-z][A-Za-z0-9]*$/)
  .meta({ sensitivity: 'S0' });

export const workflowStepIdField = z.uuid().meta({ sensitivity: 'S0' });
