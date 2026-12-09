import { connection } from "next/server";
import { createCal, deleteCal, readCal, updateCal } from "@/lib/server/cal-store";
import { isCalKind } from "@/lib/cal";
import { denyViewer, requireAdmin } from "@/lib/server/role";

type Ctx = { params: Promise<{ kind: string }> };
const fail = (e: unknown, status = 400) => Response.json({ error: e instanceof Error ? e.message : "Something went wrong" }, { status });

async function guard(request: Request, ctx: Ctx, write: boolean) {
  await connection();
  const { kind } = await ctx.params;
  if (!isCalKind(kind)) return { res: fail(new Error("Unknown calendar"), 404) } as const;
  if (write) {
    const denied = denyViewer(request) ?? (kind === "media" ? requireAdmin(request) : null);
    if (denied) return { res: denied } as const;
  }
  return { kind } as const;
}

export async function GET(request: Request, ctx: Ctx) {
  const g = await guard(request, ctx, false);
  if ("res" in g) return g.res;
  return Response.json(await readCal(g.kind), { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request, ctx: Ctx) {
  const g = await guard(request, ctx, true);
  if ("res" in g) return g.res;
  try {
    return Response.json(await createCal(g.kind, await request.json()), { status: 201 });
  } catch (e) {
    return fail(e);
  }
}

export async function PATCH(request: Request, ctx: Ctx) {
  const g = await guard(request, ctx, true);
  if ("res" in g) return g.res;
  try {
    const { id, ...patch } = await request.json();
    if (!id) throw new Error("Missing row id");
    return Response.json(await updateCal(g.kind, id, patch));
  } catch (e) {
    return fail(e, 404);
  }
}

export async function DELETE(request: Request, ctx: Ctx) {
  const g = await guard(request, ctx, true);
  if ("res" in g) return g.res;
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return fail(new Error("Missing row id"));
  return (await deleteCal(g.kind, id)) ? Response.json({ ok: true }) : fail(new Error("Row not found"), 404);
}
