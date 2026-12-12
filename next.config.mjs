/** @type {import('next').NextConfig} */
const nextConfig = {
  /* config options here */
  reactCompiler: true,
  // (no "X-Powered-By: Next.js" banner telling scanners what the site runs on)
  poweredByHeader: false,
  // Browser security headers on every page: no framing by other sites (clickjacking), no guessing a file's type,
  // only the origin sent to other sites, and no camera, microphone or location (the site uses none of them)
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
  experimental: {
    agentUpgrade: "security",
  },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "res.cloudinary.com", // ✅ Allow Cloudinary
      },
      {
        protocol: 'https',
        hostname: 'www.pexels.com',
      },
      {
        protocol: 'https',
        hostname: 'via.placeholder.com',
      },
      {
        protocol: 'https',
        hostname: 'images.unsplash.com',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https', // (https only: Google serves profile pictures over https)
        hostname: '*.googleusercontent.com', // Wildcard handles lh3, lh4, etc.
        port: '',
        pathname: '/**',
      },
    ],
  },
};

export default nextConfig;
