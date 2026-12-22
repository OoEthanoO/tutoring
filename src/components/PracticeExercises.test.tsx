// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorView } from "@codemirror/view";
import PracticeExercises from "./PracticeExercises";
import type { PythonWorkbenchProps } from "./PythonWorkbench";

vi.mock("./PythonWorkbench", () => ({
  default: ({ code, onCodeChange, onValidationChange }: PythonWorkbenchProps) => <>
    <label>Test Python code<textarea value={code} onChange={event => {
      onValidationChange?.(null);
      onCodeChange(event.currentTarget.value);
    }} /></label>
    <button onClick={() => onValidationChange?.({
      code, mode: "run", result: { status: code === "print(" ? "python-error" : "ok", stdout:"", stderr:"", truncated:false },
    })}>Test run</button>
  </>,
}));

let container: HTMLDivElement, root: Root;
function button(name: string) {
  const found = [...container.querySelectorAll("button")].find(element => element.textContent === name);
  if (!found) throw new Error(`Button not found: ${name}`);
  return found;
}
const click = (name: string) => act(async () => button(name).click());
function textarea(name: string) {
  const label = [...container.querySelectorAll("label")].find(element => element.firstChild?.textContent?.trim() === name);
  const found = label?.control;
  if (!(found instanceof HTMLTextAreaElement)) throw new Error(`Textarea not found: ${name}`);
  return found;
}
async function set(name: string, value: string) {
  const field = textarea(name);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value")!.set!.call(field,value);
    field.dispatchEvent(new Event("input",{bubbles:true}));
  });
}
const student = () => container.querySelector('[aria-label="Practice student view"]')!;
const tutor = () => container.querySelector('[aria-label="Practice tutor view"]')!;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  vi.stubGlobal("fetch",vi.fn(async () => { throw new Error("Practice must not use classroom APIs"); }));
  vi.useFakeTimers();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<PracticeExercises />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("practice Python exercises", () => {
  it("uses only a pasted prompt, requires a clean run by default, and returns anchored feedback for resubmission", async () => {
    expect(button("Publish practice question").disabled).toBe(true);
    expect(container.querySelector("select")).toBeNull();
    await set("Paste one Python question","Use a loop\nthen print the total.");
    await click("Publish practice question");
    expect(student().textContent).toContain("Use a loop\nthen print the total.");
    const guidance = "Run your current draft without Python errors to submit.";
    expect(student().textContent).toContain(guidance);
    expect(student().textContent).not.toMatch(/override/i);
    expect(student().querySelector('input[type="checkbox"]')).toBeNull();
    await set("Test Python code","print(");
    await click("Test run");
    expect(button("Submit practice code").disabled).toBe(true);

    await click("Practice tutor view");
    const override = tutor().querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    await act(async () => override.click());
    await click("Practice student view");
    expect(student().textContent).not.toContain(guidance);
    expect(button("Submit practice code").disabled).toBe(false);
    await click("Submit practice code");
    expect(student().textContent).toContain("submitted for review");
    expect(button("Approve practice attempt").disabled).toBe(false);

    const answer = EditorView.findFromDOM(tutor().querySelector<HTMLElement>(".cm-editor")!)!;
    await act(async () => answer.dispatch({ selection: { anchor: 0, head: 5 } }));
    await set("Comment on line 1","Close the call before retrying.");
    await click("Add comment");
    expect(tutor().textContent).toContain("Close the call before retrying.");
    await set("Overall practice feedback","Check your parentheses.");
    await click("Return practice attempt");
    expect(student().querySelector("mark")?.textContent).toBe("print");
    expect(student().textContent).toContain("Close the call before retrying.");
    expect(student().textContent).toContain("Check your parentheses.");

    await click("Practice tutor view");
    await act(async () => override.click());
    await click("Practice student view");
    await set("Test Python code","print(42)");
    expect(button("Resubmit practice code").disabled).toBe(true);
    await click("Test run");
    await click("Resubmit practice code");
    await click("Approve practice attempt");
    expect(student().textContent).toContain("Practice attempt approved.");
    expect(student().textContent).toContain("Earlier practice attempts");
    expect(student().textContent).not.toContain("Test Python code");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("collects, comments on and returns a written answer without the Python editor", async () => {
    await click("Written answer");
    await set("Type a question for any subject","Why did the fox run?");
    await click("Publish practice question");
    expect(student().textContent).not.toContain("Test Python code");
    expect(student().textContent).not.toContain("Python errors");
    await set("Your answer","Because it was scared.");
    await click("Submit answer");
    const answer = EditorView.findFromDOM(tutor().querySelector<HTMLElement>(".cm-editor")!)!;
    expect(tutor().querySelector(".cm-lineNumbers")).toBeNull();
    await act(async () => answer.dispatch({ selection: { anchor: 15, head: 21 } }));
    await set("Comment on “scared”","Quote the text here.");
    await click("Return practice attempt");
    expect(student().querySelector("mark")?.textContent).toBe("scared");
    expect(student().textContent).toContain("Revise your answer and retry.");
    expect(button("Resubmit answer").disabled).toBe(false);
  });
  it("gives each role the whole panel and preserves the editor when switching roles", async () => {
    expect(student().hasAttribute("hidden")).toBe(true);
    await set("Paste one Python question","Print a number");
    await click("Publish practice question");
    expect(tutor().hasAttribute("hidden")).toBe(true);
    expect(student().hasAttribute("hidden")).toBe(false);
    await set("Test Python code","print(3)");
    const editor = textarea("Test Python code");
    await click("Practice tutor view");
    expect(student().hasAttribute("hidden")).toBe(true);
    await click("Practice student view");
    expect(textarea("Test Python code")).toBe(editor);
    expect(editor.value).toBe("print(3)");
    await click("Test run");
    await click("Submit practice code");
    expect(tutor().hasAttribute("hidden")).toBe(false);
    await click("Approve practice attempt");
    expect(student().hasAttribute("hidden")).toBe(false);
  });

  it("closes on expiry and can reopen the same pasted question", async () => {
    await set("Paste one Python question","Print the sum");
    await click("Publish practice question");
    await act(async () => { await vi.advanceTimersByTimeAsync(180000); });
    expect(student().textContent).toContain("Practice submissions are closed.");
    await click("Practice tutor view");
    await click("Reopen");
    expect(student().textContent).toContain("Print the sum");
    expect(student().textContent).toContain("Practice time left: 5:00");
    await click("+1 min");
    expect(student().textContent).toContain("Practice time left: 6:00");
    await click("−1 min");
    await click("−1 min");
    await click("Stop timer");
    expect(student().textContent).toContain("Practice submissions are closed.");
    await act(async () => { await vi.advanceTimersByTimeAsync(60000); });
    await click("Resume timer");
    expect(student().textContent).toContain("Practice time left: 4:00");
  });
});
