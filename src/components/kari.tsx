"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

type Textos = { agent_yml: string; memory_yml: string; skill_md: string };
type Meta = { version_id: number | null; guardado_por: string | null; guardado_en: string | null };
type Version = { version_id: number; guardado_por: string | null; guardado_en: string };
type Herramienta = { nombre: string; args: unknown; resultado: unknown };

type Mensaje =
  | { id: number; de: "martin"; texto: string }
  | {
      id: number;
      de: "kari";
      textos: string[];
      bienvenida?: boolean;
      version_id?: number | null;
      herramientas?: Herramienta[];
      error?: string | null;
    };

const ARCHIVOS: { key: keyof Textos; label: string }[] = [
  { key: "agent_yml", label: "agent.yml" },
  { key: "memory_yml", label: "memory.yml" },
  { key: "skill_md", label: "skill.md" },
];

let nextId = 1;

async function api(url: string, init?: RequestInit) {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => null);
  return { status: res.status, ok: res.ok, data };
}

function detalle(data: unknown, status: number) {
  const d = (data as { detail?: unknown } | null)?.detail;
  if (typeof d === "string") return d;
  if (d !== undefined) return JSON.stringify(d, null, 2);
  return `Error ${status}`;
}

function formatFecha(iso: string) {
  return new Date(iso).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" });
}

