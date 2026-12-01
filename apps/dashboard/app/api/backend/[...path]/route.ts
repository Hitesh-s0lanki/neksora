import { auth } from "@clerk/nextjs/server";
import { NextRequest } from "next/server";

export const runtime = "nodejs";
const allowed = new Set(["organizations", "me", "invitations"]);

async function forward(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  const { userId, getToken } = await auth();
  if (!userId)
    return Response.json({ detail: "Sign in required" }, { status: 401 });
  // Writes originate in this app; never use the session cookie as a cross-site API credential.
  if (
    !["GET", "HEAD"].includes(request.method) &&
    request.headers.get("origin") !== request.nextUrl.origin
  ) {
    return Response.json({ detail: "Invalid request origin" }, { status: 403 });
  }
  const { path } = await context.params;
  if (
    !allowed.has(path[0]) ||
    path.some((part) => !/^[a-zA-Z0-9_-]+$/.test(part))
  ) {
    return Response.json({ detail: "Unknown API route" }, { status: 404 });
  }
  const token = await getToken();
  if (!token)
    return Response.json({ detail: "Session expired" }, { status: 401 });
  const backend = process.env.BACKEND_URL;
  if (!backend)
    return Response.json(
      { detail: "Backend URL is not configured" },
      { status: 503 },
    );
  try {
    const content = ["GET", "HEAD"].includes(request.method)
      ? undefined
      : await request.text();
    if (content && Buffer.byteLength(content) > 64 * 1024) {
      return Response.json({ detail: "Request too large" }, { status: 413 });
    }
    const response = await fetch(
      `${backend.replace(/\/$/, "")}/v1/${path.join("/")}${request.nextUrl.search}`,
      {
        method: request.method,
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: content,
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(
          path.at(-1) === "download" ? 300_000 : 150_000,
        ),
      },
    );
    return new Response(response.status === 204 ? null : response.body, {
      status: response.status,
      headers: {
        "Content-Type":
          response.headers.get("content-type") ?? "application/json",
        ...(response.headers.get("content-disposition")
          ? {
              "Content-Disposition": response.headers.get(
                "content-disposition",
              )!,
            }
          : {}),
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return Response.json(
      { detail: "Backend is unavailable. Try again shortly." },
      { status: 503 },
    );
  }
}
export {
  forward as GET,
  forward as POST,
  forward as PUT,
  forward as PATCH,
  forward as DELETE,
};
