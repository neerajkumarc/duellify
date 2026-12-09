import { beforeEach, describe, expect, it } from "vitest";
import { apiFetch, authHeaders, createTestProfile, setupTestDb } from "./helpers";

describe("friends lifecycle and room creation", () => {
  beforeEach(async () => {
    await setupTestDb();
  });

  it("handles full friendship lifecycle and rejects invalid/unauthorized actions", async () => {
    const { profile: alice, token: aliceToken } = await createTestProfile("Alice");
    const { profile: bob, token: bobToken } = await createTestProfile("Bob");
    const { token: charlieToken } = await createTestProfile("Charlie");

    // Self-friend rejected
    const selfReqRes = await apiFetch("/api/friends/request", {
      method: "POST",
      headers: authHeaders(aliceToken),
      body: JSON.stringify({ receiverId: alice.id }),
    });
    expect(selfReqRes.status).toBe(400);

    // Alice sends request to Bob
    const reqRes = await apiFetch("/api/friends/request", {
      method: "POST",
      headers: authHeaders(aliceToken),
      body: JSON.stringify({ receiverId: bob.id }),
    });
    expect(reqRes.status).toBe(201);
    const reqBody = (await reqRes.json()) as {
      friendship: { id: string; senderId: string; receiverId: string; status: string };
    };
    const friendshipId = reqBody.friendship.id;
    expect(reqBody.friendship.status).toBe("pending");

    // Duplicate forward request -> 409
    const dupForwardRes = await apiFetch("/api/friends/request", {
      method: "POST",
      headers: authHeaders(aliceToken),
      body: JSON.stringify({ receiverId: bob.id }),
    });
    expect(dupForwardRes.status).toBe(409);

    // Reverse request -> 409
    const reverseRes = await apiFetch("/api/friends/request", {
      method: "POST",
      headers: authHeaders(bobToken),
      body: JSON.stringify({ receiverId: alice.id }),
    });
    expect(reverseRes.status).toBe(409);

    // GET /api/friends shows outgoing for Alice and incoming for Bob
    const aliceFriendsRes = await apiFetch("/api/friends", {
      headers: authHeaders(aliceToken),
    });
    expect(aliceFriendsRes.status).toBe(200);
    const aliceFriends = (await aliceFriendsRes.json()) as {
      friends: unknown[];
      incomingRequests: unknown[];
      outgoingRequests: Array<{ id: string; profile: { id: string; name: string } }>;
    };
    expect(aliceFriends.friends).toHaveLength(0);
    expect(aliceFriends.incomingRequests).toHaveLength(0);
    expect(aliceFriends.outgoingRequests).toHaveLength(1);
    expect(aliceFriends.outgoingRequests[0].profile.id).toBe(bob.id);

    const bobFriendsRes = await apiFetch("/api/friends", {
      headers: authHeaders(bobToken),
    });
    expect(bobFriendsRes.status).toBe(200);
    const bobFriends = (await bobFriendsRes.json()) as {
      friends: unknown[];
      incomingRequests: Array<{ id: string; profile: { id: string; name: string } }>;
      outgoingRequests: unknown[];
    };
    expect(bobFriends.friends).toHaveLength(0);
    expect(bobFriends.outgoingRequests).toHaveLength(0);
    expect(bobFriends.incomingRequests).toHaveLength(1);
    expect(bobFriends.incomingRequests[0].profile.id).toBe(alice.id);

    // Third-party Charlie cannot accept -> 403
    const charlieAcceptRes = await apiFetch(`/api/friends/${friendshipId}/accept`, {
      method: "POST",
      headers: authHeaders(charlieToken),
    });
    expect(charlieAcceptRes.status).toBe(403);

    // Sender Alice cannot accept -> 403
    const aliceAcceptRes = await apiFetch(`/api/friends/${friendshipId}/accept`, {
      method: "POST",
      headers: authHeaders(aliceToken),
    });
    expect(aliceAcceptRes.status).toBe(403);

    // Receiver Bob accepts -> 200
    const bobAcceptRes = await apiFetch(`/api/friends/${friendshipId}/accept`, {
      method: "POST",
      headers: authHeaders(bobToken),
    });
    expect(bobAcceptRes.status).toBe(200);

    // Accepting already-accepted friendship -> 409
    const reAcceptRes = await apiFetch(`/api/friends/${friendshipId}/accept`, {
      method: "POST",
      headers: authHeaders(bobToken),
    });
    expect(reAcceptRes.status).toBe(409);

    // Both Alice and Bob now see each other in friends
    const aliceAccepted = (await (
      await apiFetch("/api/friends", { headers: authHeaders(aliceToken) })
    ).json()) as { friends: Array<{ id: string; profile: { id: string } }> };
    expect(aliceAccepted.friends).toHaveLength(1);
    expect(aliceAccepted.friends[0].profile.id).toBe(bob.id);

    // Third-party Charlie cannot delete -> 403
    const charlieDelRes = await apiFetch(`/api/friends/${friendshipId}`, {
      method: "DELETE",
      headers: authHeaders(charlieToken),
    });
    expect(charlieDelRes.status).toBe(403);

    // Alice deletes friendship -> 200
    const aliceDelRes = await apiFetch(`/api/friends/${friendshipId}`, {
      method: "DELETE",
      headers: authHeaders(aliceToken),
    });
    expect(aliceDelRes.status).toBe(200);

    // Both now have 0 friends
    const afterDel = (await (
      await apiFetch("/api/friends", { headers: authHeaders(bobToken) })
    ).json()) as { friends: unknown[]; incomingRequests: unknown[]; outgoingRequests: unknown[] };
    expect(afterDel.friends).toHaveLength(0);
    expect(afterDel.incomingRequests).toHaveLength(0);
    expect(afterDel.outgoingRequests).toHaveLength(0);
  });

  it("POST /api/rooms requires auth and returns 8-char code excluding 0/O/1/I", async () => {
    const unauthRes = await apiFetch("/api/rooms", { method: "POST" });
    expect(unauthRes.status).toBe(401);

    const { token } = await createTestProfile("RoomHost");
    for (let i = 0; i < 5; i++) {
      const res = await apiFetch("/api/rooms", {
        method: "POST",
        headers: authHeaders(token),
      });
      expect(res.status).toBe(201);
      const body = (await res.json()) as { roomId: string };
      expect(body.roomId).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
      expect(body.roomId).not.toMatch(/[0O1I]/);
    }
  });
});
