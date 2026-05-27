module.exports = {
  globDirectory: 'dist/',
  globPatterns: [
    '**/*.{js,html,css,png,jpg,svg,ico,json,ttf}'
  ],
  swDest: 'dist/sw.js',
  ignoreURLParametersMatching: [
    /^utm_/,
    /^fbclid$/
  ],
  maximumFileSizeToCacheInBytes: 10 * 1024 * 1024 // 10MB limit to precache the large Expo JS bundle
};
