import { getIpBucket, parseIpRanges, resolveClientIp } from '~/server/signIn/clientIp';

describe('resolveClientIp', () => {
  const trusted = parseIpRanges('10.0.0.0/8, fd00::/8');

  it('should use the connection address when there is no proxy', () => {
    expect(resolveClientIp('203.0.113.7', undefined, null).ip).toBe('203.0.113.7');
    expect(resolveClientIp('::ffff:192.168.1.5', '192.168.1.5', null).ip).toBe('192.168.1.5');
  });

  it('should ignore a forged header from someone who is not a trusted proxy', () => {
    expect(resolveClientIp('203.0.113.7', '1.2.3.4', trusted).ip).toBe('203.0.113.7');
    expect(resolveClientIp('203.0.113.7', '1.2.3.4', null).ip).toBe('203.0.113.7');
  });

  it('should use the address the trusted proxy saw, not what the caller claimed', () => {
    expect(resolveClientIp('10.0.0.2', '1.2.3.4, 203.0.113.7', trusted).ip).toBe('203.0.113.7');
    expect(resolveClientIp('10.0.0.2', '1.2.3.4, 203.0.113.7, 10.0.0.9', trusted).ip).toBe(
      '203.0.113.7',
    );
  });

  it('should trust no address when the header is unusable', () => {
    expect(resolveClientIp('10.0.0.2', undefined, trusted).ip).toBeNull();
    expect(resolveClientIp('10.0.0.2', '1.2.3.4, nonsense', trusted).ip).toBeNull();
  });

  it('should not treat everyone behind an unconfigured proxy as one person', () => {
    expect(resolveClientIp('172.18.0.3', '203.0.113.7', null)).toEqual({
      ip: null,
      unknownProxy: true,
    });
  });

  it('should reject a wrong setting', () => {
    expect(() => parseIpRanges('traefik')).toThrow('traefik');
    expect(() => parseIpRanges('10.0.0.0/99')).toThrow();
  });
});

describe('getIpBucket', () => {
  it('should group IPv6 addresses by /64 and keep IPv4 as it is', () => {
    expect(getIpBucket('203.0.113.7')).toBe('203.0.113.7');
    expect(getIpBucket('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2');
    expect(getIpBucket('2001:db8:1:2::ffff')).toBe('2001:db8:1:2');
    expect(getIpBucket('2001:0db8::1')).toBe('2001:db8:0:0');
    expect(getIpBucket('::1')).toBe('0:0:0:0');
  });
});
