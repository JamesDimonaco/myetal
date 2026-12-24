/**
 * Harm prevented: a crafted link hands a signed-in person's token to an app
 * that isn't ours. ``exp://`` opens any project in Expo Go.
 */
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function allowed(env: string, url: string) {
  vi.stubEnv('NODE_ENV', env);
  vi.resetModules();
  return (await import('./native-schemes')).isNativeReturnUrl(url);
}

it.each(['exp://u.expo.dev/x', 'exp+myetal://expo-development-client/', 'https://a.example', 'myetal:'])(
  'production refuses %s',
  async (url) => expect(await allowed('production', url)).toBe(false),
);

it('production returns to the released app', async () => {
  expect(await allowed('production', 'myetal://auth/callback')).toBe(true);
});

it('development still returns to Expo Go', async () => {
  expect(await allowed('development', 'exp://192.168.0.2:8081/--/auth/callback')).toBe(true);
});
