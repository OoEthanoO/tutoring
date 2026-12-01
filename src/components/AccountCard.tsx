"use client";

import { useEffect, useState } from "react";
import { getAuthContext, onAuthChange } from "@/lib/authClient";
import { resolveUserRole } from "@/lib/roles";
import { useI18n } from "@/lib/i18n/I18nProvider";

type AccountInfo = {
  email: string;
  fullName: string;
  role: string;
  isImpersonating: boolean;
  discordUserId: string | null;
  discordUsername: string | null;
  /** Discord retired for students: "Discord not connected" is not shown. */
  discordRetired: boolean;
  isJunior: boolean;
  customRole: string | null;
};

export default function AccountCard({ onClick }: { onClick?: () => void }) {
  const [account, setAccount] = useState<AccountInfo | null>(null);
  const [isHovered, setIsHovered] = useState(false);
  const { t } = useI18n();

  useEffect(() => {
    const loadAccount = async () => {
      const auth = await getAuthContext();
      const user = auth.user;
      if (!user?.email) {
        setAccount(null);
        return;
      }

      const fullName = String(user.full_name ?? "").trim();
      const customRoleLevels = Array.isArray(user.custom_roles)
        ? user.custom_roles.map((r) => r.role_level).filter(Boolean)
        : [user.custom_roles?.role_level].filter(
            (level): level is string => Boolean(level)
          );

      const role = resolveUserRole(user.email, user.role ?? null, customRoleLevels);

      const discordUserId = user.discord_user_id ?? null;
      const discordUsername = user.discord_username ?? null;

      setAccount({
        email: user.email,
        fullName,
        role,
        isImpersonating: auth.isImpersonating,
        discordUserId,
        discordUsername,
        discordRetired: auth.discordRetired === true,
        isJunior: user.is_junior,
        customRole: user.custom_role ?? null,
      });
    };

    loadAccount();

    return onAuthChange(loadAccount);
  }, []);

  if (!account) {
    return (
      <div className="text-sm text-[var(--muted)]">{t("Not signed in.")}</div>
    );
  }

  let roleBadgeText = account.role.toUpperCase();
  if (account.role === "executive" || account.role === "Executive") {
    roleBadgeText = account.isJunior ? "JUNIOR EXEC" : "EXEC";
  }

  return (
    <div
      onClick={onClick}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      className={`group flex items-center gap-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2 shadow-sm transition-all h-14 min-w-[200px] ${onClick ? "cursor-pointer hover:shadow-md hover:border-[var(--foreground)]" : ""
        }`}
    >
      <div className="flex flex-col flex-1 pr-4 border-r border-[var(--border)] h-full justify-center min-w-0">
        <p className="shrink-0 text-sm font-semibold leading-tight text-[var(--foreground)] truncate">{account.fullName || t("Unnamed user")}</p>
        <div className="grid shrink-0 mt-0.5 text-xs leading-tight font-medium">
          <span style={{ gridArea: '1 / 1', opacity: isHovered ? 0 : 1, transition: 'opacity 0.2s' }} className="truncate text-[var(--muted)]">
            {account.email}
          </span>
          <span style={{ gridArea: '1 / 1', opacity: isHovered ? 1 : 0, transition: 'opacity 0.2s', color: account.discordRetired && !account.discordUserId ? undefined : '#5865F2' }} className="truncate">
            {account.discordUserId
              ? account.discordUsername || t("Discord connected")
              : account.discordRetired
                ? account.email
                : t("Discord not connected")}
          </span>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <span className="inline-flex h-6 items-center px-1 text-xs font-medium uppercase text-[var(--muted)] border-0">
          {account.customRole || t(roleBadgeText)}
        </span>
        {account.isImpersonating ? (
          <span className="inline-flex h-6 items-center rounded-md bg-amber-500/10 px-2 text-xs font-medium uppercase text-amber-600">
            {t("Impersonating")}
          </span>
        ) : null}
      </div>
    </div>
  );
}
