import { NextResponse } from "next/server";
import { queryOne } from "@/lib/server/db";

/** Liveness + database check for the load balancer / container platform. */
export async function GET() {
  try {
    await queryOne(`SELECT 1`);
    return NextResponse.json({ ok: true }, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
