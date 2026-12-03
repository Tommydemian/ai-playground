import { forward } from "@/lib/backend";

// El cuestionario de Paula como YAML, sin los privados.
export async function GET() {
  return forward("GET", "/venusitas/crm/kari-v3/cuestionario");
}

// Body: { yaml }. Guarda la revisión, corre el Redactor y acepta la ficha: hasta 30 s.
export async function PUT(request: Request) {
  return forward("PUT", "/venusitas/crm/kari-v3/cuestionario", await request.text());
}
