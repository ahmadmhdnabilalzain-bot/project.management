import { sql } from 'drizzle-orm';
import { organisations } from '../../platform/database/schema/organisations.js';
import { companyDocuments } from './company-document.schema.js';

/**
 * The date a company document ends. A trade licence carries none of its own: the company register
 * owns it. A query using this joins `organisations` on the document's company.
 */
export const companyExpiryDate = sql<string | null>`case
  when ${companyDocuments.expirySource} = 'organisation_licence' then ${organisations.licenceExpiry}
  else ${companyDocuments.expiryDate} end`;
