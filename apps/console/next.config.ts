import path from 'node:path';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: path.join(import.meta.dirname, '../../'),
  transpilePackages: ['@agentic-pm/shared'],
  eslint: { ignoreDuringBuilds: true },
};

export default nextConfig;
