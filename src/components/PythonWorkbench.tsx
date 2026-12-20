"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { createPythonRunner, type PythonRunMode, type PythonValidation } from "@/lib/pythonRunner";
import { useI18n } from "@/lib/i18n/I18nProvider";

const field = "rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2";
const button = "rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-semibold hover:bg-[var(--surface-muted)] disabled:cursor-not-allowed disabled:opacity-50";

export type PythonWorkbenchProps = {
  code: string;
  onCodeChange: (code: string) => void;
  onValidationChange?: (value: PythonValidation | null) => void;
  disabled?: boolean;
  maxLength?: number;
};

export default function PythonWorkbench({
  code, onCodeChange, onValidationChange, disabled = false, maxLength = 30000,
}: PythonWorkbenchProps) {
  const { t } = useI18n();
  const instance = useRef<ReturnType<typeof createPythonRunner> | null>(null);
  const generation = useRef(0);
  const gutter = useRef<HTMLDivElement>(null);
  const [stdin, setStdin] = useState("");
  const [phase, setPhase] = useState<"loading" | "running" | null>(null);
  const [last, setLast] = useState<(PythonValidation & { stdin: string }) | null>(null);
  const id = useId();
  const visible = last?.code === code && last.stdin === stdin ? last : null;
  const lines = code.split("\n").length;

  useEffect(() => () => {
    generation.current++;
    instance.current?.cancel();
  }, []);

  function resetValidation() {
    generation.current++;
    instance.current?.cancel();
    setPhase(null);
    setLast(null);
    onValidationChange?.(null);
  }

  function update(next: string) {
    resetValidation();
    onCodeChange(next);
  }

  async function execute(mode: PythonRunMode) {
    if (disabled || phase || !code.trim()) return;
    const version = ++generation.current;
    setPhase("loading");
    setLast(null);
    onValidationChange?.(null);
    const runner = instance.current ??= createPythonRunner();
    const result = await runner.execute({
      code, stdin, mode,
      onReady: () => { if (version === generation.current) setPhase("running"); },
    });
    if (version !== generation.current) return;
    setLast({ code, stdin, mode, result });
    setPhase(null);
    onValidationChange?.({ code, mode, result });
  }

  function handleKeys(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void execute("run");
      return;
    }
    const textarea = event.currentTarget;
    const { selectionStart: start, selectionEnd: end } = textarea;
    let insert: string;
    if (event.key === "Tab" && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
      insert = "    ";
    } else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      const current = textarea.value.slice(start === 0 ? 0 : textarea.value.lastIndexOf("\n", start - 1) + 1, start);
      insert = "\n" + (current.match(/^[ \t]*/)?.[0] ?? "") + (current.trimEnd().endsWith(":") ? "    " : "");
      if (insert === "\n") return;
    } else {
      return;
    }
    event.preventDefault();
    const next = code.slice(0, start) + insert + code.slice(end);
    if (next.length > maxLength) return;
    update(next);
    requestAnimationFrame(() => {
      if (document.activeElement === textarea) textarea.setSelectionRange(start + insert.length, start + insert.length);
    });
  }

  return <section className="min-w-0 space-y-3" aria-label={t("Python editor")}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <label htmlFor={id + "-code"} className="font-semibold">{t("Python code")}</label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={`${button} bg-[var(--foreground)] text-[var(--background)] hover:bg-[var(--foreground)]`}
          disabled={disabled || !!phase || !code.trim()} onClick={() => void execute("run")}>{t("Run Python")}</button>
        <button type="button" className={button} disabled={disabled || !!phase || !code.trim()}
          onClick={() => void execute("check")}>{t("Check syntax")}</button>
        {phase && <button type="button" className={button} onClick={() => instance.current?.cancel()}>{t("Stop execution")}</button>}
      </div>
    </div>
    <div className="flex overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--background)] font-mono text-sm leading-6">
      <div ref={gutter} aria-hidden="true" className="max-h-[21rem] select-none overflow-hidden border-r border-[var(--border)] bg-[var(--surface-muted)] px-2 py-2 text-right tabular-nums text-[var(--muted)]">
        {Array.from({ length: Math.min(lines, 3000) }, (_, index) => <div key={index}>{index + 1}</div>)}
      </div>
      <textarea
        id={id + "-code"} value={code} rows={8} maxLength={maxLength} onChange={event => update(event.target.value)}
        onKeyDown={handleKeys} onScroll={event => { if (gutter.current) gutter.current.scrollTop = event.currentTarget.scrollTop; }}
        disabled={disabled} spellCheck={false} autoCorrect="off" autoCapitalize="off" wrap="off"
        aria-describedby={id + "-help"}
        className="min-h-48 min-w-0 w-full max-h-[21rem] resize-y bg-transparent px-3 py-2 font-mono leading-6 [tab-size:4] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset disabled:opacity-60"
      />
    </div>
    <p id={id + "-help"} className="text-xs text-[var(--muted)]">{t("Tab indents. Shift+Tab moves focus out. Ctrl/⌘+Enter runs your code.")}</p>
    <details className={field}>
      <summary className="cursor-pointer text-sm font-semibold">{t("Test input (optional)")}</summary>
      <label htmlFor={id + "-input"} className="mt-2 block text-xs text-[var(--muted)]">{t("Enter one line for each call to input().")}</label>
      <textarea id={id + "-input"} value={stdin} maxLength={12000} rows={3}
        disabled={disabled} onChange={event => { resetValidation(); setStdin(event.target.value); }}
        className="mt-2 w-full resize-y rounded border border-[var(--border)] bg-[var(--surface)] p-2 font-mono text-sm"
        spellCheck={false} autoCorrect="off" autoCapitalize="off" />
    </details>
    <div className={`${field} space-y-2`} aria-live="polite" aria-atomic="false">
      <p className="text-sm font-semibold">{t("Python output")}</p>
      {phase && <p role="status" className="text-sm text-[var(--muted)]">{phase === "loading" ? t("Loading the Python engine…") : t("Running Python…")}</p>}
      {!phase && !visible && <p className="text-sm text-[var(--muted)]">{t("Run your code to see the result here.")}</p>}
      {visible && <>
        <p role="status" className="text-sm">
          {visible.result.status === "ok"
            ? visible.mode === "check" ? t("Syntax check passed.") : t("Finished with no Python errors.")
            : visible.result.status === "cancelled" ? t("Execution stopped.")
            : visible.result.status === "python-error" ? t("Python found an error.")
            : visible.result.status === "timeout" ? t("Execution took too long.") : t("Could not run Python.")}
        </p>
        {!!visible.result.stdout && <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words font-mono text-sm">{visible.result.stdout}</pre>}
        {!!(visible.result.stderr || visible.result.error) && <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words font-mono text-sm text-[var(--foreground)]">{[visible.result.stderr, visible.result.error].filter(Boolean).join("\n")}</pre>}
        {visible.result.truncated && <p className="text-xs text-[var(--muted)]">{t("Output was shortened.")}</p>}
      </>}
    </div>
  </section>;
}
