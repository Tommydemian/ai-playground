"use client";

import { indentWithTab } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { yaml } from "@codemirror/lang-yaml";
import { indentUnit } from "@codemirror/language";
import { linter, lintGutter, type Diagnostic } from "@codemirror/lint";
import { EditorView, keymap } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";
import { useMemo } from "react";
import { arreglarTabs, type Problema } from "@/lib/validar";

const tema = EditorView.theme(
  {
    "&": { height: "100%", fontSize: "13px", backgroundColor: "transparent" },
    ".cm-scroller": { fontFamily: "var(--font-geist-mono), ui-monospace, monospace", lineHeight: "1.65" },
    ".cm-content": { padding: "12px 0" },
    ".cm-gutters": { backgroundColor: "transparent", border: "none", color: "#52525b" },
    ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "rgba(255,255,255,0.03)" },
    "&.cm-focused": { outline: "none" },
    ".cm-tooltip-lint": { maxWidth: "28rem" },
  },
  { dark: true },
);

export function EditorArchivo({
  valor,
  onCambio,
  tipo,
  validar,
  onVista,
  soloLectura = false,
}: {
  valor: string;
  onCambio: (v: string) => void;
  tipo: "yaml" | "md";
  validar: (texto: string) => Problema[];
  onVista?: (v: EditorView) => void;
  soloLectura?: boolean;
}) {
  // `validar` es estable salvo el de skill.md, que cambia cuando se edita
  // memory.yml (otra pestaña): reconfigurar ahí es barato.
  const extensiones = useMemo(() => {
    const lint = linter(
      (view): Diagnostic[] => {
        const largo = view.state.doc.length;
        return validar(view.state.doc.toString()).map((p) => ({
          from: Math.min(p.desde, largo),
          to: Math.min(p.hasta, largo),
          severity: p.nivel === "error" ? "error" : "warning",
          message: p.mensaje,
          actions: p.arreglarTabs
            ? [
                {
                  name: "Cambiar tabs por espacios",
                  apply(v) {
                    const antes = v.state.doc.toString();
                    v.dispatch({ changes: { from: 0, to: antes.length, insert: arreglarTabs(antes) } });
                  },
                },
              ]
            : [],
        }));
      },
      { delay: 250 },
    );
    return [
      tema,
      indentUnit.of("  "),
      keymap.of([indentWithTab]),
      EditorView.lineWrapping,
      tipo === "yaml" ? yaml() : markdown(),
      lint,
      lintGutter(),
    ];
  }, [tipo, validar]);

  return (
    <CodeMirror
      value={valor}
      onChange={onCambio}
      onCreateEditor={onVista}
      extensions={extensiones}
      editable={!soloLectura}
      readOnly={soloLectura}
      theme="dark"
      height="100%"
      className="h-full"
      basicSetup={{ tabSize: 2, foldGutter: false, highlightActiveLine: true }}
    />
  );
}
