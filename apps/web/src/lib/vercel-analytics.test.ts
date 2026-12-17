import { describe, expect, it } from 'vitest';

import { vercelBeforeSend } from '@/lib/vercel-analytics';

// Harm prevented: /reset-password?token= and /auth/mobile-bounce carry
// credentials in the URL; Vercel Web Analytics would store them with every page view.
describe('vercelBeforeSend', () => {
  it('drops the query string and fragment from every URL', () => {
    const urls = [
      'https://myetal.app/reset-password?token=secret',
      'https://myetal.app/auth/mobile-bounce#token=secret',
    ].map((url) => vercelBeforeSend({ type: 'pageview', url }).url);
    expect(urls).toEqual([
      'https://myetal.app/reset-password',
      'https://myetal.app/auth/mobile-bounce',
    ]);
  });
});
