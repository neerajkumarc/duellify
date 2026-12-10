import { ScrollViewStyleReset } from "expo-router/html";
import type { PropsWithChildren } from "react";

// Custom static HTML shell for web exports. The Anton font is preloaded here
// (same-origin file in public/fonts) so the browser starts downloading it
// immediately, in parallel with the JS bundle — instead of only after React
// mounts and expo-font injects its @font-face. app/_layout.tsx additionally
// gates first render on document.fonts.load(), so no fallback-font text is
// ever painted (no visible font swap on load).
export default function Root({ children }: PropsWithChildren) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no" />
        <link rel="preload" href="/fonts/Anton_400Regular.ttf" as="font" type="font/ttf" crossOrigin="anonymous" />
        <ScrollViewStyleReset />
      </head>
      <body>{children}</body>
    </html>
  );
}
