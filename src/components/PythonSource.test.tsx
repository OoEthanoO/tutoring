// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { completionStatus, currentCompletions } from "@codemirror/autocomplete";
import { EditorView } from "@codemirror/view";
import { afterEach, expect, it, vi } from "vitest";
import PythonSource from "./PythonSource";

afterEach(() => vi.unstubAllGlobals());
// jsdom has no layout, which the editor measures once text is typed.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
it("does not report text the page put in as an edit", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host), onEdit = vi.fn();
  const draw = (value: string) => act(async () => root.render(<PythonSource value={value} filename="notes.txt" limit={100} disabled={false} onEdit={onEdit} run={() => {}} warn={() => {}}/>));
  await draw("one"); await draw("one\ntwo\n");
  const editor = EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
  expect(editor.state.doc.toString()).toBe("one\ntwo\n");
  expect(onEdit).not.toHaveBeenCalled();
  editor.dispatch({ changes: { from: 0, insert: "x" } });
  expect(onEdit).toHaveBeenCalledWith("xone\ntwo\n");
  await act(async () => root.unmount()); host.remove();
});
it("runs on both shortcuts and keeps the same editor when briefly disabled", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host), run = vi.fn();
  const draw = (disabled: boolean) => act(async () => root.render(<PythonSource value="print(1)" filename="main.py" limit={100} disabled={disabled} onEdit={() => {}} run={run} warn={() => {}}/>));
  await draw(false);
  const find = () => EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
  const editor = find();
  for (const [key, mods] of [["Enter", { ctrlKey: true }]] as const) {
    editor.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key, keyCode: 13, ...mods, bubbles: true, cancelable: true }));
  }
  expect(run).toHaveBeenCalledTimes(1);
  await draw(true);
  expect(find()).toBe(editor);
  expect(editor.state.readOnly).toBe(true);
  await draw(false);
  expect(editor.state.readOnly).toBe(false);
  await act(async () => root.unmount()); host.remove();
});
it("accepts a suggestion with Tab, not Enter, and indents when no list is open", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<PythonSource value={"import math\n"} filename="main.py" limit={500} disabled={false} onEdit={() => {}} run={() => {}} warn={() => {}}/>));
  const editor = EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
  const press = (key: string, keyCode: number) => editor.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key, keyCode, bubbles: true, cancelable: true }));
  const type = async (text: string) => {
    for (const insert of text) {
      const at = editor.state.selection.main.head;
      editor.dispatch({ changes: { from: at, insert }, selection: { anchor: at + 1 }, userEvent: "input.type" });
    }
    await vi.waitFor(() => expect(completionStatus(editor.state)).toBe("active"));
  };
  editor.dispatch({ selection: { anchor: editor.state.doc.length } });
  await type("math.");
  expect(currentCompletions(editor.state).map(c => c.label)).toEqual(expect.arrayContaining(["sqrt", "floor", "pi"]));
  await type("sq");
  press("Tab", 9);
  expect(editor.state.doc.toString()).toBe("import math\nmath.sqrt");
  press("Enter", 13);
  press("Tab", 9);
  expect(editor.state.doc.toString()).toBe("import math\nmath.sqrt\n    ");
  await type("math.fl");
  press("Enter", 13);
  expect(editor.state.doc.toString()).toBe("import math\nmath.sqrt\n    math.fl\n");
  await act(async () => root.unmount()); host.remove();
});
