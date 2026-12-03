import { connection } from "next/server";
import { createRow, deleteRow, readActivity, updateRow } from "@/lib/server/activity-store";
import { denyViewer } from "@/lib/server/role";

const fail = (e: unknown, status = 400) => Response.json({ error: e instanceof Error ? e.message : "Something went wrong" }, { status });

export async function GET() {
  await connection();
  try {
    return Response.json(await readActivity(), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return fail(e, 500);
  }
}

export async function POST(request: Request) {
  await connection();
  const denied = denyViewer(request);
  if (denied) return denied;
  try {
    return Response.json(await createRow(await request.json()), { status: 201 });
  } catch (e) {
    return fail(e);
  }
}

export async function PATCH(request: Request) {
  await connection();
  const denied = denyViewer(request);
  if (denied) return denied;
  try {
    const { id, ...patch } = await request.json();
    if (!id) throw new Error("Missing row id");
    return Response.json(await updateRow(id, patch));
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(request: Request) {
  await connection();
  const denied = denyViewer(request);
  if (denied) return denied;
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return fail(new Error("Missing row id"));
  try {
    return (await deleteRow(id)) ? Response.json({ ok: true }) : fail(new Error("Row not found"), 404);
  } catch (e) {
    return fail(e, 500);
  }
}
