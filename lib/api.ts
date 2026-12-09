import AsyncStorage from "@react-native-async-storage/async-storage";

export const STORAGE_KEYS = {
  authToken: "authToken",
  profileId: "profileId",
  userName: "userName",
  avatarColor: "avatarColor",
} as const;

export interface Profile {
  id: string;
  name: string;
  avatarColor: string;
  wins: number;
  losses: number;
  streakCount: number;
  lastGamePlayedAt: number | null;
  streakDays: string;
  createdAt: number;
  lastActiveAt: number;
}

export interface FriendSummary {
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
  profile: FriendSummary;
}

export interface FriendsListResponse {
  friends: FriendshipEntry[];
  incomingRequests: FriendshipEntry[];
  outgoingRequests: FriendshipEntry[];
}

export interface LeaderboardResponse {
  entries: Profile[];
  hasMore: boolean;
}

export interface QuizQuestion {
  expression: string;
  options: string[];
  answer: string;
}

export interface StoredSession {
  authToken: string | null;
  profileId: string | null;
  userName: string | null;
  avatarColor: string | null;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export function getApiBaseUrl(): string {
  const configured = process.env.EXPO_PUBLIC_API_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }

  if (
    typeof window !== "undefined" &&
    typeof window.location !== "undefined" &&
    typeof window.location.origin === "string" &&
    window.location.origin.length > 0 &&
    window.location.origin !== "null"
  ) {
    return window.location.origin.replace(/\/+$/, "");
  }

  return "http://localhost:8787";
}

export function getWsBaseUrl(): string {
  const apiBase = getApiBaseUrl();
  if (apiBase.startsWith("https://")) {
    return `wss://${apiBase.slice("https://".length)}`;
  }
  if (apiBase.startsWith("http://")) {
    return `ws://${apiBase.slice("http://".length)}`;
  }
  if (apiBase.startsWith("wss://") || apiBase.startsWith("ws://")) {
    return apiBase;
  }

  if (
    typeof window !== "undefined" &&
    typeof window.location !== "undefined" &&
    window.location.host
  ) {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${protocol}//${window.location.host}`;
  }

  return "ws://localhost:8787";
}

export async function getStoredAuthToken(): Promise<string | null> {
  return AsyncStorage.getItem(STORAGE_KEYS.authToken);
}

export async function getStoredSession(): Promise<StoredSession> {
  const [authToken, profileId, userName, avatarColor] = await Promise.all([
    AsyncStorage.getItem(STORAGE_KEYS.authToken),
    AsyncStorage.getItem(STORAGE_KEYS.profileId),
    AsyncStorage.getItem(STORAGE_KEYS.userName),
    AsyncStorage.getItem(STORAGE_KEYS.avatarColor),
  ]);
  return { authToken, profileId, userName, avatarColor };
}

export async function persistSession(
  profile: Pick<Profile, "id" | "name" | "avatarColor">,
  token?: string,
): Promise<void> {
  const pairs: [string, string][] = [
    [STORAGE_KEYS.profileId, profile.id],
    [STORAGE_KEYS.userName, profile.name],
    [STORAGE_KEYS.avatarColor, profile.avatarColor],
  ];
  if (token) {
    pairs.push([STORAGE_KEYS.authToken, token]);
  }
  await AsyncStorage.multiSet(pairs);
}

export async function clearStoredAuthToken(): Promise<void> {
  await AsyncStorage.removeItem(STORAGE_KEYS.authToken);
}

export async function clearStoredSession(): Promise<void> {
  await AsyncStorage.multiRemove([
    STORAGE_KEYS.authToken,
    STORAGE_KEYS.profileId,
    STORAGE_KEYS.userName,
    STORAGE_KEYS.avatarColor,
  ]);
}

export interface ApiFetchOptions extends RequestInit {
  auth?: boolean;
  token?: string | null;
}

