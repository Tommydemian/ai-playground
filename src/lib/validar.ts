/**
 * Validación de los tres textos de Kari_v3 mientras se escriben.
 *
 * Repite, en castellano, las reglas del loader del motor
 * (talos_backend · src/services/mantle/loader.py y memory.py) que alguien
 * editando a mano rompe de verdad. El juez sigue siendo el backend: lo que
 * no está acá vuelve igual como 422 al guardar.
 */
import { isMap, isScalar, isSeq, parseDocument, type Document, type Node, type YAMLError } from "yaml";

export type Problema = {
  linea: number; // 1-based
  desde: number; // offset en el texto
  hasta: number;
  mensaje: string; // qué pasa y qué hacer, en castellano
  nivel: "error" | "aviso"; // un error bloquea Guardar; un aviso no
  tecnico?: string;
  arreglarTabs?: boolean;
};

// ---- lo que el motor acepta (copiado de loader.py / memory.py) ------------

const AGENT_KEYS = ["agent", "rules", "tool_timeout", "orchestrator", "knowledge_answering", "prompts", "markers"];
const IDENTITY_KEYS = ["persona"];
const ORCHESTRATOR_KEYS = ["tool_constraints", "text_rules", "preconditions"];
const SKILL_KEYS = [
  "name", "description", "requires", "precondition", "complete_when", "import_tools",
  "tool_constraints", "disabled", "routing", "utter", "always_include_in_prompt", "reminder",
];
const FIELD_ATTRS = ["type", "enum_values", "llm_settable", "pii", "document", "initial_value", "description"];
const TYPES = ["text", "bool", "int", "float", "list", "categorical", "json", "any"];
// Las tools de la Kari del repo (src/agents/kari/tools/plataforma.py).
const TOOLS = ["tarifa", "zona", "horarios"];
// Lo que la plataforma siembra al abrir la charla (kari_v3.py · abrir).
const SEMBRADOS = ["ficha", "ficha_version_id", "alias", "account_id", "chat_phone", "cliente_conocido"];

// ---- utilidades -----------------------------------------------------------

const TABS_AL_INICIO = /^[ \t]*\t[ \t]*/gm;

export function tieneTabsAlInicio(texto: string) {
  TABS_AL_INICIO.lastIndex = 0;
  return TABS_AL_INICIO.test(texto);
}

/** Cambia cada tab de la sangría por 2 espacios. No toca tabs dentro del texto. */
export function arreglarTabs(texto: string) {
  return texto.replace(TABS_AL_INICIO, (m) => m.replace(/\t/g, "  "));
}

function lineaDe(texto: string, offset: number) {
  let n = 1;
  for (let i = 0; i < offset && i < texto.length; i++) if (texto[i] === "\n") n++;
  return n;
}

function distancia(a: string, b: string) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

function sugerir(nombre: string, validos: string[]) {
  const cerca = validos
    .map((v) => [v, distancia(nombre.toLowerCase(), v)] as const)
    .filter(([, n]) => n <= 2)
    .sort((x, y) => x[1] - y[1])[0];
  return cerca ? ` ¿Quisiste decir «${cerca[0]}»?` : "";
}

const lista = (xs: string[]) => xs.map((x) => `«${x}»`).join(", ");

/** Junta problemas: uno por línea, el primero que aparece. */
class Colector {
  private porLinea = new Map<number, Problema>();
  private texto: string;
  private base: number;

  constructor(texto: string, base = 0) {
    this.texto = texto;
    this.base = base;
  }

  agregar(desde: number, hasta: number, mensaje: string, extra: Partial<Problema> = {}) {
    const d = desde + this.base;
    const linea = lineaDe(this.texto, d);
    if (this.porLinea.has(linea)) return;
    this.porLinea.set(linea, {
      linea,
      desde: d,
      hasta: Math.max(hasta + this.base, d + 1),
      mensaje,
      nivel: "error",
      ...extra,
    });
  }

  enNodo(nodo: Node | null | undefined, mensaje: string, extra: Partial<Problema> = {}) {
    const r = nodo?.range;
    this.agregar(r?.[0] ?? 0, r?.[1] ?? 1, mensaje, extra);
  }

  get lista() {
    return [...this.porLinea.values()].sort((a, b) => a.linea - b.linea);
  }
}

// ---- sintaxis YAML --------------------------------------------------------

