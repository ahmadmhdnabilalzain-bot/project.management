import { defineRoute, PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '@pm/contracts';
import { accountListSchema, accountSchema, booksSchema } from './books.contract.js';

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const tags = ['company-accounts'];
const BOOKS = '/v1/organisations/{organisationId}/books';
const ACCOUNTS = `${BOOKS}/accounts`;

export const booksRoutes = {
  get: defineRoute({
    operationId: 'getCompanyBooks',
    method: 'get',
    path: BOOKS,
    summary: "The company's books, once they are open",
    tags,
    responses: { 200: { description: 'The books.', schema: booksSchema } },
  }),
  open: defineRoute({
    operationId: 'openCompanyBooks',
    method: 'post',
    path: BOOKS,
    summary: 'Open the books with the construction chart (Idempotency-Key required)',
    tags,
    responses: {
      201: { description: 'Opened.', schema: booksSchema },
      409: problem('CONFLICT: the books are already open.'),
    },
  }),
  listAccounts: defineRoute({
    operationId: 'listLedgerAccounts',
    method: 'get',
    path: ACCOUNTS,
    summary: 'The chart of accounts, by code (keyset pagination)',
    tags,
    responses: { 200: { description: 'A page.', schema: accountListSchema } },
  }),
  createAccount: defineRoute({
    operationId: 'createLedgerAccount',
    method: 'post',
    path: ACCOUNTS,
    summary: 'Add an account to the chart (Idempotency-Key required)',
    tags,
    responses: {
      201: { description: 'Created.', schema: accountSchema },
      409: problem('CONFLICT: the code is taken.'),
    },
  }),
  patchAccount: defineRoute({
    operationId: 'updateLedgerAccount',
    method: 'patch',
    path: `${ACCOUNTS}/{accountId}`,
    summary: 'Rename or close an account (If-Match)',
    tags,
    responses: {
      200: { description: 'Updated.', schema: accountSchema },
      409: problem('STALE_VERSION.'),
      428: problem('PRECONDITION_REQUIRED.'),
    },
  }),
};

export const COMPANY_BOOKS_ROUTES = Object.values(booksRoutes);
