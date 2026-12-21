import { connection } from "next/server";
import { requireAdmin } from "@/lib/server/role";
import { AskError, testAsk } from "@/lib/server/ask-claude";

/** Settings > Ask Claude > Test the connection (administrators only). */
export async function POST(request: Request) {
  await connection();
  const denied = requireAdmin(request);
  if (denied) return denied;
  try {
    return Response.json(await testAsk());
  } catch (e) {
    if (e instanceof AskError) return Response.json({ error: e.message }, { status: e.status });
    return Response.json({ error: "The test failed." }, { status: 500 });
  }
}
