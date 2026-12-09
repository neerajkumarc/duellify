/**
 * Optional one-off script to export InstantDB `profiles` and `friendships`
 * into idempotent `INSERT OR IGNORE` SQL for Cloudflare D1.
 *
 * Usage (before removing @instantdb/admin):
 *   npx tsx scripts/migrate-instant-to-d1.ts > migration.sql
 *   npx wrangler d1 execute duellify-db --remote --file=migration.sql
 */

interface InstantProfile {
  id: string;
  name?: string;
  avatarColor?: string;
  wins?: number;
  losses?: number;
  streakCount?: number;
  lastGamePlayedAt?: number | null;
  streakDays?: string;
  createdAt?: number;
  lastActiveAt?: number;
}

interface InstantFriendship {
  id: string;
  status?: string;
  createdAt?: number;
  sender?: { id?: string } | { id?: string }[];
  receiver?: { id?: string } | { id?: string }[];
}

const VALID_COLORS = new Set(["green", "purple", "orange", "yellow", "blue"]);

function sqlString(value: string): string {
  const cleaned = value.replace(/\0/g, "");
  return `'${cleaned.replace(/'/g, "''")}'`;
}

function sqlIntOrNull(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return "NULL";
  }
  return String(Math.trunc(value));
}

function toInt(value: number | undefined, fallback = 0): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.trunc(value));
}

function extractLinkId(
  link: { id?: string } | { id?: string }[] | undefined,
): string | null {
  if (!link) return null;
  if (Array.isArray(link)) {
    const first = link[0];
    return first && typeof first.id === "string" ? first.id : null;
  }
  return typeof link.id === "string" ? link.id : null;
}

function resolveUniqueName(
  rawName: string | undefined,
  profileId: string,
  seenLowerNames: Set<string>,
): { finalName: string; renamedFrom?: string } {
  const shortId = profileId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 6) || "user";
  const trimmed = (rawName ?? "").trim();
  const base = trimmed.length >= 2 ? trimmed : `Player_${shortId}`;

  if (!seenLowerNames.has(base.toLowerCase())) {
    seenLowerNames.add(base.toLowerCase());
    return { finalName: base };
  }

  let candidate = `${base.slice(0, 17)}_${shortId}`;
  let counter = 2;
  while (seenLowerNames.has(candidate.toLowerCase())) {
    const suffix = `_${shortId}_${counter}`;
    candidate = `${base.slice(0, Math.max(2, 24 - suffix.length))}${suffix}`;
    counter++;
  }
  seenLowerNames.add(candidate.toLowerCase());
  return { finalName: candidate, renamedFrom: base };
}

