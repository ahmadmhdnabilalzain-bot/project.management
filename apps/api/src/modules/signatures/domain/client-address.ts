import { isIPv4, isIPv6 } from 'node:net';

/**
 * The part of a client address kept readable on a signature (design 4.3): the /24 of IPv4, the
 * /48 of IPv6. The full address is stored only sealed under the signer's key.
 */
export function truncateAddress(address: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  const value = mapped ?? address;
  if (isIPv4(value)) return `${value.split('.').slice(0, 3).join('.')}.0/24`;
  if (isIPv6(value)) return `${firstGroups(value, 3).join(':')}::/48`;
  throw new Error('The client address is not an IP address.');
}

/** The first groups of an IPv6 address, with `::` written out. */
function firstGroups(address: string, count: number): string[] {
  const [head = '', tail] = address.split('::');
  const before = head === '' ? [] : head.split(':');
  const after = tail === undefined || tail === '' ? [] : tail.split(':');
  const zeros = Array.from({ length: 8 - before.length - after.length }, () => '0');
  return [...before, ...zeros, ...after].slice(0, count).map((group) => group.toLowerCase());
}
