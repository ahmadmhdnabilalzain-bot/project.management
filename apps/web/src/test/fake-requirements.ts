import {
  importRequirementsRoute,
  issueRequirementRoute,
  listRequirementDraftsRoute,
  listRequirementSystemsRoute,
  listSpecSectionsRoute,
  readRequirementDraftRoute,
  readRequirementRevisionRoute,
  type RequirementDraft,
  type RequirementRevision,
  type RequirementSystem,
  type RouteContract,
  saveRequirementDraftRoute,
  type SaveRequirementDraft,
  type SpecSection,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';
import { refusal } from './fake-api';

/** Synthetic systems only. */
const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;

export const SECTION: SpecSection = {
  id: id('05ec0'),
  sectionNo: '28 31 00',
  titleEn: 'Fire detection',
  titleAr: 'كشف الحريق',
  division: null,
  status: 'active',
  source: 'manual',
  rowVersion: 1,
};

export function draft(changes: Partial<RequirementDraft> = {}): RequirementDraft {
  return {
    systemCode: 'FA-1',
    nameEn: 'Fire alarm',
    nameAr: 'إنذار الحريق',
    disciplineCode: 'ELE',
    specSectionId: SECTION.id,
    body: {
      orEqual: false,
      clauses: [
        {
          clause: '2.1',
          kind: 'at_least',
          value: 85,
          unit: 'dB',
          mandatory: true,
          text: { en: 'Sound level', ar: 'مستوى الصوت' },
        },
      ],
      makers: [{ name: 'Northwind Detection', origin: null, note: null }],
      certificates: [],
    },
    rowVersion: 3,
    ...changes,
  };
}

export const SYSTEM: RequirementSystem = {
  id: id('05151'),
  systemCode: 'CHW-1',
  nameEn: 'Chilled water pumps',
  nameAr: 'مضخات الماء المبرد',
  disciplineCode: 'MEC',
  specSectionId: SECTION.id,
  latestRevisionNo: 2,
  issuedAt: '2026-12-10T06:00:00.000Z',
};

export function revision(revisionNo = 2): RequirementRevision {
  return {
    systemId: SYSTEM.id,
    systemCode: SYSTEM.systemCode,
    nameEn: SYSTEM.nameEn,
    nameAr: SYSTEM.nameAr,
    revisionNo,
    basis: revisionNo === 1 ? 'initial' : 'correction',
    reason: revisionNo === 1 ? null : 'The head was wrong',
    issuedAt: SYSTEM.issuedAt,
    contentSha256: 'a'.repeat(64),
    body: draft().body,
    difference:
      revisionNo === 1
        ? null
        : {
            clauses: { added: [], removed: ['9.9'], changed: ['2.1'] },
            makers: { added: ['Northwind Detection'], removed: [], changed: [] },
            certificates: false,
            orEqual: false,
          },
  };
}

export interface FakeRequirements {
  drafts?: readonly RequirementDraft[];
  systems?: readonly RequirementSystem[];
  /** Makes every change fail; reading still works. */
  refuseChanges?: Error;
  /** A save answers only once this settles. */
  holdSaves?: Promise<void>;
  /** Makes every read of a draft fail once a change was asked for. */
  failReadsAfterChange?: Error;
}

export function fakeRequirements(server: FakeRequirements = {}) {
  const drafts = new Map((server.drafts ?? [draft()]).map((row) => [row.systemCode, row]));
  const systems = server.systems ?? [SYSTEM];
  let hasChanged = false;
  const call = vi.fn((route: RouteContract, options: CallOptions = {}) => {
    const params = (options.params ?? {}) as { systemCode?: string; revisionNo?: string };
    const answer = (status: number, data: unknown) => Promise.resolve({ status, data });
    const code = params.systemCode ?? '';
    switch (route.operationId) {
      case listRequirementDraftsRoute.operationId:
        return answer(200, {
          data: [...drafts.values()].map(({ body, ...row }) => ({
            ...row,
            clauses: body.clauses.length,
            makers: body.makers.length,
            updatedAt: SYSTEM.issuedAt,
          })),
        });
      case listRequirementSystemsRoute.operationId:
        return answer(200, { data: systems });
      case listSpecSectionsRoute.operationId:
        return answer(200, { data: [SECTION], page: { limit: 500, nextCursor: null } });
      case readRequirementDraftRoute.operationId: {
        if (hasChanged && server.failReadsAfterChange) {
          return Promise.reject(server.failReadsAfterChange);
        }
        const found = drafts.get(code);
        return found
          ? answer(200, found)
          : Promise.reject(refusal(404, 'NOT_FOUND', route.operationId));
      }
      case readRequirementRevisionRoute.operationId:
        return answer(200, revision(Number(params.revisionNo)));
      default: {
        hasChanged = true;
        if (server.refuseChanges) return Promise.reject(server.refuseChanges);
        if (route.operationId === saveRequirementDraftRoute.operationId) {
          const saved = {
            ...(options.body as SaveRequirementDraft),
            systemCode: code,
            rowVersion: (drafts.get(code)?.rowVersion ?? 0) + 1,
          };
          drafts.set(code, saved);
          return (server.holdSaves ?? Promise.resolve()).then(() => answer(200, saved));
        }
        if (route.operationId === issueRequirementRoute.operationId) {
          drafts.delete(code);
          return answer(201, revision(2));
        }
        if (route.operationId === importRequirementsRoute.operationId) {
          return answer(200, {
            systems: [{ systemCode: 'FA-1', clauses: 2, makers: 1 }],
            ignoredColumns: [],
          });
        }
        throw new Error(`The fake does not answer ${route.operationId}.`);
      }
    }
  });
  return { client: { call } as unknown as ApiClient, call };
}
