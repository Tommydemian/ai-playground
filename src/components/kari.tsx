"use client";

import type { EditorView } from "@codemirror/view";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorArchivo } from "@/components/editor-archivo";
import {
  arreglarTabs,
  camposDeMemoria,
  limpiarErrorMotor,
  tieneTabsAlInicio,
  traducirErrorMotor,
  ubicarErrorMotor,
  erroresCuestionario,
  validarAgent,
  validarCuestionario,
  validarMemory,
  validarSkill,
  type Problema,
} from "@/lib/validar";

type Textos = { agent_yml: string; memory_yml: string; skill_md: string };
type Pestana = keyof Textos | "cuestionario";
type Cuestionario = { revision_no: number | null; yaml: string };
type Meta = { version_id: number | null; guardado_por: string | null; guardado_en: string | null };
type Version = { version_id: number; guardado_por: string | null; guardado_en: string };
type Ficha = {
  version_no: number;
  secciones: {
    id: number;
    titulo: string;
    seccion: string;
    data: { clave: string; valor: unknown }[];
    texts: { campo: string; texto: string }[];
  }[];
  notas: { seccion: string; motivo: string; texto: string }[];
  bienvenida: string;
};
type Herramienta = { nombre: string; args: unknown; resultado: unknown };

type Mensaje =
  // `foto` es el data URL que se mandó: se muestra desde el browser, no se le pide al back.
  | { id: number; de: "martin"; texto: string; foto?: string }
  | {
      id: number;
      de: "kari";
      textos: string[];
      bienvenida?: boolean;
      version_id?: number | null;
      herramientas?: Herramienta[];
      error?: string | null;
    };

const ARCHIVOS: { key: keyof Textos; label: string; tipo: "yaml" | "md" }[] = [
  { key: "agent_yml", label: "agent.yml", tipo: "yaml" },
  { key: "memory_yml", label: "memory.yml", tipo: "yaml" },
  { key: "skill_md", label: "skill.md", tipo: "md" },
];

const SIN_PROBLEMAS: Record<keyof Textos, Problema[]> = { agent_yml: [], memory_yml: [], skill_md: [] };
const NINGUNO = new Set<string>();

// Tope del back para `foto` (largo del data URL como string).
const FOTO_MAX = 8 * 1024 * 1024;

let nextId = 1;

