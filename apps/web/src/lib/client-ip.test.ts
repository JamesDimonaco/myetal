import { afterEach, describe, expect, it, vi } from 'vitest';

import { clientIpHeaders } from './client-ip';

afterEach(() => vi.unstubAllEnvs());

describe('clientIpHeaders', () => {
  it('signs the address the way the API checks it', () => {
    vi.stubEnv('BETTER_AUTH_SECRET', 'a-shared-secret-that-is-32-chars-long');

    // Also asserted in apps/api/tests/core/test_rate_limit.py.
    expect(clientIpHeaders('203.0.113.7')).toEqual({
      'X-Client-IP': '203.0.113.7',
      'X-Client-IP-Signature':
        '4f3246a8f6056f80cc24dd3a42b950fe30d45df8be4cd77e3b1b7b3527c863af',
    });
  });

  it('sends nothing without an address or a secret', () => {
    vi.stubEnv('BETTER_AUTH_SECRET', 'a-shared-secret-that-is-32-chars-long');
    expect(clientIpHeaders(null)).toEqual({});
    vi.stubEnv('BETTER_AUTH_SECRET', '');
    expect(clientIpHeaders('203.0.113.7')).toEqual({});
  });
});