async function main(): Promise<void> {
  const appId = process.env.EXPO_PUBLIC_INSTANT_APP_ID?.trim();
  const adminToken = process.env.INSTANT_APP_ADMIN_TOKEN?.trim();

  if (!appId || !adminToken) {
    console.error(
      "Missing required environment variables: EXPO_PUBLIC_INSTANT_APP_ID and INSTANT_APP_ADMIN_TOKEN",
    );
    process.exit(1);
  }

  // Load dynamically so root TypeScript checks continue passing after @instantdb/admin is removed.
  const instantAdminPkg = "@instantdb/admin";
  let initFn: (config: { appId: string; adminToken: string }) => {
    query: (q: Record<string, unknown>) => Promise<{
      profiles?: InstantProfile[];
      friendships?: InstantFriendship[];
    }>;
  };

  try {
    const mod = (await import(instantAdminPkg)) as {
      init?: typeof initFn;
    };
    if (typeof mod.init !== "function") {
      throw new Error("@instantdb/admin did not export init()");
    }
    initFn = mod.init;
  } catch (err) {
    console.error(
      "Failed to load @instantdb/admin. Install it temporarily if migrating live InstantDB records.",
      err,
    );
    process.exit(1);
  }

  const adminDb = initFn({ appId, adminToken });
  const result = await adminDb.query({
    profiles: {},
    friendships: {
      sender: {},
      receiver: {},
    },
  });

  const profiles = Array.isArray(result.profiles) ? result.profiles : [];
  const friendships = Array.isArray(result.friendships)
    ? result.friendships
    : [];

  // Deterministic order: earliest/highest-activity profiles keep original casing/name first.
  const sortedProfiles = [...profiles].sort((a, b) => {
    const aWins = toInt(a.wins, 0);
    const bWins = toInt(b.wins, 0);
    if (bWins !== aWins) return bWins - aWins;
    return a.id.localeCompare(b.id);
  });

  const seenLowerNames = new Set<string>();
  const validProfileIds = new Set<string>();
  const renamedNotices: string[] = [];
  const now = Date.now();

  console.log("-- Duellify InstantDB -> Cloudflare D1 Migration");
  console.log(`-- Generated at ${new Date(now).toISOString()}`);
  console.log(`-- Profiles exported: ${sortedProfiles.length}`);
  console.log("");

  for (const p of sortedProfiles) {
    if (!p || typeof p.id !== "string" || !p.id.trim()) continue;
    validProfileIds.add(p.id);

    const { finalName, renamedFrom } = resolveUniqueName(
      p.name,
      p.id,
      seenLowerNames,
    );
    if (renamedFrom) {
      renamedNotices.push(
        `-- Duplicate name resolved: "${renamedFrom}" -> "${finalName}" (id=${p.id})`,
      );
    }

    const avatarColor =
      typeof p.avatarColor === "string" && VALID_COLORS.has(p.avatarColor)
        ? p.avatarColor
        : "green";
    const wins = toInt(p.wins, 0);
    const losses = toInt(p.losses, 0);
    const streakCount = toInt(p.streakCount, 0);
    const lastGamePlayedAt = sqlIntOrNull(p.lastGamePlayedAt);
    const streakDays = typeof p.streakDays === "string" ? p.streakDays : "";
    const lastActiveAt = toInt(p.lastActiveAt, now);
    const createdAt = toInt(p.createdAt, lastActiveAt);

    console.log(
      `INSERT OR IGNORE INTO profiles (id, name, avatar_color, wins, losses, streak_count, last_game_played_at, streak_days, created_at, last_active_at) VALUES (${sqlString(p.id)}, ${sqlString(finalName)}, ${sqlString(avatarColor)}, ${wins}, ${losses}, ${streakCount}, ${lastGamePlayedAt}, ${sqlString(streakDays)}, ${createdAt}, ${lastActiveAt});`,
    );
  }

  if (renamedNotices.length > 0) {
    console.log("");
    console.log("-- Case-insensitive username collision resolutions:");
    for (const notice of renamedNotices) {
      console.log(notice);
    }
  }

  console.log("");
  console.log("-- Friendships");

  const seenPairs = new Set<string>();
  for (const f of friendships) {
    if (!f || typeof f.id !== "string" || !f.id.trim()) continue;
    if (f.status !== "pending" && f.status !== "accepted") continue;

    const senderId = extractLinkId(f.sender);
    const receiverId = extractLinkId(f.receiver);
    if (!senderId || !receiverId || senderId === receiverId) continue;
    if (!validProfileIds.has(senderId) || !validProfileIds.has(receiverId)) {
      continue;
    }

    const pairKey = `${senderId}::${receiverId}`;
    if (seenPairs.has(pairKey)) continue;
    seenPairs.add(pairKey);

    const createdAt = toInt(f.createdAt, now);
    console.log(
      `INSERT OR IGNORE INTO friendships (id, sender_id, receiver_id, status, created_at) VALUES (${sqlString(f.id)}, ${sqlString(senderId)}, ${sqlString(receiverId)}, ${sqlString(f.status)}, ${createdAt});`,
    );
  }
}

main().catch((err) => {
  console.error("Migration export failed:", err);
  process.exit(1);
});
