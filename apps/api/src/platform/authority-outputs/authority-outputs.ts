/**
 * The authority outputs a handover waits for, for a module that counts them without owning the
 * register. The authority register provides the answer (its gate arrives with M12-2a). Until it
 * does, and while it is switched off, the answer is "nothing is verified", so that the meter asks
 * the employer to attest instead of reading complete.
 */
import { Module } from '@nestjs/common';
import type { TenantTransaction } from '../database/tenant-transaction.js';

export interface UnmetAuthorityOutput {
  readonly requirementId: string;
  readonly ref: string;
  readonly titleEn: string | null;
  readonly titleAr: string | null;
  readonly state: string;
  /** The company that obtains it, when one is assigned. */
  readonly obtainerOrgId: string | null;
}

export interface AuthorityOutputsReading {
  /** Every counted requirement cites a rule that a person verified. */
  readonly verified: boolean;
  readonly met: number;
  readonly total: number;
  readonly unmet: readonly UnmetAuthorityOutput[];
}

export interface AuthorityOutputsSource {
  read(tx: TenantTransaction, projectId: string): Promise<AuthorityOutputsReading>;
}

const NOTHING_VERIFIED: AuthorityOutputsReading = { verified: false, met: 0, total: 0, unmet: [] };

export class AuthorityOutputs implements AuthorityOutputsSource {
  private source: AuthorityOutputsSource | undefined;

  provide(source: AuthorityOutputsSource): void {
    if (this.source !== undefined) throw new Error('Authority outputs already have a source.');
    this.source = source;
  }

  read(tx: TenantTransaction, projectId: string): Promise<AuthorityOutputsReading> {
    if (this.source === undefined) return Promise.resolve(NOTHING_VERIFIED);
    return this.source.read(tx, projectId);
  }
}

/** One for the application: the register that provides and the modules that count. */
@Module({
  providers: [{ provide: AuthorityOutputs, useFactory: () => new AuthorityOutputs() }],
  exports: [AuthorityOutputs],
})
export class AuthorityOutputsModule {}
