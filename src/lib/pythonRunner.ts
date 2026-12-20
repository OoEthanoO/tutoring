/**
 * Untrusted Python runs only in a new worker owned by an opaque-origin sandbox.
 * The frame/worker CSP forbids network access. The authenticated parent fetches
 * only these fixed integrity-checked runtime assets, without cookies/referrer.
 */
import { unpack } from "./pythonProject";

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
export type PythonRunResult = { status: PythonRunStatus; stdout: string; stderr: string; error?: string; truncated: boolean };
export type PythonValidation = { code: string; mode: PythonRunMode; result: PythonRunResult };
type Assets = {loader: string; asm: string; wasm: ArrayBuffer; stdlib: ArrayBuffer; lock: string};
type Request = {code: string; stdin?: string; mode?: PythonRunMode; onReady?: () => void};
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
        finish() { return text + decoder.decode(); }
      };
    };
    const out = stream(), err = stream();
    let status = "ok", error;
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
      python.setStdin({stdin:() => lines[line++]});
      python.setStdout({write:out.write});
      python.setStderr({write:err.write});
      report({type:"ready"});
      for (const file of data.files) python.FS.writeFile(file.name, file.source);
      const scope = python.toPy({__yanlearn_source:data.code, __modules:data.files.filter(f=>f.name.endsWith(".py")).map(f=>f.name)});
      try {
        python.runPython('import sys, os\nsys.path.insert(0, os.getcwd())\nfor filename in __modules:\n    with open(filename, encoding="utf-8") as source:\n        compile(source.read(), filename, "exec")', {globals:scope});
        const value = python.runPython(data.mode === "check"
          ? 'compile(__yanlearn_source, "<your code>", "exec")'
          : 'exec(compile(__yanlearn_source, "<your code>", "exec"), {"__name__": "__main__", "__file__":"main.py"})',
          {globals:scope});
        value?.destroy?.();
      } catch (cause) {
        status = "python-error";
        const full = String(cause);
        const first = full.indexOf('  File "<your code>"');
        error = (first >= 0 ? full.slice(first) : full).slice(0,2500);
      } finally { scope.destroy(); }
    } catch {
      status = "unavailable";
      error = "The Python engine could not start in this browser. Try reloading the page.";
    }
    report({type:"result", result:{status,stdout:out.finish(),stderr:err.finish(),error,truncated}});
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
  port.onmessage = ({data}) => { if (data === "stop") dispose(); };
  try {
    const {asm,loader,driver,wasm,stdlib,lock,code,mode,stdin,files} = event.data;
    workerURL = URL.createObjectURL(new Blob([asm,"\n;",loader,"\n;",driver],{type:"text/javascript"}));
    worker = new Worker(workerURL);
    worker.onmessage = ({data}) => { port.postMessage(data); if (data.type === "result") dispose(); };
    worker.onerror = () => { port.postMessage({type:"startup-error"}); dispose(); };
    worker.postMessage({wasm,stdlib,lock,code,mode,stdin,files},[wasm,stdlib]);
  } catch { port.postMessage({type:"startup-error"}); dispose(); }
});
`;

function isRunResult(value: unknown): value is PythonRunResult {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return ["ok", "python-error", "unavailable"].includes(String(v.status))
    && typeof v.stdout === "string" && v.stdout.length <= maxOutput
    && typeof v.stderr === "string" && v.stderr.length <= maxOutput
    && (v.error === undefined || (typeof v.error === "string" && v.error.length <= maxOutput))
    && typeof v.truncated === "boolean";
}
const result = (status: PythonRunStatus, error?: string): PythonRunResult =>
  ({status, stdout:"", stderr:"", truncated:false, ...(error ? {error} : {})});

export function createPythonRunner() {
  let stop: (() => void) | null = null;
  function execute({code, stdin = "", mode = "run", onReady}: Request): Promise<PythonRunResult> {
    stop?.();
    if (code.length > 30000 || stdin.length > 12000) {
      return Promise.resolve(result("unavailable", "The program or input exceeds the editor limit."));
    }
    return new Promise(resolve => {
      let finished = false, ready = false, transferredPort = false;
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
            timer = setTimeout(() => finish(result("timeout","Execution stopped after 8 seconds. Check for a loop that never ends.")),runTimeout);
            onReady?.();
          } else if (data?.type === "result" && isRunResult(data.result)) {
            finish(data.result);
          } else if (data?.type === "startup-error") {
            unavailable();
          }
        };
        frame.addEventListener("load", () => {
          if (finished || !frame?.contentWindow || !channel) return;
          const wasm = assets.wasm.slice(0), stdlib = assets.stdlib.slice(0);
          frame.contentWindow.postMessage({type:"yanlearn-python",...assets,wasm,stdlib,driver:DRIVER,code:main.source,files,stdin,mode},"*",[channel.port2,wasm,stdlib]);
          transferredPort = true;
        }, {once:true});
        document.body.append(frame);
      }).catch(unavailable);
    });
  }
  return {execute,cancel:() => stop?.()};
}
