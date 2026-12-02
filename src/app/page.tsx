import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Kari } from "@/components/kari";
import { NOMBRE_COOKIE, TOKEN_COOKIE } from "@/lib/backend";

async function ConSesion() {
  const store = await cookies();
  if (!store.get(TOKEN_COOKIE)) redirect("/login");
  return <Kari nombre={store.get(NOMBRE_COOKIE)?.value ?? ""} />;
}

export default function Home() {
  return (
    <Suspense>
      <ConSesion />
    </Suspense>
  );
}
