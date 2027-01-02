import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';
import type { Store } from '../core/ports';

/**
 * The phone's store: one SQLCipher database per installation, with a random key that never leaves
 * the keystore. Drawings, photos, lists and unsent work are all in it, so all are encrypted.
 */
const DATABASE_KEY = 'database-key';
const ONLY_THIS_DEVICE = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

let keyReady: Promise<string> | null = null;

/** Callers at the same moment share one key: two would leave a database nobody can open. */
function databaseKey(): Promise<string> {
  keyReady ??= loadOrCreateKey().catch((error: unknown) => {
    keyReady = null;
    throw error;
  });
  return keyReady;
}

async function loadOrCreateKey(): Promise<string> {
  const kept = await SecureStore.getItemAsync(DATABASE_KEY, ONLY_THIS_DEVICE);
  if (kept !== null) return kept;
  const bytes = await Crypto.getRandomBytesAsync(32);
  const key = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  await SecureStore.setItemAsync(DATABASE_KEY, key, ONLY_THIS_DEVICE);
  return key;
}

export async function openStore(name: string): Promise<Store> {
  const database = await SQLite.openDatabaseAsync(`${name}.db`);
  // The key is hex this app made: no quoting can be broken out of.
  await database.execAsync(`PRAGMA key = "x'${await databaseKey()}'"`);
  await database.execAsync(
    'CREATE TABLE IF NOT EXISTS entries (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)',
  );
  return {
    async read(key) {
      const row = await database.getFirstAsync<{ value: string }>(
        'SELECT value FROM entries WHERE key = ?',
        key,
      );
      return row?.value ?? null;
    },
    async write(key, value) {
      await database.runAsync(
        'INSERT INTO entries (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
        key,
        value,
      );
    },
    async remove(key) {
      await database.runAsync('DELETE FROM entries WHERE key = ?', key);
    },
    async keys(prefix) {
      // Prefixes are this app's own words, without LIKE wildcards.
      const rows = await database.getAllAsync<{ key: string }>(
        'SELECT key FROM entries WHERE key LIKE ? ORDER BY key',
        `${prefix}%`,
      );
      return rows.map((row) => row.key);
    },
    async clear() {
      await database.execAsync('DELETE FROM entries; VACUUM;');
    },
  };
}

export const secrets: Store = {
  read: (key) => SecureStore.getItemAsync(key, ONLY_THIS_DEVICE),
  write: (key, value) => SecureStore.setItemAsync(key, value, ONLY_THIS_DEVICE),
  remove: (key) => SecureStore.deleteItemAsync(key, ONLY_THIS_DEVICE),
  keys: () => Promise.resolve([]),
  clear: () => Promise.resolve(),
};
