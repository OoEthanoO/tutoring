// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PythonWorkbench from "./PythonWorkbench";
import type { PythonRunResult, PythonValidation } from "@/lib/pythonRunner";

vi.mock("./PythonSource",()=>({default:({value,onEdit}:{value:string;onEdit:(v:string)=>void})=><textarea value={value} onChange={e=>onEdit(e.target.value)}/>}));
const runner = vi.hoisted(() => ({ execute: vi.fn(), cancel: vi.fn() }));
vi.mock("@/lib/pythonRunner", () => ({ createPythonRunner: () => runner }));
const ok: PythonRunResult = { status: "ok", stdout: "57\n", stderr: "", truncated: false };
let root: Root, container: HTMLDivElement;
let notify: ReturnType<typeof vi.fn<(validation: PythonValidation | null) => void>>;
const click = (name: string) => act(async () => [...container.querySelectorAll("button")].find(b => b.textContent === name)!.click());
function mount(code: string) {
  return act(async () => root.render(<PythonWorkbench code={code} onCodeChange={async next => { await mount(next); }} onValidationChange={notify} />));
}
async function enter(index: number, value: string) {
  const input = container.querySelectorAll("textarea")[index];
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles:true }));
  });
}
beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  container=document.createElement("div");
  document.body.append(container);
  root=createRoot(container);
  notify=vi.fn();
  await mount("print(57)");
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
describe("Python workbench", () => {
  it("distinguishes a syntax check from execution and renders plain-text output", async () => {
    runner.execute.mockResolvedValueOnce({...ok,stdout:""}).mockResolvedValueOnce({...ok,stdout:"<i>value</i>\n"});
    await click("Check syntax");
    expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ code:"print(57)",mode:"check" }));
    await click("Run Python");
    expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ code:"print(57)",mode:"run" }));
    expect(container.textContent).toContain("<i>value</i>");
    expect(container.querySelector("i")).toBeNull();
  });
  it("invalidates a successful run after input changes", async () => {
    runner.execute.mockResolvedValueOnce(ok);
    await click("Run Python");
    await enter(1,"Hello\nWorld");
    expect(notify).toHaveBeenLastCalledWith(null);
    expect(container.textContent).not.toContain("Finished with no Python errors.");
    runner.execute.mockResolvedValueOnce(ok);
    await click("Run Python");
    expect(runner.execute).toHaveBeenLastCalledWith(expect.objectContaining({ stdin:"Hello\nWorld" }));
  });
  it("does not let an in-flight run validate an edited draft", async () => {
    let finish!: (value: PythonRunResult) => void;
    runner.execute.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    await click("Run Python");
    await enter(0,"print(58)");
    await act(async () => finish(ok));
    expect(notify.mock.calls.flat().filter(Boolean)).toHaveLength(0);
    expect(runner.cancel).toHaveBeenCalled();
  });
});
