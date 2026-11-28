"use client";

import { useEffect, useState } from "react";

export default function SiteSettingsMenu() {
  const [email, setEmail] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [retirement, setRetirement] = useState<{ allowed: boolean; retiredAt: string | null } | null>(null);
  const [retirementSaving, setRetirementSaving] = useState(false);
  const [retirementError, setRetirementError] = useState("");

  useEffect(() => {
    fetch("/api/settings/contact-email")
      .then((res) => res.json())
      .then((data) => {
        if (data.contact_email) setEmail(data.contact_email);
      })
      .catch((err) => console.error(err));
  }, []);

  // Management only: everyone else gets a refusal and the section stays hidden.
  useEffect(() => {
    fetch("/api/settings/discord-retirement")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && typeof data.allowed === "boolean") setRetirement({ allowed: data.allowed, retiredAt: data.retiredAt ?? null });
      })
      .catch(() => undefined);
  }, []);

  const changeRetirement = async (allowed: boolean) => {
    if (
      allowed &&
      !window.confirm(
        "Allow Discord to be retired for students?\n\nOnce no upcoming class uses Discord, every student is removed from the Discord server and can no longer connect a Discord account. Executives stay."
      )
    ) {
      return;
    }
    setRetirementSaving(true);
    setRetirementError("");
    try {
      const res = await fetch("/api/settings/discord-retirement", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ allowed }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save the setting.");
      setRetirement((current) => ({ allowed: data.allowed, retiredAt: data.allowed ? current?.retiredAt ?? null : null }));
    } catch (err: unknown) {
      setRetirementError(err instanceof Error ? err.message : String(err));
    } finally {
      setRetirementSaving(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setMessage(null);

    try {
      const res = await fetch("/api/settings/contact-email", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contact_email: email }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update contact email");

      setMessage({ type: "success", text: "Contact email updated successfully!" });
    } catch (err: unknown) {
      setMessage({
        type: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <section className="space-y-6 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
      <header className="space-y-1">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--muted)]">
          Configuration
        </p>
        <h2 className="text-lg font-semibold text-[var(--foreground)]">
          Site Settings
        </h2>
      </header>

      <form onSubmit={handleSave} className="space-y-4 max-w-md">
        <div className="space-y-2">
          <label htmlFor="contact_email" className="text-sm font-medium text-[var(--foreground)]">
            Public Contact Email
          </label>
          <input
            id="contact_email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="block w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-4 py-2.5 text-sm text-[var(--foreground)] focus:border-[var(--foreground)] focus:outline-none focus:ring-1 focus:ring-[var(--foreground)] transition-colors"
            placeholder="e.g. hello@yanlearn.com"
          />
          <p className="text-xs text-[var(--muted)]">
            This email is shown publicly on the Help and Sponsors pages.
          </p>
        </div>

        {message && (
          <div
            className={`rounded-lg p-3 text-sm font-medium ${
              message.type === "success"
                ? "bg-green-50 text-green-700 dark:bg-green-950/30 dark:text-green-400"
                : "bg-red-50 text-red-700 dark:bg-red-950/30 dark:text-red-400"
            }`}
          >
            {message.text}
          </div>
        )}

        <button
          type="submit"
          disabled={isSaving}
          className="inline-flex w-full items-center justify-center rounded-lg bg-[var(--foreground)] px-4 py-2.5 text-sm font-bold text-[var(--background)] transition-all hover:bg-[var(--foreground)]/90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isSaving ? "Saving..." : "Save Settings"}
        </button>
      </form>

      {retirement ? (
        <div className="max-w-md space-y-2 border-t border-[var(--border)] pt-6">
          <h3 className="text-sm font-semibold text-[var(--foreground)]">Discord for students</h3>
          <label className="flex items-start gap-3 text-sm text-[var(--foreground)]">
            <input
              type="checkbox"
              className="mt-1"
              checked={retirement.allowed}
              disabled={retirementSaving}
              onChange={(event) => void changeRetirement(event.target.checked)}
            />
            <span>Allow Discord to be retired for students</span>
          </label>
          <p className="text-xs text-[var(--muted)]">
            {retirement.allowed
              ? retirement.retiredAt
                ? "Discord is retired for students: they have been removed from the server and can no longer connect an account. Turning this off lets them connect again."
                : "On. As soon as no upcoming class uses Discord, every student is removed from the Discord server and Connect Discord disappears for them. Executives stay."
              : "Off. Students stay in the Discord server and can connect an account, however many courses meet on the website. Turn this on only when students have another way to reach their tutors."}
          </p>
          {retirementError ? <p className="text-xs font-medium text-red-600">{retirementError}</p> : null}
        </div>
      ) : null}
    </section>
  );
}