export async function apiFetch<T>(
  path: string,
  options: ApiFetchOptions = {},
): Promise<T> {
  const { auth = true, token: explicitToken, headers: initHeaders, ...rest } = options;

  const headers = new Headers(initHeaders);
  if (rest.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  if (auth) {
    const token = explicitToken !== undefined ? explicitToken : await getStoredAuthToken();
    if (!token) {
      throw new ApiError(401, "Missing authentication token", "UNAUTHORIZED");
    }
    if (!headers.has("Authorization")) {
      headers.set("Authorization", `Bearer ${token}`);
    }
  }

  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = `${getApiBaseUrl()}${normalizedPath}`;

  const response = await fetch(url, {
    ...rest,
    headers,
  });

  const text = await response.text();
  let parsed: Record<string, unknown> | null = null;
  if (text) {
    try {
      const json = JSON.parse(text) as unknown;
      if (json && typeof json === "object" && !Array.isArray(json)) {
        parsed = json as Record<string, unknown>;
      }
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    const message =
      (parsed && typeof parsed.error === "string" && parsed.error) ||
      (parsed && typeof parsed.message === "string" && parsed.message) ||
      response.statusText ||
      `Request failed with status ${response.status}`;
    const code =
      parsed && typeof parsed.code === "string" ? parsed.code : undefined;
    throw new ApiError(response.status, message, code);
  }

  return (parsed ?? {}) as T;
}

export async function health(): Promise<{ ok: boolean; db: boolean }> {
  return apiFetch<{ ok: boolean; db: boolean }>("/api/health", {
    method: "GET",
    auth: false,
  });
}

export async function createProfile(input: {
  name: string;
  avatarColor: string;
}): Promise<{ profile: Profile; token: string }> {
  const data = await apiFetch<{ profile: Profile; token: string }>(
    "/api/profiles",
    {
      method: "POST",
      auth: false,
      body: JSON.stringify(input),
    },
  );
  await persistSession(data.profile, data.token);
  return data;
}

export async function getMyProfile(): Promise<Profile> {
  const data = await apiFetch<{ profile: Profile }>("/api/profiles/me", {
    method: "GET",
    auth: true,
  });
  await persistSession(data.profile);
  return data.profile;
}

export async function updateMyProfile(input: {
  name?: string;
  avatarColor?: string;
}): Promise<Profile> {
  const data = await apiFetch<{ profile: Profile }>("/api/profiles/me", {
    method: "PATCH",
    auth: true,
    body: JSON.stringify(input),
  });
  await persistSession(data.profile);
  return data.profile;
}

export async function checkName(
  name: string,
  excludeId?: string,
): Promise<{ available: boolean }> {
  const params = new URLSearchParams({ name });
  if (excludeId) {
    params.set("excludeId", excludeId);
  }
  return apiFetch<{ available: boolean }>(
    `/api/profiles/check-name?${params.toString()}`,
    {
      method: "GET",
      auth: false,
    },
  );
}

export async function searchProfiles(
  q: string,
  limit = 20,
): Promise<Profile[]> {
  const params = new URLSearchParams({
    q,
    limit: String(limit),
  });
  const data = await apiFetch<{ profiles: Profile[] }>(
    `/api/profiles/search?${params.toString()}`,
    {
      method: "GET",
      auth: true,
    },
  );
  return data.profiles;
}

export async function getLeaderboard(
  limit = 20,
  offset = 0,
): Promise<LeaderboardResponse> {
  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  });
  return apiFetch<LeaderboardResponse>(
    `/api/leaderboard?${params.toString()}`,
    {
      method: "GET",
      auth: false,
    },
  );
}

export async function getFriends(): Promise<FriendsListResponse> {
  return apiFetch<FriendsListResponse>("/api/friends", {
    method: "GET",
    auth: true,
  });
}

export async function sendFriendRequest(receiverId: string): Promise<{
  friendship: {
    id: string;
    senderId: string;
    receiverId: string;
    status: "pending";
    createdAt: number;
  };
}> {
  return apiFetch("/api/friends/request", {
    method: "POST",
    auth: true,
    body: JSON.stringify({ receiverId }),
  });
}

export async function acceptFriendRequest(friendshipId: string): Promise<{
  ok: boolean;
  id: string;
  status: "accepted";
}> {
  return apiFetch(`/api/friends/${encodeURIComponent(friendshipId)}/accept`, {
    method: "POST",
    auth: true,
  });
}

export async function removeFriendship(friendshipId: string): Promise<{
  ok: boolean;
  id: string;
}> {
  return apiFetch(`/api/friends/${encodeURIComponent(friendshipId)}`, {
    method: "DELETE",
    auth: true,
  });
}

export async function createRoom(): Promise<{ roomId: string }> {
  return apiFetch<{ roomId: string }>("/api/rooms", {
    method: "POST",
    auth: true,
  });
}

export async function claimLegacyProfile(
  profileId: string,
): Promise<{ profile: Profile; token: string }> {
  const data = await apiFetch<{ profile: Profile; token: string }>(
    "/api/auth/claim-legacy",
    {
      method: "POST",
      auth: false,
      body: JSON.stringify({ profileId }),
    },
  );
  await persistSession(data.profile, data.token);
  return data;
}
