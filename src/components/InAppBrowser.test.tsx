// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AuthStatusActions from "./AuthStatusActions";
import InAppBrowserBanner from "./InAppBrowserBanner";
import { NotificationProvider } from "./Notification";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

const wechat =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.54(0x18003622) NetType/WIFI Language/zh_CN";
const safari =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

let root: Root, container: HTMLDivElement;
let assign: ReturnType<typeof vi.fn>, copied: string[];

const openAs = (userAgent: string) => vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(userAgent);
const button = (text: string) =>
  [...document.querySelectorAll("button")].find((item) => item.textContent?.trim() === text);
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

// A signed-in parent with no Discord account linked yet, enrolled in one course.
const member = {
  id: "u1", email: "parent@example.test", full_name: "Sam Rivera", legal_name: null, role: "student",
  custom_role: null, custom_roles: null, email_verified_at: "2026-01-01T00:00:00Z", discord_user_id: null,
  discord_username: null, discord_connected_at: null, is_junior: false, grade: null, school: null,
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  copied = [];
  assign = vi.fn();
  vi.stubGlobal("location", { ...window.location, assign, origin: "https://learn.example.test", pathname: "/", href: "https://learn.example.test/?menu=all_courses" });
  Object.defineProperty(window.navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text: string) => { copied.push(text); } },
  });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.startsWith("/api/auth/me")) return Response.json({ user: member, actor: member, isImpersonating: false, impersonatedUserId: null });
    if (url.startsWith("/api/enrolled")) return Response.json({ courses: [{ id: "c1" }] });
    return Response.json({});
  }));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the warning at the top of the page", () => {
  it("is shown inside WeChat, in Chinese and English, with how to leave", async () => {
    openAs(wechat);
    await act(async () => root.render(<InAppBrowserBanner />));
    const banner = container.querySelector('[role="alert"]');
    expect(banner?.textContent).toContain("微信");
    expect(banner?.textContent).toContain("在浏览器打开");
    expect(banner?.textContent).toContain("WeChat's built-in browser");
    expect(banner?.textContent).toContain("Open in Browser");
  });

  it("is not shown in a real browser", async () => {
    openAs(safari);
    await act(async () => root.render(<InAppBrowserBanner />));
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it("copies the page's address without its query, and can be closed", async () => {
    openAs(wechat);
    await act(async () => root.render(<InAppBrowserBanner />));
    await act(async () => button("复制链接 Copy link")!.click());
    expect(copied).toEqual(["https://learn.example.test/"]);
    expect(button("已复制 Copied")).toBeTruthy();
    await act(async () => button("关闭 Close")!.click());
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it("gives the address to type when the browser will not copy", async () => {
    openAs(wechat);
    Object.defineProperty(window.navigator, "clipboard", { configurable: true, value: undefined });
    document.execCommand = () => false;
    await act(async () => root.render(<InAppBrowserBanner />));
    await act(async () => button("复制链接 Copy link")!.click());
    expect(container.textContent).toContain("learn.ethanyanxu.com");
  });
});

describe("Connect Discord in the account menu", () => {
  const openMenuAndConnect = async () => {
    await act(async () => root.render(<NotificationProvider><AuthStatusActions /></NotificationProvider>));
    await settle();
    const card = [...container.querySelectorAll<HTMLElement>("button, [role=button], div")]
      .find((item) => item.textContent?.includes("Sam Rivera") && typeof item.onclick === "function");
    await act(async () => card!.click());
    await settle();
    await act(async () => button("Connect Discord")!.click());
    await settle();
  };

  it("explains how to leave WeChat instead of sending the parent to Discord", async () => {
    openAs(wechat);
    await openMenuAndConnect();
    const dialog = document.querySelector('[role="alertdialog"]');
    expect(dialog?.textContent).toContain("微信");
    expect(dialog?.textContent).toContain("Open in Browser");
    expect(assign).not.toHaveBeenCalled();
    await act(async () => [...dialog!.querySelectorAll("button")].find((item) => item.textContent?.includes("Copy link"))!.click());
    expect(copied).toEqual(["https://learn.example.test/"]);
    await act(async () => [...dialog!.querySelectorAll("button")].find((item) => item.textContent?.includes("Close"))!.click());
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it("goes to Discord as before in a real browser", async () => {
    openAs(safari);
    await openMenuAndConnect();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(assign).toHaveBeenCalledWith("/api/auth/discord/connect");
  });
});
