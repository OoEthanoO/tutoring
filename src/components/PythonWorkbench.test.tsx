// @vitest-environment jsdom
import { act, useState } from "react";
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
  vi.resetAllMocks();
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
  it("shows a file the program saved as a tab and validates the project that includes it", async () => {
    function Host() {
      const [code, setCode] = useState("print(57)");
      return <PythonWorkbench code={code} onCodeChange={setCode} onValidationChange={notify} />;
    }
    await act(async () => root.render(<Host key="host" />));
    runner.execute.mockImplementationOnce(({onInput}) => {
      onInput({stdout:"",stderr:"",remaining:11999,reply:vi.fn(),files:[{name:"tasks.txt",source:"Study\n"}]});
      return new Promise(() => {});
    });
    await click("Run Python");
    const tabs = () => [...container.querySelectorAll("button.font-mono")].map(b => b.textContent);
    expect(tabs()).toEqual(["main.py","tasks.txt"]);
    expect(container.querySelector("input")).not.toBeNull();
    await enter(0,"print(57) ");
    runner.execute.mockResolvedValueOnce({...ok,files:[{name:"tasks.txt",source:"Study\n"},{name:"notes.txt",source:"Hi"}],unreadableFiles:["photo.png"]});
    await click("Run Python");
    expect(tabs()).toEqual(["main.py","tasks.txt","notes.txt"]);
    expect(container.querySelector("[role=alert]")?.textContent).toContain("photo.png");
    expect(container.textContent).toContain("Finished with no Python errors.");
    expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({code:"print(57) \n# %% file: tasks.txt\nStudy\n\n# %% file: notes.txt\nHi"}));
  });
  it("offers Run tests only when there are tests, and reports what pytest found", async () => {
    const button = () => [...container.querySelectorAll("button")].find(b => b.textContent === "Run tests");
    expect(button()).toBeUndefined();
    const code = "def test_add():\n    assert 1 + 2 == 4";
    await mount(code);
    runner.execute.mockResolvedValueOnce({...ok,stdout:""}).mockResolvedValueOnce({...ok,status:"tests-failed",stdout:"1 failed"}).mockResolvedValueOnce(ok);
    await click("Run Python");
    expect(container.textContent).toContain("Press Run tests to run them with pytest.");
    await click("Run tests");
    expect(runner.execute).toHaveBeenLastCalledWith(expect.objectContaining({ code, mode:"test", onInput:undefined }));
    expect(container.textContent).toContain("Not every test passed.");
    expect(container.textContent).toContain("1 failed");
    expect(container.textContent).not.toContain("Press Run tests to run them");
    expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ mode:"test", result:expect.objectContaining({ status:"tests-failed" }) }));
    await click("Run tests");
    expect(container.textContent).toContain("All tests passed.");
  });
  it("does not send people to Run tests when the program ran pytest itself", async () => {
    await mount("import pytest\ndef test_a(): pass\npytest.main([__file__])");
    runner.execute.mockResolvedValueOnce({...ok,stdout:"===== test session starts =====\n1 passed"});
    await click("Run Python");
    expect(container.textContent).toContain("1 passed");
    expect(container.textContent).not.toContain("Press Run tests to run them");
  });
  it("explains what Python in a browser cannot do", async () => {
    runner.execute.mockResolvedValueOnce({...ok,status:"python-error",stdout:"",error:"RuntimeError: can't start new thread",notice:"threads"});
    await click("Run Python");
    expect(container.textContent).toContain("can't start new thread");
    expect(container.textContent).toContain("this editor can’t start another");
  });
  it("copies all the Python code with Alt+C and leaves other files out", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    await mount("import helpers\n# %% file: notes.txt\nsecret\n# %% file: helpers.py\nx = 1");
    await act(async () => { container.querySelector("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ç", code: "KeyC", altKey: true, bubbles: true, cancelable: true })); });
    expect(writeText).toHaveBeenCalledExactlyOnceWith("# File: helpers.py\nx = 1\n# File: main.py\nimport helpers\n");
    expect(container.textContent).toContain("Python code copied.");
  });
  it("starts interactively, waits for a line, then validates only after completion", async () => {
    await mount('t = int(input("enter a number: "))\nprint("you inputted", t)');
    const reply = vi.fn();
    let finish!: (value: PythonRunResult) => void;
    runner.execute.mockImplementationOnce(({onInput}) => {
      onInput({stdout:"enter a number: ",stderr:"",remaining:11999,reply});
      return new Promise(resolve => { finish = resolve; });
    });
    expect(container.querySelector('[aria-label="Input mode"] [aria-pressed="true"]')?.textContent).toBe("Interactive");
    await click("Run Python");
    expect(notify).toHaveBeenLastCalledWith(null);
    expect(container.textContent).toContain("enter a number: ");
    const input = container.querySelector("input")!;
    expect(document.activeElement).toBe(input);
    input.value = "57";
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter", bubbles:true})); });
    expect(reply).toHaveBeenCalledWith("57");
    expect(notify).toHaveBeenLastCalledWith(null);
    await act(async () => finish({...ok, stdout:"enter a number: 57\nyou inputted 57\n"}));
    expect(container.textContent).toContain("you inputted 57");
    expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({mode:"run",result:expect.objectContaining({status:"ok"})}));
  });
  it("keeps the console on screen between an answer and the next question", async () => {
    const reply = vi.fn(), next = vi.fn();
    let finish!: (value: PythonRunResult) => void;
    runner.execute.mockImplementationOnce(({onReady, onInput}) => {
      onReady();
      onInput({stdout:"1. Add\nChoose: ",stderr:"",remaining:11999,reply});
      return new Promise(resolve => { finish = resolve; });
    });
    await click("Run Python");
    const {onInput} = runner.execute.mock.calls[0][0];
    const input = container.querySelector("input")!, transcript = container.querySelector("pre")!;
    const press = () => act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter", bubbles:true, cancelable:true})); });
    input.value = "1";
    await press();
    // Removing the console here is what made the page flash white and jump on every answer.
    expect(container.querySelector("input")).toBe(input);
    expect(container.querySelector("pre")).toBe(transcript);
    expect(document.activeElement).toBe(input);
    expect(transcript.textContent).toBe("1. Add\nChoose: 1\n");
    expect(input.value).toBe("");
    // The program is not asking yet: a second Enter sends nothing, and what was typed waits.
    input.value = "Study";
    await press();
    expect(reply).toHaveBeenCalledExactlyOnceWith("1");
    await act(async () => onInput({stdout:"1. Add\nChoose: 1\nTask: ",stderr:"",remaining:11990,reply:next}));
    expect(container.querySelector("input")).toBe(input);
    expect(input.value).toBe("Study");
    await press();
    expect(next).toHaveBeenCalledExactlyOnceWith("Study");
    await act(async () => finish({...ok, stdout:"done\n"}));
    expect(container.querySelector("input")).toBeNull();
    expect(container.textContent).toContain("done");
  });
  it("says the program is running only when the next question takes a while", async () => {
    vi.useFakeTimers();
    try {
      runner.execute.mockImplementationOnce(({onReady, onInput}) => {
        onReady();
        onInput({stdout:"? ",stderr:"",remaining:11999,reply:vi.fn()});
        return new Promise(() => {});
      });
      await click("Run Python");
      await click("Send");
      expect(container.textContent).toContain("Waiting for input");
      await act(async () => { vi.advanceTimersByTime(300); });
      expect(container.textContent).toContain("Running Python…");
      expect(container.textContent).not.toContain("Waiting for input");
      await act(async () => runner.execute.mock.calls[0][0].onInput({stdout:"? \n? ",stderr:"",remaining:11998,reply:vi.fn()}));
      expect(container.textContent).toContain("Waiting for input");
    } finally { vi.useRealTimers(); }
  });
  it("keeps blank answers distinct from EOF and discards prompts when code changes", async () => {
    const reply = vi.fn();
    const prompt = {stdout:"",stderr:"",remaining:11999,reply};
    runner.execute.mockImplementationOnce(({onInput}) => {
      onInput(prompt);
      return new Promise(() => {});
    });
    await click("Run Python");
    await click("Send");
    expect(reply).toHaveBeenLastCalledWith("");
    const {onInput} = runner.execute.mock.calls[0][0];
    await act(async () => onInput(prompt));
    await click("Send EOF");
    expect(reply).toHaveBeenLastCalledWith(null);
    await act(async () => onInput(prompt));
    await enter(0, "print(1)");
    await act(async () => onInput(prompt));
    expect(container.querySelector("input")).toBeNull();
    expect(notify).toHaveBeenLastCalledWith(null);
  });
  it("runs from anywhere in the editor area and restarts a program that is waiting", async () => {
    runner.execute.mockImplementation(({ onReady }) => { onReady(); return new Promise(() => {}); });
    const press = () => act(async () => { [...container.querySelectorAll("button")].find(b => b.textContent === "Interactive")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true })); });
    await press(); await press();
    expect(runner.execute).toHaveBeenCalledTimes(2);
  });
  it("invalidates a successful run after input changes", async () => {
    runner.execute.mockResolvedValueOnce(ok);
    await click("Run Python");
    await click("Test input");
    await enter(1,"Hello\nWorld");
    expect(notify).toHaveBeenLastCalledWith(null);
    expect(container.textContent).not.toContain("Finished with no Python errors.");
    runner.execute.mockResolvedValueOnce(ok);
    await click("Run Python");
    expect(runner.execute).toHaveBeenLastCalledWith(expect.objectContaining({ stdin:"Hello\nWorld", onInput:undefined }));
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
