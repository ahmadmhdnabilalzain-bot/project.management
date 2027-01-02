import {
  createDefinitionRoute,
  getDefinitionRoute,
  getDraftRoute,
  getVersionRoute,
  lintDraftRoute,
  listDefinitionsRoute,
  publishDraftRoute,
  retireVersionRoute,
  saveDraftRoute,
  type FormDefinitionListItem,
  type FormDraftResponse,
  type FormVersionResponse,
  type LintReportResponse,
  type RouteContract,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';
import { refusal, TEST_ORGANISATION_ID } from './fake-api';

export const TEMPLATE_ID = '0190c7a1-0000-7000-8000-0000000000b1';
const VERSION = '0190c7a1-0000-7000-8000-0000000000b2';
const AT = '2027-01-01T08:00:00.000Z';
const words = (en: string, ar: string) => ({ en, ar });

export const templateDocument = (changes: object = {}) => ({
  schema: 1,
  key: 'form.scaffold',
  kind: 'safety',
  title: words('Scaffold check', 'فحص السقالة'),
  bind: { mode: 'standalone' },
  audience: { parties: ['contractor'] },
  sections: [
    {
      key: 'checks',
      title: words('Checks', 'بنود الفحص'),
      fields: [{ key: 'base', type: 'check', label: words('Base plates', 'قواعد الارتكاز') }],
    },
  ],
  ...changes,
});

export const templateRow = (changes: object = {}): FormDefinitionListItem => ({
  id: TEMPLATE_ID,
  key: 'form.scaffold',
  kind: 'safety',
  origin: 'tenant',
  ownerOrgId: TEST_ORGANISATION_ID,
  ownerIsHost: true,
  createdAt: AT,
  title: words('Scaffold check', 'فحص السقالة'),
  latestVersion: null,
  ...changes,
});

export const templateVersion = (changes: object = {}): FormVersionResponse => ({
  id: VERSION,
  definitionId: TEMPLATE_ID,
  number: 1,
  status: 'published',
  documentSha256: `sha256:${'a'.repeat(64)}`,
  publishedAt: AT,
  document: templateDocument(),
  dslSchema: 1,
  statusReason: null,
  retiredAt: null,
  revokedAt: null,
  ...changes,
});

export interface FakeTemplates {
  readonly rows?: FormDefinitionListItem[];
  /** Null: a shipped template, which has no draft. */
  readonly document?: object | null;
  readonly versions?: FormVersionResponse[];
  readonly report?: LintReportResponse;
}

export function fakeTemplates(server: FakeTemplates = {}) {
  let draft: FormDraftResponse = {
    definitionId: TEMPLATE_ID,
    document: (server.document ?? templateDocument()) as Record<string, unknown>,
    derivedFromVersionId: null,
    rowVersion: 1,
    updatedAt: AT,
  };
  const versions = [...(server.versions ?? [])];
  const isShipped = server.document === null;
  const answer = (data: unknown, status = 200) => Promise.resolve({ status, data });
  const answers = new Map<string, (options: CallOptions) => Promise<unknown>>([
    [
      listDefinitionsRoute.operationId,
      () =>
        answer({
          data: server.rows ?? [templateRow()],
          page: { limit: 50, nextCursor: null },
        }),
    ],
    [createDefinitionRoute.operationId, () => answer(templateRow(), 201)],
    [
      getDefinitionRoute.operationId,
      () =>
        answer({
          ...templateRow({ origin: isShipped ? 'system' : 'tenant' }),
          versions: [...versions],
        }),
    ],
    [
      getDraftRoute.operationId,
      () =>
        isShipped
          ? Promise.reject(refusal(404, 'NOT_FOUND', getDraftRoute.operationId))
          : answer(draft),
    ],
    [getVersionRoute.operationId, () => answer(versions[0])],
    [
      saveDraftRoute.operationId,
      ({ body, ifMatch }) => {
        const { document } = body as { document: Record<string, unknown> };
        if (ifMatch !== draft.rowVersion) {
          return Promise.reject(refusal(409, 'STALE_VERSION', saveDraftRoute.operationId));
        }
        draft = { ...draft, document, rowVersion: draft.rowVersion + 1 };
        return answer(draft);
      },
    ],
    [
      lintDraftRoute.operationId,
      () => answer(server.report ?? { ok: true, omitted: 0, issues: [] }),
    ],
    [
      publishDraftRoute.operationId,
      () => {
        versions.unshift(templateVersion({ number: versions.length + 1 }));
        // As the server does: publishing moves the draft on.
        draft = { ...draft, rowVersion: draft.rowVersion + 1 };
        return answer(versions[0], 201);
      },
    ],
    [
      retireVersionRoute.operationId,
      () => answer(templateVersion({ status: 'retired', retiredAt: AT })),
    ],
  ]);
  const call = vi.fn((route: RouteContract, options: CallOptions = {}) => {
    const found = answers.get(route.operationId);
    return found === undefined
      ? Promise.reject(new Error(`No answer for ${route.operationId}.`))
      : found(options);
  });
  const client: ApiClient = {
    call: call as unknown as ApiClient['call'],
    file: () => Promise.reject(new Error('No files here.')),
  };
  return { client, call };
}
