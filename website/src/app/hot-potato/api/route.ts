import { NextRequest, NextResponse } from "next/server";
import { GameError, handleRequest } from "@/lib/game";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      throw new GameError("Expected application/json.", 415);
    }
    const declaredLength = Number(request.headers.get("content-length") || 0);
    if (declaredLength > 4096) throw new GameError("Game request is too large.", 413);
    const reader = request.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 4096) { await reader.cancel(); throw new GameError("Game request is too large.", 413); }
        chunks.push(value);
      }
    }
    const body = new TextDecoder().decode(Buffer.concat(chunks));
    let payload: unknown;
    try { payload = JSON.parse(body); }
    catch { throw new GameError("Invalid game request.", 400); }
    if (!payload || Array.isArray(payload) || typeof payload !== "object") throw new GameError("Invalid game request.", 400);
    const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0].trim();
    const ip = forwarded || request.headers.get("x-real-ip") || "local";
    const result = await handleRequest(payload, ip);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof GameError) return NextResponse.json({ error: error.message }, { status: error.status, headers: { "Cache-Control": "no-store" } });
    console.error(error);
    return NextResponse.json({ error: "The game server could not complete the request." }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
