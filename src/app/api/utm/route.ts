import { connection } from "next/server";
import { attachLink, createLink, deleteLink, readLinks } from "@/lib/server/utm-store";
import { denyViewer } from "@/lib/server/role";

/** Tagged links for the UTM links page: list, create, attach to a post, delete. */
const fail = (e: unknown, status = 400) =>
  Response.json({ error: e instanceof Error ? e.message : "Something went wrong" }, { status });

export async function GET() {
  await connection();
  return Response.json(await readLinks(), { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  await connection();
  const denied = denyViewer(request);
  if (denied) return denied;
  try {
    return Response.json(await createLink(await request.json()), { status: 201 });
  } catch (e) {
    return fail(e);
  }
}

export async function PATCH(request: Request) {
  await connection();
  const denied = denyViewer(request);
  if (denied) return denied;
  try {
    const { id, postId, postUrl } = (await request.json()) as { id?: string; postId?: string | null; postUrl?: string | null };
    if (!id) throw new Error("Missing link id");
    return Response.json(await attachLink(id, { ...(postId !== undefined && { postId }), ...(postUrl !== undefined && { postUrl }) }));
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(request: Request) {
  await connection();
  const denied = denyViewer(request);
  if (denied) return denied;
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return fail(new Error("Missing link id"));
  return (await deleteLink(id)) ? Response.json({ ok: true }) : fail(new Error("Link not found"), 404);
}
