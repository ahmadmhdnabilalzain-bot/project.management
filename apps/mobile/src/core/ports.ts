/**
 * What the core needs from the phone. The native build keeps these in the encrypted database and
 * the keystore; tests and the web walk keep them in memory or the browser.
 */
export interface Store {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
  /** Every key that starts with the prefix. */
  keys(prefix: string): Promise<string[]>;
  clear(): Promise<void>;
}

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export type Clock = () => number;

export const DAY_MS = 86_400_000;

export async function readJson<T>(
  store: Store,
  key: string,
  parse: (value: unknown) => T | null,
): Promise<T | null> {
  const text = await store.read(key);
  return text === null ? null : parseJson(text, parse);
}

/** Null when the text is not JSON, or not what `parse` accepts. */
export function parseJson<T>(text: string, parse: (value: unknown) => T | null): T | null {
  try {
    return parse(JSON.parse(text));
  } catch {
    return null;
  }
}
