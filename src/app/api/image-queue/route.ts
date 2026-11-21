import { NextResponse } from "next/server";
import { supabaseAdmin as supabase } from "@/lib/supabase-admin";

/**
 * Public queue of catalog rows that still carry a stock placeholder photo.
 *
 * The image importer runs inside a browser tab (search engines throttle server
 * IPs), so it needs a CORS-open, read-only list to work through in batches.
 * Only product ids, names and brands are exposed — the same data the catalog
 * page already renders publicly.
 */
export const dynamic = "force-dynamic";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,OPTIONS",
  "Cache-Control": "no-store",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 100), 1), 300);
  const offset = Math.max(Number(url.searchParams.get("offset") ?? 0), 0);

  const { data, error, count } = await supabase
    .from("products")
    .select("id, name, brand", { count: "exact" })
    .or("image_url.ilike.*unsplash*,image_url.is.null")
    .order("name")
    .range(offset, offset + limit - 1);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: CORS });
  }

  return NextResponse.json({ pending: count ?? 0, offset, limit, items: data ?? [] }, { headers: CORS });
}