function traducir(e: YAMLError): string {
  const msg = e.message;
  switch (e.code) {
    case "TAB_AS_INDENT":
      return "Hay un tab al principio de la línea. YAML sólo acepta espacios.";
    case "DUPLICATE_KEY":
      return "Este nombre ya aparece más arriba en el mismo nivel: Kari va a usar sólo el de más abajo. Borrá uno o cambiale el nombre.";
    case "BAD_INDENT":
      if (msg.includes("Flow")) return "Falta cerrar un corchete [ ] o una llave { } que se abrió más arriba.";
      return "La sangría no coincide: alineá esta línea con las de su mismo nivel, usando espacios.";
    case "BLOCK_AS_IMPLICIT_KEY":
    case "MULTILINE_IMPLICIT_KEY":
      return "Hay un « : » que confunde a YAML, o la sangría está corrida. Si el texto lleva « : », ponelo entre comillas o usá un bloque con « | ».";
    case "MISSING_CHAR":
      if (msg.includes("quote")) return "Falta cerrar unas comillas que se abrieron más arriba.";
      if (msg.includes("map values"))
        return "A esta línea le falta el « : » (nombre: valor), o es texto que tendría que estar más adentro dentro de un bloque « | ».";
      return "Falta un carácter de cierre (comillas, corchete o llave).";
    case "BAD_DQ_ESCAPE":
      return "Hay una barra invertida (\\) que YAML no entiende dentro de comillas dobles. Sacala o usá comillas simples.";
    case "UNEXPECTED_TOKEN":
      return "Algo no encaja en esta línea: revisá la sangría y los « : ».";
    default:
      return primeraLinea(msg);
  }
}

function primeraLinea(msg: string) {
  return msg.split("\n")[0].replace(/ at line \d+, column \d+:?$/, "");
}

/**
 * Parsea; si hay errores de sintaxis los carga y devuelve null.
 * Una clave repetida es aviso: el motor (PyYAML) la acepta y se queda con la
 * última, así que no bloquea, pero quien escribe pierde una sin enterarse.
 */
function parsear(texto: string, c: Colector): Document | null {
  const doc = parseDocument(texto, { uniqueKeys: true });
  for (const e of doc.errors) {
    c.agregar(e.pos[0], e.pos[1], traducir(e), {
      tecnico: primeraLinea(e.message),
      arreglarTabs: e.code === "TAB_AS_INDENT",
      nivel: e.code === "DUPLICATE_KEY" ? "aviso" : "error",
    });
  }
  return doc.errors.some((e) => e.code !== "DUPLICATE_KEY") ? null : doc;
}

function claveDe(par: { key: unknown }) {
  return isScalar(par.key) ? String(par.key.value) : String(par.key);
}

function textoNoVacio(n: unknown) {
  return isScalar(n) && typeof n.value === "string" && n.value.trim() !== "";
}

// ---- agent.yml ------------------------------------------------------------

