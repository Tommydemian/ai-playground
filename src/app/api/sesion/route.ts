import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  BACKEND_URL,
  NOMBRE_COOKIE,
  SESSION_MAX_AGE,
  TOKEN_COOKIE,
  clearSession,
} from "@/lib/backend";

// Entrar
export async function POST(request: Request) {
  const { email, password } = await request.json();

  let res: Response;
  try {
    res = await fetch(`${BACKEND_URL}/venusitas/crm/sesiones`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
      cache: "no-store",
    });
  } catch (e) {
    return NextResponse.json(
      { detail: `No se pudo llegar al backend: ${(e as Error).message}` },
      { status: 502 },
    );
  }

  if (!res.ok) {
    // 401 = credenciales inválidas; 422 = no pasan la validación (p. ej. contraseña < 8).
    if (res.status === 401 || res.status === 422) {
      return NextResponse.json({ detail: "Email o contraseña incorrectos" }, { status: 401 });
    }
    return new NextResponse(await res.text(), {
      status: res.status,
      headers: { "Content-Type": res.headers.get("Content-Type") ?? "application/json" },
    });
  }

  const { token, nombre, rol } = await res.json();
  const opts = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  };
  const store = await cookies();
  store.set(TOKEN_COOKIE, token, opts);
  store.set(NOMBRE_COOKIE, nombre, opts);
  return NextResponse.json({ nombre, rol });
}

// Salir
export async function DELETE() {
  await clearSession();
  return new NextResponse(null, { status: 204 });
}
