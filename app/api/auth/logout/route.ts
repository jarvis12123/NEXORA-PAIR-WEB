import { NextResponse } from "next/server";
import { clearCapabilityCookie } from "@/lib/capability";

export async function POST() {
  const response = NextResponse.json({ ok: true });

  clearCapabilityCookie(response);

  return response;
}
