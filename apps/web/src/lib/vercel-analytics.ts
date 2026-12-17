import type { BeforeSendEvent } from '@vercel/analytics';

// Reset and sign-in links carry tokens in the query or fragment, so every URL
// sent to Vercel Web Analytics loses both.
export const vercelBeforeSend = (event: BeforeSendEvent): BeforeSendEvent => ({
  ...event,
  url: event.url.split(/[?#]/)[0],
});
