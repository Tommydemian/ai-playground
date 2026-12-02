import { forward } from "@/lib/backend";

export async function POST(request: Request) {
  return forward("POST", "/venusitas/crm/kari-v3/turno", await request.text());
}
