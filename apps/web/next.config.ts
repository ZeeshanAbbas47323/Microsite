import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

const imageHosts = (process.env.IMAGE_HOSTS ?? 'placehold.co')
  .split(',')
  .map((h) => h.trim())
  .filter(Boolean);

const nextConfig: NextConfig = {
  transpilePackages: ['@microstore/layouts'],
  // Self-contained server for the Docker image (BUILD_STANDALONE=1); tracing starts at the repo root.
  ...(process.env.BUILD_STANDALONE === '1' ? { output: 'standalone' as const } : {}),
  outputFileTracingRoot: fileURLToPath(new URL('../..', import.meta.url)),
  poweredByHeader: false,
  allowedDevOrigins: ['*.microstore.localhost', 'microstore.localhost'],
  images: {
    formats: ['image/avif', 'image/webp'],
    remotePatterns: imageHosts.map((hostname) => ({ protocol: 'https' as const, hostname })),
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
        ],
      },
      // Storefronts and everything else never use the camera, microphone or location.
      {
        source: '/((?!dashboard).*)',
        headers: [{ key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' }],
      },
      // The dashboard's design editor takes voice commands, so it may ask for the microphone.
      {
        source: '/dashboard/:path*',
        headers: [
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(self), geolocation=()' },
        ],
      },
    ];
  },
};

export default nextConfig;
