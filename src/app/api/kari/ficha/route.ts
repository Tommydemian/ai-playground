import { forward } from "@/lib/backend";

// La ficha vigente de Paula, de sólo lectura: lo que Kari sabe al abrir una charla.
export async function GET() {
  return forward("GET", "/venusitas/crm/kari-v3/ficha");
}
