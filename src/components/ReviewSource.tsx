"use client";

import { useEffect, useRef } from "react";
import { Decoration, EditorView, drawSelection, keymap, lineNumbers, type DecorationSet } from "@codemirror/view";
import { EditorState, StateEffect, StateField } from "@codemirror/state";
import { defaultKeymap } from "@codemirror/commands";
import { python } from "@codemirror/lang-python";
import { oneDark } from "@codemirror/theme-one-dark";
import type { ExerciseCodeComment } from "@/lib/classExercises";

type Mark = { start: number; end: number; pending?: boolean };
const setMarks = StateEffect.define<Mark[]>();
const marks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setMarks)) {
      value = Decoration.set(effect.value.filter(m => m.start >= 0 && m.end > m.start && m.end <= tr.state.doc.length)
        .map(m => Decoration.mark({ class: m.pending ? "cm-comment-pending" : "cm-comment" }).range(m.start, m.end)), true);
    }
    return value;
  },
  provide: field => EditorView.decorations.from(field),
});

const shared = {
  ".cm-comment": { backgroundColor: "rgba(251,191,36,.28)", borderBottom: "2px solid #fbbf24" },
  ".cm-comment-pending": { backgroundColor: "rgba(52,211,153,.3)", borderBottom: "2px solid #34d399" },
};
const codeLook = [oneDark, EditorView.theme({
  ...shared,
  "&": { fontSize: "14px", backgroundColor: "#141c29" },
  ".cm-scroller": { overflow: "auto", maxHeight: "50dvh", fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", lineHeight: "1.6" },
  ".cm-content": { padding: "8px 0" }, ".cm-line": { padding: "0 12px" },
  ".cm-gutters": { backgroundColor: "#141c29", color: "#95a3b8" },
  ".cm-lineNumbers .cm-gutterElement": { cursor: "pointer" },
})];
const proseLook = [EditorView.lineWrapping, EditorView.theme({
  ...shared,
  "&": { fontSize: "15px", backgroundColor: "var(--surface-muted)", color: "var(--foreground)" },
  "&.cm-focused": { outline: "1px solid var(--border)" },
  ".cm-scroller": { overflow: "auto", maxHeight: "60dvh", fontFamily: "inherit", lineHeight: "1.7" },
  ".cm-content": { padding: "10px 0" }, ".cm-line": { padding: "0 12px" },
  ".cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground": { background: "rgba(52,211,153,.35)" },
})];

/** Read-only submitted work. Offsets match the saved string exactly. */
export default function ReviewSource({ answer, prose = false, comments, pending, onSelect, onPicked }: {
  answer: string;
  /** Written work: wrapped text without line numbers or code colours. */
  prose?: boolean;
  comments: ExerciseCodeComment[];
  pending: { start: number; end: number } | null;
  onSelect: (range: { start: number; end: number }) => void;
  /** A mouse selection has finished, so the comment box can take focus. */
  onPicked: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const handlers = useRef({ onSelect, onPicked });
  useEffect(() => { handlers.current = { onSelect, onPicked }; });
  useEffect(() => {
    let mouse = false;
    const editor = new EditorView({
      parent: host.current!,
      doc: answer,
      extensions: [
        // Keep any \r in older answers, so comment positions never shift.
        EditorState.lineSeparator.of("\n"),
        EditorState.readOnly.of(true), EditorState.tabSize.of(4),
        ...(prose ? [] : [lineNumbers({ domEventHandlers: { mousedown(source, block, event) {
          const line = source.state.doc.lineAt(block.from);
          if (line.from < line.to) source.dispatch({ selection: { anchor: line.from, head: line.to } });
          event.preventDefault();
          mouse = true;
          return true;
        } } }), python()]),
        drawSelection(), marks, keymap.of(defaultKeymap),
        EditorView.contentAttributes.of({ "aria-label": prose ? "Submitted answer" : "Submitted code", "aria-readonly": "true", inputmode: "none", spellcheck: "false" }),
        EditorView.domEventHandlers({ mousedown() { mouse = true; return false; } }),
        EditorView.updateListener.of(update => {
          const { from, to } = update.state.selection.main;
          if (update.selectionSet && from < to) handlers.current.onSelect({ start: from, end: to });
        }),
        prose ? proseLook : codeLook,
      ],
    });
    view.current = editor;
    const released = () => {
      if (!mouse) return;
      mouse = false;
      // CodeMirror reads the final selection on the same mouseup.
      requestAnimationFrame(() => { if (view.current === editor && !editor.state.selection.main.empty) handlers.current.onPicked(); });
    };
    document.addEventListener("mouseup", released);
    return () => { document.removeEventListener("mouseup", released); view.current = null; editor.destroy(); };
  }, [answer, prose]);
  useEffect(() => {
    view.current?.dispatch({ effects: setMarks.of([...comments, ...(pending ? [{ start: pending.start, end: pending.end, pending: true }] : [])]) });
  }, [answer, prose, comments, pending]);
  return <div ref={host} className="min-w-0 overflow-hidden rounded-lg"/>;
}
