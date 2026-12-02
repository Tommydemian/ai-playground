import { forward } from "@/lib/backend";

// Body: { disparador } — el primer mensaje de la clienta, que abre la charla.
export async function POST(request: Request) {
  return forward("POST", "/venusitas/crm/kari-v3/charlas", await request.text());
}
