'use client';

import { Analytics } from '@vercel/analytics/next';

import { vercelBeforeSend } from '@/lib/vercel-analytics';

// beforeSend is a function, so it can't cross from the server layout.
export function HostAnalytics() {
  return <Analytics beforeSend={vercelBeforeSend} />;
}
