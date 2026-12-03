import { connection } from "next/server";
import { createPlanRow, deletePlanRow, readPlan, updatePlanRow } from "@/lib/server/brevo-plan-store";
import { denyViewer } from "@/lib/server/role";

/** Rows of the Brevo planning calendar: list, add, edit, delete. Viewers can read only. */
const fail = (e: unknown, status = 400) => Response.json({ error: e instanceof Error ? e.message : "Something went wrong" }, { status });

export async function GET() {
  await connection();
  try {
    return Response.json(await readPlan(), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return fail(e, 500);
  }
}

export async function POST(request: Request) {
  await connection();
  const denied = denyViewer(request);
  if (denied) return denied;
  try {
    return Response.json(await createPlanRow(await request.json()), { status: 201 });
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
    return Response.json(await updatePlanRow(id, patch));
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
  return (await deletePlanRow(id)) ? Response.json({ ok: true }) : fail(new Error("Row not found"), 404);
}
