/**
 * Untrusted Python runs only in a new worker owned by an opaque-origin sandbox.
 * The frame/worker CSP forbids network access. The authenticated parent fetches
 * only these fixed integrity-checked runtime assets, without cookies/referrer.
 */
import { unpack, type SourceFile } from "./pythonProject";

const BASE = "https://cdn.jsdelivr.net/pyodide/v0.29.2/full/";
const ASSETS = [
  ["pyodide.js", "sha256-a4Je6LJLHTtIIsDUy0QM4w6OMaxg7lBz2FI3waTbcnk="],
  ["pyodide.asm.js", "sha256-OoZXrUqQLaK9SerJKWlZrX9EAeWLJyOS+HhHAKkCiLM="],
  ["pyodide.asm.wasm", "sha256-S6JLPE0D9HB0+pH4M3adgRCNvKQMIvsQQDCkj86VyV0="],
  ["python_stdlib.zip", "sha256-GJULTuXp51sW5Y1zwsBpxYj/W2E3lAV6mFTZGowzJig="],
  ["pyodide-lock.json", "sha256-Mlb/x2OI3g439LNNQqtIQmjRr8Z1F5/5eypbsU+EzKw="],
] as const;
const setupTimeout = 45000, runTimeout = 8000, maxOutput = 24000;
export type PythonRunMode = "run" | "check";
export type PythonRunStatus = "ok" | "python-error" | "timeout" | "cancelled" | "unavailable";
export type PythonRunResult = { status: PythonRunStatus; stdout: string; stderr: string; error?: string; truncated: boolean;
  /** Text files in the program's folder when it ended, and the names of any that are not text or are too long. */
  files?: SourceFile[]; unreadableFiles?: string[] };
export type PythonValidation = { code: string; mode: PythonRunMode; result: PythonRunResult };
type Assets = {loader: string; asm: string; wasm: ArrayBuffer; stdlib: ArrayBuffer; lock: string};
export type PythonPrompt = {
  stdout: string;
  stderr: string;
  remaining: number;
  replay: boolean;
  /** Text files the program has saved so far. */
  files?: SourceFile[];
  reply: (line: string | null) => void;
};
type Request = {
  code: string;
  stdin?: string;
  mode?: PythonRunMode;
  onReady?: () => void;
  onInput?: (prompt: PythonPrompt) => void;
};
let assetCache: Promise<Assets> | undefined;

