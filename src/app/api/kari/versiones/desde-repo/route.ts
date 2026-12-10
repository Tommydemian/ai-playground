import { forward } from "@/lib/backend";

// Guarda una versión nueva con los tres textos del repo deployado y la deja como actual.
// Responde { version_id }.
export async function POST() {
  return forward("POST", "/venusitas/crm/kari-v3/versiones/desde-repo");
}