export function validarAgent(texto: string): Problema[] {
  const c = new Colector(texto);
  const doc = parsear(texto, c);
  if (!doc) return c.lista;

  const raiz = doc.contents;
  if (!isMap(raiz)) {
    c.enNodo(raiz as Node, "agent.yml tiene que arrancar con secciones como «agent:» y «rules:».");
    return c.lista;
  }

  let tienePersona = false;
  for (const par of raiz.items) {
    const k = claveDe(par);
    const kNodo = par.key as Node;
    if (!AGENT_KEYS.includes(k)) {
      c.enNodo(kNodo, `«${k}» no es una sección que Kari entienda.${sugerir(k, AGENT_KEYS)} Las que valen: ${lista(AGENT_KEYS)}.`);
      continue;
    }
    const v = par.value;
    if (k === "agent") {
      if (!isMap(v)) {
        c.enNodo(kNodo, "Debajo de «agent:» va «persona: |» con el texto, indentado.");
        continue;
      }
      for (const p of v.items) {
        const pk = claveDe(p);
        if (!IDENTITY_KEYS.includes(pk))
          c.enNodo(p.key as Node, `Dentro de «agent:» sólo va «persona».${sugerir(pk, IDENTITY_KEYS)}`);
        else if (!textoNoVacio(p.value))
          c.enNodo(p.key as Node, "«persona» está vacía. Escribí el texto debajo de «persona: |», indentado.");
        else tienePersona = true;
      }
    }
    if (k === "rules") {
      if (!isSeq(v)) {
        c.enNodo(kNodo, "«rules» es una lista: cada regla empieza con «- » en su propia línea.");
        continue;
      }
      v.items.forEach((item, i) => {
        if (isMap(item))
          c.enNodo(
            item as Node,
            `La regla ${i + 1} tiene un « : » que YAML lee como «nombre: valor», no como una oración. Poné «>» después del guion («- >») y escribí la regla en la línea de abajo, indentada.`,
          );
        else if (!textoNoVacio(item)) c.enNodo(item as Node, `La regla ${i + 1} está vacía. Escribila o borrá el guion.`);
      });
    }
    if (k === "orchestrator" && v != null) {
      if (!isMap(v)) {
        c.enNodo(kNodo, "«orchestrator:» lleva sus opciones abajo, indentadas.");
        continue;
      }
      for (const p of v.items) {
        const pk = claveDe(p);
        if (!ORCHESTRATOR_KEYS.includes(pk))
          c.enNodo(p.key as Node, `«${pk}» no va dentro de «orchestrator».${sugerir(pk, ORCHESTRATOR_KEYS)} Valen: ${lista(ORCHESTRATOR_KEYS)}.`);
        else if (pk === "text_rules" && !textoNoVacio(p.value))
          c.enNodo(p.key as Node, "«text_rules» está vacío. Escribí las reglas o borrá la línea entera (así quedan las del motor).");
      }
    }
    if (k === "tool_timeout") {
      const n = isScalar(v) ? v.value : null;
      if (typeof n !== "number" || n <= 0)
        c.enNodo(v as Node, "«tool_timeout» son segundos: un número mayor que cero.");
    }
  }
  if (!tienePersona && !raiz.items.some((p) => claveDe(p) === "agent"))
    c.agregar(0, 1, "Falta la sección «agent:» con «persona: |». Sin persona Kari no arranca.");
  return c.lista;
}

// ---- memory.yml -----------------------------------------------------------

/** Los campos declarados en memory.yml (para chequear @memory.project.* en skill.md). */
export function camposDeMemoria(texto: string): Set<string> | null {
  const doc = parseDocument(texto);
  if (doc.errors.length || !isMap(doc.contents)) return null;
  return new Set(doc.contents.items.map(claveDe));
}

export function validarMemory(texto: string): Problema[] {
  const c = new Colector(texto);
  const doc = parsear(texto, c);
  if (!doc) return c.lista;

  const raiz = doc.contents;
  if (raiz != null && !isMap(raiz)) {
    c.enNodo(raiz as Node, "memory.yml es una lista de campos: «nombre:» y debajo sus datos (type, description), indentados.");
    return c.lista;
  }

  const nombres = new Set<string>();
  for (const par of isMap(raiz) ? raiz.items : []) {
    const k = claveDe(par);
    const kNodo = par.key as Node;
    nombres.add(k);
    if (!/^[A-Za-z_]\w*$/.test(k)) {
      c.enNodo(kNodo, `«${k}» no sirve como nombre de campo: sólo letras sin tilde, números y «_», sin espacios ni puntos.`);
      continue;
    }
    const v = par.value;
    if (!isMap(v)) {
      c.enNodo(kNodo, `«${k}» tiene que llevar sus datos abajo, indentados: por ejemplo «type: text» y «description: …».`);
      continue;
    }
    let tipo = "any";
    let enumNodo: Node | null = null;
    let documento = false;
    let pii = false;
    for (const a of v.items) {
      const ak = claveDe(a);
      const aNodo = a.key as Node;
      if (ak === "seed") {
        c.enNodo(aNodo, "«seed» todavía no está soportado: borrá esa línea.");
      } else if (!FIELD_ATTRS.includes(ak)) {
        c.enNodo(aNodo, `«${ak}» no es un dato de campo.${sugerir(ak, FIELD_ATTRS)} Valen: ${lista(FIELD_ATTRS)}.`);
      } else if (ak === "type") {
        tipo = isScalar(a.value) ? String(a.value.value) : "";
        if (!TYPES.includes(tipo))
          c.enNodo(a.value as Node, `«${tipo}» no es un tipo.${sugerir(tipo, TYPES)} Valen: ${lista(TYPES)}.`);
      } else if (ak === "enum_values") {
        enumNodo = aNodo;
        if (!isSeq(a.value) || !a.value.items.every((x) => isScalar(x) && typeof x.value === "string"))
          c.enNodo(aNodo, "«enum_values» es una lista de textos, cada uno con «- » en su línea.");
      } else if (ak === "llm_settable" && isScalar(a.value) && a.value.value === true) {
        c.enNodo(aNodo, "«llm_settable» no va acá: el modelo nunca escribe estos campos. Borrá la línea.");
      } else if (ak === "document") {
        documento = isScalar(a.value) && a.value.value === true;
      } else if (ak === "pii") {
        pii = isScalar(a.value) && a.value.value === true;
      }
    }
    if (tipo === "categorical" && !enumNodo)
      c.enNodo(kNodo, `«${k}» es categorical: le falta «enum_values» con las opciones posibles.`);
    if (tipo !== "categorical" && enumNodo)
      c.enNodo(enumNodo, "«enum_values» sólo sirve con «type: categorical». Cambiá el tipo o borrá las opciones.");
    if (documento && tipo !== "text") c.enNodo(kNodo, `«${k}» es un documento: su tipo tiene que ser «text».`);
    if (documento && pii) c.enNodo(kNodo, `«${k}» no puede ser documento y pii a la vez: sacá uno de los dos.`);
  }

  const faltan = SEMBRADOS.filter((s) => !nombres.has(s));
  if (faltan.length)
    c.agregar(0, 1, `Faltan campos que la plataforma carga al abrir la charla: ${lista(faltan)}. Sin ellos la charla puede fallar.`, {
      nivel: "aviso",
    });
  return c.lista;
}

