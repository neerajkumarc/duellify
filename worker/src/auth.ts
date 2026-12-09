import type { Env } from "./env";
import { errorResponse } from "./utils/http";

export interface TokenPayload {
  sub: string;
  iat: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(str: string): Uint8Array<ArrayBuffer> | null {
  if (!str || !/^[A-Za-z0-9_-]+$/.test(str)) {
    return null;
  }
  const base64 = str.replace(/-/g, "+").replace(/_/g, "/");
  const padLength = (4 - (base64.length % 4)) % 4;
  const padded = base64 + "=".repeat(padLength);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function importHmacKey(
  secret: string,
  usages: KeyUsage[],
): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    usages,
  );
}

export async function createToken(
  profileId: string,
  secret: string,
): Promise<string> {
  if (!secret) {
    throw new Error("AUTH_SECRET is not configured");
  }
  const payload: TokenPayload = {
    sub: profileId,
    iat: Math.floor(Date.now() / 1000),
  };
  const encodedPayload = base64UrlEncode(
    encoder.encode(JSON.stringify(payload)),
  );
  const key = await importHmacKey(secret, ["sign"]);
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(encodedPayload),
  );
  const encodedSig = base64UrlEncode(new Uint8Array(signature));
  return `${encodedPayload}.${encodedSig}`;
}

export async function verifyToken(
  token: string,
  secret: string,
): Promise<TokenPayload | null> {
  if (!token || !secret) {
    return null;
  }
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return null;
  }

  const [encodedPayload, encodedSig] = parts;
  const sigBytes = base64UrlDecode(encodedSig);
  const payloadBytes = base64UrlDecode(encodedPayload);
  if (!sigBytes || !payloadBytes) {
    return null;
  }

  try {
    const key = await importHmacKey(secret, ["verify"]);
    const isValid = await crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes,
      encoder.encode(encodedPayload),
    );
    if (!isValid) {
      return null;
    }

    const parsed = JSON.parse(decoder.decode(payloadBytes)) as unknown;
    if (
      parsed === null ||
      typeof parsed !== "object" ||
      Array.isArray(parsed)
    ) {
      return null;
    }

    const record = parsed as Record<string, unknown>;
    if (
      typeof record.sub !== "string" ||
      record.sub.length === 0 ||
      typeof record.iat !== "number" ||
      !Number.isFinite(record.iat)
    ) {
      return null;
    }

    return { sub: record.sub, iat: record.iat };
  } catch {
    return null;
  }
}

export function extractBearerToken(request: Request): string | null {
  const authHeader = request.headers.get("Authorization");
  if (!authHeader) {
    return null;
  }
  const match = authHeader.trim().match(/^Bearer\s+(\S+)$/i);
  return match ? match[1] : null;
}

export async function requireAuth(
  request: Request,
  env: Env,
): Promise<{ profileId: string } | Response> {
  if (!env.AUTH_SECRET) {
    return errorResponse("Unauthorized", 401);
  }
  const token = extractBearerToken(request);
  if (!token) {
    return errorResponse("Unauthorized", 401);
  }
  const payload = await verifyToken(token, env.AUTH_SECRET);
  if (!payload) {
    return errorResponse("Unauthorized", 401);
  }
  return { profileId: payload.sub };
}
