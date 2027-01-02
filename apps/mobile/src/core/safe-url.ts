/** Plain HTTP is accepted only for a server on the machine itself, which is what tests run. */
const LOOPBACK = new Set(['127.0.0.1', 'localhost']);

export const isSafeUrl = (url: URL): boolean =>
  url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname));
