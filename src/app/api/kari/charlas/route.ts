import { forward } from "@/lib/backend";

export async function POST() {
  return forward("POST", "/venusitas/crm/kari-v3/charlas");
}
