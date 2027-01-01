import {
  type CompanyDocumentResponse,
  type ExpiryItem,
  type PersonDocumentResponse,
  type PersonRecordResponse,
  type DocumentCheck,
  type ScanResponse,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';
import { refusal } from './fake-api';
import { TEST_ORGANISATION_ID } from './fake-ids';

/** Synthetic people and companies only. */
export const paperId = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;
export const SUB_ID = paperId('0aaaa');
export const PASSPORT_TYPE = paperId('0d001');
export const LICENCE_TYPE = paperId('0d002');
export const INSURANCE_TYPE = paperId('0d003');
export const ENGINEER_ROLE = paperId('0e001');

export const HOLDER_PERMISSIONS = [
  'worker:view',
  'worker:create',
  'worker:edit',
  'worker:offboard',
  'person_document:view',
  'person_document:create',
  'person_document:edit',
  'company_document:view',
  'company_document:create',
  'company_document:edit',
  'expiry_watch:view',
];

export const person = (changes: Partial<PersonRecordResponse> = {}): PersonRecordResponse => ({
  id: paperId('0b001'),
  fullName: 'Imran Qureshi',
  subjectKind: 'worker',
  employerOrganisationId: SUB_ID,
  staffRoleId: ENGINEER_ROLE,
  emirateProfile: 'dubai',
  status: 'active',
  rowVersion: 2,
  papers: {
    onFile: 3,
    expired: 1,
    expiringSoon: 1,
    next: { documentTypeId: PASSPORT_TYPE, expiryDate: '2020-06-01' },
  },
  ...changes,
});

export const passport = (
  changes: Partial<PersonDocumentResponse> = {},
): PersonDocumentResponse => ({
  id: paperId('0c001'),
  personId: paperId('0b001'),
  documentTypeId: PASSPORT_TYPE,
  typeCode: 'P-PASSPORT',
  domain: 'identity',
  state: 'submitted',
  supersedesId: null,
  numberMask: '••••1905',
  issuingBody: 'ICP',
  issueDate: '2020-01-01',
  expiryDate: '2020-06-01',
  submittedAt: '2026-01-01T06:00:00.000Z',
  rowVersion: 3,
  ...changes,
});

export const licence = (
  changes: Partial<CompanyDocumentResponse> = {},
): CompanyDocumentResponse => ({
  id: paperId('0f001'),
  companyOrganisationId: TEST_ORGANISATION_ID,
  documentTypeId: LICENCE_TYPE,
  typeCode: 'O-TRADE',
  state: 'submitted',
  supersedesId: null,
  projectId: null,
  referenceNo: 'DED-1001',
  issuer: 'DED',
  issueDate: '2026-01-01',
  expiryDate: '2040-01-01',
  submittedAt: '2026-01-01T06:00:00.000Z',
  rowVersion: 2,
  ...changes,
});

export interface FakePapers {
  readonly people?: readonly PersonRecordResponse[];
  readonly papers?: readonly PersonDocumentResponse[];
  /** The person's papers once something was submitted. */
  readonly papersAfterSubmit?: readonly PersonDocumentResponse[];
  /** The person as read again once a change was tried: somebody else changed it meanwhile. */
  readonly personAfterChange?: PersonRecordResponse;
  /** The person as it stands at each read, for a change made elsewhere at any moment. */
  readonly personNow?: () => PersonRecordResponse;
  /** The trade licence expiry on the caller's own company record. */
  readonly licenceExpiry?: string | null;
  /** The held subcontractor has left the project. */
  readonly subcontractorHasLeft?: boolean;
  readonly company?: readonly CompanyDocumentResponse[];
  readonly expiry?: readonly ExpiryItem[];
  /** The files of a paper. */
  readonly scans?: readonly ScanResponse[];
  readonly check?: DocumentCheck | null;
  /** Refuses the call of this operation. */
  readonly refuses?: {
    readonly operationId: string;
    readonly status: number;
    readonly code: string;
  };
}

const page = <T>(data: readonly T[]) => ({ data, page: { limit: 50, nextCursor: null } });
const type = (
  id: string,
  code: string,
  nameEn: string,
  nameAr: string,
  subjectKind: string,
  expirySource = 'own',
) => ({
  expirySource,
  id,
  code,
  nameEn,
  nameAr,
  subjectKind,
  active: true,
  hasNumber: true,
  numberRequired: subjectKind === 'person',
  hasExpiry: true,
});

const LATER = '2030-01-01T00:00:00.000Z';

export const scan = (changes: Partial<ScanResponse> = {}): ScanResponse => ({
  id: paperId('0f100'),
  filename: 'visa.pdf',
  contentType: 'application/pdf',
  sizeBytes: 12,
  status: 'clean',
  refusalReason: null,
  createdAt: '2026-06-01T06:00:00.000Z',
  ...changes,
});

/** The server of the company's papers, at the client's edge. */
export function fakePapers(server: FakePapers = {}) {
  const people = server.people ?? [person()];
  const call = vi.fn((route: { operationId: string }, options: CallOptions = {}) => {
    const { operationId } = route;
    if (server.refuses?.operationId === operationId) {
      return Promise.reject(refusal(server.refuses.status, server.refuses.code, operationId));
    }
    const answer = (status: number, data: unknown) => Promise.resolve({ status, data });
    switch (operationId) {
      case 'listPersonRecords':
        return answer(200, page(people));
      case 'searchPersonRecords': {
        const { q } = options.body as { q: string };
        return answer(200, page(people.filter((p) => p.fullName.includes(q))));
      }
      case 'getPersonRecord':
        return answer(
          200,
          server.personNow?.() ??
            (sent('updatePersonRecord').length + sent('offboardPerson').length > 0
              ? server.personAfterChange
              : undefined) ??
            people.find((p) => p.id === options.params?.['personId']),
        );
      case 'offboardPerson':
        return answer(200, server.personAfterChange ?? people[0]);
      case 'updatePersonRecord':
        return answer(200, people[0]);
      case 'createPersonRecord':
        return answer(201, person());
      case 'listPersonDocuments':
        return answer(
          200,
          page(
            (
              (hasSubmitted() ? server.papersAfterSubmit : undefined) ??
              server.papers ?? [passport()]
            ).filter((p) => !isRemoved(p.id)),
          ),
        );
      case 'listCompanyDocuments':
        return answer(
          200,
          page(
            (server.company ?? [licence()]).filter(
              (p) => p.companyOrganisationId === options.query?.['companyOrganisationId'],
            ),
          ),
        );
      case 'getCompanyExpiryWatch':
        return answer(200, page(server.expiry ?? []));
      case 'listHeldCompanies':
        return answer(200, {
          data: [
            {
              organisationId: TEST_ORGANISATION_ID,
              name: 'Gulf Build',
              nameAr: null,
              own: true,
              current: true,
              licenceExpiry: server.licenceExpiry ?? null,
            },
            {
              organisationId: SUB_ID,
              name: 'Delta Steel',
              nameAr: 'دلتا للحديد',
              own: false,
              current: server.subcontractorHasLeft !== true,
              licenceExpiry: null,
            },
          ],
        });
      case 'listDocumentTypes':
        return answer(
          200,
          page([
            type(PASSPORT_TYPE, 'P-PASSPORT', 'Passport', 'جواز السفر', 'person'),
            type(
              LICENCE_TYPE,
              'O-TRADE',
              'Trade licence',
              'رخصة تجارية',
              'company',
              'organisation_licence',
            ),
            type(INSURANCE_TYPE, 'O-EL', 'Employer liability', 'مسؤولية صاحب العمل', 'company'),
            type(
              paperId('0d004'),
              'O-EXT',
              'Held elsewhere',
              'لدى جهة أخرى',
              'company',
              'external',
            ),
          ]),
        );
      case 'listStaffRoles':
        return answer(
          200,
          page([{ id: ENGINEER_ROLE, nameEn: 'Site engineer', nameAr: 'مهندس موقع' }]),
        );
      case 'createPersonDocument':
      case 'renewPersonDocument':
        return answer(201, passport({ state: 'draft', rowVersion: 1 }));
      case 'createCompanyDocument':
        return answer(201, licence({ state: 'draft', rowVersion: 1 }));
      case 'removePersonDocument':
      case 'removeCompanyDocument':
        return answer(200, { documentId: options.params?.['documentId'] });
      case 'submitPersonDocument':
      case 'submitCompanyDocument':
        return answer(200, passport());
      case 'listPersonDocumentScans':
      case 'listCompanyDocumentScans':
        return answer(200, { items: server.scans ?? [], check: server.check ?? null });
      case 'createPersonDocumentScan':
      case 'createCompanyDocumentScan':
        return answer(201, {
          scan: scan({ status: 'pending_upload' }),
          upload: { url: 'https://files.test/slot', method: 'PUT', headers: {}, expiresAt: LATER },
        });
      case 'completePersonDocumentScan':
      case 'completeCompanyDocumentScan':
        return answer(200, scan());
      case 'openPersonDocumentScan':
      case 'openCompanyDocumentScan':
        return answer(200, {
          filename: 'visa.pdf',
          download: { url: 'https://files.test/get', method: 'GET', headers: {}, expiresAt: LATER },
        });
      case 'removePersonDocumentScan':
      case 'removeCompanyDocumentScan':
        return answer(200, { scanId: options.params?.['scanId'] });
      default:
        return Promise.reject(new Error(`No fake for ${operationId}`));
    }
  });
  const client: ApiClient = {
    call: call as unknown as ApiClient['call'],
    file: (route) => Promise.reject(new Error(`No fake file for ${route.operationId}`)),
  };
  const sent = (operationId: string) =>
    call.mock.calls
      .filter(([route]) => route.operationId === operationId)
      .map(([, options]) => options);
  function isRemoved(documentId: string) {
    return sent('removePersonDocument').some(
      (options) => options?.params?.['documentId'] === documentId,
    );
  }
  /** A paper was submitted, by its own call or together with its creation. */
  function hasSubmitted() {
    return (
      sent('submitPersonDocument').length > 0 ||
      [...sent('createPersonDocument'), ...sent('renewPersonDocument')].some(
        (options) => (options?.body as { submit?: boolean }).submit === true,
      )
    );
  }
  return { client, sent };
}
