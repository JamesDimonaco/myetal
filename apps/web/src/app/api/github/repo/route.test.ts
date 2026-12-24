/**
 * Harm prevented: anyone on the internet spends our GitHub rate limit, or
 * reads a private repo our token can see.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { auth } from '@/lib/auth';

import { GET } from './route';

vi.mock('@/lib/auth', () => ({ auth: { api: { getSession: vi.fn() } } }));

const fetchMock = vi.fn();
const getSession = vi.mocked(auth.api.getSession);
const signedIn = { user: {}, session: {} } as Awaited<ReturnType<typeof auth.api.getSession>>;

beforeEach(() => {
  fetchMock.mockReset();
  getSession.mockReset().mockResolvedValue(signedIn);
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const lookup = (repo: string) =>
  GET(new Request(`http://localhost/api/github/repo?url=${encodeURIComponent(repo)}`));

it('refuses a visitor who is not signed in, without calling GitHub', async () => {
  getSession.mockResolvedValue(null);
  expect((await lookup('https://github.com/a/b')).status).toBe(401);
  expect(fetchMock).not.toHaveBeenCalled();
});

it('returns a public repo to a signed-in user', async () => {
  fetchMock.mockResolvedValue(Response.json({ full_name: 'a/b', private: false }));
  const res = await lookup('https://github.com/a/b');
  expect(res.status).toBe(200);
  expect((await res.json()).fullName).toBe('a/b');
});

it.each([
  ['a private repo', { full_name: 'a/b', private: true }],
  ['anything that is not a repo', { login: 'someone' }],
])('hides %s', async (_label, body) => {
  fetchMock.mockResolvedValue(Response.json(body));
  expect((await lookup('https://github.com/a/b')).status).toBe(404);
});
