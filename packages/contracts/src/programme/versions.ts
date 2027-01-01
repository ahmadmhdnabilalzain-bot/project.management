/**
 * Saved versions of the programme and what has moved since one (design programme.md §6).
 */
import { z } from 'zod';
import { moneyFreeText } from '../money-guard/index.js';
import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute } from '../route-contract.js';

/** What a project may keep: each version copies every activity. */
export const PROGRAMME_VERSION_LIMIT = 200;

export const saveProgrammeVersionSchema = z.strictObject({
  name: moneyFreeText(z.string().trim().min(1).max(80)),
});
export type SaveProgrammeVersion = z.infer<typeof saveProgrammeVersionSchema>;

const civilDate = z.iso.date();

export const programmeVersionSchema = z.object({
  id: z.uuid(),
  number: z.int().min(1),
  name: z.string(),
  savedAt: z.iso.datetime(),
  dataDate: civilDate.nullable(),
  projectFinish: civilDate.nullable(),
});
export type ProgrammeVersion = z.infer<typeof programmeVersionSchema>;

export const programmeVersionsSchema = z.object({
  /** The newest first. */
  versions: z.array(programmeVersionSchema),
});
export type ProgrammeVersions = z.infer<typeof programmeVersionsSchema>;

export const ACTIVITY_MOVEMENTS = ['same', 'moved', 'added', 'removed'] as const;

export const programmeComparisonSchema = z.object({
  version: programmeVersionSchema,
  projectFinish: civilDate.nullable(),
  /** By code. The dates of an added activity were not saved; a removed one has none now. */
  activities: z.array(
    z.object({
      activityId: z.uuid(),
      code: z.string(),
      nameEn: z.string(),
      nameAr: z.string().nullable(),
      movement: z.enum(ACTIVITY_MOVEMENTS),
      savedStart: civilDate.nullable(),
      savedFinish: civilDate.nullable(),
      start: civilDate.nullable(),
      finish: civilDate.nullable(),
      /** Working days of the activity's calendar as it is now, later positive. */
      startMovedDays: z.int().nullable(),
      finishMovedDays: z.int().nullable(),
    }),
  ),
});
export type ProgrammeComparison = z.infer<typeof programmeComparisonSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

const readProblems = {
  401: problem('Authentication required.'),
  403: problem('The caller may not see this.'),
  404: problem('The project, its programme or the version does not exist for the caller.'),
};

const VERSIONS = '/v1/projects/{projectId}/programme/versions';

export const saveProgrammeVersionRoute = defineRoute({
  operationId: 'saveProgrammeVersion',
  method: 'post',
  path: VERSIONS,
  summary: 'Save the programme as it stands, to compare against (`Idempotency-Key`)',
  tags: ['programme'],
  responses: {
    201: { description: 'The version was saved.', schema: programmeVersionSchema },
    400: problem('Bad body or `Idempotency-Key`.'),
    401: problem('Authentication required.'),
    403: problem('The caller may not do this.'),
    404: problem('The project, or its programme, does not exist for the caller.'),
    409: problem('The same `Idempotency-Key` is still in progress.'),
    422: problem('A rule refused it; see `code`. Nothing was saved.'),
  },
});

export const listProgrammeVersionsRoute = defineRoute({
  operationId: 'listProgrammeVersions',
  method: 'get',
  path: VERSIONS,
  summary: 'The saved versions of the programme',
  tags: ['programme'],
  responses: {
    200: { description: 'The versions.', schema: programmeVersionsSchema },
    ...readProblems,
  },
});

export const compareProgrammeVersionRoute = defineRoute({
  operationId: 'compareProgrammeVersion',
  method: 'get',
  path: `${VERSIONS}/{versionId}/comparison`,
  summary: 'What has moved in the programme since a version was saved',
  tags: ['programme'],
  responses: {
    200: { description: 'Each activity of either.', schema: programmeComparisonSchema },
    ...readProblems,
  },
});