export function Kari({ nombre }: { nombre: string }) {
  const router = useRouter();
  const [prohibido, setProhibido] = useState(false);

  // Editor
  const [guardado, setGuardado] = useState<Textos | null>(null);
  const [borrador, setBorrador] = useState<Textos | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [cargaError, setCargaError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [guardarError, setGuardarError] = useState<string | null>(null);
  const [pestana, setPestana] = useState<keyof Textos>("agent_yml");

  // Historial: la primera de la lista es la que contesta la charla.
  const [versiones, setVersiones] = useState<Version[] | null>(null);
  const [versionesError, setVersionesError] = useState<string | null>(null);
  const [trayendo, setTrayendo] = useState<number | null>(null);
  // Versión cuyos textos se cargaron en el editor (para "volver atrás").
  const [base, setBase] = useState<number | null>(null);

  // Charla: `eventos` es opaco, se manda tal cual y se reemplaza por el que vuelve.
  const [eventos, setEventos] = useState<unknown[] | null>(null);
  const charlaId = useRef(0);
  const [mensajes, setMensajes] = useState<Mensaje[]>([]);
  const [charlaError, setCharlaError] = useState<string | null>(null);
  const [iniciando, setIniciando] = useState(true);
  const [escribiendo, setEscribiendo] = useState(false);
  const [input, setInput] = useState("");
  const finRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const sucio =
    !!guardado &&
    !!borrador &&
    ARCHIVOS.some(({ key }) => guardado[key] !== borrador[key]);

  /** 401 → volver a entrar, 403 → no es para vos. Devuelve true si lo manejó. */
  const manejarAuth = useCallback(
    (status: number) => {
      if (status === 401) {
        router.replace("/login");
        return true;
      }
      if (status === 403) {
        setProhibido(true);
        return true;
      }
      return false;
    },
    [router],
  );

  const cargarTextos = useCallback(async () => {
    try {
      const { status, ok, data } = await api("/api/kari");
      if (manejarAuth(status)) return;
      if (!ok) return setCargaError(detalle(data, status));
      setCargaError(null);
      const textos = { agent_yml: data.agent_yml, memory_yml: data.memory_yml, skill_md: data.skill_md };
      setGuardado(textos);
      setBorrador(textos);
      setMeta({ version_id: data.version_id, guardado_por: data.guardado_por, guardado_en: data.guardado_en });
    } catch {
      setCargaError("No se pudo conectar");
    }
  }, [manejarAuth]);

  const cargarVersiones = useCallback(async () => {
    try {
      const { status, ok, data } = await api("/api/kari/versiones");
      if (manejarAuth(status)) return;
      if (!ok) return setVersionesError(detalle(data, status));
      setVersionesError(null);
      setVersiones(data);
    } catch {
      setVersionesError("No se pudo conectar");
    }
  }, [manejarAuth]);

  // Pide una charla nueva; sólo toca el estado después de la respuesta.
  const pedirCharla = useCallback(async () => {
    const id = ++charlaId.current;
    try {
      const { status, ok, data } = await api("/api/kari/charlas", { method: "POST" });
      if (id !== charlaId.current) return;
      if (manejarAuth(status)) return;
      if (status === 409) return setCharlaError("La cuenta de Paula no tiene ficha vigente.");
      if (!ok) return setCharlaError(detalle(data, status));
      setEventos(data.eventos);
      setMensajes([{ id: nextId++, de: "kari", textos: data.textos, bienvenida: true }]);
    } catch {
      if (id === charlaId.current) setCharlaError("No se pudo conectar");
    } finally {
      if (id === charlaId.current) setIniciando(false);
    }
  }, [manejarAuth]);

  useEffect(() => {
    // Las dos sólo tocan el estado después del await: no hay render en cascada.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    cargarTextos();
    cargarVersiones();
    pedirCharla();
  }, [cargarTextos, cargarVersiones, pedirCharla]);

  /** Volver atrás = cargar y guardar: esto sólo trae los textos al editor. */
  async function cargarVersion(id: number) {
    if (trayendo !== null) return;
    if (sucio && !window.confirm("Tenés cambios sin guardar. ¿Reemplazarlos con los textos de esa versión?")) {
      return;
    }
    setTrayendo(id);
    setVersionesError(null);
    try {
      const { status, ok, data } = await api(`/api/kari/versiones/${id}`);
      if (manejarAuth(status)) return;
      if (status === 404) return setVersionesError(`La versión v${id} no existe.`);
      if (!ok) return setVersionesError(detalle(data, status));
      setBorrador({ agent_yml: data.agent_yml, memory_yml: data.memory_yml, skill_md: data.skill_md });
      setBase(id);
      setGuardarError(null);
    } catch {
      setVersionesError("No se pudo conectar");
    } finally {
      setTrayendo(null);
    }
  }

  function charlaNueva() {
    setEventos(null);
    setMensajes([]);
    setCharlaError(null);
    setEscribiendo(false);
    setIniciando(true);
    pedirCharla();
  }

  useEffect(() => {
    finRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [mensajes, escribiendo]);

  useEffect(() => {
    if (!escribiendo) inputRef.current?.focus();
  }, [escribiendo]);

  // Avisar antes de cerrar con cambios sin guardar.
  useEffect(() => {
    if (!sucio) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [sucio]);

  const guardar = useCallback(async () => {
    if (!borrador || guardando) return;
    const enviado = borrador;
    setGuardando(true);
    setGuardarError(null);
    try {
      const { status, ok, data } = await api("/api/kari", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(enviado),
      });
      if (manejarAuth(status)) return;
      if (!ok) {
        const msg = detalle(data, status);
        // El motor antepone el archivo ("agent.yml: …"): ir a esa pestaña.
        const archivo = ARCHIVOS.find(({ label }) => msg.startsWith(`${label}:`));
        if (archivo) setPestana(archivo.key);
        return setGuardarError(msg);
      }
      setGuardado(enviado);
      setBase(null);
      cargarVersiones();
      setMeta({ version_id: data.version_id, guardado_por: nombre || null, guardado_en: new Date().toISOString() });
    } catch {
      setGuardarError("No se pudo conectar");
    } finally {
      setGuardando(false);
    }
  }, [borrador, guardando, manejarAuth, nombre, cargarVersiones]);

  // Cmd/Ctrl+S guarda.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "s") {
        e.preventDefault();
        if (sucio) guardar();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [guardar, sucio]);

  async function enviar() {
    const texto = input.trim();
    if (!texto || escribiendo || !eventos) return;
    const id = charlaId.current;
    setInput("");
    setMensajes((m) => [...m, { id: nextId++, de: "martin", texto }]);
    setEscribiendo(true);
    let respuesta: Mensaje;
    try {
      const { status, ok, data } = await api("/api/kari/turno", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventos, mensaje: texto }),
      });
      if (id !== charlaId.current) return;
      if (manejarAuth(status)) return;
      if (ok) {
        setEventos(data.eventos);
        respuesta = {
          id: nextId++,
          de: "kari",
          textos: data.textos ?? [],
          version_id: data.version_id,
          herramientas: data.herramientas ?? [],
          error: data.error,
        };
      } else {
        respuesta = { id: nextId++, de: "kari", textos: [], error: detalle(data, status) };
      }
    } catch {
      if (id !== charlaId.current) return;
      respuesta = { id: nextId++, de: "kari", textos: [], error: "No se pudo conectar" };
    }
    setMensajes((m) => [...m, respuesta]);
    setEscribiendo(false);
  }

  async function salir() {
    await fetch("/api/sesion", { method: "DELETE" });
    router.replace("/login");
  }

  if (prohibido) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-zinc-400">
        <p>Kari_v3 no está habilitada para tu rol.</p>
        <button onClick={salir} className="text-zinc-200 underline">
          Entrar con otra cuenta
        </button>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col">
      <header className="flex items-center justify-between border-b border-zinc-800 px-5 py-3">
        <h1 className="text-sm font-semibold">Kari_v3</h1>
        <div className="flex items-center gap-4 text-xs text-zinc-500">
          {nombre && <span>{nombre}</span>}
          <button onClick={salir} className="hover:text-zinc-200">
            Salir
          </button>
        </div>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-[3fr_2fr]">
        {/* Editor */}
        <section className="flex min-h-0 flex-col border-r border-zinc-800">
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-zinc-800 pl-2 pr-4">
            <div role="tablist" className="flex">
              {ARCHIVOS.map(({ key, label }) => {
                const activa = pestana === key;
                const cambiado = !!guardado && !!borrador && guardado[key] !== borrador[key];
                return (
                  <button
                    key={key}
                    role="tab"
                    aria-selected={activa}
                    onClick={() => setPestana(key)}
                    className={`-mb-px border-b-2 px-3 py-3 font-mono text-xs transition-colors ${
                      activa
                        ? "border-zinc-100 text-zinc-100"
                        : "border-transparent text-zinc-500 hover:text-zinc-300"
                    }`}
                  >
                    {label}
                    {cambiado && <span className="text-amber-400"> •</span>}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-3">
              <Historial
                meta={meta}
                versiones={versiones}
                error={versionesError}
                trayendo={trayendo}
                base={sucio ? base : null}
                onElegir={cargarVersion}
              />
              {sucio && <span className="text-xs text-amber-400">Sin guardar</span>}
              <button
                onClick={guardar}
                disabled={!sucio || guardando}
                title="Cmd/Ctrl+S"
                className={`rounded-md px-4 py-1.5 text-sm font-medium transition-colors ${
                  sucio
                    ? "bg-amber-400 text-zinc-950 hover:bg-amber-300"
                    : "bg-zinc-800 text-zinc-500"
                } disabled:cursor-not-allowed`}
              >
                {guardando ? "Guardando…" : "Guardar"}
              </button>
            </div>
          </div>

          {versionesError && (
            <p className="shrink-0 whitespace-pre-wrap border-b border-zinc-800 px-5 py-2 text-xs text-red-400">
              {versionesError}
            </p>
          )}

          {sucio && base !== null && versiones?.[0]?.version_id !== base && (
            <div className="shrink-0 border-b border-zinc-800 bg-amber-400/10 px-5 py-2 text-xs text-amber-300">
              Textos de v{base} en el editor. Guardá para que la charla conteste con ellos (queda como
              versión nueva).
            </div>
          )}

          {guardarError && (
            <pre className="max-h-48 shrink-0 overflow-auto whitespace-pre-wrap border-b border-red-900 bg-red-950/40 px-5 py-3 font-mono text-xs text-red-300">
              {guardarError}
            </pre>
          )}

          {cargaError ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 text-sm text-red-400">
              <p className="whitespace-pre-wrap">{cargaError}</p>
              <button onClick={() => { setCargaError(null); cargarTextos(); }} className="text-zinc-300 underline">
                Reintentar
              </button>
            </div>
          ) : !borrador ? (
            <div className="flex flex-1 items-center justify-center text-sm text-zinc-500">Cargando…</div>
          ) : (
            <textarea
              key={pestana}
              role="tabpanel"
              aria-label={ARCHIVOS.find((a) => a.key === pestana)?.label}
              value={borrador[pestana]}
              onChange={(e) => setBorrador({ ...borrador, [pestana]: e.target.value })}
              spellCheck={false}
              className="min-h-0 flex-1 resize-none bg-zinc-950 px-5 py-4 font-mono text-[13px] leading-relaxed outline-none"
            />
          )}
        </section>

        {/* Charla */}
        <section className="flex min-h-0 flex-col">
          <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-2.5">
            <span className="text-xs text-zinc-500">
              Charla con la ficha de Paula · contesta con lo guardado
            </span>
            <button
              onClick={charlaNueva}
              disabled={iniciando}
              className="rounded-md border border-zinc-700 px-3 py-1.5 text-sm hover:bg-zinc-800 disabled:opacity-50"
            >
              Charla nueva
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
            <div className="space-y-4">
              {iniciando && <p className="text-sm text-zinc-500">Arrancando charla…</p>}
              {charlaError && (
                <p className="whitespace-pre-wrap text-sm text-red-400">{charlaError}</p>
              )}
              {mensajes.map((m) =>
                m.de === "martin" ? (
                  <div key={m.id} className="flex justify-end">
                    <div className="max-w-[80%] whitespace-pre-wrap rounded-2xl bg-zinc-100 px-4 py-2 text-sm text-zinc-900">
                      {m.texto}
                    </div>
                  </div>
                ) : (
                  <RespuestaKari key={m.id} m={m} />
                ),
              )}
              {escribiendo && <p className="text-sm text-zinc-500">Kari está escribiendo…</p>}
              <div ref={finRef} />
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              enviar();
            }}
            className="flex gap-2 border-t border-zinc-800 px-5 py-4"
          >
            <textarea
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  enviar();
                }
              }}
              disabled={escribiendo || !eventos}
              maxLength={2000}
              rows={2}
              placeholder="Escribile a Kari como si fueras una clienta…"
              className="flex-1 resize-none rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm outline-none placeholder:text-zinc-600 focus:border-zinc-600 disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={!input.trim() || escribiendo || !eventos}
              className="rounded-lg bg-zinc-100 px-4 text-sm font-medium text-zinc-900 disabled:opacity-40"
            >
              Enviar
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}