function runtimeAssets() {
  assetCache ??= Promise.all(ASSETS.map(async ([name, integrity]) => {
    const response = await fetch(BASE + name, { integrity, credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", signal: AbortSignal.timeout(setupTimeout) });
    if (!response.ok) throw new Error("Python runtime download failed.");
    return response.arrayBuffer();
  })).then(([loader, asm, wasm, stdlib, lock]) => {
    const decoder = new TextDecoder();
    return { loader: decoder.decode(loader), asm: decoder.decode(asm), wasm, stdlib, lock: decoder.decode(lock) };
  }).catch(error => { assetCache = undefined; throw error; });
  return assetCache;
}

// Let CPython handle input(), readline(), iterating over stdin and EOF normally.
// With JSPI, run_sync suspends the worker's Python stack until the next line.
const INTERACTIVE_STDIN = `
import io, sys
from pyodide.ffi import can_run_sync, run_sync

if not can_run_sync():
    import random
    random.seed(_seed)

class Console(io.RawIOBase):
    pending = b""
    ended = False

    def readable(self):
        return True

    def readinto(self, buf):
        if not self.pending and not self.ended:
            sys.stdout.flush()
            sys.stderr.flush()
            suspend = can_run_sync()
            line = _get_line(suspend)
            if suspend:
                line = run_sync(line)
            self.ended = not line
            self.pending = line.encode("utf-8")
        size = min(len(buf), len(self.pending))
        buf[:size] = self.pending[:size]
        self.pending = self.pending[size:]
        return size

sys.stdin = io.TextIOWrapper(io.BufferedReader(Console()), encoding="utf-8")
`;

const DRIVER = String.raw`
(() => {
  const report = self.postMessage.bind(self);
  self.onmessage = async ({data}) => {
    self.onmessage = null;
    let truncated = false;
    const stream = () => {
      const decoder = new TextDecoder();
      let text = "", used = 0;
      return {
        write(bytes) {
          const accepted = Math.min(bytes.byteLength, 24000 - used);
          if (accepted > 0) text += decoder.decode(bytes.subarray(0, accepted), {stream:true});
          used += accepted;
          truncated ||= accepted < bytes.byteLength;
          return bytes.byteLength;
        },
        snapshot() { return text; },
        finish() { return text + decoder.decode(); }
      };
    };
    const out = stream(), err = stream();
    let status = "ok", error, saved = {};
    try {
      const files = new Map([
        ["https://python-runtime.invalid/pyodide.asm.wasm", [data.wasm, "application/wasm"]],
        ["https://python-runtime.invalid/python_stdlib.zip", [data.stdlib, "application/zip"]]
      ]);
      const noNetwork = () => Promise.reject(new TypeError("Network is disabled in this editor."));
      // Respond to the pinned loader out of memory. There is no real fetch fallback.
      self.fetch = async request => {
        const file = files.get(typeof request === "string" ? request : request instanceof URL ? request.href : request?.url);
        return file ? new Response(file[0], {headers:{"Content-Type":file[1]}}) : noNetwork();
      };
      const create = self._createPyodideModule;
      self._createPyodideModule = settings => create({
        ...settings, wasmMemory: new WebAssembly.Memory({initial:320, maximum:4096})
      });
      let python;
      try {
        python = await loadPyodide({
          indexURL:"https://python-runtime.invalid/",
          lockFileContents:JSON.parse(data.lock),
          jsglobals:Object.freeze(Object.create(null))
        });
      } finally { files.clear(); self.fetch = noNetwork; }
      // Defense in depth; origin isolation and CSP are the security boundaries.
      for (const key of ["WebSocket","XMLHttpRequest","Worker","SharedWorker","BroadcastChannel"]) {
        try { Object.defineProperty(self,key,{value:undefined,configurable:false,writable:false}); } catch {}
      }
      const lines = data.stdin ? data.stdin.split(/\r\n?|\n/) : [];
      if (lines.at(-1) === "") lines.pop();
      let line = 0;
      if (!data.interactive) python.setStdin({stdin:() => lines[line++]});
      python.setStdout({write:out.write});
      python.setStderr({write:err.write});
      report({type:"ready"});
      const home = python.FS.cwd();
      for (const file of data.files) python.FS.writeFile(file.name, file.source);
      // The worker is thrown away after the run, so hand back what the program saved.
      const savedFiles = () => {
        const files = [], unreadableFiles = [];
        for (const name of python.FS.readdir(home).slice(0, 60)) {
          const path = home + "/" + name;
          try {
            const info = python.FS.stat(path);
            if (!python.FS.isFile(info.mode)) continue;
            if (info.size > 90000) throw new Error("Too long");
            const source = new TextDecoder("utf-8", {fatal:true, ignoreBOM:true}).decode(python.FS.readFile(path)).replace(/\r\n?/g, "\n");
            if (source.length > 30000 || source.includes("\0")) throw new Error("Not a text tab");
            files.push({name, source});
          } catch { unreadableFiles.push(name); }
        }
        return {files, unreadableFiles};
      };
      const scope = python.toPy({__yanlearn_source:data.code, __modules:data.files.filter(f=>data.mode === "check" && f.name.endsWith(".py")).map(f=>f.name)});
      try {
        python.runPython('import sys, os\nsys.path.insert(0, os.getcwd())\nsys.dont_write_bytecode = True\nfor filename in __modules:\n    with open(filename, encoding="utf-8") as source:\n        compile(source.read(), filename, "exec")', {globals:scope});
        if (data.interactive) {
          const echo = answer => {
            out.write(new TextEncoder().encode(answer));
            return answer;
          };
          scope.set("_get_line", suspend => {
            if (line < data.answers.length) return echo(data.answers[line++]);
            report({type:"input", stdout:out.snapshot(), stderr:err.snapshot(), replay:!suspend, files:savedFiles().files});
            if (!suspend) return ""; // The frame discards this worker on receiving the request.
            return new Promise(resolve => {
              self.onmessage = event => {
                self.onmessage = null;
                resolve(echo(event.data));
              };
            });
          });
          scope.set("_seed", data.seed);
          await python.runPythonAsync(data.consoleSource, {globals:scope});
        }
        const value = await python.runPythonAsync(data.mode === "check"
          ? 'compile(__yanlearn_source, "<your code>", "exec")'
          // exit() and sys.exit() end a program normally; they are not mistakes in it.
          : 'try:\n    exec(compile(__yanlearn_source, "<your code>", "exec"), {"__name__": "__main__", "__file__":"main.py"})\nexcept SystemExit as stopped:\n    if stopped.code is not None and not isinstance(stopped.code, int):\n        print(stopped.code, file=sys.stderr)',
          {globals:scope});
        value?.destroy?.();
      } catch (cause) {
        status = "python-error";
        const full = String(cause);
        // Start at the student's own code, not at the engine's lines above it.
        const first = full.search(/ {2}File "(?!\/lib\/|<exec>)/);
        error = (first >= 0 ? full.slice(first) : full).slice(0,2500);
      }
      try {
        // Python writes out files left open when it exits; do the same before reading them.
        python.runPython('import gc, io, sys\nfor item in gc.get_objects():\n    if isinstance(item, (io.TextIOWrapper, io.BufferedWriter)):\n        try:\n            item.flush()\n        except Exception:\n            pass', {globals:scope});
      } catch {}
      scope.destroy();
      if (data.mode === "run") try { saved = savedFiles(); } catch {}
    } catch {
      status = "unavailable";
      error = "The Python engine could not start in this browser. Try reloading the page.";
    }
    report({type:"result", result:{status,stdout:out.finish(),stderr:err.finish(),error,truncated,...saved}});
  };
})();
`;

const FRAME = String.raw`
"use strict";
addEventListener("message", function start(event) {
  if (event.source !== parent || event.data?.type !== "yanlearn-python" || event.ports.length !== 1) return;
  removeEventListener("message", start);
  const port = event.ports[0];
  let worker, workerURL;
  const dispose = () => {
    worker?.terminate();
    if (workerURL) URL.revokeObjectURL(workerURL);
    port.close();
  };
  const {asm,loader,driver,...request} = event.data;
  const answers = [];
  const seed = Math.random();
  function startWorker() {
    const current = worker = new Worker(workerURL);
    current.onmessage = ({data}) => {
      if (current !== worker) return;
      // Browsers without JSPI cannot suspend WebAssembly. Reconstruct only
      // inside a fresh offline worker, with the original files and prior lines.
      if (data.type === "input" && data.replay) {
        current.terminate();
        worker = null;
      }
      port.postMessage(data);
      if (data.type === "result") dispose();
    };
    current.onerror = () => {
      if (current !== worker) return;
      port.postMessage({type:"startup-error"});
      dispose();
    };
    current.postMessage({...request, answers, seed});
  }
  port.onmessage = ({data}) => {
    if (data === "stop") dispose();
    else if (data?.type === "line") {
      if (worker) worker.postMessage(data.value);
      else {
        answers.push(data.value);
        startWorker();
      }
    }
  };
  try {
    workerURL = URL.createObjectURL(new Blob([asm,"\n;",loader,"\n;",driver],{type:"text/javascript"}));
    startWorker();
  } catch { port.postMessage({type:"startup-error"}); dispose(); }
});
`;

function isFileList(value: unknown): value is SourceFile[] {
  return Array.isArray(value) && value.length <= 60
    && value.every(f => typeof f?.name === "string" && typeof f.source === "string" && f.source.length <= 30000);
}
function isRunResult(value: unknown): value is PythonRunResult {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return ["ok", "python-error", "unavailable"].includes(String(v.status))
    && typeof v.stdout === "string" && v.stdout.length <= maxOutput
    && typeof v.stderr === "string" && v.stderr.length <= maxOutput
    && (v.error === undefined || (typeof v.error === "string" && v.error.length <= maxOutput))
    && typeof v.truncated === "boolean"
    && (v.files === undefined || isFileList(v.files))
    && (v.unreadableFiles === undefined || (Array.isArray(v.unreadableFiles) && v.unreadableFiles.length <= 60 && v.unreadableFiles.every(name => typeof name === "string")));
}
const result = (status: PythonRunStatus, error?: string): PythonRunResult =>
  ({status, stdout:"", stderr:"", truncated:false, ...(error ? {error} : {})});

export function createPythonRunner() {
  let stop: (() => void) | null = null;
  function execute({code, stdin = "", mode = "run", onReady, onInput}: Request): Promise<PythonRunResult> {
    stop?.();
    if (code.length > 30000 || stdin.length > 12000) {
      return Promise.resolve(result("unavailable", "The program or input exceeds the editor limit."));
    }
    return new Promise(resolve => {
      let finished = false, ready = false, transferredPort = false;
      const interactive = mode === "run" && !!onInput;
      let waiting = false, remaining = 12000, budget = runTimeout, resumedAt = 0;
      function resume() {
        resumedAt = performance.now();
        timer = setTimeout(() => finish(result("timeout","Execution stopped after 8 seconds. Check for a loop that never ends.")), budget);
      }
      let frame: HTMLIFrameElement | undefined, channel: MessageChannel | undefined;
      let timer: ReturnType<typeof setTimeout>;
      function finish(value: PythonRunResult) {
        if (finished) return;
        finished = true;
        stop = null;
        clearTimeout(timer);
        channel?.port1.postMessage("stop");
        channel?.port1.close();
        if (!transferredPort) channel?.port2.close();
        frame?.remove();
        resolve(value);
      }
      stop = () => finish(result("cancelled"));
      const unavailable = () => finish(result("unavailable","The Python engine could not start. Check your connection or try reloading."));
      timer = setTimeout(unavailable, setupTimeout);
      void runtimeAssets().then(assets => {
        if (finished) return;
        const [main,...files] = unpack(code);
        const nonce = crypto.randomUUID();
        frame = document.createElement("iframe");
        frame.hidden = true;
        frame.title = "Isolated Python runtime";
        frame.referrerPolicy = "no-referrer";
        frame.setAttribute("sandbox","allow-scripts");
        const policy = [
          "default-src 'none'", `script-src 'nonce-${nonce}' 'wasm-unsafe-eval'`,
          "worker-src blob:", "connect-src 'none'", "base-uri 'none'", "form-action 'none'",
        ].join("; ");
        frame.srcdoc = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><script nonce="${nonce}">${FRAME}</script>`;
        channel = new MessageChannel();
        channel.port1.onmessage = ({data}) => {
          if (data?.type === "ready" && !ready) {
            ready = true;
            clearTimeout(timer);
            resume();
            onReady?.();
          } else if (data?.type === "input" && ready && !waiting && interactive && onInput
            && typeof data.stdout === "string" && data.stdout.length <= maxOutput
            && typeof data.stderr === "string" && data.stderr.length <= maxOutput) {
            clearTimeout(timer);
            budget -= performance.now() - resumedAt;
            if (budget <= 0) return finish(result("timeout", "Execution stopped after 8 seconds."));
            if (remaining <= 0) return finish(result("unavailable", "The program exceeded the input limit."));
            waiting = true;
            const replay = data.replay === true;
            let sent = false;
            onInput({replay, ...(isFileList(data.files) ? {files: data.files} : {}), stdout: data.stdout, stderr: data.stderr, remaining: remaining - 1, reply(line) {
              if (finished || sent || !waiting) return;
              sent = true;
              waiting = false;
              const value = line === null ? "" : line + "\n";
              remaining -= value.length;
              if (remaining < 0) return finish(result("unavailable", "The program exceeded the input limit."));
              if (replay) {
                ready = false;
                timer = setTimeout(unavailable, setupTimeout);
              } else resume();
              channel?.port1.postMessage({type:"line", value});
            }});
          } else if (data?.type === "result" && isRunResult(data.result)) {
            finish(data.result);
          } else if (data?.type === "startup-error") {
            unavailable();
          }
        };
        frame.addEventListener("load", () => {
          if (finished || !frame?.contentWindow || !channel) return;
          const wasm = assets.wasm.slice(0), stdlib = assets.stdlib.slice(0);
          frame.contentWindow.postMessage({type:"yanlearn-python",...assets,wasm,stdlib,driver:DRIVER,interactive,consoleSource:INTERACTIVE_STDIN,code:main.source,files,stdin,mode},"*",[channel.port2,wasm,stdlib]);
          transferredPort = true;
        }, {once:true});
        document.body.append(frame);
      }).catch(unavailable);
    });
  }
  return {execute,cancel:() => stop?.()};
}
