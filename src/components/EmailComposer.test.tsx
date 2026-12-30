// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import EmailComposer from "./EmailComposer";

let root: Root, container: HTMLDivElement;
const submit = vi.fn();
const refresh = vi.fn();
const directory = {
  accounts: ["Ana", "Bo", "Cam"].map(name => ({ id: name, name, email: `${name.toLowerCase()}@example.test` })),
  courses: [
    { id: "math", title: "Math", studentIds: ["Ana", "Bo"] },
    { id: "art", title: "Art", studentIds: ["Bo", "Cam"] },
  ],
};
const button = (text: string) => [...container.querySelectorAll("button")].find(b => b.textContent === text)!;
const click = async (text: string) => act(async () => button(text).click());
const fill = async (selector: string, value: string) => act(async () => {
  const field = container.querySelector(selector)!;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value);
  field.dispatchEvent(new Event(field.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
});

beforeEach(async () => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) =>
    init?.method === "POST" ? submit(JSON.parse(String(init.body))) : Response.json(directory)
  ));
  submit.mockResolvedValue(Response.json({ sentCount: 2, failedIds: [] }));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<EmailComposer onSent={refresh} />));
  await click("Compose email");
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const write = async () => {
  await fill("input[type=text]", "Schedule");
  await fill("textarea", "Tomorrow at 5");
};

it("combines individual and overlapping course selections, allows removal and requires review", async () => {
  await write();
  expect(button("Review email").disabled).toBe(true);
  await fill("input[type=search]", "ANA@");
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Add ana@example.test"]')!.click());
  expect(container.querySelectorAll("li")).toHaveLength(1);
  for (const course of ["math", "art"]) {
    await fill("select", course);
    await click("Add all students");
  }
  expect(container.querySelectorAll("li")).toHaveLength(3);
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Remove bo@example.test"]')!.click());
  await click("Review email");
  expect(container.textContent).toContain("Tomorrow at 5");
  expect(submit).not.toHaveBeenCalled();
  await click("Edit");
  await click("Review email");
  const sendButton = button("Send to 2 recipients");
  await act(async () => { sendButton.click(); sendButton.click(); });
  expect(submit).toHaveBeenCalledExactlyOnceWith({
    accountIds: ["Ana", "Cam"], subject: "Schedule", message: "Tomorrow at 5",
  });
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(container.textContent).toContain("accepted the message for 2 recipients");
  expect(button("Compose email")).toBeDefined();
});

it("keeps individual selections and warns instead of retrying an unconfirmed send", async () => {
  for (const name of ["Bo", "Cam"]) {
    await fill("input[type=search]", name);
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label^="Add "]')!.click());
  }
  await write();
  submit.mockRejectedValueOnce(new Error("lost connection"));
  await click("Review email");
  await click("Send to 2 recipients");
  expect(submit).toHaveBeenCalledExactlyOnceWith({
    accountIds: ["Bo", "Cam"], subject: "Schedule", message: "Tomorrow at 5",
  });
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Check email history");
  expect(container.querySelectorAll("li")).toHaveLength(2);
});

it("preserves the draft and retries just the failed accounts", async () => {
  await fill("select", "math");
  await click("Add all students");
  await write();
  submit.mockResolvedValueOnce(Response.json({ sentCount: 1, failedIds: ["Bo"] }));
  await click("Review email");
  await click("Send to 2 recipients");
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("failed for 1 recipient");
  await click("Review email");
  await click("Send to 1 recipient");
  expect(submit).toHaveBeenLastCalledWith({
    accountIds: ["Bo"], subject: "Schedule", message: "Tomorrow at 5",
  });
});

it("adds several grades at once, skipping other grades, accounts without one and duplicates", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ...directory, accounts: [
    { id: "Ana", name: "Ana", email: "ana@example.test", grade: 5 },
    { id: "Bo", name: "Bo", email: "bo@example.test", grade: 6 },
    { id: "Cam", name: "Cam", email: "cam@example.test", grade: 7 },
    { id: "Di", name: "Di", email: "di@example.test", grade: 8 },
    { id: "Tutor", name: "Tutor", email: "tutor@example.test" },
  ] }));
  await click("Refresh accounts and courses");
  expect(button("Add selected grades").disabled).toBe(true);
  await fill("select", "math");
  await click("Add all students");
  for (const grade of [8, 5, 6]) {
    await act(async () => container.querySelector<HTMLInputElement>(`input[type=checkbox][value="${grade}"]`)!.click());
  }
  await click("Add selected grades");
  expect(container.querySelector('[role="status"]')?.textContent).toBe("Added 1 recipient from grades 5, 6, 8.");
  await write();
  await click("Review email");
  await click("Send to 3 recipients");
  expect(submit).toHaveBeenCalledExactlyOnceWith({
    accountIds: ["Ana", "Bo", "Di"], subject: "Schedule", message: "Tomorrow at 5",
  });
});
