import { getAuth } from "@/lib/auth";
import { toNextJsHandler } from "better-auth/next-js";

/** Built per request so it can use the D1 binding this isolate was given. */
export async function GET(request: Request) {
  const { GET: handle } = toNextJsHandler(await getAuth());
  return handle(request);
}

export async function POST(request: Request) {
  const { POST: handle } = toNextJsHandler(await getAuth());
  return handle(request);
}
