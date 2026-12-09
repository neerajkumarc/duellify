import { requireAuth } from "../auth";
import type { Env } from "../env";
import { errorResponse, jsonResponse, parseJsonBody } from "../utils/http";

export interface FriendProfileSummary {
  id: string;
  name: string;
  avatarColor: string;
  wins: number;
  losses: number;
}

export interface FriendshipEntry {
  id: string;
  status: "pending" | "accepted";
  createdAt: number;
  profile: FriendProfileSummary;
}

interface FriendshipJoinRow {
  id: string;
  sender_id: string;
  receiver_id: string;
  status: "pending" | "accepted";
  created_at: number;
  profile_id: string;
  profile_name: string;
  profile_avatar_color: string;
  profile_wins: number;
  profile_losses: number;
}

interface FriendshipRow {
  id: string;
  sender_id: string;
  receiver_id: string;
  status: string;
  created_at: number;
}

function safeDecodeParam(raw: string): string | null {
  try {
    const decoded = decodeURIComponent(raw).trim();
    return decoded.length > 0 ? decoded : null;
  } catch {
    return null;
  }
}

export async function handleFriendsRoute(
  request: Request,
  env: Env,
  url: URL,
): Promise<Response | null> {
  const { pathname } = url;

  if (request.method === "GET" && pathname === "/api/friends") {
    const auth = await requireAuth(request, env);
    if (auth instanceof Response) return auth;

    const { results } = await env.DB.prepare(
      `SELECT
        f.id AS id,
        f.sender_id AS sender_id,
        f.receiver_id AS receiver_id,
        f.status AS status,
        f.created_at AS created_at,
        p.id AS profile_id,
        p.name AS profile_name,
        p.avatar_color AS profile_avatar_color,
        p.wins AS profile_wins,
        p.losses AS profile_losses
      FROM friendships f
      INNER JOIN profiles p ON p.id = f.receiver_id
      WHERE f.sender_id = ?1
      UNION ALL
      SELECT
        f.id AS id,
        f.sender_id AS sender_id,
        f.receiver_id AS receiver_id,
        f.status AS status,
        f.created_at AS created_at,
        p.id AS profile_id,
        p.name AS profile_name,
        p.avatar_color AS profile_avatar_color,
        p.wins AS profile_wins,
        p.losses AS profile_losses
      FROM friendships f
      INNER JOIN profiles p ON p.id = f.sender_id
      WHERE f.receiver_id = ?1
      ORDER BY created_at DESC`,
    )
      .bind(auth.profileId)
      .all<FriendshipJoinRow>();

    const friends: FriendshipEntry[] = [];
    const incomingRequests: FriendshipEntry[] = [];
    const outgoingRequests: FriendshipEntry[] = [];

    for (const row of results) {
      const entry: FriendshipEntry = {
        id: row.id,
        status: row.status,
        createdAt: row.created_at,
        profile: {
          id: row.profile_id,
          name: row.profile_name,
          avatarColor: row.profile_avatar_color,
          wins: row.profile_wins,
          losses: row.profile_losses,
        },
      };

      if (row.status === "accepted") {
        friends.push(entry);
      } else if (row.receiver_id === auth.profileId) {
        incomingRequests.push(entry);
      } else {
        outgoingRequests.push(entry);
      }
    }

    return jsonResponse({ friends, incomingRequests, outgoingRequests }, 200);
  }

  if (request.method === "POST" && pathname === "/api/friends/request") {
    const auth = await requireAuth(request, env);
    if (auth instanceof Response) return auth;

    const body = await parseJsonBody<{ receiverId?: unknown }>(request);
    if (!body) {
      return errorResponse("Invalid JSON body", 400);
    }

    const receiverId =
      typeof body.receiverId === "string" ? body.receiverId.trim() : "";
    if (!receiverId) {
      return errorResponse("receiverId must be a non-empty string", 400);
    }

    if (receiverId === auth.profileId) {
      return errorResponse("Cannot send friend request to yourself", 400);
    }

    const receiver = await env.DB.prepare(
      "SELECT id FROM profiles WHERE id = ?1",
    )
      .bind(receiverId)
      .first<{ id: string }>();

    if (!receiver) {
      return errorResponse("Receiver profile not found", 404);
    }

    const existing = await env.DB.prepare(
      `SELECT id FROM friendships
       WHERE (sender_id = ?1 AND receiver_id = ?2)
          OR (sender_id = ?2 AND receiver_id = ?1)
       LIMIT 1`,
    )
      .bind(auth.profileId, receiverId)
      .first<{ id: string }>();

    if (existing) {
      return errorResponse("Friendship or request already exists", 409);
    }

    const friendshipId = crypto.randomUUID();
    const createdAt = Date.now();

    try {
      await env.DB.prepare(
        `INSERT INTO friendships (id, sender_id, receiver_id, status, created_at)
         VALUES (?1, ?2, ?3, 'pending', ?4)`,
      )
        .bind(friendshipId, auth.profileId, receiverId, createdAt)
        .run();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("UNIQUE constraint")) {
        return errorResponse("Friendship or request already exists", 409);
      }
      if (msg.includes("FOREIGN KEY constraint")) {
        return errorResponse("Profile not found", 404);
      }
      throw err;
    }

    return jsonResponse(
      {
        friendship: {
          id: friendshipId,
          senderId: auth.profileId,
          receiverId,
          status: "pending",
          createdAt,
        },
      },
      201,
    );
  }

  const acceptMatch = pathname.match(/^\/api\/friends\/([^/]+)\/accept$/);
  if (request.method === "POST" && acceptMatch) {
    const auth = await requireAuth(request, env);
    if (auth instanceof Response) return auth;

    const friendshipId = safeDecodeParam(acceptMatch[1]);
    if (!friendshipId) {
      return errorResponse("Invalid friendship id", 400);
    }

    const friendship = await env.DB.prepare(
      "SELECT id, sender_id, receiver_id, status, created_at FROM friendships WHERE id = ?1",
    )
      .bind(friendshipId)
      .first<FriendshipRow>();

    if (!friendship) {
      return errorResponse("Friendship not found", 404);
    }

    if (friendship.receiver_id !== auth.profileId) {
      return errorResponse("Forbidden", 403);
    }

    if (friendship.status !== "pending") {
      return errorResponse("Friend request is not pending", 409);
    }

    await env.DB.prepare(
      "UPDATE friendships SET status = 'accepted' WHERE id = ?1 AND status = 'pending'",
    )
      .bind(friendshipId)
      .run();

    return jsonResponse(
      { ok: true, id: friendshipId, status: "accepted" },
      200,
    );
  }

  const deleteMatch = pathname.match(/^\/api\/friends\/([^/]+)$/);
  if (request.method === "DELETE" && deleteMatch) {
    const auth = await requireAuth(request, env);
    if (auth instanceof Response) return auth;

    const friendshipId = safeDecodeParam(deleteMatch[1]);
    if (!friendshipId) {
      return errorResponse("Invalid friendship id", 400);
    }

    const friendship = await env.DB.prepare(
      "SELECT id, sender_id, receiver_id, status, created_at FROM friendships WHERE id = ?1",
    )
      .bind(friendshipId)
      .first<FriendshipRow>();

    if (!friendship) {
      return errorResponse("Friendship not found", 404);
    }

    if (
      friendship.sender_id !== auth.profileId &&
      friendship.receiver_id !== auth.profileId
    ) {
      return errorResponse("Forbidden", 403);
    }

    await env.DB.prepare("DELETE FROM friendships WHERE id = ?1")
      .bind(friendshipId)
      .run();

    return jsonResponse({ ok: true, id: friendshipId }, 200);
  }

  return null;
}
