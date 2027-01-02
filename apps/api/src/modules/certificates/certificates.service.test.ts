import { describe, expect, it } from 'vitest';
import { CertificateService } from './certificates.service.js';

// No role of today holds `ipc:view_amount` without `boq:view_price`, so no session can show this.
describe('the rights a certificate asks for', () => {
  it('shows no certificate to whoever may not read the prices of the bill', async () => {
    const asked: string[] = [];
    const service = new CertificateService({
      decisions: {
        may: () => true,
        require: (_tx, _caller, permission) => {
          asked.push(permission);
          return permission === 'boq:view_price'
            ? Promise.reject(new Error('refused'))
            : Promise.resolve();
        },
      },
      audit: { record: () => Promise.reject(new Error('not reached')) },
      clock: { now: () => new Date(0) },
    });

    await expect(service.get({} as never, {} as never, 'id')).rejects.toThrow('refused');
    expect(asked).toEqual(['ipc:view_amount', 'boq:view_price']);
  });
});
