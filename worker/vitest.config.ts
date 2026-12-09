import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  const { cloudflareTest, readD1Migrations } = await import(
    "@cloudflare/vitest-pool-workers"
  );
  const migrationsPath = path.resolve(__dirname, "migrations");
  const migrations = await readD1Migrations(migrationsPath);

  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: path.resolve(__dirname, "../wrangler.jsonc") },
        miniflare: {
          bindings: {
            AUTH_SECRET: "vitest-local-auth-secret-32-chars-min",
            TEST_MIGRATIONS: migrations,
          },
        },
      }),
    ],
  };
});
