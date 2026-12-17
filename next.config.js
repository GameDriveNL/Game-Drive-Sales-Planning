/** @type {import('next').NextConfig} */
const nextConfig = {
  async headers() {
    return [{
      // The page where someone allows Claude into their account must never be framed
      source: '/mcp/authorize',
      headers: [
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
      ],
    }]
  },
  images: {
    domains: [
      'cdn.akamai.steamstatic.com',
      'steamcdn-a.akamaihd.net',
      'shared.akamai.steamstatic.com'
    ],
  },
  // @tobyg74/tiktok-api-dl drags in cheerio → undici whose source uses
  // private-field (#target) syntax that Next.js's webpack v5 can't parse.
  // Excluding from the server bundle makes Next require() it at runtime
  // instead, which works fine on Node 22 (Vercel's default runtime).
  serverExternalPackages: [
    '@tobyg74/tiktok-api-dl',
    'undici',
    'cheerio',
  ],
}

module.exports = nextConfig
