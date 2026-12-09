module.exports = {
  globDirectory: 'dist/',
  // NOTE: index.html is intentionally NOT precached. The SPA shell must be
  // fetched from the network so a new deploy's hashed bundle is picked up
  // immediately; precaching the HTML left stale shells (old bundle) active.
  globPatterns: [
    '**/*.{js,css,png,jpg,svg,ico,json,ttf}'
  ],
  swDest: 'dist/sw.js',
  skipWaiting: true,
  clientsClaim: true,
  cleanupOutdatedCaches: true,
  ignoreURLParametersMatching: [
    /^utm_/,
    /^fbclid$/
  ],
  maximumFileSizeToCacheInBytes: 10 * 1024 * 1024 // 10MB limit to precache the large Expo JS bundle
};
