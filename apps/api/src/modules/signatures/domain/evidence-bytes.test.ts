import { describe, expect, it } from 'vitest';
import { channelFieldsOf, storedColumnBytes } from './evidence-bytes.js';

/** Written out, so that a change to what the envelope covers cannot pass unnoticed. */
describe('the bytes of stored columns', () => {
  it('are the stored bytes, text as UTF-8 and time as an instant with milliseconds', () => {
    expect(
      storedColumnBytes({
        ipTruncated: '10.0.0.0/8',
        ipEncrypted: Uint8Array.from([1, 2]),
        geoEncrypted: null,
        signerSnapshotEncrypted: Uint8Array.from([3]),
        installIdHmac: 'ab',
        deviceTime: new Date('2026-01-02T03:04:05.000Z'),
      }),
    ).toEqual({
      ipEnc: Uint8Array.from([1, 2]),
      ipTrunc: Uint8Array.from([49, 48, 46, 48, 46, 48, 46, 48, 47, 56]),
      geoEnc: null,
      signerSnapshotEnc: Uint8Array.from([3]),
      installIdHmac: Uint8Array.from([97, 98]),
      deviceTime: Uint8Array.from(Buffer.from('2026-01-02T03:04:05.000Z', 'ascii')),
    });
  });

  it('gives the channel fields their sealed names', () => {
    expect(
      channelFieldsOf({
        channel: 'web_bff',
        appVersion: '1.2.3',
        clientPlatformClass: 'desktop',
        browserFamily: 'chromium',
        osFamily: 'linux',
        sidHash: 'c'.repeat(64),
      }),
    ).toEqual({
      channel: 'web_bff',
      appVersion: '1.2.3',
      clientPlatformClass: 'desktop',
      userAgentClass: { browserFamily: 'chromium', osFamily: 'linux' },
      sidHash: 'c'.repeat(64),
    });
  });
});
