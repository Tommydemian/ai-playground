import "server-only";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";

export const BACKEND_URL =
  process.env.TALOS_API_URL ?? "https://talosbackend-production.up.railway.app";

export const TOKEN_COOKIE = "kari_token";
export const NOMBRE_COOKIE = "kari_nombre";
export const SESSION_MAX_AGE = 12 * 60 * 60; // 12 h, igual que el token

export async function clearSession() {
  const store = await cookies();
  store.delete(TOKEN_COOKIE);
  store.delete(NOMBRE_COOKIE);
}

/**
 * Reenvía la request al backend con el Bearer de la cookie y devuelve
 * status + body tal cual. Un 401 del backend borra la sesión.
 */
export async function forward(method: "GET" | "PUT" | "POST", path: string, body?: string) {
  const token = (await cookies()).get(TOKEN_COOKIE)?.value;
  if (!token) {
    return NextResponse.json({ detail: "Sin sesión" }, { status: 401 });
  }

  let res: Response;
  try {
    res = await fetch(`${BACKEND_URL}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body,
      cache: "no-store",
    });
  } catch (e) {
    return NextResponse.json(
      { detail: `No se pudo llegar al backend: ${(e as Error).message}` },
      { status: 502 },
    );
  }

  if (res.status === 401) await clearSession();

  return new NextResponse(await res.text(), {
    status: res.status,
    headers: { "Content-Type": res.headers.get("Content-Type") ?? "application/json" },
  });
}