// ---- skill.md -------------------------------------------------------------

export function validarSkill(texto: string, camposProyecto: Set<string> | null): Problema[] {
  const lineas = texto.split("\n");
  if (lineas[0]?.trim() !== "---") {
    const c = new Colector(texto);
    c.agregar(0, 1, "La primera línea tiene que ser «---», sola. Ahí empieza el bloque con name, description e import_tools.");
    return c.lista;
  }
  const cierre = lineas.findIndex((l, i) => i > 0 && l.trim() === "---");
  if (cierre === -1) {
    const c = new Colector(texto);
    c.agregar(0, 3, "El bloque de arriba abre con «---» pero nunca cierra: falta otra línea «---» después de import_tools.");
    return c.lista;
  }

  const inicioFm = lineas[0].length + 1;
  const fm = lineas.slice(1, cierre).join("\n");
  const c = new Colector(texto, inicioFm);
  const doc = parsear(fm, c);
  let tools: string[] = [];
  if (doc) {
    const raiz = doc.contents;
    if (!isMap(raiz)) {
      c.agregar(0, 1, "Entre los «---» van datos «nombre: valor»: name, description, import_tools.");
    } else {
      for (const par of raiz.items) {
        const k = claveDe(par);
        if (!SKILL_KEYS.includes(k))
          c.enNodo(par.key as Node, `«${k}» no es un dato de la skill.${sugerir(k, SKILL_KEYS)}`);
      }
      for (const req of ["name", "description"]) {
        const par = raiz.items.find((p) => claveDe(p) === req);
        if (!par) c.agregar(0, 1, `Falta «${req}:» entre los «---».`);
        else if (!textoNoVacio(par.value)) c.enNodo(par.key as Node, `«${req}» está vacío: escribí algo.`);
      }
      const imp = raiz.items.find((p) => claveDe(p) === "import_tools");
      if (imp) {
        if (!isSeq(imp.value)) {
          c.enNodo(imp.key as Node, "«import_tools» es una lista: cada tool en su línea, con «- ».");
        } else {
          for (const t of imp.value.items) {
            const nombre = isScalar(t) ? String(t.value) : "";
            if (!TOOLS.includes(nombre))
              c.enNodo(t as Node, `«${nombre}» no es una tool de Kari.${sugerir(nombre, TOOLS)} Hay: ${lista(TOOLS)}.`);
            else tools.push(nombre);
          }
        }
      }
    }
  } else {
    tools = TOOLS; // sin frontmatter legible no acusamos al cuerpo
  }

  // El cuerpo: las referencias que el motor valida (loader.py · _validate_text).
  const inicioCuerpo = lineas.slice(0, cierre + 1).join("\n").length + 1;
  const cuerpo = lineas.slice(cierre + 1).join("\n");
  const cb = new Colector(texto, inicioCuerpo);
  for (const m of cuerpo.matchAll(/@tool(?:\.[A-Za-z_]\w*)*/g)) {
    const ok = /^@tool\.([A-Za-z_]\w*)$/.exec(m[0]);
    const fin = m.index! + m[0].length;
    if (!ok) cb.agregar(m.index!, fin, `«${m[0]}» está incompleto: una tool se nombra «@tool.nombre».`);
    else if (!tools.includes(ok[1]))
      cb.agregar(m.index!, fin, `«${m[0]}» no está en import_tools.${sugerir(ok[1], tools)} Agregala arriba o corregí el nombre.`);
  }
  for (const m of cuerpo.matchAll(/@memory(?:\.[A-Za-z_]\w*)*/g)) {
    const ok = /^@memory\.([A-Za-z_]\w*)\.([A-Za-z_]\w*)$/.exec(m[0]);
    const fin = m.index! + m[0].length;
    if (!ok) cb.agregar(m.index!, fin, `«${m[0]}» está incompleto: un dato se nombra «@memory.project.campo».`);
    else if (ok[1] === "project" && camposProyecto && !camposProyecto.has(ok[2]))
      cb.agregar(m.index!, fin, `«${ok[2]}» no está en memory.yml.${sugerir(ok[2], [...camposProyecto])}`);
  }
  for (const m of cuerpo.matchAll(/@skill(?:\.[A-Za-z_]\w*)*/g)) {
    if (!/^@skill\.[A-Za-z_]\w*$/.test(m[0]))
      cb.agregar(m.index!, m.index! + m[0].length, `«${m[0]}» está incompleto: otra skill se nombra «@skill.nombre».`);
  }
  for (const m of cuerpo.matchAll(/\bsession\./g)) {
    cb.agregar(m.index!, m.index! + 8, "«session.» suelto no se entiende: un dato vivo se nombra «@memory.project.campo».");
  }
  return [...c.lista, ...cb.lista].sort((a, b) => a.linea - b.linea);
}

