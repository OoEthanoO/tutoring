// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import CameraButton from "./CameraButton";

let container: HTMLDivElement, root: Root;
const toggle = vi.fn();
const show = (props: { on?: boolean; disabled?: boolean } = {}) => act(async () => {
  root.render(<CameraButton on={props.on ?? false} disabled={props.disabled} className="" explanation="They will see you." onToggle={toggle} />);
});
const press = (name: string) => act(async () => {
  const target = [...container.querySelectorAll("button")].find((button) => button.textContent === name);
  expect(target, name).toBeDefined();
  target!.click();
});
const dialog = () => container.querySelector('[role="alertdialog"]');

beforeEach(() => {
  toggle.mockClear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("turns the camera on only after a second, separate press", async () => {
  await show();
  await press("Camera");
  await press("Camera"); // an accidental double press
  expect(toggle).not.toHaveBeenCalled();
  expect(document.activeElement?.textContent).toBe("Cancel");
  await press("Turn on camera");
  expect(toggle).toHaveBeenCalledTimes(1);
  expect(dialog()).toBeNull();
});

it("leaves the camera off after Cancel or Escape", async () => {
  await show();
  await press("Camera");
  await press("Cancel");
  expect(dialog()).toBeNull();
  await press("Camera");
  await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(dialog()).toBeNull();
  expect(toggle).not.toHaveBeenCalled();
});

it("closes on Escape after a click beside the question took the focus", async () => {
  await show();
  await press("Camera");
  const backdrop = dialog()!.parentElement!;
  const click = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
  await act(async () => { backdrop.dispatchEvent(click); });
  expect(click.defaultPrevented).toBe(true);
  (document.activeElement as HTMLElement).blur();
  await act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(dialog()).toBeNull();
  expect(toggle).not.toHaveBeenCalled();
});

it("turns the camera off at once, and drops the question for good if the connection goes", async () => {
  await show({ on: true });
  await press("Stop camera");
  expect(toggle).toHaveBeenCalledTimes(1);
  await show();
  await press("Camera");
  expect(dialog()).not.toBeNull();
  await show({ disabled: true });
  expect(dialog()).toBeNull();
  await show();
  expect(dialog()).toBeNull();
});
