import { connection } from "next/server";
import { readResponsible, setResponsible } from "@/lib/server/activity-store";

/** Names typed in the Responsible column of automatic (published post) rows. */
export async function GET() {
  await connection();
  return Response.json(readResponsible(), { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(request: Request) {
  await connection();
  try {
    const { postId, responsible } = (await request.json()) as { postId?: string; responsible?: string };
    if (!postId) throw new Error("Missing post id");
    setResponsible(postId, responsible ?? "");
    return Response.json({ ok: true });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Something went wrong" }, { status: 400 });
  }
}
