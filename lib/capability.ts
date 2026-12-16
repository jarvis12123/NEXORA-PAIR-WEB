
import "server-only";

import { createHash, randomBytes } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { supabase } from "./supabase";

export const CAPABILITY_COOKIE = "nexora_pair_cap";

function hashToken(token: string): string {
  return createHash("sha256")
    .update(token, "utf8")
    .digest("hex");
}

export function createRawCapabilityToken(): string {
  return randomBytes(32).toString("base64url");
}

export async function saveCapabilityToken(
  botId: string
): Promise<string> {
  const rawToken = createRawCapabilityToken();

  const { error } = await supabase
    .from("jarvis_bot_access_tokens")
    .insert({
      bot_id: botId,
      token_hash: hashToken(rawToken),
    });

  if (error) {
    throw new Error("Could not create capability token.");
  }

  return rawToken;
}

export async function verifyCapabilityToken(
  token: string | undefined
): Promise<{ botId: string } | null> {
  if (
    !token ||
    !/^[A-Za-z0-9_-]{43}$/.test(token)
  ) {
    return null;
  }

  const { data, error } = await supabase
    .from("jarvis_bot_access_tokens")
    .select("bot_id,expires_at")
    .eq("token_hash", hashToken(token))
    .is("revoked_at", null)
    .maybeSingle();

  if (error || !data) {
    return null;
  }

  if (
    data.expires_at &&
    new Date(data.expires_at).getTime() <= Date.now()
  ) {
    return null;
  }

  return { botId: data.bot_id };
}

export async function getCapabilityFromRequest(
  request: NextRequest
): Promise<{ botId: string } | null> {
  const token = request.cookies.get(
    CAPABILITY_COOKIE
  )?.value;

  return verifyCapabilityToken(token);
}

export function setCapabilityCookie(
  response: NextResponse,
  token: string
): void {
  response.cookies.set({
    name: CAPABILITY_COOKIE,
    value: token,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
}

export function clearCapabilityCookie(
  response: NextResponse
): void {
  response.cookies.set({
    name: CAPABILITY_COOKIE,
    value: "",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: 0,
  });
}