// ---- errores del backend --------------------------------------------------

type Archivo = "agent_yml" | "memory_yml" | "skill_md";

/**
 * El 422 del motor, sin la carpeta temporal del servidor. Los errores de
 * memory.yml llegan como «/var/.../kari_v3: project.alias: …» porque
 * kari_v3.probar sólo limpia la ruta cuando le sigue una barra.
 */
export function limpiarErrorMotor(msg: string) {
  return msg.replace(/^\S*\/kari_v3(?:_\w+)?\/kari_v3: /, "");
}

/** De qué archivo y línea habla un 422 del motor, si lo dice. */
export function ubicarErrorMotor(msg: string): { archivo?: Archivo; linea: number | null } {
  const m = limpiarErrorMotor(msg);
  const archivo: Archivo | undefined = m.startsWith("agent.yml:")
    ? "agent_yml"
    : m.startsWith("memory.yml:") || m.startsWith("project.")
      ? "memory_yml"
      : m.startsWith("skills/servicio/skill.md:")
        ? "skill_md"
        : undefined;
  const linea = Number(/line (\d+)/.exec(m)?.[1]) || null;
  // En skill.md el loader cuenta desde el bloque de arriba: la línea no es la del archivo.
  return { archivo, linea: archivo === "skill_md" ? null : linea };
}

