import type { NextConfig } from 'next';

const api = process.env.API_URL ?? 'http://localhost:4100';

const config: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  reactStrictMode: true,
  agentRules: false,
  experimental: { agentUpgrade: false },
  rewrites: async () => [
    { source: '/api/:path*', destination: `${api}/api/:path*` },
    { source: '/live/:path*', destination: `${api}/live/:path*` },
  ],
};

export default config;
