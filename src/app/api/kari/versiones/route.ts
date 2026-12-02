import { forward } from "@/lib/backend";

export async function GET() {
  return forward("GET", "/venusitas/crm/kari-v3/versiones");
}
