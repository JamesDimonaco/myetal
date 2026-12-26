/**
 * Better Auth ↔ Postgres integration test.
 *
 * The single test that would have saved 6+ hours of debug time on
 * staging cutover day: spin up a real Postgres, apply the Alembic
 * migration chain, wire Better Auth to it via the drizzle adapter, and
 * exercise the actual write paths that broke today. Every BA-config-
 * drift bug (UUID generator format, schema map key, additionalFields
 * keys, fields: mappings, `id`/`expires_at` shape on verification
 * rows) fails loudly here instead of silently in a Vercel function log
 * six redeploys later.
 *
 * Scope:
 *   • Email sign-up → users row exists with right shape (orcidId NULL,
 *     isAdmin false, emailVerified false, name + email present).
 *   • Email sign-in → session row exists; auth.api.getToken mints a
 *     valid Ed25519 JWT.
 *   • Verification record creation — the row whose ``id`` UUID format
 *     and ``expires_at`` shape bit us at cutover.
 *   • OAuth account write path via BA's internal
 *     ``handleOAuthUserInfo`` — assert ``users`` row + ``account`` row
 *     both exist with right fields.
 *   • ORCID ``mapProfileToUser`` shaping — name/email fallbacks.
 *   • ORCID sign-in end to end — which account it opens.
 *
 * Where this runs:
 *   ✓ Local dev (assumes Docker daemon + ``uv`` on PATH).
 *   ✓ CI (GitHub Actions ``api-tests`` workflow has both).
 *   ✗ Vercel preview deploys / Vercel build. Testcontainers does NOT
 *     run inside Vercel's serverless build environment — no Docker
 *     daemon there. The test is intentionally gated to local + CI;
 *     Vercel's ``next build`` ignores ``__tests__/`` by default
 *     (``vitest.config.ts`` does the include, not ``tsconfig.json``).
 *
 * Cost:
 *   • Cold: ~10–20 s (Postgres pull + Alembic upgrade).
 *   • Warm: ~5–8 s.
 */

import { spawnSync } from 'node:child_process';

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import nextConfig from '../next.config';
import { startMigratedPostgres, type MigratedPostgres } from './postgres-fixture';

/* ------------------------------------------------------------------- *
 * Container + auth module lifecycle.
 *
 * ``auth.ts`` and ``db.ts`` read ``process.env.DATABASE_URL`` at
 * module-import time, so we must set the env var BEFORE the dynamic
 * import. ``beforeAll`` starts the container, sets the env, and
 * dynamically imports the modules; ``afterAll`` tears the container
 * down.
 * ------------------------------------------------------------------- */

const sentMail = vi.hoisted(() => {
  process.env.RESEND_API_KEY = 'test';
  return [] as { subject: string; html: string }[];
});
vi.mock('resend', () => ({
  Resend: class {
    emails = {
      send: async (mail: { subject: string; html: string }) => {
        sentMail.push(mail);
      },
    };
  },
}));

let pg: MigratedPostgres;
type AuthModule = typeof import('@/lib/auth');
type DbModule = typeof import('@/lib/db');
type SchemaModule = typeof import('@/lib/db-schema');

let authModule: AuthModule;
let dbModule: DbModule;
let schemaModule: SchemaModule;

beforeAll(async () => {
  pg = await startMigratedPostgres();
  process.env.DATABASE_URL = pg.url;
  process.env.ORCID_CLIENT_ID = 'orcid-client';
  // An ORCID outage must not reach email, Google or GitHub sign-in, so
  // starting Better Auth must not call anyone.
  const startupFetch = vi.fn();
  vi.stubGlobal('fetch', startupFetch);
  // Dynamic imports AFTER the env is set so the drizzle Pool wired up
  // inside ``db.ts`` points at the test container, not the dev compose
  // Postgres.
  authModule = await import('@/lib/auth');
  dbModule = await import('@/lib/db');
  schemaModule = await import('@/lib/db-schema');
  await authModule.auth.$context;
  vi.unstubAllGlobals();
  expect(startupFetch).not.toHaveBeenCalled();
}, 180_000);

afterAll(async () => {
  // Close pool first so the container teardown doesn't deadlock on
  // active connections.
  await dbModule?.pool?.end().catch(() => undefined);
  await pg?.container?.stop().catch(() => undefined);
}, 30_000);

