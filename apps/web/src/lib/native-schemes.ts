/**
 * Deep links that sign-in may return to, carrying the user's token.
 *
 * The Expo ones can open any project, not only ours, so they are for
 * development. A development build cannot sign in against production.
 */
export const NATIVE_SCHEMES =
  process.env.NODE_ENV === 'production'
    ? ['myetal://']
    : ['myetal://', 'exp+myetal://', 'exp://'];

export function isNativeReturnUrl(value: string | undefined): value is string {
  return NATIVE_SCHEMES.some((scheme) => value?.startsWith(scheme));
}
