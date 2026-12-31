"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPythonRunner, type PythonNotice, type PythonPrompt, type PythonRunMode, type PythonValidation } from "@/lib/pythonRunner";
import { useI18n } from "@/lib/i18n/I18nProvider";

import PythonSource from "./PythonSource";
import { codeFont } from "@/lib/codeFont";
import { canAutoFocus } from "@/lib/autoFocus";
import { mergeSaved, pack, pythonToCopy, unpack, validFilename, type SourceFile } from "@/lib/pythonProject";
import { testTargets } from "@/lib/pythonTests";

const field = "rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2";
const button = "rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-semibold hover:bg-[var(--surface-muted)] disabled:cursor-not-allowed disabled:opacity-50";

export type PythonWorkbenchProps = {
  code: string;
  onCodeChange: (code: string) => void;
  onValidationChange?: (value: PythonValidation | null) => void;
  disabled?: boolean;
  maxLength?: number;
  autoFocus?: boolean;
};

export default function PythonWorkbench({
  code, onCodeChange, onValidationChange, disabled = false, maxLength = 30000, autoFocus = false,
}: PythonWorkbenchProps) {
  const { t } = useI18n();
  const instance = useRef<ReturnType<typeof createPythonRunner> | null>(null);
  const generation = useRef(0);
  const [tab,setTab] = useState("main.py");
  const [adding,setAdding] = useState(false);
  const [filename,setFilename] = useState("");
  const [warning,setWarning] = useState("");
  const files = (() => { try { return unpack(code); } catch { return [{name:"main.py",source:code}]; } })();
  const hasTests = testTargets(code).length > 0;
  const pythonFiles = files.filter(f => f.name.endsWith(".py"));
  const file = files.find(f=>f.name===tab) ?? files[0];
  function addFile() {
    const name = filename.trim();
    if(!validFilename(name) || files.some(f=>f.name===name)) {
      setWarning("Choose a unique .py, .txt, .csv or .json name, such as mymath.py.");return;
    }
    const next=pack([...files,{name,source:""}]);
    if(next.length>maxLength) {setWarning("Project is too long.");return;}
    update(next);setTab(name);setFilename("");setAdding(false);
  }
  const [copied, setCopied] = useState("");
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(""), 2500);
    return () => clearTimeout(timer);
  }, [copied]);
  /** Copies every .py file, whichever tab is open; other files are left out. */
  async function copyCode() {
    const text = pythonToCopy(code);
    if (!text.trim()) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(t("Python code copied."));
    } catch {
      setCopied(t("The browser did not allow copying."));
    }
  }
  const [stdin, setStdin] = useState("");
  const [phase, setPhase] = useState<"loading" | "running" | null>(null);
  const [last, setLast] = useState<(PythonValidation & { stdin: string }) | null>(null);
  const [interactive, setInteractive] = useState(true);
  // The console stays on screen after an answer, until the program asks again or ends. Taking it
  // away for that moment made the page flash white, and jump when the output sits below the code.
  const [prompt, setPrompt] = useState<(PythonPrompt & { answered?: boolean }) | null>(null);
  const [slow, setSlow] = useState(false);
  const consoleInput = useRef<HTMLInputElement>(null);
  const transcript = useRef<HTMLPreElement>(null);
  const section = useRef<HTMLElement>(null);
  const output = useRef<HTMLDivElement>(null);
  /** Run and the input box disappear or disable mid-run. Put the cursor back in the code. */
  function focusEditor() {
    if (canAutoFocus()) section.current?.querySelector<HTMLElement>(".cm-content")?.focus({ preventScroll: true });
  }
  useEffect(() => {
    const text = transcript.current;
    if (text) text.scrollTop = text.scrollHeight;
    if (last && !prompt) {
      output.current?.scrollIntoView?.({ block: "nearest" });
      if (document.activeElement === document.body) focusEditor();
    }
    if (prompt && !prompt.answered) {
      consoleInput.current?.focus({ preventScroll: true });
      consoleInput.current?.scrollIntoView?.({ block: "nearest" });
    }
  }, [prompt, last]);

  // Most answers are handled within a frame or two, so only a longer wait is worth announcing.
  const answered = !!prompt?.answered;
  useEffect(() => {
    if (!answered) return;
    const timer = setTimeout(() => setSlow(true), 250);
    return () => { clearTimeout(timer); setSlow(false); };
  }, [answered]);

  function sendLine(line: string | null) {
    // Anything typed before the program asks again waits in the box.
    if (!prompt || prompt.answered) return;
    if (consoleInput.current) consoleInput.current.value = "";
    setPrompt({ ...prompt, answered: true, stdout: line === null ? prompt.stdout : `${prompt.stdout}${line}\n` });
    prompt.reply(line);
  }

  const id = useId();
  const visible = last?.code === code && last.stdin === stdin ? last : null;
  // A program can also start pytest itself, with pytest.main().
  const testReport = /^=+ test session starts =+$/m.test(visible?.result.stdout ?? "");


  useEffect(() => () => {
    generation.current++;
    instance.current?.cancel();
  }, []);

  function resetValidation() {
    generation.current++;
    instance.current?.cancel();
    setPrompt(null);
    setPhase(null);
    setLast(null);
    onValidationChange?.(null);
  }

  function update(next: string) {
    resetValidation();
    setWarning(""); onCodeChange(next);
  }

  async function execute(mode: PythonRunMode) {
    // Running again restarts the program; only ignore repeats while Python is still loading.
    if (disabled || phase === "loading" || !(mode === "test" ? hasTests : files[0].source.trim())) return;
    const version = ++generation.current;
    if (section.current?.contains(document.activeElement)) focusEditor();
    setPrompt(null);
    setWarning("");
    setPhase("loading");
    setLast(null);
    onValidationChange?.(null);
    // Files the program saves become tabs, and are there for its next run, as on a computer.
    let current = code;
    const keepFiles = (saved: SourceFile[] = [], unreadable: string[] = []) => {
      const merged = mergeSaved(current, saved, maxLength);
      if (merged.code !== current) onCodeChange(current = merged.code);
      const missing = [...merged.skipped, ...unreadable];
      setWarning(missing.length ? t("Your program saved {names}, but it can’t be shown as a tab. A project holds up to 10 text files and 30,000 characters.", { names: missing.join(", ") }) : "");
    };
    const runner = instance.current ??= createPythonRunner();
    const result = await runner.execute({
      code, stdin: interactive ? "" : stdin, mode,
      onInput: interactive && mode === "run" ? next => {
        if (version !== generation.current) return;
        keepFiles(next.files);
        setPrompt(next);
      } : undefined,
      onReady: () => { if (version === generation.current) setPhase("running"); },
    });
    if (version !== generation.current) return;
    if (mode !== "check" && result.files) keepFiles(result.files, result.unreadableFiles);
    setLast({ code: current, stdin, mode, result });
    setPrompt(null);
    setPhase(null);
    onValidationChange?.({ code: current, mode, result });
  }

  const notices: Record<PythonNotice, string> = {
    threads: t("Python in a browser has only one thread, so this editor can’t start another. Your code may be correct: run it with Python on a computer."),
    processes: t("Python in a browser can’t start other processes. Your code may be correct: run it with Python on a computer."),
    network: t("This editor can’t reach the internet. Your code may be correct: run it with Python on a computer."),
    package: t("Check the name of the module you import. This editor has pytest and most of Python’s standard library, but no other packages."),
  };

  return <section ref={section} className={`@container min-w-0 outline-none ${codeFont}`} aria-label={t("Python editor")} tabIndex={-1}
    onKeyDownCapture={e => {
      // By position on the keyboard: Option+C types another character on a Mac.
      if (e.code !== "KeyC" || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) void copyCode();
    }}
    onKeyDown={e => {
      if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || e.defaultPrevented) return;
      e.preventDefault();
      if (!e.repeat) void execute("run");
    }}>
    <div className="grid min-w-0 gap-3 @5xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
    <div className="min-w-0 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="font-semibold">{t("Python code")}</span>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={`${button} !bg-emerald-700 !text-white hover:!bg-emerald-600`}
          disabled={disabled || !!phase || !files[0].source.trim()} onClick={() => void execute("run")}>{t("Run Python")}</button>
        {hasTests && <button type="button" className={button}
          disabled={disabled || !!phase} onClick={() => void execute("test")}>{t("Run tests")}</button>}
        <button type="button" className={button} disabled={disabled || !!phase || !files[0].source.trim()}
          onClick={() => void execute("check")}>{t("Check syntax")}</button>
        <button type="button" className={button} disabled={!pythonFiles.some(f => f.source.trim())} title="Alt+C (Mac: Option+C)" aria-keyshortcuts="Alt+C"
          onClick={() => void copyCode()}>{t("Copy code")}</button>
        {phase && <button type="button" className={button} onClick={() => instance.current?.cancel()}>{t("Stop execution")}</button>}
      </div>
    </div>
    <div className="overflow-hidden rounded-xl bg-[#101723] text-slate-100">
      <div className="flex flex-wrap items-center gap-1 border-b border-slate-700 p-1 text-xs">
        {files.map(f=><button type="button" key={f.name} aria-pressed={file===f} onClick={()=>setTab(f.name)}
          className="max-w-full truncate rounded px-2.5 py-2 font-mono text-slate-300 aria-pressed:bg-slate-700 aria-pressed:text-white">{f.name}</button>)}
        <button type="button" className="rounded px-2 py-2 text-emerald-300" disabled={disabled||files.length>=10}
          onClick={()=>setAdding(!adding)}>+ File</button>
        {file!==files[0] && <button type="button" className="ml-auto px-2 py-2 text-rose-300" disabled={disabled}
          onClick={()=>{if(window.confirm("Remove "+file.name+"?")){update(pack(files.filter(f=>f!==file)));setTab("main.py");}}}>Remove</button>}
      </div>
      {adding && <div className="flex gap-2 p-2 text-sm">
        <input aria-label="New filename" value={filename} placeholder="mymath.py" className="min-w-0 flex-1 rounded bg-slate-700 px-2"
          onChange={e=>setFilename(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();addFile();}}}/>
        <button type="button" disabled={disabled} className="rounded bg-emerald-700 px-3 py-2" onClick={addFile}>Create</button>
      </div>}
      <PythonSource filename={file.name} value={file.source} limit={maxLength-code.length+file.source.length} disabled={disabled}
        onEdit={source=>update(pack(files.map(f=>f===file?{...f,source}:f)))} run={()=>void execute("run")} warn={setWarning} autoFocus={autoFocus} files={pythonFiles}/>
      <div className="flex justify-between gap-2 px-3 py-2 text-xs text-slate-300">
        <span>Python 3 · {code.length.toLocaleString("en-US")} / 30,000</span>
        <a className="underline" download={file.name} href={"data:text/plain;charset=utf-8,"+encodeURIComponent(file.source)}>Download file</a>
      </div>
    </div>
    {warning && <p role="alert" className="text-sm text-red-600">{warning}</p>}
    <p id={id + "-help"} className="text-xs text-[var(--muted)]">Tab indents, or accepts a suggestion when a list is open. Esc then Tab leaves the editor. Ctrl/⌘+Enter runs main.py, or restarts it. Alt+C (Mac: Option+C) copies all the Python code.</p>
    <p role="status" className={copied ? "text-xs font-semibold" : "sr-only"}>{copied}</p>
    </div>
    <div className="min-w-0 space-y-3">
    <div className="flex flex-wrap items-center gap-2">
      <div role="group" aria-label={t("Input mode")} className="flex rounded-lg border border-[var(--border)] p-1">
        {[true, false].map(live => <button key={String(live)} type="button" aria-pressed={interactive === live}
          className="rounded-md px-3 py-1.5 text-sm font-semibold aria-pressed:bg-emerald-700 aria-pressed:text-white"
          disabled={disabled || !!phase} onClick={() => {
            if (interactive !== live) { resetValidation(); setInteractive(live); }
          }}>{live ? t("Interactive") : t("Test input")}</button>)}
      </div>
      {interactive && <span className="text-xs text-[var(--muted)]">{t("Answer input() prompts as your program runs.")}</span>}
    </div>
    {!interactive && <div className={field}>
      <label htmlFor={id + "-input"} className="mt-2 block text-xs text-[var(--muted)]">{t("Enter one line for each call to input().")}</label>
      <textarea id={id + "-input"} value={stdin} maxLength={12000} rows={3}
        disabled={disabled} onChange={event => { resetValidation(); setStdin(event.target.value); }}
        className="mt-2 w-full resize-y rounded border border-[var(--border)] bg-[var(--surface)] p-2 font-mono text-sm"
        spellCheck={false} autoCorrect="off" autoCapitalize="off" />
    </div>}
    <div ref={output} className={`${field} space-y-2`} aria-live="polite" aria-atomic="false">
      <p className="text-sm font-semibold">{t("Python output")}</p>
      {prompt && <div className="space-y-2 rounded-lg bg-[#101723] p-3 text-slate-100">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span role="status" className="font-semibold text-emerald-300">{slow ? t("Running Python…") : t("Waiting for input")}</span>
          <button type="button" className="rounded px-2 py-1 text-slate-300 hover:bg-slate-700"
            onClick={() => sendLine(null)}>{t("Send EOF")}</button>
        </div>
        {prompt.replay && <p className="text-xs text-slate-300">{t("This browser replays earlier answers. Time-dependent results may change.")}</p>}
        <pre ref={transcript} id={id + "-transcript"} className="max-h-56 overflow-auto whitespace-pre-wrap break-words font-mono text-base">{prompt.stderr}{prompt.stdout}</pre>
        <div className="flex gap-2">
          <input ref={consoleInput} aria-label={t("Program input")} aria-describedby={id + "-transcript"}
            placeholder={t("Type a value and press Enter")} autoComplete="off" autoCapitalize="off"
            autoCorrect="off" spellCheck={false} maxLength={prompt.remaining}
            className="min-w-0 flex-1 rounded border border-emerald-400 bg-slate-800 px-2 py-2 font-mono text-base text-white focus:outline-2 focus:outline-emerald-300"
            onKeyDown={e => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Enter" || (e.ctrlKey && e.key === "d")) {
                e.preventDefault();
                e.stopPropagation();
                sendLine(e.key === "Enter" ? e.currentTarget.value : null);
              }
            }} />
          <button type="button" className="rounded bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-600"
            onClick={() => sendLine(consoleInput.current?.value ?? "")}>{t("Send")}</button>
        </div>
      </div>}
      {phase && !prompt && <p role="status" className="text-sm text-[var(--muted)]">{phase === "loading" ? t("Loading the Python engine…") : t("Running Python…")}</p>}
      {!phase && !visible && <p className="text-sm text-[var(--muted)]">{t("Run your code to see the result here.")}</p>}
      {visible && <>
        <p role="status" className="text-sm">
          {visible.result.status === "tests-failed" ? t("Not every test passed. See pytest’s report below.")
            : visible.result.status === "ok"
            ? visible.mode === "test" ? t("All tests passed.") : visible.mode === "check" ? t("Syntax check passed.") : t("Finished with no Python errors.")
            : visible.result.status === "cancelled" ? t("Execution stopped.")
            : visible.result.status === "python-error" ? t("Python found an error.")
            : visible.result.status === "timeout" ? t("Execution took too long.") : t("Could not run Python.")}
        </p>
        {!!visible.result.stdout && <pre ref={transcript} className={`overflow-auto rounded-lg bg-[#101723] p-3 font-mono text-slate-100 ${testReport ? "max-h-[28rem] whitespace-pre text-xs" : "max-h-56 whitespace-pre-wrap break-words text-base"}`}>{visible.result.stdout}</pre>}
        {!!(visible.result.stderr || visible.result.error) && <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words font-mono text-sm text-[var(--foreground)]">{[visible.result.stderr, visible.result.error].filter(Boolean).join("\n")}</pre>}
        {visible.result.notice && <p className="text-sm">{notices[visible.result.notice]}</p>}
        {visible.mode === "run" && visible.result.status === "ok" && hasTests && !testReport && <p className="text-sm">{t("Running the program does not run its test functions. Press Run tests to run them with pytest.")}</p>}
        {visible.result.truncated && <p className="text-xs text-[var(--muted)]">{t("Output was shortened.")}</p>}
      </>}
    </div>
    </div>
    </div>
  </section>;
}
