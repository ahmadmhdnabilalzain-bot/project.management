/**
 * The port of R-36 (design P-5): whoever books a machine, names it in a lift plan or on a permit,
 * or accepts its hours asks here. Nobody implements the rule again.
 */
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { eligibilityOf, type Eligibility } from './domain/certification.js';
import { plantNotFound } from './plant.errors.js';
import * as repository from './plant.repository.js';

export type EligibilityPurpose = 'assign' | 'book' | 'lift_plan' | 'permit' | 'timesheet_work';

export interface EligibilityLogger {
  debug(fields: object, message: string): void;
}

export class PlantEligibility {
  constructor(private readonly logger: EligibilityLogger) {}

  /**
   * `date` is the civil date in the UAE on which the machine would be used. `404` for a machine
   * the transaction cannot see. The caller has already decided who may ask.
   */
  async check(
    tx: TenantTransaction,
    assetId: string,
    date: string,
    purpose: EligibilityPurpose,
  ): Promise<Eligibility> {
    const asset = await repository.findAsset(tx, assetId);
    if (asset === undefined) throw plantNotFound();
    const certificates = await repository.certificatesOf(tx, [asset.id]);
    const answer = eligibilityOf(asset, certificates, date);
    this.logger.debug({ assetId, date, purpose, ok: answer.ok, reason: answer.reason }, 'R-36');
    return answer;
  }
}
