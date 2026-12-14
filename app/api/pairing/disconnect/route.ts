
import { NextResponse } from "next/server";
import { env } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const workerUrl = env("WORKER_API_URL").replace(/\/+$/, "");

    const response = await fetch(
      `${workerUrl}/pairing/disconnect`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env("WORKER_API_TOKEN")}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          preserveSession: true,
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(12_000),
      }
    );

    const result = await response
      .json()
      .catch(() => ({} as Record<string, unknown>));

    if (!response.ok) {
      const message =
        typeof result.error === "string"
          ? result.error
          : `Worker returned HTTP ${response.status}.`;

      console.error(
        "Railway disconnect error:",
        response.status,
        message
      );

      return NextResponse.json(
        {
          ok: false,
          error: message,
        },
        {
          status: 502,
          headers: {
            "Cache-Control": "no-store",
          },
        }
      );
    }

    return NextResponse.json(
      {
        ok: true,
        preserved: true,
        message:
          "Disconnect request accepted. Saved authentication is preserved.",
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (error) {
    console.error("Pairing disconnect error:", error);

    return NextResponse.json(
      {
        ok: false,
        error: "Could not contact the Railway Worker.",
      },
      {
        status: 502,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  }
}