/** Lee un archivo de imagen como data URL. */
function leerFoto(archivo: File) {
  return new Promise<string>((resolve, reject) => {
    const lector = new FileReader();
    lector.onload = () => resolve(lector.result as string);
    lector.onerror = () => reject(lector.error);
    lector.readAsDataURL(archivo);
  });
}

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
  const [pestana, setPestana] = useState<Pestana>("agent_yml");
  // La última pestaña de texto, para lo que cuelga de ella cuando se mira el cuestionario.
  const archivo: keyof Textos = pestana === "cuestionario" ? "agent_yml" : pestana;

  // Cuestionario de Paula: va aparte de los textos, con su propio Guardar.
  const [cuestGuardado, setCuestGuardado] = useState<Cuestionario | null>(null);
  const [cuestBorrador, setCuestBorrador] = useState<string | null>(null);
  const [cuestCargaError, setCuestCargaError] = useState<string | null>(null);
  const [generando, setGenerando] = useState(false);
  const [cuestError, setCuestError] = useState<{ status: number; mensaje: string; yaml: string } | null>(null);
  const [fichaLista, setFichaLista] = useState<number | null>(null);

  // Historial: la primera de la lista es la que contesta la charla.
  const [versiones, setVersiones] = useState<Version[] | null>(null);
  const [versionesError, setVersionesError] = useState<string | null>(null);
  const [trayendo, setTrayendo] = useState<number | null>(null);
  // Versión cuyos textos se cargaron en el editor (para "volver atrás").
  const [base, setBase] = useState<number | null>(null);
  // «Traer la Kari del repo»: versión nueva con los textos deployados.
  const [trayendoRepo, setTrayendoRepo] = useState(false);
  const [repoAviso, setRepoAviso] = useState<string | null>(null);

  // Charla: `eventos` es opaco, se manda tal cual y se reemplaza por el que vuelve.
  const [eventos, setEventos] = useState<unknown[] | null>(null);
  const charlaId = useRef(0);
  const [mensajes, setMensajes] = useState<Mensaje[]>([]);
  const [escribiendo, setEscribiendo] = useState(false);
  const [input, setInput] = useState("");
  // Foto adjunta al próximo mensaje, como data URL. Va sola o con texto.
  const [foto, setFoto] = useState<string | null>(null);
  const [fotoError, setFotoError] = useState<string | null>(null);
  const fotoRef = useRef<HTMLInputElement>(null);
  const [panel, setPanel] = useState<"charla" | "ficha">("charla");
  // La ficha con la que nace la charla: se vuelve a pedir cada vez que se abre una.
  const [ficha, setFicha] = useState<Ficha | null>(null);
  const [fichaError, setFichaError] = useState<string | null>(null);
  const fichaPedido = useRef(0);
  const finRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Validación mientras se escribe: las mismas reglas que el loader del motor.
  // skill.md mira memory.yml para saber qué @memory.project.* existen.
  const memoriaTexto = borrador?.memory_yml;
  const validadores = useMemo(() => {
    const campos = memoriaTexto !== undefined ? camposDeMemoria(memoriaTexto) : NINGUNO;
    return {
      agent_yml: validarAgent,
      memory_yml: validarMemory,
      skill_md: (t: string) => validarSkill(t, campos),
    };
  }, [memoriaTexto]);
  const problemas = useMemo(
    () =>
      borrador
        ? {
            agent_yml: validadores.agent_yml(borrador.agent_yml),
            memory_yml: validadores.memory_yml(borrador.memory_yml),
            skill_md: validadores.skill_md(borrador.skill_md),
          }
        : SIN_PROBLEMAS,
    [borrador, validadores],
  );
  const errores = ARCHIVOS.reduce(
    (n, { key }) => n + problemas[key].filter((p) => p.nivel === "error").length,
    0,
  );

  const cuestProblemas = useMemo(
    () => (cuestBorrador === null ? [] : validarCuestionario(cuestBorrador)),
    [cuestBorrador],
  );
  const cuestErrores = cuestProblemas.filter((p) => p.nivel === "error").length;
  const cuestSucio = !!cuestGuardado && cuestBorrador !== null && cuestBorrador !== cuestGuardado.yaml;

  const vistas = useRef<Partial<Record<Pestana, EditorView>>>({});

  /** Lleva el cursor a una línea (1-based) de un archivo y la centra. */
  function irALinea(key: Pestana, linea: number) {
    setPestana(key);
    requestAnimationFrame(() => {
      const v = vistas.current[key];
      if (!v) return;
      const l = v.state.doc.line(Math.min(Math.max(linea, 1), v.state.doc.lines));
      v.dispatch({ selection: { anchor: l.from }, scrollIntoView: true });
      v.focus();
    });
  }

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

  const cargarFicha = useCallback(async () => {
    const pedido = ++fichaPedido.current;
    try {
      const { status, ok, data } = await api("/api/kari/ficha");
      if (pedido !== fichaPedido.current) return;
      if (manejarAuth(status)) return;
      if (!ok) {
        setFicha(null);
        return setFichaError(status === 409 ? "La cuenta de Paula no tiene ficha vigente." : detalle(data, status));
      }
      setFichaError(null);
      setFicha(data);
    } catch {
      if (pedido === fichaPedido.current) setFichaError("No se pudo conectar");
    }
  }, [manejarAuth]);

  const cargarCuestionario = useCallback(async () => {
    try {
      const { status, ok, data } = await api("/api/kari/cuestionario");
      if (manejarAuth(status)) return;
      if (!ok)
        return setCuestCargaError(status === 409 ? "La cuenta de Paula no tiene cuestionario." : detalle(data, status));
      setCuestCargaError(null);
      setCuestGuardado({ revision_no: data.revision_no, yaml: data.yaml });
      setCuestBorrador(data.yaml);
    } catch {
      setCuestCargaError("No se pudo conectar");
    }
  }, [manejarAuth]);

  /**
   * Revisión nueva → Redactor → ficha aceptada; tarda hasta 30 s. El 422 no
   * escribe nada; el 503 deja el cuestionario guardado y la ficha de antes.
   */
  const guardarCuestionario = useCallback(async () => {
    if (cuestBorrador === null || generando || cuestErrores > 0) return;
    const enviado = cuestBorrador;
    setGenerando(true);
    setCuestError(null);
    setFichaLista(null);
    try {
      const { status, ok, data } = await api("/api/kari/cuestionario", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ yaml: enviado }),
      });
      if (manejarAuth(status)) return;
      if (!ok) return setCuestError({ status, mensaje: detalle(data, status), yaml: enviado });
      setFichaLista(data.ficha_version_no);
      await Promise.all([cargarCuestionario(), cargarFicha()]);
    } catch {
      setCuestError({ status: 0, mensaje: "No se pudo conectar", yaml: enviado });
    } finally {
      setGenerando(false);
    }
  }, [cuestBorrador, generando, cuestErrores, manejarAuth, cargarCuestionario, cargarFicha]);

  useEffect(() => {
    // Las cuatro sólo tocan el estado después del await: no hay render en cascada.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    cargarTextos();
    cargarVersiones();
    cargarFicha();
    cargarCuestionario();
  }, [cargarTextos, cargarVersiones, cargarFicha, cargarCuestionario]);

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

  /**
   * Versión nueva con agent.yml, memory.yml y la skill tal como están en el
   * repo deployado. Desde ahí es la que contesta; lo anterior queda en su versión.
   */
  async function traerDelRepo() {
    if (trayendoRepo || trayendo !== null || guardando) return;
    const aviso = sucio
      ? "Tenés cambios sin guardar que se van a perder. ¿Crear una versión nueva con los textos del repo?"
      : "Se crea una versión nueva con los textos del repo y pasa a ser la que contesta. ¿Seguir?";
    if (!window.confirm(aviso)) return;
    setTrayendoRepo(true);
    setRepoAviso(null);
    setVersionesError(null);
    try {
      const { status, ok, data } = await api("/api/kari/versiones/desde-repo", { method: "POST" });
      if (manejarAuth(status)) return;
      if (!ok) return setVersionesError(detalle(data, status));
      setBase(null);
      setGuardarError(null);
      await Promise.all([cargarTextos(), cargarVersiones()]);
      setRepoAviso(`v${data.version_id} creada con los textos del repo`);
    } catch {
      setVersionesError("No se pudo conectar");
    } finally {
      setTrayendoRepo(false);
    }
  }

  /** Vacía la charla: el próximo mensaje vuelve a ser un disparador. */
  function charlaNueva() {
    charlaId.current++; // descarta una respuesta que esté en camino
    setEventos(null);
    setMensajes([]);
    setEscribiendo(false);
    quitarFoto();
    cargarFicha();
  }

  function quitarFoto() {
    setFoto(null);
    setFotoError(null);
    if (fotoRef.current) fotoRef.current.value = "";
  }

  async function elegirFoto(archivo: File | undefined) {
    if (!archivo) return;
    setFotoError(null);
    if (!archivo.type.startsWith("image/")) {
      return setFotoError("Eso no es una imagen.");
    }
    try {
      const dataUrl = await leerFoto(archivo);
      if (dataUrl.length > FOTO_MAX) {
        if (fotoRef.current) fotoRef.current.value = "";
        return setFotoError("La foto pesa más de 8 MB: probá con una más chica.");
      }
      setFoto(dataUrl);
    } catch {
      setFotoError("No se pudo leer el archivo.");
    }
  }

  useEffect(() => {
    finRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [mensajes, escribiendo]);

  useEffect(() => {
    if (!escribiendo) inputRef.current?.focus();
  }, [escribiendo]);

  useEffect(() => {
    vistas.current[pestana]?.requestMeasure();
  }, [pestana]);

  // Avisar antes de cerrar con cambios sin guardar.
  useEffect(() => {
    if (!sucio && !cuestSucio && !generando) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [sucio, cuestSucio, generando]);

  const guardar = useCallback(async () => {
    if (!borrador || guardando || errores > 0) return;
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
        const { archivo } = ubicarErrorMotor(msg);
        if (archivo) setPestana(archivo);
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
  }, [borrador, guardando, errores, manejarAuth, nombre, cargarVersiones]);

  // Cmd/Ctrl+S guarda.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "s") {
        e.preventDefault();
        if (pestana === "cuestionario") {
          if (cuestSucio) guardarCuestionario();
        } else if (sucio) guardar();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [guardar, sucio, pestana, cuestSucio, guardarCuestionario]);

  async function enviar() {
    const texto = input.trim();
    // Sin log, la charla todavía no existe: este mensaje es el disparador que la abre.
    const abre = eventos === null;
    // El disparador es sólo texto; en un turno alcanza con texto o foto.
    const fotoEnviada = abre ? null : foto;
    if ((!texto && !fotoEnviada) || escribiendo) return;
    const id = charlaId.current;
    setInput("");
    quitarFoto();
    setMensajes((m) => [...m, { id: nextId++, de: "martin", texto, ...(fotoEnviada ? { foto: fotoEnviada } : {}) }]);
    setEscribiendo(true);
    if (abre) cargarFicha(); // la ficha con la que nace esta charla
    let respuesta: Mensaje;
    try {
      const { status, ok, data } = await api(abre ? "/api/kari/charlas" : "/api/kari/turno", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          abre
            ? { disparador: texto }
            : { eventos, ...(texto ? { mensaje: texto } : {}), ...(fotoEnviada ? { foto: fotoEnviada } : {}) },
        ),
      });
      if (id !== charlaId.current) return;
      if (manejarAuth(status)) return;
      if (ok && abre) {
        setEventos(data.eventos);
        respuesta = { id: nextId++, de: "kari", textos: data.textos ?? [], bienvenida: true };
      } else if (abre && status === 409) {
        respuesta = { id: nextId++, de: "kari", textos: [], error: "La cuenta de Paula no tiene ficha vigente." };
      } else if (ok) {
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
                    {problemas[key].length > 0 ? (
                      <span
                        className={`ml-1.5 rounded-full px-1.5 text-[10px] ${
                          problemas[key].some((p) => p.nivel === "error")
                            ? "bg-red-500/20 text-red-400"
                            : "bg-amber-400/20 text-amber-300"
                        }`}
                      >
                        {problemas[key].length}
                      </span>
                    ) : (
                      cambiado && <span className="text-amber-400"> •</span>
                    )}
                  </button>
                );
              })}
              <span className="mx-2 my-3 w-px bg-zinc-800" />
              <button
                role="tab"
                aria-selected={pestana === "cuestionario"}
                onClick={() => setPestana("cuestionario")}
                title="Lo que Paula contestó: de acá sale la ficha que lee Kari"
                className={`-mb-px border-b-2 px-3 py-3 font-mono text-xs transition-colors ${
                  pestana === "cuestionario"
                    ? "border-zinc-100 text-zinc-100"
                    : "border-transparent text-zinc-500 hover:text-zinc-300"
                }`}
              >
                cuestionario
                {cuestProblemas.length > 0 ? (
                  <span
                    className={`ml-1.5 rounded-full px-1.5 text-[10px] ${
                      cuestErrores > 0 ? "bg-red-500/20 text-red-400" : "bg-amber-400/20 text-amber-300"
                    }`}
                  >
                    {cuestProblemas.length}
                  </span>
                ) : (
                  cuestSucio && <span className="text-amber-400"> •</span>
                )}
              </button>
            </div>
            {pestana === "cuestionario" ? (
              <div className="flex items-center gap-3">
                {cuestGuardado?.revision_no != null && (
                  <span className="font-mono text-xs text-zinc-500">revisión {cuestGuardado.revision_no}</span>
                )}
                {cuestSucio && cuestErrores === 0 && !generando && (
                  <span className="text-xs text-amber-400">Sin guardar</span>
                )}
                <button
                  onClick={guardarCuestionario}
                  disabled={!cuestSucio || generando || cuestErrores > 0}
                  title={cuestErrores > 0 ? "Arreglá los errores marcados en rojo para poder guardar" : "Cmd/Ctrl+S"}
                  className={`rounded-md px-4 py-1.5 text-sm font-medium transition-colors ${
                    generando
                      ? "bg-zinc-800 text-zinc-300"
                      : cuestErrores > 0
                        ? "bg-red-500/15 text-red-300"
                        : cuestSucio
                          ? "bg-amber-400 text-zinc-950 hover:bg-amber-300"
                          : "bg-zinc-800 text-zinc-500"
                  } disabled:cursor-not-allowed`}
                >
                  {generando
                    ? "Generando ficha…"
                    : cuestErrores > 0
                      ? `Arreglá ${cuestErrores === 1 ? "1 error" : `${cuestErrores} errores`} para guardar`
                      : "Guardar"}
                </button>
              </div>
            ) : (
            <div className="flex items-center gap-3">
              <Historial
                meta={meta}
                versiones={versiones}
                error={versionesError}
                trayendo={trayendo}
                base={sucio ? base : null}
                onElegir={cargarVersion}
              />
              <button
                onClick={traerDelRepo}
                disabled={trayendoRepo || trayendo !== null || guardando}
                title="Crea una versión nueva con agent.yml, memory.yml y la skill tal como están deployados"
                className="rounded-md border border-zinc-800 px-2.5 py-1.5 text-xs text-zinc-300 transition-colors hover:bg-zinc-800 disabled:cursor-wait disabled:opacity-50"
              >
                {trayendoRepo ? "Trayendo…" : "Traer la Kari del repo"}
              </button>
              {sucio && errores === 0 && <span className="text-xs text-amber-400">Sin guardar</span>}
              <button
                onClick={guardar}
                disabled={!sucio || guardando || errores > 0}
                title={errores > 0 ? "Arreglá los errores marcados en rojo para poder guardar" : "Cmd/Ctrl+S"}
                className={`rounded-md px-4 py-1.5 text-sm font-medium transition-colors ${
                  errores > 0
                    ? "bg-red-500/15 text-red-300"
                    : sucio
                      ? "bg-amber-400 text-zinc-950 hover:bg-amber-300"
                      : "bg-zinc-800 text-zinc-500"
                } disabled:cursor-not-allowed`}
              >
                {guardando
                  ? "Guardando…"
                  : errores > 0
                    ? `Arreglá ${errores === 1 ? "1 error" : `${errores} errores`} para guardar`
                    : "Guardar"}
              </button>
            </div>
            )}
          </div>

          {/* Cuestionario de Paula */}
          <div className={pestana === "cuestionario" ? "contents" : "hidden"}>
            <p className="shrink-0 border-b border-zinc-800 px-5 py-2 text-xs text-zinc-500">
              De acá sale la ficha de Paula: las tools de Kari leen precios, zonas y horarios. Guardar genera una
              ficha nueva. La dirección exacta y cómo llegar no están acá y se conservan solas.
            </p>
            {generando && (
              <p className="shrink-0 border-b border-zinc-800 bg-zinc-900 px-5 py-2 text-xs text-zinc-300">
                Guardando el cuestionario y armando la ficha nueva. Puede tardar hasta 30 segundos…
              </p>
            )}
            {fichaLista !== null && !generando && (
              <div className="flex shrink-0 items-center justify-between gap-3 border-b border-emerald-900 bg-emerald-950/40 px-5 py-2 text-xs text-emerald-300">
                <span>Ficha v{fichaLista} lista: abrí una charla nueva para usarla.</span>
                <div className="flex gap-2">
                  {mensajes.length > 0 && (
                    <button
                      onClick={() => {
                        charlaNueva();
                        setPanel("charla");
                        setFichaLista(null);
                      }}
                      className="rounded bg-emerald-500/20 px-2 py-0.5 text-emerald-200 hover:bg-emerald-500/30"
                    >
                      Charla nueva
                    </button>
                  )}
                  <button onClick={() => setFichaLista(null)} className="text-emerald-500 hover:text-emerald-300">
                    ✕
                  </button>
                </div>
              </div>
            )}
            {cuestError && (
              <ErrorCuestionarioPanel
                error={cuestError}
                generando={generando}
                onReintentar={guardarCuestionario}
                onIrALinea={(l) => irALinea("cuestionario", l)}
              />
            )}
            {cuestCargaError ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 text-sm text-red-400">
                <p className="whitespace-pre-wrap">{cuestCargaError}</p>
                <button
                  onClick={() => {
                    setCuestCargaError(null);
                    cargarCuestionario();
                  }}
                  className="text-zinc-300 underline"
                >
                  Reintentar
                </button>
              </div>
            ) : cuestBorrador === null ? (
              <div className="flex flex-1 items-center justify-center text-sm text-zinc-500">Cargando…</div>
            ) : (
              <>
                <div role="tabpanel" aria-label="cuestionario" className="min-h-0 flex-1">
                  <EditorArchivo
                    valor={cuestBorrador}
                    tipo="yaml"
                    validar={validarCuestionario}
                    soloLectura={generando}
                    onCambio={setCuestBorrador}
                    onVista={(v) => {
                      vistas.current.cuestionario = v;
                    }}
                  />
                </div>
                <PanelProblemas
                  problemas={cuestProblemas}
                  hayTabs={tieneTabsAlInicio(cuestBorrador)}
                  onIr={(linea) => irALinea("cuestionario", linea)}
                  onArreglarTabs={() => setCuestBorrador((b) => (b === null ? b : arreglarTabs(b)))}
                />
              </>
            )}
          </div>

          {/* Textos de Kari */}
          <div className={pestana === "cuestionario" ? "hidden" : "contents"}>

          {versionesError && (
            <p className="shrink-0 whitespace-pre-wrap border-b border-zinc-800 px-5 py-2 text-xs text-red-400">
              {versionesError}
            </p>
          )}

          {repoAviso && (
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-emerald-900 bg-emerald-950/40 px-5 py-2 text-xs text-emerald-300">
              <span>{repoAviso}</span>
              <button onClick={() => setRepoAviso(null)} className="text-emerald-500 hover:text-emerald-300">
                ✕
              </button>
            </div>
          )}

          {sucio && base !== null && versiones?.[0]?.version_id !== base && (
            <div className="shrink-0 border-b border-zinc-800 bg-amber-400/10 px-5 py-2 text-xs text-amber-300">
              Textos de v{base} en el editor. Guardá para que la charla conteste con ellos (queda como
              versión nueva).
            </div>
          )}

          {guardarError && (
            <ErrorGuardar mensaje={guardarError} onIrALinea={irALinea} />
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
            <>
              {/* Los tres quedan montados para no perder el deshacer de cada archivo. */}
              {ARCHIVOS.map(({ key, label, tipo }) => (
                <div
                  key={key}
                  role="tabpanel"
                  aria-label={label}
                  className={pestana === key ? "min-h-0 flex-1" : "hidden"}
                >
                  <EditorArchivo
                    valor={borrador[key]}
                    tipo={tipo}
                    validar={validadores[key]}
                    onCambio={(v) => setBorrador((b) => (b ? { ...b, [key]: v } : b))}
                    onVista={(v) => {
                      vistas.current[key] = v;
                    }}
                  />
                </div>
              ))}
              <PanelProblemas
                problemas={problemas[archivo]}
                hayTabs={tieneTabsAlInicio(borrador[archivo])}
                onIr={(linea) => irALinea(archivo, linea)}
                onArreglarTabs={() =>
                  setBorrador((b) => (b ? { ...b, [archivo]: arreglarTabs(b[archivo]) } : b))
                }
              />
            </>
          )}
          </div>
        </section>

        {/* Charla */}
        <section className="flex min-h-0 flex-col">
          <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-2.5">
            <div className="flex gap-1">
              {(
                [
                  ["charla", "Charla"],
                  ["ficha", ficha ? `Ficha de Paula · v${ficha.version_no}` : "Ficha de Paula"],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  onClick={() => setPanel(k)}
                  className={`rounded-md px-3 py-1.5 text-sm ${
                    panel === k ? "bg-zinc-800 text-zinc-100" : "text-zinc-500 hover:text-zinc-300"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              onClick={charlaNueva}
              disabled={mensajes.length === 0}
              className="rounded-md border border-zinc-700 px-3 py-1.5 text-sm hover:bg-zinc-800 disabled:opacity-50"
            >
              Charla nueva
            </button>
          </div>

          {panel === "ficha" && (
            <FichaPaula
              ficha={ficha}
              error={fichaError}
              onReintentar={cargarFicha}
              onEditar={() => setPestana("cuestionario")}
            />
          )}

          <div className={`min-h-0 flex-1 overflow-y-auto px-5 py-5 ${panel === "charla" ? "" : "hidden"}`}>
            <div className="space-y-4">
              {mensajes.length === 0 && !escribiendo && (
                <p className="pt-10 text-center text-sm text-zinc-500">
                  Escribí como si fueras una clienta que llega por WhatsApp.
                  <br />
                  Tu primer mensaje abre la charla y Kari contesta con la bienvenida.
                </p>
              )}
              {mensajes.map((m) =>
                m.de === "martin" ? (
                  <div key={m.id} className="flex justify-end">
                    <div className="max-w-[80%] overflow-hidden rounded-2xl bg-zinc-100 text-sm text-zinc-900">
                      {m.foto && (
                        // eslint-disable-next-line @next/next/no-img-element -- data URL local, sin optimizar
                        <img src={m.foto} alt="Foto enviada" className="max-h-72 w-full object-cover" />
                      )}
                      {m.texto && <div className="whitespace-pre-wrap px-4 py-2">{m.texto}</div>}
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
            className={`flex flex-col gap-2 border-t border-zinc-800 px-5 py-4 ${panel === "charla" ? "" : "hidden"}`}
          >
            {(foto || fotoError) && (
              <div className="flex items-center gap-3 text-xs">
                {foto && (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element -- data URL local, sin optimizar */}
                    <img src={foto} alt="Foto a enviar" className="h-14 w-14 rounded-md object-cover" />
                    <span className="text-zinc-400">Foto lista para mandar{input.trim() ? "" : " sola"}.</span>
                    <button type="button" onClick={quitarFoto} className="text-zinc-500 hover:text-zinc-200">
                      Quitar
                    </button>
                  </>
                )}
                {fotoError && <span className="text-red-400">{fotoError}</span>}
              </div>
            )}
            <div className="flex gap-2">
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
              disabled={escribiendo}
              maxLength={2000}
              rows={2}
              placeholder="Escribile a Kari como si fueras una clienta…"
              className="flex-1 resize-none rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm outline-none placeholder:text-zinc-600 focus:border-zinc-600 disabled:opacity-50"
            />
            <input
              ref={fotoRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => elegirFoto(e.target.files?.[0])}
            />
            <button
              type="button"
              onClick={() => fotoRef.current?.click()}
              disabled={escribiendo || eventos === null}
              title={
                eventos === null
                  ? "Primero abrí la charla con un mensaje; la foto va en los turnos siguientes"
                  : "Adjuntar una foto"
              }
              aria-label="Adjuntar foto"
              className="rounded-lg border border-zinc-800 px-3 text-sm text-zinc-300 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
            >
              📎
            </button>
            <button
              type="submit"
              disabled={(!input.trim() && !(foto && eventos !== null)) || escribiendo}
              className="rounded-lg bg-zinc-100 px-4 text-sm font-medium text-zinc-900 disabled:opacity-40"
            >
              Enviar
            </button>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}

function valorLegible(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "boolean") return v ? "sí" : "no";
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (Array.isArray(v) && v.every((x) => typeof x !== "object" || x === null)) return v.join(", ");
  return JSON.stringify(v, null, 2);
}

function etiqueta(clave: string) {
  const t = clave.replaceAll("_", " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Lo que Kari sabe de Paula al abrir una charla. Sólo lectura. */
function FichaPaula({
  ficha,
  error,
  onReintentar,
  onEditar,
}: {
  ficha: Ficha | null;
  error: string | null;
  onReintentar: () => void;
  onEditar: () => void;
}) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 text-sm">
      {error ? (
        <div className="space-y-3">
          <p className="whitespace-pre-wrap text-red-400">{error}</p>
          <button onClick={onReintentar} className="rounded-md border border-zinc-700 px-3 py-1.5 hover:bg-zinc-800">
            Reintentar
          </button>
        </div>
      ) : !ficha ? (
        <p className="text-zinc-500">Cargando la ficha…</p>
      ) : (
        <div className="space-y-6">
          <div className="space-y-2 text-xs leading-relaxed text-zinc-500">
            <p>
              Ficha vigente v{ficha.version_no}. No se edita: es una copia del cuestionario, porque las tools de
              Kari leen precios, zonas y horarios de ahí. Una charla abierta sigue con la ficha con la que nació;
              para usar una nueva, tocá Charla nueva.
            </p>
            <button onClick={onEditar} className="rounded-md border border-zinc-700 px-2.5 py-1 text-zinc-300 hover:bg-zinc-800">
              Editar el cuestionario
            </button>
          </div>

          {ficha.bienvenida && (
            <div>
              <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-zinc-500">Bienvenida</h3>
              <p className="whitespace-pre-wrap rounded-lg bg-zinc-900 px-3 py-2 text-zinc-200">{ficha.bienvenida}</p>
            </div>
          )}

          {ficha.secciones.map((s) => (
            <section key={s.id} className="border-t border-zinc-800 pt-4">
              <h3 className="mb-2 font-medium text-zinc-100">{s.titulo}</h3>
              {s.data.length === 0 && s.texts.length === 0 && <p className="text-zinc-600">Vacía.</p>}
              {s.data.length > 0 && (
                <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-3 gap-y-1">
                  {s.data.map((d) => (
                    <div key={d.clave} className="contents">
                      <dt className="text-zinc-500">{etiqueta(d.clave)}</dt>
                      <dd className="whitespace-pre-wrap break-words text-zinc-200">{valorLegible(d.valor)}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {s.texts.map((t) => (
                <div key={t.campo} className="mt-3">
                  <p className="text-xs text-zinc-500">{etiqueta(t.campo)}</p>
                  <p className="whitespace-pre-wrap text-zinc-300">{t.texto}</p>
                </div>
              ))}
            </section>
          ))}

          {ficha.notas.length > 0 && (
            <section className="border-t border-zinc-800 pt-4">
              <h3 className="mb-2 font-medium text-zinc-100">Notas</h3>
              <ul className="space-y-2">
                {ficha.notas.map((n, i) => (
                  <li key={i} className="rounded-lg bg-zinc-900 px-3 py-2">
                    <p className="text-xs text-zinc-500">
                      {n.seccion} · {n.motivo}
                    </p>
                    <p className="whitespace-pre-wrap text-zinc-300">{n.texto}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

function PanelProblemas({
  problemas,
  hayTabs,
  onIr,
  onArreglarTabs,
}: {
  problemas: Problema[];
  hayTabs: boolean;
  onIr: (linea: number) => void;
  onArreglarTabs: () => void;
}) {
  if (problemas.length === 0) {
    return (
      <div className="shrink-0 border-t border-zinc-800 px-5 py-2 text-[11px] text-emerald-400">
        ✓ Todo bien en este archivo
        <span className="text-zinc-500"> · Tab y Shift+Tab mueven la sangría; Enter la mantiene.</span>
      </div>
    );
  }
  const hayErrores = problemas.some((p) => p.nivel === "error");
  return (
    <div
      className={`max-h-44 shrink-0 overflow-y-auto border-t ${
        hayErrores ? "border-red-900/60 bg-red-950/20" : "border-amber-900/50 bg-amber-950/20"
      }`}
    >
      <div className="flex items-center justify-between px-5 pb-1 pt-2">
        <span className={`text-xs font-medium ${hayErrores ? "text-red-300" : "text-amber-300"}`}>
          {problemas.length === 1 ? "1 cosa para revisar" : `${problemas.length} cosas para revisar`} · click
          para ir a la línea
        </span>
        {hayTabs && (
          <button
            onClick={onArreglarTabs}
            className="rounded bg-red-500/20 px-2 py-0.5 text-[11px] text-red-200 hover:bg-red-500/30"
          >
            Cambiar tabs por espacios
          </button>
        )}
      </div>
      <ul className="pb-1.5">
        {problemas.map((p) => (
          <li key={`${p.linea}-${p.desde}`}>
            <button
              onClick={() => onIr(p.linea)}
              title={p.tecnico}
              className="flex w-full gap-3 px-5 py-1 text-left text-xs hover:bg-white/5"
            >
              <span
                className={`w-16 shrink-0 font-mono ${p.nivel === "error" ? "text-red-400" : "text-amber-400"}`}
              >
                línea {p.linea}
              </span>
              <span className="text-zinc-200">
                {p.nivel === "aviso" && <span className="text-amber-400">Aviso: </span>}
                {p.mensaje}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** El error al guardar el cuestionario: 422 (no se escribió nada) o 503 (el Redactor falló). */
function ErrorCuestionarioPanel({
  error,
  generando,
  onReintentar,
  onIrALinea,
}: {
  error: { status: number; mensaje: string; yaml: string };
  generando: boolean;
  onReintentar: () => void;
  onIrALinea: (linea: number) => void;
}) {
  const redactor = error.status === 503;
  const lectura = useMemo(() => erroresCuestionario(error.mensaje, error.yaml), [error]);
  return (
    <div
      className={`max-h-64 shrink-0 overflow-auto border-b px-5 py-3 ${
        redactor ? "border-amber-900 bg-amber-950/30" : "border-red-900 bg-red-950/40"
      }`}
    >
      <div className="mb-1.5 flex items-center justify-between gap-3">
        <span className={`text-xs font-medium ${redactor ? "text-amber-300" : "text-red-300"}`}>
          {redactor
            ? "El cuestionario se guardó, pero la ficha no se generó: Kari sigue con la de antes."
            : error.status === 0
              ? "No se pudo conectar"
              : "No se guardó nada"}
        </span>
        {(redactor || error.status === 0) && (
          <button
            onClick={onReintentar}
            disabled={generando}
            className="rounded bg-amber-500/20 px-2 py-0.5 text-[11px] text-amber-200 hover:bg-amber-500/30 disabled:opacity-50"
          >
            Reintentar
          </button>
        )}
      </div>
      {lectura.length > 0 && (
        <ul className="mb-2 space-y-1">
          {lectura.map((e, i) => (
            <li key={i} className="flex items-baseline gap-2 text-sm text-red-100">
              {e.linea !== null ? (
                <button
                  onClick={() => onIrALinea(e.linea!)}
                  className="shrink-0 rounded bg-red-500/20 px-1.5 font-mono text-[11px] text-red-200 hover:bg-red-500/30"
                >
                  línea {e.linea}
                </button>
              ) : null}
              <span>
                <span className="font-mono text-xs text-red-300">{e.donde}</span> · {e.mensaje}
              </span>
            </li>
          ))}
        </ul>
      )}
      <pre
        className={`whitespace-pre-wrap font-mono text-xs ${
          redactor ? "text-amber-200" : lectura.length > 0 ? "text-red-300/60" : "text-red-300"
        }`}
      >
        {error.mensaje}
      </pre>
    </div>
  );
}

/** El 422 del motor: lectura en castellano si la hay, y el texto tal cual. */
function ErrorGuardar({
  mensaje,
  onIrALinea,
}: {
  mensaje: string;
  onIrALinea: (key: keyof Textos, linea: number) => void;
}) {
  const { archivo, linea } = ubicarErrorMotor(mensaje);
  const label = ARCHIVOS.find((a) => a.key === archivo)?.label;
  const lectura = traducirErrorMotor(mensaje);
  return (
    <div className="max-h-56 shrink-0 overflow-auto border-b border-red-900 bg-red-950/40 px-5 py-3">
      <div className="mb-1.5 flex items-center justify-between gap-3">
        <span className="text-xs font-medium text-red-300">
          No se guardó{label ? ` · ${label}` : ""}
        </span>
        {archivo && linea && (
          <button
            onClick={() => onIrALinea(archivo, linea)}
            className="rounded bg-red-500/20 px-2 py-0.5 text-[11px] text-red-200 hover:bg-red-500/30"
          >
            Ir a la línea {linea}
          </button>
        )}
      </div>
      {lectura && <p className="mb-2 text-sm text-red-100">{lectura}</p>}
      <pre className={`whitespace-pre-wrap font-mono text-xs ${lectura ? "text-red-300/60" : "text-red-300"}`}>
        {limpiarErrorMotor(mensaje)}
      </pre>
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
