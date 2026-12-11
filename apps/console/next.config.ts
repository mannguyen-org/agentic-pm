import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
  transpilePackages: ['@agentic-pm/shared'],
  eslint: { ignoreDuringBuilds: true },
};

export default nextConfig;