const TRADUCCIONES: [RegExp, (m: RegExpExecArray) => string][] = [
  [/invalid YAML/, () => "El formato YAML está roto (sangría, « : » o comillas)."],
  [/key not supported yet: (\S+)/, (m) => `«${m[1]}» no es algo que Kari entienda: revisá cómo está escrito.`],
  [/agent\.persona is a string with content/, () => "Falta el texto de «persona», o está vacío."],
  [/rules is a list of sentences/, () => "Alguna regla no es una oración: seguramente tiene un « : » suelto. Usá «- >» y escribila en la línea de abajo."],
  [/text_rules is a string with content/, () => "«text_rules» está vacío: escribilo o borrá la línea."],
  [/(\w+\.\w+): a field is a map of attributes/, (m) => `El campo «${m[1].split(".")[1]}» tiene que llevar sus datos abajo (type, description), indentados.`],
  [/(\w+\.\w+): unknown type '([^']*)'/, (m) => `El campo «${m[1].split(".")[1]}» tiene un tipo que no existe: «${m[2]}».`],
  [/(\w+\.\w+): unknown attribute \['([^']*)'/, (m) => `El campo «${m[1].split(".")[1]}» tiene un dato que no existe: «${m[2]}».`],
  [/frontmatter opens with '---' and never closes/, () => "El bloque de arriba abre con «---» y nunca cierra."],
  [/frontmatter must open with '---'/, () => "La primera línea tiene que ser «---»."],
  [/(@tool\.\w+) names a tool the skill does not have/, (m) => `«${m[1]}» no está en import_tools.`],
  [/import_tools names '([^']*)'/, (m) => `«${m[1]}» no es una tool de Kari.`],
  [/(name|description) is required/, (m) => `Falta «${m[1]}» en el bloque de arriba.`],
  [/(@memory\.\w+\.\w+) names .* not declared/, (m) => `«${m[1]}» no está en memory.yml.`],
  [/'(@memory[^']*)' is incomplete/, (m) => `«${m[1]}» está incompleto: un dato se nombra «@memory.project.campo».`],
  [/a bare `session\.`/, () => "Hay un «session.» suelto: un dato vivo se nombra «@memory.project.campo»."],
];

/** Una lectura en castellano del 422, si es uno de los conocidos. */
export function traducirErrorMotor(msg: string): string | null {
  const m = limpiarErrorMotor(msg);
  for (const [re, f] of TRADUCCIONES) {
    const r = re.exec(m);
    if (r) return f(r);
  }
  return null;
}

// ---- cuestionario de Paula ------------------------------------------------

// Los campos de CuestionarioRevision (talos_backend · src/api/schemas/
// cuestionario_schema.py). El modelo prohíbe claves de más.
const CUESTIONARIO_KEYS = [
  "nombre_publico", "presentacion_personal", "mencionar_formacion_experiencia", "servicio",
  "adicional_por_domicilio", "adicional_por_hotel", "medios_de_pago", "pide_sena", "politica_cancelacion",
  "atiende_en_su_espacio", "atiende_a_domicilio", "politica_zona_lindera", "atiende_en_hoteles",
  "horarios_de_atencion", "anticipacion_minima_minutos", "acepta_turnos_mismo_dia",
  "tiempo_entre_clientes_minutos", "horario_no_molestar", "recibe_resumen_inicio_jornada", "atiende_a",
  "pregunta_la_edad", "politica_cliente_agresivo", "politica_cliente_no_pago",
  "politica_cliente_falto_sin_aviso", "politica_cliente_alerta_otra", "acepta_turnos_para_dos_personas",
  "acepta_turnos_para_tres_o_mas_personas", "acepta_reservas_para_otra_persona",
  "permite_extender_sesion_con_disponibilidad", "permite_cambiar_turno_confirmado", "publicacion_principal",
  "lugares_donde_publica", "preguntas_frecuentes", "responsable_enviar_direccion",
  "datos_a_enviar_al_confirmar", "recordatorio_previo_del_turno",
];
// CuestionarioPrivado: no viajan en el YAML y se conservan solos al guardar.
const PRIVADOS = ["direccion_exacta_espacio", "indicaciones_llegada_espacio"];

/**
 * Lo que se puede ver sin el modelo: YAML sano, un mapa, y sólo claves del
 * formulario arriba de todo. Lo de adentro (tipos, valores, zonas) lo juzga
 * el backend y vuelve como 422.
 */
export function validarCuestionario(texto: string): Problema[] {
  const c = new Colector(texto);
  if (!texto.trim()) {
    c.agregar(0, 1, "El cuestionario está vacío.");
    return c.lista;
  }
  const doc = parsear(texto, c);
  if (!doc) return c.lista;
  const raiz = doc.contents;
  if (!isMap(raiz)) {
    c.enNodo(raiz as Node, "El cuestionario es una lista de «clave: valor», una por línea, sin sangría arriba de todo.");
    return c.lista;
  }
  for (const par of raiz.items) {
    const k = claveDe(par);
    if (PRIVADOS.includes(k))
      c.enNodo(par.key as Node, `«${k}» es privado: no va en este texto y se conserva solo. Borrá esta parte.`);
    else if (!CUESTIONARIO_KEYS.includes(k))
      c.enNodo(par.key as Node, `«${k}» no es una pregunta del cuestionario.${sugerir(k, CUESTIONARIO_KEYS)}`);
  }
  return c.lista;
}