beforeEach(async () => {
  // Each test starts from a fresh row state. Truncate the tables we
  // touch (CASCADE clears session/account/verification rows that FK
  // to users). jwks survives so the JWT plugin doesn't have to
  // regenerate signing keys for every sign-up.
  await dbModule.pool.query(
    'TRUNCATE TABLE users, session, account, verification RESTART IDENTITY CASCADE',
  );
});

/* ------------------------------------------------------------------- *
 * Pre-flight: Docker reachable?
 *
 * If Docker isn't running locally, vitest would fail with a cryptic
 * "ECONNREFUSED 127.0.0.1:2375"-style message buried in
 * testcontainers' internals. Emit a clear skip up front so
 * ``pnpm vitest run`` Just Works on a laptop where Docker isn't on.
 * ------------------------------------------------------------------- */
const DOCKER_REACHABLE = (() => {
  const probe = spawnSync('docker', ['info'], {
    encoding: 'utf-8',
    timeout: 5_000,
  });
  return probe.status === 0;
})();

const runOrSkip = DOCKER_REACHABLE ? describe : describe.skip;

/* ------------------------------------------------------------------- *
 * The tests.
 * ------------------------------------------------------------------- */

runOrSkip('Better Auth ↔ Postgres integration', () => {
  // -------------------------------------------------------------------
  // 1. Email sign-up → users row written with the right shape.
  // -------------------------------------------------------------------
  it('sign-up writes a users row with all BA + additionalFields columns', async () => {
    const { auth } = authModule;
    const { users } = schemaModule;
    const { db } = dbModule;
    const { eq } = await import('drizzle-orm');

    const email = `signup-${Date.now()}@example.com`;
    const result = await auth.api.signUpEmail({
      body: {
        email,
        password: 'correct-horse-battery-staple',
        name: 'Sign Up Tester',
      },
    });

    expect(result.user.email).toBe(email);
    expect(result.user.name).toBe('Sign Up Tester');
    expect(result.user.emailVerified).toBe(false);
    // BA-generated id is a UUID per our advanced.database.generateId
    // override — caught the BA→native-string default that conflicts
    // with our ``uuid`` columns.
    expect(result.user.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );

    const rows = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    expect(rows).toHaveLength(1);
    const row = rows[0]!;

    // Required BA columns.
    expect(row.id).toBe(result.user.id);
    expect(row.email).toBe(email);
    expect(row.name).toBe('Sign Up Tester');
    expect(row.emailVerified).toBe(false);

    // additionalFields — server-default semantics, not user input.
    expect(row.isAdmin).toBe(false);
    expect(row.orcidId).toBeNull();
    expect(row.avatarUrl).toBeNull();
    expect(row.lastOrcidSyncAt).toBeNull();

    // Timestamps populated by the DB defaults.
    expect(row.createdAt).toBeInstanceOf(Date);
    expect(row.updatedAt).toBeInstanceOf(Date);
  });

  // -------------------------------------------------------------------
  // 2. Email sign-in → session row exists; getToken mints a JWT.
  // -------------------------------------------------------------------
  it('sign-in writes a session row and getToken mints a valid Ed25519 JWT', async () => {
    const { auth } = authModule;
    const { session } = schemaModule;
    const { db } = dbModule;
    const { eq } = await import('drizzle-orm');

    const email = `signin-${Date.now()}@example.com`;
    const password = 'correct-horse-battery-staple';

    await auth.api.signUpEmail({
      body: { email, password, name: 'Sign In Tester' },
    });

    // returnHeaders gives us the set-cookie that the getToken endpoint
    // needs to authenticate the session.
    const signInResp = await auth.api.signInEmail({
      body: { email, password },
      returnHeaders: true,
    });
    // BA returns the headers Headers object on the outer envelope.
    const setCookie =
      'headers' in signInResp ? signInResp.headers?.get('set-cookie') : null;
    expect(setCookie, 'sign-in must emit a session cookie').toBeTruthy();
    expect(setCookie).toMatch(/myetal_session=/);

    const signInBody = 'response' in signInResp ? signInResp.response : signInResp;
    const sessionToken = (signInBody as { token?: string }).token;
    expect(sessionToken).toBeTruthy();

    const sessionRows = await db
      .select()
      .from(session)
      .where(eq(session.token, sessionToken!))
      .limit(1);
    expect(sessionRows).toHaveLength(1);
    expect(sessionRows[0]!.expiresAt).toBeInstanceOf(Date);
    expect(sessionRows[0]!.expiresAt.getTime()).toBeGreaterThan(Date.now());

    // ---- JWT mint via auth.api.getToken ----
    // Reconstruct the cookie header the way a real browser would for
    // the next request.
    const cookieHeader = (setCookie as string)
      .split(/,\s*(?=[a-zA-Z0-9_-]+=)/)
      .map((c) => c.split(';')[0]?.trim())
      .filter(Boolean)
      .join('; ');
    const headers = new Headers({ cookie: cookieHeader });
    const jwtResult = await auth.api.getToken({ headers });
    const jwt =
      typeof jwtResult === 'string'
        ? jwtResult
        : (jwtResult as { token?: string }).token;
    expect(jwt, 'getToken must return a JWT string').toBeTruthy();

    // Valid Ed25519 JWT shape: 3 segments, header alg=EdDSA, payload
    // has sub/email/is_admin matching the sign-in.
    const [headerB64, payloadB64, sigB64] = (jwt as string).split('.');
    expect(headerB64).toBeTruthy();
    expect(payloadB64).toBeTruthy();
    expect(sigB64).toBeTruthy();

    const headerJson = JSON.parse(
      Buffer.from(headerB64!.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
        .toString('utf-8'),
    );
    const payloadJson = JSON.parse(
      Buffer.from(payloadB64!.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
        .toString('utf-8'),
    );

    expect(headerJson.alg).toBe('EdDSA');
    // Our definePayload claim names — caught the case-convention drift
    // (is_admin in the JWT wire format, isAdmin in the JS access).
    expect(payloadJson.sub).toBeTruthy();
    expect(payloadJson.email).toBe(email);
    expect(payloadJson.is_admin).toBe(false);
  });

  // -------------------------------------------------------------------
  // 3. Verification row creation — the id/expires_at bug we hit.
  //
  // BA's emailVerification flow signs the verify-email token into a
  // JWT in the URL (no DB write), so the right trigger to exercise the
  // ``verification`` table is the password-reset flow: it writes a row
  // with identifier ``reset-password:<token>`` whose ``expires_at`` is
  // notNull and whose ``id`` must be a real UUID for the column type.
  // The Phase 5 cutover bugs all bit on this exact write path.
  // -------------------------------------------------------------------
  it('password-reset writes a verification row with a UUID id and notNull expires_at', async () => {
    const { auth } = authModule;
    const { verification } = schemaModule;
    const { db } = dbModule;
    const { like } = await import('drizzle-orm');

    const email = `reset-${Date.now()}@example.com`;
    await auth.api.signUpEmail({
      body: { email, password: 'correct-horse-battery-staple', name: 'Reset Tester' },
    });

    // Trigger the reset-password flow. BA's response is deliberately
    // opaque (``"If this email exists in our system, check..."``) to
    // avoid leaking which emails are registered — but server-side the
    // row IS written.
    await auth.api.requestPasswordReset({
      body: { email, redirectTo: 'http://localhost:3000/reset-password' },
    });

    const rows = await db
      .select()
      .from(verification)
      .where(like(verification.identifier, 'reset-password:%'))
      .limit(1);
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(row.expiresAt).toBeInstanceOf(Date);
    expect(row.expiresAt.getTime()).toBeGreaterThan(Date.now());
    // The reset-password verification row stores the user id (not the
    // token itself) in ``value`` — see BA's password.mjs.
    expect(row.value).toBeTruthy();
  });

  // The name is typed at sign-up and the address need not be theirs, so an
  // email must not carry it: our domain would deliver a stranger's message.
  it('auth emails never repeat the name someone signed up with', async () => {
    const { auth } = authModule;
    const email = `mail-${Date.now()}@example.com`;
    sentMail.length = 0;
    await auth.api.signUpEmail({
      body: { email, password: 'correct-horse-battery-staple', name: '<b>Win</b> a prize' },
    });
    await auth.api.requestPasswordReset({ body: { email, redirectTo: '/reset-password' } });

    expect(sentMail.map((m) => m.subject)).toEqual([
      'Verify your MyEtAl email',
      'Reset your MyEtAl password',
    ]);
    for (const mail of sentMail) {
      expect(mail.html).toContain('/api/auth/');
      expect(mail.html).not.toMatch(/Win|prize/);
    }
  });

  /** What the admin's soft delete does to the rows Better Auth reads. */
  async function removeUser(userId: string) {
    await dbModule.pool.query('UPDATE users SET deleted_at = now() WHERE id = $1', [userId]);
    await dbModule.pool.query('DELETE FROM session WHERE user_id = $1', [userId]);
  }

  it('a removed user cannot sign back in', async () => {
    const { auth } = authModule;
    const body = { email: 'removed@example.com', password: 'correct-horse-battery-staple' };
    const { user } = await auth.api.signUpEmail({ body: { ...body, name: 'Removed' } });
    await removeUser(user.id);

    await expect(auth.api.signInEmail({ body })).rejects.toThrow(/account has been removed/);
    const { rowCount } = await dbModule.pool.query('SELECT 1 FROM session');
    expect(rowCount).toBe(0);
  });

  // -------------------------------------------------------------------
  // 4. OAuth account write path — fresh OAuth user via
  // ``internalAdapter.createOAuthUser`` (the helper BA's own
  // ``handleOAuthUserInfo`` calls in the create-new-user branch).
  // Asserts both ``users`` and ``account`` rows land with the right
  // fields including the ``additionalFields`` defaults from
  // ``auth.ts``.
  //
  // Why this and not handleOAuthUserInfo directly: that function
  // requires a ``GenericEndpointContext`` (request, cookies, redirect
  // helper, ...), which can only be built by sending a real HTTP
  // request through BA's router. The internalAdapter call below is
  // the exact write path it takes when the OAuth profile points at a
  // brand-new user — same defaults, same hooks, same column mapping.
  // -------------------------------------------------------------------
  it('OAuth create path writes paired users + account rows with right shape', async () => {
    const { auth } = authModule;
    const { users, account } = schemaModule;
    const { db } = dbModule;
    const { and, eq } = await import('drizzle-orm');

    // Synthetic OIDC userinfo (the shape Google would return after a
    // happy-path token exchange). ``id`` is the provider's subject —
    // BA's link-account.ts strips it before calling createOAuthUser
    // (``const { id: _, ...restUserInfo } = userInfo``) because it's
    // not the user-row id; it goes into ``account.account_id``.
    const oauthEmail = `oauth-${Date.now()}@example.com`;
    const oauthProviderAccountId = `google-sub-${Date.now()}`;
    const userInfoForCreate = {
      email: oauthEmail,
      emailVerified: true,
      name: 'OAuth Tester',
      image: 'https://example.com/avatar.png',
    };
    const accountData = {
      accessToken: 'fake-access-token',
      refreshToken: 'fake-refresh-token',
      idToken: 'fake-id-token',
      scope: 'openid email profile',
      providerId: 'google',
      accountId: oauthProviderAccountId,
    };

    const ctx = await auth.$context;
    const { user: createdUser, account: createdAccount } =
      await ctx.internalAdapter.createOAuthUser(userInfoForCreate, accountData);

    expect(createdUser.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(createdAccount.userId).toBe(createdUser.id);

    // users row — assert every column we care about is populated
    // exactly as BA + our additionalFields config would set it.
    const userRows = await db
      .select()
      .from(users)
      .where(eq(users.email, oauthEmail))
      .limit(1);
    expect(userRows).toHaveLength(1);
    const userRow = userRows[0]!;
    expect(userRow.id).toBe(createdUser.id);
    expect(userRow.email).toBe(oauthEmail);
    expect(userRow.name).toBe('OAuth Tester');
    expect(userRow.emailVerified).toBe(true);
    expect(userRow.image).toBe('https://example.com/avatar.png');
    // additionalFields defaults — input:false in auth.ts means
    // userInfo can't override these; they should land at the column
    // server_default.
    expect(userRow.isAdmin).toBe(false);
    expect(userRow.orcidId).toBeNull();
    expect(userRow.avatarUrl).toBeNull();
    expect(userRow.lastOrcidSyncAt).toBeNull();

    // account row — assert the (providerId, accountId) compound unique
    // index is what we wrote, plus the tokens (encrypted by BA via
    // setTokenUtil if a secret is configured — we don't decrypt here,
    // just assert presence).
    const accountRows = await db
      .select()
      .from(account)
      .where(
        and(
          eq(account.providerId, 'google'),
          eq(account.accountId, oauthProviderAccountId),
        ),
      )
      .limit(1);
    expect(accountRows).toHaveLength(1);
    const accountRow = accountRows[0]!;
    expect(accountRow.userId).toBe(createdUser.id);
    expect(accountRow.scope).toBe('openid email profile');
    expect(accountRow.accessToken).toBeTruthy();
    expect(accountRow.refreshToken).toBeTruthy();
    expect(accountRow.idToken).toBe('fake-id-token');
  });

  // -------------------------------------------------------------------
  // 5a. mapOrcidProfileToUser shaping — happy path with populated
  // email + name.
  // -------------------------------------------------------------------
  it('mapOrcidProfileToUser passes through populated name + email', async () => {
    const { mapOrcidProfileToUser } = authModule;
    const result = await mapOrcidProfileToUser({
      sub: '0000-0001-2345-6789',
      email: 'orcid-user@example.com',
      name: 'Dr Real Name',
    });
    expect(result).toEqual({
      name: 'Dr Real Name',
      email: 'orcid-user@example.com',
    });
  });

  // -------------------------------------------------------------------
  // 5b. mapOrcidProfileToUser shaping — empty email synthesises the
  // ``${orcidId}@orcid.invalid`` placeholder.
  // -------------------------------------------------------------------
  it('mapOrcidProfileToUser synthesises @orcid.invalid email when missing', async () => {
    const { mapOrcidProfileToUser } = authModule;
    const result = await mapOrcidProfileToUser({
      sub: '0000-0001-2345-6790',
      given_name: 'Anon',
      family_name: 'Researcher',
      // email intentionally omitted (private on ORCID side)
    });
    expect(result.email).toBe('0000-0001-2345-6790@orcid.invalid');
    expect(result.name).toBe('Anon Researcher');
  });

  // -------------------------------------------------------------------
  // 5c. mapOrcidProfileToUser shaping — empty name falls back to the
  // ORCID iD itself (users.name is NOT NULL on the DB side).
  // -------------------------------------------------------------------
  it('mapOrcidProfileToUser falls back to the ORCID iD when name is empty', async () => {
    const { mapOrcidProfileToUser } = authModule;
    const result = await mapOrcidProfileToUser({
      sub: '0000-0001-2345-6791',
      email: 'private-name@example.com',
      // name / given_name / family_name all absent
    });
    expect(result.name).toBe('0000-0001-2345-6791');
    expect(result.email).toBe('private-name@example.com');
  });

  // -------------------------------------------------------------------
  // 6. ORCID sign-in, end to end through Better Auth's own callback.
  // Only ORCID's servers are faked.
  //
  // ``users.orcid_id`` can be typed by hand, so it is a claim. Only the
  // ORCID ``account`` row, which OAuth writes, proves who owns an iD.
  // -------------------------------------------------------------------
  describe('ORCID sign-in', () => {
    const ORCID_ID = '0000-0001-2345-9999';
    const PASSWORD = 'correct-horse-battery-staple';

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    /** Complete an ORCID sign-in as the owner of ``ORCID_ID``. */
    async function signInWithOrcid(publicEmail: string | null = null) {
      vi.stubGlobal('fetch', async (input: string | URL | Request) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url === 'https://orcid.org/oauth/token') {
          return Response.json({ access_token: 'token', token_type: 'bearer' });
        }
        if (url === 'https://orcid.org/oauth/userinfo') {
          return Response.json({ sub: ORCID_ID, name: 'Real Owner' });
        }
        if (url.endsWith(`/${ORCID_ID}/record`)) {
          const email = publicEmail
            ? [{ email: publicEmail, visibility: 'public', verified: true }]
            : [];
          return Response.json({ person: { emails: { email } } });
        }
        throw new Error(`unexpected fetch: ${url}`);
      });

      const { auth } = authModule;
      const base = 'http://localhost:3000';
      const started = await auth.handler(
        new Request(`${base}/api/auth/sign-in/social`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: base },
          body: JSON.stringify({
            provider: 'orcid',
            callbackURL: '/dashboard',
          }),
        }),
      );
      const { url } = (await started.json()) as { url: string };
      const authorize = new URL(url).searchParams;
      // ORCID only returns people to an address registered with it, so this
      // must stay the same until the new one is registered.
      expect(authorize.get('redirect_uri')).toBe(
        `${base}/api/auth/oauth2/callback/orcid`,
      );
      const callback = (await nextConfig.redirects!()).find(
        (r) => r.source === '/api/auth/oauth2/callback/orcid',
      );
      const finished = await auth.handler(
        new Request(
          `${base}${callback!.destination}?code=code&state=${authorize.get('state')}`,
          { headers: { cookie: cookiesFrom(started) } },
        ),
      );
      const signedIn = await auth.api.getSession({
        headers: new Headers({ cookie: cookiesFrom(finished) }),
      });
      return {
        location: finished.headers.get('location'),
        userId: signedIn?.user.id ?? null,
      };
    }

    function cookiesFrom(res: Response): string {
      return res.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ');
    }

    /** A password user who typed ``ORCID_ID`` into their own profile. */
    async function createClaimant(email: string) {
      const { user } = await authModule.auth.api.signUpEmail({
        body: { email, password: PASSWORD, name: 'Claimant' },
      });
      await setOrcidId(user.id, ORCID_ID);
      return user.id;
    }

    async function setOrcidId(userId: string, orcidId: string | null) {
      const { users } = schemaModule;
      const { eq } = await import('drizzle-orm');
      await dbModule.db
        .update(users)
        .set({ orcidId, lastOrcidSyncAt: orcidId ? new Date() : null })
        .where(eq(users.id, userId));
    }

    async function getUser(userId: string) {
      const { users } = schemaModule;
      const { eq } = await import('drizzle-orm');
      const [row] = await dbModule.db
        .select()
        .from(users)
        .where(eq(users.id, userId));
      return row!;
    }

    it('never opens an account that only claims the iD', async () => {
      const claimantId = await createClaimant('claimant@example.com');
      const before = await getUser(claimantId);

      const { userId, location } = await signInWithOrcid();

      expect(location).toBe('/dashboard');
      expect(userId).toBeTruthy();
      expect(userId).not.toBe(claimantId);
      expect((await getUser(userId!)).orcidId).toBe(ORCID_ID);

      // The claim goes, and nothing else on the row changes.
      expect(await getUser(claimantId)).toEqual({
        ...before,
        orcidId: null,
        lastOrcidSyncAt: null,
      });
    });

    it('does not lock out an honest user who typed their own iD', async () => {
      // Their ORCID record shows the same email as their first account.
      const email = 'honest@example.com';
      const firstAccountId = await createClaimant(email);

      const { userId, location } = await signInWithOrcid(email);
      expect(location).toBe('/dashboard');
      expect(userId).toBeTruthy();
      expect(userId).not.toBe(firstAccountId);

      // The first account still opens the way it always did.
      const again = await authModule.auth.api.signInEmail({
        body: { email, password: PASSWORD },
      });
      expect(again.user.id).toBe(firstAccountId);
    });

    it('cannot be blocked by someone holding the placeholder email', async () => {
      const squatterId = await createClaimant(`${ORCID_ID}@orcid.invalid`);

      const { userId, location } = await signInWithOrcid();

      expect(location).toBe('/dashboard');
      expect(userId).toBeTruthy();
      expect(userId).not.toBe(squatterId);
    });

    it("never writes the owner's email onto a claiming row", async () => {
      const placeholder = `${ORCID_ID}@orcid.invalid`;
      const claimantId = await createClaimant(placeholder);

      const { userId } = await signInWithOrcid('owner@example.com');

      expect((await getUser(claimantId)).email).toBe(placeholder);
      expect((await getUser(userId!)).email).toBe('owner@example.com');
    });

    it('returns a linked user to the same account and fills in their email', async () => {
      const first = await signInWithOrcid();
      expect((await getUser(first.userId!)).email).toBe(
        `${ORCID_ID}@orcid.invalid`,
      );

      const second = await signInWithOrcid('owner@example.com');

      expect(second.userId).toBe(first.userId);
      const row = await getUser(first.userId!);
      expect(row.orcidId).toBe(ORCID_ID);
      expect(row.email).toBe('owner@example.com');
    });

    it('returns to the sign-in page when the provider refuses', async () => {
      const refused = await authModule.auth.handler(
        new Request(
          'http://localhost:3000/api/auth/callback/orcid?error=access_denied',
        ),
      );

      expect(refused.headers.get('location')).toMatch(
        /^http:\/\/localhost:3000\/sign-in\?error=/,
      );
    });

    it('refuses an owner who was removed', async () => {
      const owner = await signInWithOrcid();
      await removeUser(owner.userId!);

      const { userId, location } = await signInWithOrcid();

      expect(userId).toBeNull();
      expect(location).toContain('/sign-in?error=account_removed');
    });

    it('signs a linked user in when another row has since claimed their iD', async () => {
      const owner = await signInWithOrcid();
      await setOrcidId(owner.userId!, null);
      const claimantId = await createClaimant('claimant@example.com');

      const again = await signInWithOrcid();

      expect(again.userId).toBe(owner.userId);
      expect((await getUser(claimantId)).orcidId).toBeNull();
      // The owner removed the iD from their profile, so it stays removed.
      expect((await getUser(owner.userId!)).orcidId).toBeNull();
    });
  });
});
