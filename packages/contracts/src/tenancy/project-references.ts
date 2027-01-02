/**
 * What an authority calls a project (M04-9a): the host writes them at set-up and a frozen progress
 * report seals them. Each is `null` until somebody writes it; nothing is ever assumed.
 */
import { z } from 'zod';
import { typedLine } from '../typed-line.js';

export const PROJECT_REFERENCE_MAX_LENGTH = 100;

const reference = typedLine(PROJECT_REFERENCE_MAX_LENGTH).nullable();

/** The whole set is written at once, so a field left out cannot clear it by accident. */
export const setProjectReferencesSchema = z.strictObject({
  plotNumber: reference,
  /** The district or community the plot lies in. */
  area: reference,
  permitReference: reference,
  registrationReference: reference,
});
export type SetProjectReferences = z.infer<typeof setProjectReferencesSchema>;

export const projectReferencesSchema = z.strictObject({
  plotNumber: z.string().nullable(),
  area: z.string().nullable(),
  permitReference: z.string().nullable(),
  registrationReference: z.string().nullable(),
  rowVersion: z.int().min(1),
});
export type ProjectReferences = z.infer<typeof projectReferencesSchema>;
