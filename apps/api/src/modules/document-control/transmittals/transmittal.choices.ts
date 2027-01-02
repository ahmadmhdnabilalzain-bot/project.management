/** What the send form offers, as far as the person's own send limits reach. */
import type { TransmittalChoices } from '@pm/contracts';
import type { Database } from '../../../platform/database/database.js';
import { addressableCompanies } from './addressees.js';
import { fileChoices } from './transmittal-items.js';
import type { TransmittalSeat } from './transmittal.sender.js';

export class TransmittalChoicesReader {
  constructor(private readonly database: Database) {}

  read(seat: TransmittalSeat, q: string | undefined): Promise<TransmittalChoices> {
    return this.database.withScope(seat.scope, async (tx) => {
      const addressees = await addressableCompanies(tx, seat.projectId, seat.orgId);
      const files = await fileChoices(tx, seat.projectId, q);
      return {
        addressees,
        files: files
          .filter(({ scope }) => seat.access.mayView([scope]) && seat.access.maySend([scope]))
          .map(({ choice }) => choice),
      };
    });
  }
}
