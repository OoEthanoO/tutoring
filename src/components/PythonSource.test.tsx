// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { EditorView } from "@codemirror/view";
import { afterEach, expect, it, vi } from "vitest";
import PythonSource from "./PythonSource";

afterEach(() => vi.unstubAllGlobals());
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