function Historial({
  meta,
  versiones,
  error,
  trayendo,
  base,
  onElegir,
}: {
  meta: Meta | null;
  versiones: Version[] | null;
  error: string | null;
  trayendo: number | null;
  base: number | null;
  onElegir: (id: number) => void;
}) {
  const [abierto, setAbierto] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!abierto) return;
    const click = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setAbierto(false);
    };
    const tecla = (e: KeyboardEvent) => e.key === "Escape" && setAbierto(false);
    document.addEventListener("mousedown", click);
    document.addEventListener("keydown", tecla);
    return () => {
      document.removeEventListener("mousedown", click);
      document.removeEventListener("keydown", tecla);
    };
  }, [abierto]);

  const etiqueta = !meta ? "…" : meta.version_id === null ? "repo" : `v${meta.version_id}`;

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setAbierto((a) => !a)}
        aria-expanded={abierto}
        className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs transition-colors hover:bg-zinc-800 ${
          error ? "border-red-900 text-red-400" : "border-zinc-800 text-zinc-300"
        }`}
      >
        <span className="font-mono">{etiqueta}</span>
        {meta?.version_id !== null && meta && <span className="text-emerald-400">actual</span>}
        <span className="text-zinc-500">▾</span>
      </button>

      {abierto && (
        <div className="absolute right-0 top-full z-10 mt-1 w-80 rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 shadow-xl">
          <div className="px-2 pb-1.5 pt-1 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
            Historial
          </div>
          {versiones === null ? (
            <p className="px-2 py-1 text-xs text-zinc-500">{error ? "No se pudo cargar." : "Cargando…"}</p>
          ) : versiones.length === 0 ? (
            <p className="px-2 py-1 text-xs text-zinc-500">
              Nadie guardó todavía: la charla usa los textos del repo.
            </p>
          ) : (
            <ul className="max-h-80 space-y-0.5 overflow-y-auto">
              {versiones.map((v, i) => (
                <li key={v.version_id}>
                  <button
                    onClick={() => {
                      setAbierto(false);
                      onElegir(v.version_id);
                    }}
                    disabled={trayendo !== null}
                    className={`flex w-full items-center gap-3 rounded px-2 py-1.5 text-left text-xs transition-colors hover:bg-zinc-800 disabled:cursor-wait ${
                      base === v.version_id ? "bg-zinc-800" : ""
                    }`}
                  >
                    <span className="w-10 font-mono text-zinc-200">v{v.version_id}</span>
                    <span className="flex-1 truncate text-zinc-400">
                      {v.guardado_por ?? "—"} · {formatFecha(v.guardado_en)}
                    </span>
                    {i === 0 && (
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400">
                        actual
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="border-t border-zinc-800 px-2 pb-1 pt-2 text-[11px] text-zinc-500">
            Elegir una versión la trae al editor. Guardar la vuelve la actual.
          </p>
        </div>
      )}
      {trayendo !== null && (
        <span className="absolute right-0 top-full mt-1 whitespace-nowrap text-[11px] text-zinc-500">
          trayendo v{trayendo}…
        </span>
      )}
    </div>
  );
}

function RespuestaKari({ m }: { m: Extract<Mensaje, { de: "kari" }> }) {
  const version = m.bienvenida
    ? "bienvenida"
    : m.version_id === undefined
      ? null
      : m.version_id === null
        ? "repo"
        : `v${m.version_id}`;

  return (
    <div className="flex flex-col items-start gap-1.5">
      {m.textos.map((t, i) => (
        <div
          key={i}
          className="max-w-[80%] whitespace-pre-wrap rounded-2xl bg-zinc-800 px-4 py-2 text-sm"
        >
          {t}
        </div>
      ))}
      {m.error && (
        <pre className="max-w-full whitespace-pre-wrap rounded-md border border-red-900 bg-red-950/40 px-3 py-2 font-mono text-xs text-red-300">
          {m.error}
        </pre>
      )}
      {(version || (m.herramientas && m.herramientas.length > 0)) && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-[11px] text-zinc-500">
          {version && <span className="font-mono">{version}</span>}
          {m.herramientas?.map((h, i) => (
            <details key={i} className="group">
              <summary className="cursor-pointer list-none rounded bg-zinc-900 px-1.5 py-0.5 font-mono hover:text-zinc-300">
                {h.nombre}
              </summary>
              <pre className="mt-1 max-w-xl overflow-auto whitespace-pre-wrap rounded bg-zinc-900 p-2 text-zinc-400">
                {`args: ${JSON.stringify(h.args, null, 2)}\n\nresultado: ${
                  typeof h.resultado === "string" ? h.resultado : JSON.stringify(h.resultado, null, 2)
                }`}
              </pre>
            </details>
          ))}
        </div>
      )}
    </div>
  );
}
