/**
 * Better Auth React client — used by client components for sign-in,
 * sign-up, sign-out, password reset, and OAuth flows.
 *
 * The client uses cookie-based sessions in the browser by default —
 * no token wiring needed. ``baseURL`` defaults to the same origin.
 */

import { createAuthClient } from 'better-auth/react';

// Same origin in the browser; explicit override only needed for
// cross-origin RSC calls, which we don't do.
export const authClient = createAuthClient();

export const { signIn, signUp, signOut, useSession, getSession } = authClient;
