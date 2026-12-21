import { isIPv6 } from 'node:net';

/** Expands `::` to the full eight groups, so one address has one spelling. Null when malformed. */
function expandIpv6(address: string): string[] | null {
  const parts = address.split('::');
  if (parts.length > 2) {
    return null;
  }
  const first = parts[0] ? parts[0].split(':') : [];
  if (parts.length === 1) {
    return first.length === 8 ? first : null;
  }
  const last = parts[1] ? parts[1].split(':') : [];
  const missing = 8 - first.length - last.length;
  return missing < 1 ? null : [...first, ...Array.from({ length: missing }, () => '0'), ...last];
}

/** Groups an IPv6 address by its /64 so a client cannot dodge a limit by rotating the host part. */
export function addressBucket(rawAddress: string): string {
  const address = rawAddress.split('%')[0]?.toLowerCase() ?? rawAddress;
  if (!isIPv6(address) || address.includes('.')) {
    return address;
  }
  const groups = expandIpv6(address);
  if (groups === null) {
    return address;
  }
  return groups
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ''))
    .join(':');
}
