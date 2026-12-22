import type { ChannelFields, ColumnsHmac } from '@pm/signature-core';

/**
 * How the stored columns of a signature become the bytes its envelope covers. Signing and
 * verifying both read this, so the two cannot drift apart.
 */

export interface SealedColumns {
  readonly ipTruncated: string;
  readonly ipEncrypted: Uint8Array;
  readonly geoEncrypted: Uint8Array | null;
  readonly signerSnapshotEncrypted: Uint8Array;
  readonly installIdHmac: string;
  readonly deviceTime: Date;
}

export interface SealedChannel {
  readonly channel: string;
  readonly appVersion: string;
  readonly clientPlatformClass: string;
  readonly browserFamily: string;
  readonly osFamily: string;
  readonly sidHash: string;
}

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

/** One entry per name in the envelope's `columnsHmac`. */
export function storedColumnBytes(
  row: SealedColumns,
): Record<keyof ColumnsHmac, Uint8Array | null> {
  return {
    ipEnc: row.ipEncrypted,
    ipTrunc: utf8(row.ipTruncated),
    geoEnc: row.geoEncrypted,
    signerSnapshotEnc: row.signerSnapshotEncrypted,
    installIdHmac: utf8(row.installIdHmac),
    deviceTime: utf8(row.deviceTime.toISOString()),
  };
}

/** The fields under the envelope's `channelSha256`; `hashChannelFields` validates them. */
export function channelFieldsOf(row: SealedChannel): ChannelFields {
  return {
    channel: row.channel as ChannelFields['channel'],
    appVersion: row.appVersion,
    clientPlatformClass: row.clientPlatformClass,
    userAgentClass: { browserFamily: row.browserFamily, osFamily: row.osFamily },
    sidHash: row.sidHash,
  };
}
