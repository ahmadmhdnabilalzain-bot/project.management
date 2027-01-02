import { describe, expect, it, vi } from 'vitest';
import { createStub } from '../../../test/support/create-stub.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { SERIES_PATTERN } from '../../platform/numbering/index.js';
import { FakeQualityNumbering } from './quality.numbering.fake.js';
import { PlatformQualityNumbering, QUALITY_SERIES } from './quality.numbering.js';

const tx = createStub<TenantTransaction>({});
const PROJECT = '11111111-1111-4111-8111-111111111111';

describe('quality numbering', () => {
  it('uses_the_series_of_spec_04_and_each_one_is_valid', () => {
    expect(QUALITY_SERIES).toEqual({
      wir: 'WIR',
      mir: 'MIR',
      ncr: 'NCR',
      capa: 'CAPA',
      itp: 'ITP',
      snag: 'SNAG',
    });
    for (const series of Object.values(QUALITY_SERIES)) expect(series).toMatch(SERIES_PATTERN);
  });

  it('forwards_to_the_platform_service_with_the_series_of_the_type', async () => {
    const allocateNumber = vi.fn().mockResolvedValue({ value: 7, formatted: 'NCR-DXB1-0007' });
    const port = new PlatformQualityNumbering({ allocateNumber });
    await expect(port.allocate(tx, PROJECT, 'ncr')).resolves.toEqual({
      value: 7,
      formatted: 'NCR-DXB1-0007',
    });
    expect(allocateNumber).toHaveBeenCalledWith(tx, { projectId: PROJECT, series: 'NCR' });
  });

  it('counts_per_series_in_the_fake', async () => {
    const fake = new FakeQualityNumbering('DXB1');
    expect((await fake.allocate(tx, PROJECT, 'wir')).formatted).toBe('WIR-DXB1-0001');
    expect((await fake.allocate(tx, PROJECT, 'wir')).formatted).toBe('WIR-DXB1-0002');
    expect((await fake.allocate(tx, PROJECT, 'mir')).formatted).toBe('MIR-DXB1-0001');
  });
});
