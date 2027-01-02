import {
  getDrawingRevisionFileRoute,
  getDrawingRoute,
  printDrawingRevisionRoute,
  getDrawingConversionRoute,
  confirmDrawingConversionRoute,
  getDrawingModelPartRoute,
  prepareDrawingModelAgainRoute,
  getDrawingModelRoute,
  type DrawingModelState,
  type DrawingConversionState,
  listDrawingsRoute,
  type Drawing,
  type DrawingDetail,
  type DrawingRevision,
  type RouteContract,
  createModelLinkRoute,
  listBlockersRoute,
  listModelLinksRoute,
  removeModelLinkRoute,
  type BlockerResponse,
  type CreateModelLink,
  type ModelLink,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions, FileAnswer } from '../api/client';
import { refusal } from './fake-api';

/** Synthetic drawings only. */
const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;

export function revision(changes: Partial<DrawingRevision> = {}): DrawingRevision {
  return {
    id: id('0c202'),
    drawingId: id('0d001'),
    seq: 2,
    code: 'C02',
    container: 'published',
    statusCode: 'IFC',
    reasonForIssue: 'Issued for construction',
    sheetNumber: null,
    sheetRevision: null,
    issuedAt: '2026-12-12T06:00:00.000Z',
    publishedAt: '2026-12-12T06:00:00.000Z',
    archivedAt: null,
    archiveReason: null,
    supersededByRevisionId: null,
    rowVersion: 1,
    actions: [],
    ...changes,
  };
}

export const SUPERSEDED = revision({
  id: id('0c201'),
  seq: 1,
  code: 'C01',
  container: 'archived',
  archiveReason: 'superseded',
  supersededByRevisionId: id('0c202'),
});

export function drawing(changes: Partial<Drawing> = {}): Drawing {
  return {
    id: id('0d001'),
    ref: 'MT-AR-L05-202',
    titleEn: 'Level 5 toilet core layout',
    titleAr: 'مخطط دورات المياه للطابق الخامس',
    disciplineCode: 'AR',
    drawingType: 'shop_drawing',
    phase: null,
    locationNodeId: null,
    originatorOrgId: id('0000a'),
    originatorName: 'Gulf Build',
    status: 'active',
    sheetNumber: null,
    currentRevision: {
      id: id('0c202'),
      code: 'C02',
      statusCode: 'IFC',
      publishedAt: '2026-12-12T06:00:00.000Z',
    },
    rowVersion: 1,
    updatedAt: '2026-12-12T06:00:00.000Z',
    actions: [],
    ...changes,
  };
}

export const SECOND = drawing({
  id: id('0d002'),
  ref: 'MT-ST-L05-110',
  titleEn: 'Level 5 slab reinforcement',
  titleAr: null,
  disciplineCode: 'ST',
  currentRevision: null,
});

export function detail(changes: Partial<DrawingDetail> = {}): DrawingDetail {
  return {
    ...drawing(),
    publishedRevisionWithheld: false,
    revisions: [revision(), SUPERSEDED],
    ...changes,
  };
}

export interface FakeDrawings {
  /** One entry per page the server gives, in order. */
  pages?: readonly (readonly Drawing[])[];
  detail?: DrawingDetail;
  /** Makes only the print route fail. */
  printFailure?: Error;
  /** Headers of the print answer. */
  printHeaders?: Record<string, string>;
  /** What the conversion route says; `null`, the default, is a PDF that was uploaded as PDF. */
  conversion?: DrawingConversionState['conversion'];
  /** What the model route says; `null`, the default, is a file that is no model. */
  model?: DrawingModelState['model'];
  /** The element links of the model; each change is applied to them, as the server does. */
  links?: ModelLink[];
  /** The caller's role lets it link an element. */
  mayLink?: boolean;
  /** What the blocker list says. */
  blockers?: readonly BlockerResponse[];
  /** Makes only the file route fail. */
  fileFailure?: Error;
  /** Set it to make every drawing route fail from now on. */
  failure?: Error | undefined;
}

