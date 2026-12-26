import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Transpile the workspace contract package (ships TypeScript source, not a
  // build artifact). Next compiles it alongside the app.
  transpilePackages: ['@myetal/api-contract'],
  // Stops `next dev` telling coding agents to start a Next.js upgrade mid-task.
  experimental: { agentUpgrade: false },
  // Permanent redirects for routes that used to live at the top level but
  // now sit under /dashboard/* so they inherit the authed shell (header,
  // nav, footer). Cheap insurance against stale bookmarks / external links.
  async redirects() {
    return [
      {
        source: '/search',
        destination: '/dashboard/search',
        permanent: true,
      },
      {
        source: '/feedback',
        destination: '/dashboard/feedback',
        permanent: true,
      },
      {
        // The address registered with ORCID; see ``redirectURI`` in auth.ts.
        source: '/api/auth/oauth2/callback/orcid',
        destination: '/api/auth/callback/orcid',
        permanent: false,
      },
    ];
  },
  async headers() {
    return [
      {
        // Public collection viewer — aggressive CDN cache so a Slack/Twitter
        // preview crawl doesn't hammer the home server. The page itself uses
        // `next.revalidate: 300` on the underlying fetch so Next's data cache
        // matches the s-maxage window. SWR keeps a stale render available
        // for a day if the backend is briefly down.
        source: '/c/:code*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, s-maxage=300, stale-while-revalidate=86400',
          },
        ],
      },
    ];
  },
};

export default nextConfig;