export type ErrorCuestionario = { donde: string; linea: number | null; mensaje: string };

const PYDANTIC: [RegExp, (m: RegExpExecArray) => string][] = [
  [/\[type=extra_forbidden/, () => "No es un campo que exista acá: revisá cómo está escrito o borralo."],
  [/\[type=missing/, () => "Falta este dato."],
  [/\[type=bool_(type|parsing)/, () => "Tiene que ser true o false."],
  [/\[type=int_(type|parsing|from_float)/, () => "Tiene que ser un número entero, sin comillas."],
  [/\[type=(float|decimal)_(type|parsing)/, () => "Tiene que ser un número, sin comillas ni $."],
  [/\[type=string_type/, () => "Tiene que ser texto (si es un número o true/false, ponelo entre comillas)."],
  [/\[type=(list|tuple)_type/, () => "Tiene que ser una lista: una línea por elemento, empezando con «- »."],
  [/\[type=(model|dict)_type/, () => "Tiene que llevar sus datos abajo («clave: valor»), indentados."],
  [/Input should be ((?:'[^']*'(?:, | or )?)+)/, (m) => `Sólo vale: ${m[1].replace(/'/g, "«").replace(/« ?(, | or )/g, (_, sep) => `»${sep === " or " ? " o " : ", "}`).replace(/«$/, "»")}.`],
  [/greater than or equal to (\S+)/, (m) => `Tiene que ser ${m[1]} o más.`],
  [/greater than (\S+)/, (m) => `Tiene que ser más que ${m[1]}.`],
  [/less than or equal to (\S+)/, (m) => `Tiene que ser ${m[1]} o menos.`],
  [/at least (\d+) (character|item)/, (m) => `Tiene que tener al menos ${m[1]} ${m[2] === "item" ? "elemento(s)" : "letra(s)"}.`],
  [/at most (\d+) (character|item)/, (m) => `Puede tener como mucho ${m[1]} ${m[2] === "item" ? "elemento(s)" : "letra(s)"}.`],
];

/** La línea donde está (o estaría) ese lugar del YAML. */
function lineaDeCamino(doc: Document, texto: string, donde: string): number | null {
  const camino = donde.split(".").map((p) => (/^\d+$/.test(p) ? Number(p) : p));
  // Si el campo no está (falta, o pydantic agrega un sufijo), sube hasta uno que sí.
  for (let i = camino.length; i > 0; i--) {
    const padre = i > 1 ? doc.getIn(camino.slice(0, i - 1), true) : doc.contents;
    let nodo: unknown = null;
    if (isMap(padre)) nodo = padre.items.find((x) => claveDe(x) === String(camino[i - 1]))?.key ?? null;
    else if (isSeq(padre) && typeof camino[i - 1] === "number") nodo = padre.items[camino[i - 1] as number] ?? null;
    const r = (nodo as Node | null)?.range;
    if (r) return lineaDe(texto, r[0]);
  }
  return null;
}

/**
 * Un 422 del cuestionario leído en castellano, error por error y con su línea:
 * «YAML inválido … line N» o la lista de pydantic («servicio.extras.0.precio»
 * y, debajo, qué le pasa). Vacío si el mensaje no tiene esa forma.
 */
export function erroresCuestionario(msg: string, texto: string): ErrorCuestionario[] {
  if (msg.startsWith("YAML inválido")) {
    const l = /line (\d+)/.exec(msg);
    return [{ donde: "YAML", linea: l ? Number(l[1]) : null, mensaje: "El formato YAML está roto (sangría, « : » o comillas)." }];
  }
  if (!/validation errors? for/.test(msg)) return [];
  const doc = parseDocument(texto);
  const lineas = msg.split("\n");
  const out: ErrorCuestionario[] = [];
  for (let i = 0; i < lineas.length; i++) {
    const donde = lineas[i];
    if (!/^[A-Za-z_][\w.\-\[\]]*$/.test(donde) || / for /.test(donde)) continue; // la ubicación va sola, sin sangría
    const detalle = lineas[i + 1]?.trim() ?? "";
    const t = PYDANTIC.find(([re]) => re.test(detalle));
    out.push({
      donde,
      linea: lineaDeCamino(doc, texto, donde),
      mensaje: t ? t[1](t[0].exec(detalle)!) : detalle.replace(/ \[type=.*$/, ""),
    });
  }
  return out;
}