/** The register's routes at the client's edge, following the contracts of `@pm/contracts`. */
export function fakeDrawings(server: FakeDrawings = {}) {
  const call = vi.fn((route: RouteContract, options: CallOptions = {}): Promise<unknown> => {
    const ok = (data: unknown) => Promise.resolve({ status: 200, data });
    if (server.failure) return Promise.reject(server.failure);
    const pages = server.pages ?? [[drawing(), SECOND]];
    switch (route.operationId) {
      case listDrawingsRoute.operationId: {
        const index = Number(options.query?.['cursor'] ?? '') || 0;
        return ok({
          data: pages[index] ?? [],
          page: { limit: 50, nextCursor: index + 1 < pages.length ? String(index + 1) : null },
        });
      }
      case getDrawingRoute.operationId:
        return server.detail
          ? ok(server.detail)
          : Promise.reject(refusal(404, 'NOT_FOUND', route.operationId));
      case getDrawingConversionRoute.operationId:
        return ok({ conversion: server.conversion ?? null });
      case getDrawingModelRoute.operationId:
        return ok({ model: server.model ?? null });
      case prepareDrawingModelAgainRoute.operationId:
        // As the server: the parts are let go and the model is prepared anew.
        server.model = {
          status: 'preparing',
          failureCode: null,
          manifest: null,
          mayPrepareAgain: false,
        };
        return ok({ model: server.model });
      case getDrawingModelPartRoute.operationId:
        return ok({
          url: 'https://files.example/part.glb',
          expiresAt: '2026-12-22T12:00:00.000Z',
        });
      case listModelLinksRoute.operationId:
        return ok({
          data: server.links ?? [],
          page: { limit: 200, nextCursor: null },
          mayAdd: server.mayLink ?? false,
        });
      case createModelLinkRoute.operationId: {
        const body = options.body as CreateModelLink;
        const blocker = server.blockers?.find((row) => row.id === body.recordId);
        const link: ModelLink = {
          id: '66666666-6666-4666-8666-666666666666',
          elementId: body.elementId,
          revisionId: String(options.params?.['revisionId']),
          record: {
            type: body.recordType,
            id: body.recordId,
            reference: blocker?.ref ?? '',
            titleEn: blocker?.titleEn ?? null,
            titleAr: blocker?.titleAr ?? null,
            closed: false,
          },
          mayChange: true,
          rowVersion: 1,
        };
        server.links = [...(server.links ?? []), link];
        return Promise.resolve({ status: 201, data: link });
      }
      case removeModelLinkRoute.operationId: {
        const linkId = String(options.params?.['linkId']);
        server.links = (server.links ?? []).filter((row) => row.id !== linkId);
        return ok({ linkId });
      }
      case listBlockersRoute.operationId:
        return ok({ items: server.blockers ?? [], nextCursor: null });
      case confirmDrawingConversionRoute.operationId:
        // As the server: only the file that is there now is confirmed.
        if ((options.body as { fileId?: string }).fileId !== server.conversion?.fileId) {
          return Promise.reject(refusal(409, 'STALE_VERSION', route.operationId));
        }
        server.conversion = server.conversion
          ? { ...server.conversion, confirmedAt: '2026-12-22T09:00:00.000Z', mayConfirm: false }
          : null;
        return ok({ conversion: server.conversion ?? null });
      case getDrawingRevisionFileRoute.operationId:
        if (server.fileFailure) return Promise.reject(server.fileFailure);
        return ok({
          url: 'https://files.example/drawing.pdf',
          expiresAt: '2026-12-22T12:00:00.000Z',
          filename: 'drawing.pdf',
          contentType: 'application/pdf',
        });
      default:
        return Promise.reject(new Error(`Not faked: ${route.operationId}`));
    }
  });
  const file = vi.fn((route: RouteContract): Promise<FileAnswer> => {
    if (route.operationId !== printDrawingRevisionRoute.operationId) {
      return Promise.reject(new Error(`Not faked: ${route.operationId}`));
    }
    if (server.printFailure) return Promise.reject(server.printFailure);
    return Promise.resolve({
      blob: new Blob(['%PDF'], { type: 'application/pdf' }),
      headers: new Headers({
        'x-pm-print-sheet-mm': '841x594',
        'x-pm-print-strip-pages': '0',
        ...server.printHeaders,
      }),
    });
  });
  return { client: { call, file } as unknown as ApiClient, call, file };
}
