import { createHmac } from 'node:crypto';

/**
 * Tells the API which visitor a proxied call is for, so its per-IP limits
 * don't count every web visitor as one. Signed, because anyone can call the
 * API directly. The API side is ``core/rate_limit.py``.
 */
export function clientIpHeaders(ip: string | null): Record<string, string> {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!ip || !secret) return {};
  return {
    'X-Client-IP': ip,
    'X-Client-IP-Signature': createHmac('sha256', secret).update(`client-ip:${ip}`).digest('hex'),
  };
}
