import { forward } from "@/lib/backend";

export async function GET() {
  return forward("GET", "/venusitas/crm/kari-v3");
}

export async function PUT(request: Request) {
  return forward("PUT", "/venusitas/crm/kari-v3", await request.text());
}
