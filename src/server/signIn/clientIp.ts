import { BlockList, isIP } from 'node:net';

const PRIVATE_RANGES =
  '127.0.0.0/8,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,169.254.0.0/16,::1/128,fc00::/7,fe80::/10';

const family = (ip: string) => (6 === isIP(ip) ? 'ipv6' : 'ipv4');

/** Reads a comma-separated list of IP addresses and CIDR ranges. Throws on anything else. */
export const parseIpRanges = (value: string): BlockList => {
  const list = new BlockList();
  value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .forEach((entry) => {
      const [ip = '', prefix] = entry.split('/');
      if (!isIP(ip) || (undefined !== prefix && !/^\d{1,3}$/.test(prefix))) {
        throw new Error(`Invalid IP address or range: ${entry}`);
      }
      if (undefined === prefix) {
        list.addAddress(ip, family(ip));
        return;
      }
      list.addSubnet(ip, Number(prefix), family(ip));
    });
  return list;
};

const privateRanges = parseIpRanges(PRIVATE_RANGES);

const normaliseIp = (value: string | undefined): string | null => {
  const ip = value?.trim().replace(/^::ffff:(?=\d+\.)/i, '') ?? '';
  return isIP(ip) ? ip : null;
};

const contains = (list: BlockList, ip: string) => list.check(ip, family(ip));

export interface ClientIp {
  /** Null if the address can't be trusted, such as behind a proxy that isn't configured. */
  ip: string | null;
  unknownProxy: boolean;
}

/**
 * Finds who is really calling. `X-Forwarded-For` can be forged, so it only counts when the
 * connection comes from a trusted proxy, and only up to the first address no trusted proxy added.
 */
export const resolveClientIp = (
  remoteAddress: string | undefined,
  forwardedFor: string | string[] | undefined,
  trusted: BlockList | null,
): ClientIp => {
  const remote = normaliseIp(remoteAddress);
  if (!remote) {
    return { ip: null, unknownProxy: false };
  }
  const forwarded = [forwardedFor ?? []]
    .flat()
    .flatMap((header) => header.split(','))
    .map(normaliseIp);

  if (!trusted) {
    // Everyone would share the proxy's address, so one attacker could slow down everybody
    const unknownProxy =
      contains(privateRanges, remote) && forwarded.some((ip) => null !== ip && ip !== remote);
    return { ip: unknownProxy ? null : remote, unknownProxy };
  }
  if (!contains(trusted, remote)) {
    return { ip: remote, unknownProxy: false };
  }
  const client = forwarded.findLast((ip) => null === ip || !contains(trusted, ip));
  return { ip: client ?? null, unknownProxy: false };
};

/** One home or phone usually has a whole /64 of IPv6 addresses, so those count as one. */
export const getIpBucket = (ip: string): string => {
  if (6 !== isIP(ip)) {
    return ip;
  }
  const [head = '', tail] = ip.split('%')[0]!.split('::');
  const start = head.split(':').filter(Boolean);
  const end = tail?.split(':').filter(Boolean) ?? [];
  const middle = undefined === tail ? 0 : Math.max(0, 8 - start.length - end.length);
  return [...start, ...Array.from({ length: middle }, () => '0'), ...end]
    .slice(0, 4)
    .map((group) => parseInt(group, 16).toString(16))
    .join(':');
};
