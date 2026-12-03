import { connection } from "next/server";
import { readResponsible, setResponsible } from "@/lib/server/activity-store";
import { denyViewer } from "@/lib/server/role";

/** Names typed in the Responsible column of automatic (published post) rows. */
export async function GET() {
  await connection();
  try {
    return Response.json(await readResponsible(), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({});
  }
}

export async function PUT(request: Request) {
  await connection();
  const denied = denyViewer(request);
  if (denied) return denied;
  try {
    const { postId, responsible } = (await request.json()) as { postId?: string; responsible?: string };
    if (!postId) throw new Error("Missing post id");
    await setResponsible(postId, responsible ?? "");
    return Response.json({ ok: true });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Something went wrong" }, { status: 400 });
  }
}
