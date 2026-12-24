/**
 * Who owns an ORCID iD during ORCID sign-in.
 *
 * ``users.orcid_id`` is a claim: anyone can type any iD into their
 * profile (``PATCH /me/orcid``). The ORCID ``account`` row is the proof:
 * only a finished OAuth round trip writes one, and it alone decides which
 * user an ORCID sign-in opens.
 *
 * So never link or open a user row because its ``orcid_id`` matches, and
 * never refuse the sign-in because another row holds the iD or an email.
 * The first hands the owner someone else's account; the second lets
 * anyone lock the owner out.
 */

import { randomUUID } from 'node:crypto';

import { and, eq, notExists } from 'drizzle-orm';

import { isPlaceholderOrcidEmail } from './auth-orcid-public';
import { db } from './db';
import { account, users } from './db-schema';

const ORCID_PROVIDER_ID = 'orcid';

/**
 * Take a proven iD off every row that only claims it. This frees the
 * unique ``users.orcid_id`` for the new user Better Auth creates when the
 * owner has no account yet.
 *
 * Also replaces a linked owner's placeholder email with their public one.
 */
export async function settleOrcidOwnership(
  orcidId: string,
  publicEmail: string | null,
): Promise<void> {
  const isProof = and(
    eq(account.providerId, ORCID_PROVIDER_ID),
    eq(account.accountId, orcidId),
  );

  // One statement, so a parallel sign-in that has just linked the owner is
  // not mistaken for a claim. ``lastOrcidSyncAt`` describes the iD, so it
  // goes too, as in the API's ``set_user_orcid_id``.
  await db
    .update(users)
    .set({ orcidId: null, lastOrcidSyncAt: null })
    .where(
      and(
        eq(users.orcidId, orcidId),
        notExists(
          db
            .select({ id: account.id })
            .from(account)
            .where(and(isProof, eq(account.userId, users.id))),
        ),
      ),
    );

  if (!publicEmail) return;

  const [owner] = await db
    .select({ id: users.id, email: users.email })
    .from(account)
    .innerJoin(users, eq(users.id, account.userId))
    .where(isProof)
    .limit(1);
  if (owner && isPlaceholderOrcidEmail(owner.email)) {
    try {
      await db
        .update(users)
        .set({ email: publicEmail.toLowerCase() })
        .where(eq(users.id, owner.id));
    } catch (err) {
      // Most likely another user has this email. Sign-in must still work.
      console.warn(
        `[auth-orcid] failed to backfill placeholder email for user ${owner.id}`,
        err,
      );
    }
  }
}

/** Show a newly linked, so proven, iD on its owner's profile. */
export async function recordOrcidOwner(linked: {
  providerId: string;
  accountId: string;
  userId: string;
}): Promise<void> {
  if (linked.providerId !== ORCID_PROVIDER_ID) return;
  try {
    await db
      .update(users)
      .set({ orcidId: linked.accountId })
      .where(eq(users.id, linked.userId));
  } catch (err) {
    // Another row claimed the iD in the last moment. Sign-in must still work.
    console.warn(`[auth-orcid] failed to save the iD for user ${linked.userId}`, err);
  }
}

/**
 * The email for a new ORCID user: their real one if nobody has it, else a
 * non-deliverable ``.invalid`` placeholder (RFC 2606).
 *
 * Better Auth refuses the sign-in when the email belongs to another user,
 * so a taken email must never reach it. Anyone can sign up with the plain
 * placeholder too, hence the random one.
 */
export async function pickOrcidSignUpEmail(
  orcidId: string,
  realEmail: string | null,
): Promise<string> {
  for (const candidate of [realEmail, `${orcidId}@orcid.invalid`]) {
    if (!candidate) continue;
    const taken = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, candidate.toLowerCase()))
      .limit(1);
    if (taken.length === 0) return candidate;
  }
  return `${orcidId}+${randomUUID()}@orcid.invalid`;
}
