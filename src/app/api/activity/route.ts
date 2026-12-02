import { connection } from "next/server";
import { createRow, deleteRow, readActivity, updateRow } from "@/lib/server/activity-store";

const fail = (e: unknown, status = 400) => Response.json({ error: e instanceof Error ? e.message : "Something went wrong" }, { status });

export async function GET() {
  await connection();
  return Response.json(readActivity(), { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  await connection();
  try {
    return Response.json(createRow(await request.json()), { status: 201 });
  } catch (e) {
    return fail(e);
  }
}

export async function PATCH(request: Request) {
  await connection();
  try {
    const { id, ...patch } = await request.json();
    if (!id) throw new Error("Missing row id");
    return Response.json(updateRow(id, patch));
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(request: Request) {
  await connection();
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return fail(new Error("Missing row id"));
  return deleteRow(id) ? Response.json({ ok: true }) : fail(new Error("Row not found"), 404);
}
