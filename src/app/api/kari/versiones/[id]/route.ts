import { NextResponse } from "next/server";
import { forward } from "@/lib/backend";

export async function GET(_request: Request, ctx: RouteContext<"/api/kari/versiones/[id]">) {
  const { id } = await ctx.params;
  if (!/^\d+$/.test(id)) {
    return NextResponse.json({ detail: "version_id inválido" }, { status: 400 });
  }
  return forward("GET", `/venusitas/crm/kari-v3/versiones/${id}`);
}
