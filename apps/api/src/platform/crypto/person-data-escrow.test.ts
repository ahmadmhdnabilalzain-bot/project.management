import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  InMemoryPersonDataKeyStore,
  transactionForTenant,
} from '../../../test/support/person-data-key-fakes.js';
import { CRYPTO_ERROR_REASONS } from './crypto.errors.js';
import { DevelopmentKeyPort } from './development-key-port.js';
import { EscrowPrivateKey, EscrowSealer, generateEscrowKeys } from './escrow.js';
import { PersonKeyUpkeep } from './person-key-upkeep.js';

const PERSON = '11111111-1111-4111-8111-111111111111';
const tx = transactionForTenant('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
const logger = { info: vi.fn(), debug: vi.fn() };
const lost = new DevelopmentKeyPort(new Uint8Array(32).fill(1));
const replacement = new DevelopmentKeyPort(new Uint8Array(32).fill(2));

let escrow: EscrowSealer;
let privateKey: EscrowPrivateKey;
beforeAll(() => {
  const generated = generateEscrowKeys();
  escrow = EscrowSealer.parse(generated.sealerFile);
  privateKey = EscrowPrivateKey.fromSecret(generated.secret);
});

const keysOn = (port: DevelopmentKeyPort, store: InMemoryPersonDataKeyStore, withEscrow = true) =>
  new PersonKeyUpkeep(port, store, logger, { escrow: withEscrow ? escrow : null });

/** Flips one bit of the stored copy of a key, leaving the escrow key id as it was. */
function damage(store: InMemoryPersonDataKeyStore, keyId: string): void {
  store.rows = store.rows.map((row) => {
    if (row.keyId !== keyId || row.escrow === null) return row;
    const bytes = new Uint8Array(row.escrow.bytes);
    bytes[0] = (bytes[0] ?? 0) ^ 1;
    return { ...row, escrow: { ...row.escrow, bytes } };
  });
}

describe('escrow copies of person data keys', () => {
  it('writes a copy with every new key, also the next version', async () => {
    const store = new InMemoryPersonDataKeyStore();
    const keys = keysOn(lost, store);
    await keys.forSubject(tx, PERSON);
    await keys.rotate(tx, PERSON);
    expect(store.rows.map((row) => row.escrow?.escrowKeyId)).toEqual([escrow.id, escrow.id]);
  });

  it('destroys the copy with the key', async () => {
    const store = new InMemoryPersonDataKeyStore();
    const keys = keysOn(lost, store);
    await keys.forSubject(tx, PERSON);
    await keys.destroy(tx, PERSON);
    expect(store.rows.map((row) => row.escrow)).toEqual([null]);
  });

  it('brings every key version back under a new store after the old one is lost', async () => {
    const store = new InMemoryPersonDataKeyStore();
    const before = await keysOn(lost, store).forSubject(tx, PERSON);
    await keysOn(lost, store).rotate(tx, PERSON);

    const after = keysOn(replacement, store);
    await expect(after.byKeyId(tx, before.keyId, PERSON)).rejects.toMatchObject({
      reason: CRYPTO_ERROR_REASONS.unknownWrappingKey,
    });
    await expect(after.recover(tx, PERSON, privateKey)).resolves.toEqual({
      recovered: 2,
      alreadyOpen: 0,
      lost: 0,
      left: [],
    });
    await expect(after.byKeyId(tx, before.keyId, PERSON)).resolves.toEqual(before);
  });

  it('leaves and names a key with no copy or a damaged one, and recovers the rest', async () => {
    const store = new InMemoryPersonDataKeyStore();
    const none = await keysOn(lost, store, false).forSubject(tx, PERSON);
    const damaged = await keysOn(lost, store).rotate(tx, PERSON);
    const sound = await keysOn(lost, store).rotate(tx, PERSON);
    damage(store, damaged.keyId);

    await expect(keysOn(replacement, store).recover(tx, PERSON, privateKey)).resolves.toEqual({
      recovered: 1,
      alreadyOpen: 0,
      lost: 0,
      left: [none.keyId, damaged.keyId],
    });
    await expect(
      keysOn(replacement, store).byKeyId(tx, sound.keyId, PERSON),
    ).resolves.toBeDefined();
  });

  it('does not take a store failure for a damaged copy', async () => {
    const store = new InMemoryPersonDataKeyStore();
    await keysOn(lost, store).forSubject(tx, PERSON);
    const port = new DevelopmentKeyPort(new Uint8Array(32).fill(3));
    vi.spyOn(port, 'wrapDataKey').mockRejectedValue(new Error('store is down'));
    await expect(keysOn(port, store).recover(tx, PERSON, privateKey)).rejects.toThrow(
      'store is down',
    );
  });

  it('backfills keys made before there was an escrow key, once', async () => {
    const store = new InMemoryPersonDataKeyStore();
    await keysOn(lost, store, false).forSubject(tx, PERSON);
    const keys = keysOn(lost, store);
    await expect(keys.subjects(tx, null, 10)).resolves.toEqual([PERSON]);
    await expect(keys.addEscrowCopies(tx, PERSON)).resolves.toBe(1);
    await expect(keys.addEscrowCopies(tx, PERSON)).resolves.toBe(0);
  });

  it('replaces a damaged copy that still names the current escrow key', async () => {
    const store = new InMemoryPersonDataKeyStore();
    const keys = keysOn(lost, store);
    const key = await keys.forSubject(tx, PERSON);
    damage(store, key.keyId);
    await expect(keys.addEscrowCopies(tx, PERSON)).resolves.toBe(1);
    await expect(keysOn(replacement, store).recover(tx, PERSON, privateKey)).resolves.toEqual({
      recovered: 1,
      alreadyOpen: 0,
      lost: 0,
      left: [],
    });
  });

  it('says so when there is no escrow key to backfill with', async () => {
    const keys = keysOn(lost, new InMemoryPersonDataKeyStore(), false);
    await expect(keys.addEscrowCopies(tx, PERSON)).rejects.toMatchObject({
      reason: CRYPTO_ERROR_REASONS.providerNotConfigured,
    });
  });
});
