import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';
import { createStub } from '../../../test/support/create-stub.js';
import { AttachableRecordRegistry } from '../attachments/attachable-record-registry.js';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { NumberingService } from '../../platform/numbering/index.js';
import { QualityModule } from './quality.module.js';
import { PlatformQualityNumbering, QualityNumbering } from './quality.numbering.js';

const allocateNumber = vi.fn().mockResolvedValue({ value: 1, formatted: 'WIR-X1-0001' });

/** Stands in for the global `NumberingModule`, which the real app imports once. */
@Global()
@Module({
  providers: [{ provide: NumberingService, useValue: { allocateNumber } }],
  exports: [NumberingService],
})
class FakeNumberingModule {}

/** The real one needs object storage; quality only registers its record type there. */
@Module({
  providers: [AttachableRecordRegistry],
  exports: [AttachableRecordRegistry],
})
class FakeAttachmentsModule {}

describe('QualityModule', () => {
  it('provides_the_numbering_port_backed_by_the_platform_service', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [FakeNumberingModule, QualityModule],
    })
      // What the inspection providers need from the application; the numbering port stays real.
      .useMocker(() => ({ setContext: () => undefined }))
      .overrideModule(AttachmentsModule)
      .useModule(FakeAttachmentsModule)
      .compile();
    const port = moduleRef.get(QualityNumbering);
    expect(port).toBeInstanceOf(PlatformQualityNumbering);
    await port.allocate(
      createStub<TenantTransaction>({}),
      '11111111-1111-4111-8111-111111111111',
      'wir',
    );
    expect(allocateNumber).toHaveBeenCalledTimes(1);
  });
});
