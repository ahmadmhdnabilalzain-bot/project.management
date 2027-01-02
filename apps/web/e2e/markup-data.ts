import {
  createReviewCommentRequestSchema,
  markupLayersSchema,
  putMarkupLayerRequestSchema,
  reviewCommentsSchema,
  stepDecisionRequestSchema,
  type StepDecisionBody,
  type MarkupDocument,
  type MarkupLayer,
  type ReviewComment,
} from '@pm/contracts';
import type { Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { FILES, submittals } from './submittal-data';
import { COMPANY, fakeServer, PROJECT, SECOND_COMPANY, servePrecheck } from './support';

/**
 * One submittal under review over a fake API, whose markup routes answer as the contract says:
 * every request body and every answer is checked with the contract's own schemas.
 */
const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;
const api = `/api/v1/projects/${PROJECT.projectId}`;
const SHEET_URL = '/e2e-markup.pdf';
export const FILE_ID = id('0a010');
const AT = '2026-12-23T06:00:00.000Z';

export interface MarkupServer {
  /** Every draft sent, in order, with the version it was sent against. */
  readonly saves: { document: MarkupDocument; ifMatch: string | undefined }[];
  draft: MarkupDocument | undefined;
  version: number;
  comments: ReviewComment[];
  sealed: MarkupLayer[];
  isDecided: boolean;
  /** Set to make the next saves fail: 401 for a lost session, 409 for a conflict. */
  failWith: number | undefined;
  /** How long a new comment takes to be answered, and whether it is then refused. */
  commentDelayMs: number;
  failComments: boolean;
  /** Counts the changes a colleague makes, which change the digest of the drafts. */
  colleagueChanges: number;
  /** The idempotency key of every new comment sent. */
  readonly commentKeys: string[];
  /** Every decision sent. */
  readonly decisions: StepDecisionBody[];
}

export function sealedLayer(document: MarkupDocument, changes: Partial<MarkupLayer> = {}) {
  return {
    layerId: id('0c001'),
    stepId: id('0e011'),
    stepKey: 'contractor',
    state: 'sealed' as const,
    mine: false,
    organisationId: SECOND_COMPANY.organisationId,
    organisationName: SECOND_COMPANY.name,
    colour: 'markup-2' as const,
    rowVersion: null,
    savedAt: AT,
    document,
    ...changes,
  };
}

export async function serveMarkup(
  page: Page,
  sheet: Buffer,
  { language = 'en', initial }: { language?: 'en' | 'ar'; initial?: Partial<MarkupServer> } = {},
): Promise<MarkupServer> {
  const server: MarkupServer = {
    saves: [],
    draft: undefined,
    version: 0,
    comments: [],
    sealed: [],
    isDecided: false,
    failWith: undefined,
    commentDelayMs: 0,
    failComments: false,
    colleagueChanges: 0,
    commentKeys: [],
    decisions: [],
    ...initial,
  };
  const [underReview] = submittals(language);
  if (!underReview) throw new Error('No submittal to review.');
  const stepId = id('0e012');
  const record = () =>
    server.isDecided
      ? {
          ...underReview,
          state: 'approved' as const,
          reviewSteps: underReview.reviewSteps.map((step) => ({
            ...step,
            status: 'decided' as const,
            outcome: step.outcome ?? ('approved_with_comments' as const),
            outcomeCode: step.outcomeCode ?? 'B',
            choices: [],
          })),
        }
      : underReview;

  /** As the server summarises the company's drafts on the step. */
  const stepDrafts = () => {
    const drafts = server.comments.filter((entry) => entry.state === 'draft');
    const versions = [server.version, drafts.length, server.colleagueChanges].join(':');
    return server.isDecided
      ? null
      : {
          marks: (server.draft?.annotations.length ?? 0) + server.colleagueChanges,
          comments: drafts.length,
          digest: createHash('sha256').update(versions).digest('hex'),
        };
  };

  await page.clock.setFixedTime(AT);
  await fakeServer(page, {
    signedIn: true,
    permissions: ['submittal:view'],
    displayName: language === 'ar' ? 'مريم حداد' : 'Mariam Haddad',
  });
  await page.route(
    (url) => url.pathname === SHEET_URL,
    (route) => route.fulfill({ body: sheet, contentType: 'application/pdf' }),
  );
  await page.route(
    (url) => url.pathname.startsWith(`${api}/attachments`),
    (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/download')) {
        const download = {
          url: new URL(SHEET_URL, url).href,
          method: 'GET',
          headers: {},
          expiresAt: '2099-01-01T00:00:00.000Z',
        };
        return route.fulfill({ json: { filename: FILES[0]?.filename, download } });
      }
      const recordId = url.searchParams.get('recordId');
      return route.fulfill({
        json: { items: FILES.filter((file) => file.recordId === recordId), nextCursor: null },
      });
    },
  );
  await page.route(
    (url) => url.pathname.startsWith(`${api}/submittals`),
    async (route) => {
      const request = route.request();
      const { pathname } = new URL(request.url());
      const method = request.method();
      const fail = (status: number) =>
        route.fulfill({
          status,
          contentType: 'application/problem+json',
          json: { type: 'about:blank', title: 'No', status, code: 'X', requestId: 'req-e2e' },
        });
      const mine = (): MarkupLayer => ({
        ...sealedLayer(server.draft ?? { schema: 1, annotations: [] }),
        layerId: id('0c0aa'),
        stepId,
        stepKey: 'consultant',
        state: 'draft',
        mine: true,
        organisationId: COMPANY.organisationId,
        organisationName: COMPANY.name,
        colour: 'markup-1',
        rowVersion: server.version,
      });
      if (pathname.endsWith('/layers/me')) {
        if (server.failWith !== undefined) return fail(server.failWith);
        const ifMatch = request.headers()['if-match'];
        const expected = server.version === 0 ? undefined : `"${String(server.version)}"`;
        if (ifMatch !== expected) return fail(409);
        const document = putMarkupLayerRequestSchema.parse(request.postDataJSON());
        server.saves.push({ document, ifMatch });
        server.draft = document;
        server.version += 1;
        return route.fulfill({ json: mine() });
      }
      if (pathname.endsWith('/layers')) {
        const own = server.draft && !server.isDecided ? [mine()] : [];
        return route.fulfill({
          json: markupLayersSchema.parse({
            fileId: FILE_ID,
            canvasFileId: FILE_ID,
            editable: !server.isDecided,
            myDraftLayerId: own[0]?.layerId ?? null,
            stepDrafts: stepDrafts(),
            data: [...server.sealed, ...own],
          }),
        });
      }
      if (pathname.endsWith('/comments')) {
        if (method === 'POST') {
          server.commentKeys.push(request.headers()['idempotency-key'] ?? '');
          await new Promise((done) => setTimeout(done, server.commentDelayMs));
          if (server.failComments) return fail(500);
          const body = createReviewCommentRequestSchema.parse(request.postDataJSON());
          const comment: ReviewComment = {
            commentId: id(`0d0${String(server.comments.length + 10)}`),
            stepId,
            stepKey: 'consultant',
            state: 'draft',
            mine: true,
            organisationId: COMPANY.organisationId,
            organisationName: COMPANY.name,
            body: body.body,
            lang: body.lang,
            anchor: body.anchor ?? null,
            requiresAction: null,
            deviation: body.deviation ?? null,
            rowVersion: 1,
            createdAt: `2026-12-23T06:00:${String(server.comments.length).padStart(2, '0')}.000Z`,
          };
          server.comments.push(comment);
          return route.fulfill({ status: 201, json: comment });
        }
        return route.fulfill({
          json: reviewCommentsSchema.parse({
            editable: !server.isDecided,
            stepDrafts: stepDrafts(),
            data: server.comments,
          }),
        });
      }
      const comment = /\/comments\/([^/]+)$/.exec(pathname);
      if (comment) {
        server.comments = server.comments.filter((entry) => entry.commentId !== comment[1]);
        return route.fulfill({ json: { commentId: comment[1] } });
      }
      return route.fulfill({ json: record() });
    },
  );
  await page.route(
    (url) => url.pathname.startsWith(`${api}/workflow/steps`),
    (route) => {
      const body = stepDecisionRequestSchema.parse(route.request().postDataJSON());
      server.decisions.push(body);
      if (stepDrafts() && body.reviewDrafts?.digest !== stepDrafts()?.digest) {
        return route.fulfill({
          status: 409,
          contentType: 'application/problem+json',
          json: {
            type: 'about:blank',
            title: 'No',
            status: 409,
            code: 'REVIEW_DRAFTS_CHANGED',
            requestId: 'req-e2e',
          },
        });
      }
      server.isDecided = true;
      return route.fulfill({ json: {} });
    },
  );
  await servePrecheck(page);
  await page.goto(`/projects/${PROJECT.projectId}/document-control/submittals/${underReview.id}`);
  return server;
}

/** Picks a tool, from under "more" where the bar has no room for it. */
export async function pickTool(page: Page, name: string): Promise<void> {
  const bar = page.getByRole('toolbar', { name: 'Drawing tools' });
  const button = bar.getByRole('button', { name, exact: true });
  if ((await button.count()) === 0) {
    await bar.getByRole('button', { name: 'More drawing tools' }).click();
  }
  await button.click();
}
