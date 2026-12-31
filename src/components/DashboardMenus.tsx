"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { getCurrentUser, onAuthChange, type ClientUser } from "@/lib/authClient";
import { canManageCourses, isExecutive, isFounder, isHighRankingChiefExecutive, resolveUserRole, type UserRole } from "@/lib/roles";
import TutorApplicationFormModal from "./TutorApplicationFormModal";
import WithdrawHoursMenu from "@/components/WithdrawHoursMenu";
import AdminUserManager from "@/components/AdminUserManager";
import EmailHistoryMenu from "@/components/EmailHistoryMenu";
import CoursesMenu from "@/components/CoursesMenu";
import EnrolledCoursesMenu from "@/components/EnrolledCoursesMenu";
import CourseFeedbackMenu from "@/components/CourseFeedbackMenu";
import ScheduleReportsMenu from "@/components/ScheduleReportsMenu";
import AllCoursesTableMenu from "@/components/AllCoursesTableMenu";
import HomeMenu from "@/components/HomeMenu";
import OurTeamMenu from "@/components/OurTeamMenu";
import ManageEnrollmentsMenu from "@/components/ManageEnrollmentsMenu";
import ManageMyCoursesMenu from "@/components/ManageMyCoursesMenu";
import RolesManagerMenu from "@/components/RolesManagerMenu";
import MyClassesMenu from "@/components/MyClassesMenu";
import ChatMenu from "@/components/chat/ChatMenu";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { chatUnreadEvent } from "@/lib/courseChat";
import { useLiveRefresh } from "@/lib/useLiveRefresh";
import HelpMenu from "@/components/HelpMenu";
import { YanStudioMenu } from "@/components/YanStudioPage";
import TutorRecruitmentGuide from "@/components/TutorRecruitmentGuide";
import ReadmeMenu from "@/components/ReadmeMenu";
import SponsorsMenu from "@/components/SponsorsMenu";
import EventsMenu from "@/components/EventsMenu";
import FormsMenu from "@/components/FormsMenu";
import EventReminderBanner from "@/components/EventReminderBanner";
import CourseRequestsMenu from "@/components/CourseRequestsMenu";
import SiteSettingsMenu from "@/components/SiteSettingsMenu";
import NavDropdown from "@/components/NavDropdown";
import AnalyticsMenu from "@/components/AnalyticsMenu";
import ImpactMenu from "@/components/ImpactMenu";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

export type MenuKey =
  | "home"
  | "all_courses"
  | "all_courses_table"
  | "our_team"
  | "enrolled_courses"
  | "my_classes"
  | "chat"

  | "manage_course_requests"
  | "manage_courses"
  | "manage_enrollments"
  | "course_feedback"
  | "schedule_reports"
  | "founder_tools"
  | "tutor_recruitment"
  | "emails"
  | "withdrawals"
  | "help"
  | "yanstudio"
  | "readme"
  | "events"
  | "forms"
  | "trash"
  | "roles_manager"
  | "sponsors"
  | "site_settings"
  | "analytics"
  | "impact";

export type MenuItem = {
  key: MenuKey;
  label: string;
};

const ALL_MENU_KEYS: readonly MenuKey[] = [
  "home",
  "all_courses",
  "all_courses_table",
  "our_team",
  "enrolled_courses",
  "my_classes",
  "chat",
  "manage_course_requests",
  "manage_courses",
  "manage_enrollments",
  "course_feedback",
  "schedule_reports",
  "founder_tools",
  "tutor_recruitment",
  "emails",
  "withdrawals",
  "help",
  "yanstudio",
  "readme",
  "events",
  "forms",
  "trash",
  "roles_manager",
  "sponsors",
  "site_settings",
  "analytics",
  "impact",
];

const isMenuKey = (value: string | null): value is MenuKey =>
  Boolean(value) && (ALL_MENU_KEYS as readonly string[]).includes(value as string);

// Nav entries are either a direct tab or a labeled dropdown group of tabs.
type NavEntry =
  | { type: "item"; item: MenuItem }
  | { type: "group"; key: string; label: string; items: MenuItem[] };

// Shape returned by /api/events (fields this component reads).
type EventRecord = {
  id: string;
  deadline: string | null;
  event_dates: { event_responses: { user_id: string }[] }[];
};

// Shape returned by /api/forms (fields this component reads).
type FormRecord = {
  id: string;
};

export default function DashboardMenus() {
  const [role, setRole] = useState<UserRole | null>(null);
  const [isAuthResolved, setIsAuthResolved] = useState(false);
  const [hasForms, setHasForms] = useState(false);
  const [fetchedPendingRSVP, setFetchedPendingRSVP] = useState(false);
  const [fetchedTrashCount, setFetchedTrashCount] = useState(0);
  const [currentUser, setCurrentUser] = useState<ClientUser | null>(null);
  const [onboardingFetch, setOnboardingFetch] = useState<{
    forUserId: string;
    completed: boolean;
  } | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const { t } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const deepLinkedEventId = searchParams.get("event_id");
  const deepLinkedFormId = searchParams.get("form_id");

  // The URL is the source of truth for the active menu, so refreshing, sharing
  // links, and browser back/forward all work. Authorization is enforced further
  // down by the activeMenu fallback against the role-filtered menus list.
  const menuParam = searchParams.get("menu");
  const active: MenuKey = isMenuKey(menuParam) ? menuParam : "home";

  const navigateToMenu = useCallback(
    (key: MenuKey, opts?: { replace?: boolean; keepDeepLinkParams?: boolean }) => {
      const params = new URLSearchParams(searchParams.toString());
      if (key === "home") {
        params.delete("menu");
      } else {
        params.set("menu", key);
      }
      if (!opts?.keepDeepLinkParams) {
        params.delete("event_id");
        params.delete("form_id");
        params.delete("course_id");
      }
      // The open chat channel only means something on the Chat tab.
      if (key !== "chat") {
        params.delete("course");
      }
      const qs = params.toString();
      const url = qs ? `${pathname}?${qs}` : pathname;
      if (opts?.replace) {
        router.replace(url, { scroll: false });
      } else {
        router.push(url, { scroll: false });
      }
    },
    [searchParams, pathname, router]
  );

  useEffect(() => {
    const load = async () => {
      const user = await getCurrentUser();
      setCurrentUser(user);
      if (!user) {
        setRole(null);
        setIsAuthResolved(true);
        return;
      }

      const customRoleLevels = Array.isArray(user.custom_roles)
        ? user.custom_roles.map((r) => r.role_level).filter(Boolean)
        : [user.custom_roles?.role_level].filter(
            (level): level is string => Boolean(level)
          );
      if (user.custom_role) {
        customRoleLevels.push(user.custom_role);
      }

      const resolvedRole = resolveUserRole(
        user.email,
        user.role ?? null,
        customRoleLevels
      );
      setRole(resolvedRole);
      setIsAuthResolved(true);
    };

    load();

    return onAuthChange(load);
  }, []);

  const isOnboardingExempt = isFounder(role);
  const needsOnboardingCheck =
    !!currentUser && !!role && isExecutive(role) && !isOnboardingExempt;
  // null = unknown (no user, or check still in flight for this user).
  const isOnboardingCompleted: boolean | null =
    !currentUser || !role
      ? null
      : !needsOnboardingCheck
        ? true
        : onboardingFetch && onboardingFetch.forUserId === currentUser.id
          ? onboardingFetch.completed
          : null;

  useEffect(() => {
    if (!needsOnboardingCheck || !currentUser) {
      return;
    }

    const userId = currentUser.id as string;
    const checkOnboarding = async () => {
      try {
        const res = await fetch("/api/tutor-application/status", { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          setOnboardingFetch({ forUserId: userId, completed: data.completed });
        } else {
          setOnboardingFetch({ forUserId: userId, completed: false });
        }
      } catch (err) {
        console.error("Failed to check tutor application status:", err);
        setOnboardingFetch({ forUserId: userId, completed: false });
      }
    };
    void checkOnboarding();
  }, [needsOnboardingCheck, currentUser]);

  useEffect(() => {
    if (!isAuthResolved) return;

    const handleDeepLink = async () => {
      if (!deepLinkedEventId && !deepLinkedFormId) return;

      if (!role) {
        router.push(`/login?redirect=${encodeURIComponent(window.location.href)}`);
        return;
      }

      if (role === "student") {
        alert(t("Events and forms are only accessible to executives and tutors."));
        router.replace("/");
        return;
      }

      if (deepLinkedEventId) {
        try {
          const response = await fetch("/api/events");
          if (response.ok) {
            const data = await response.json();
            const events: EventRecord[] = data.events || [];
            const event = events.find((e) => e.id === deepLinkedEventId);

            if (!event) {
              alert(t("Event not found or you don't have permission to view it."));
              router.replace("/");
              return;
            }

            navigateToMenu("events", { replace: true, keepDeepLinkParams: true });

            // Wait for the EventsMenu to render
            setTimeout(() => {
              const el = document.getElementById(`event-${deepLinkedEventId}`);
              if (el) {
                el.scrollIntoView({ behavior: "smooth" });
                // Highlight it briefly
                el.classList.add("ring-2", "ring-[var(--foreground)]");
                setTimeout(() => el.classList.remove("ring-2", "ring-[var(--foreground)]"), 2000);
              }
            }, 500);
          }
        } catch (err) {
          console.error("Deep link handling failed for event", err);
        }
      }

      if (deepLinkedFormId) {
        try {
          const response = await fetch("/api/forms");
          if (response.ok) {
            const data = await response.json();
            const forms: FormRecord[] = data.forms || [];
            const form = forms.find((f) => f.id === deepLinkedFormId);

            if (!form) {
              alert(t("Form not found or you don't have permission to view it."));
              router.replace("/");
              return;
            }

            navigateToMenu("forms", { replace: true, keepDeepLinkParams: true });

            // Wait for the FormsMenu to render
            setTimeout(() => {
              const el = document.getElementById(`form-${deepLinkedFormId}`);
              if (el) {
                el.scrollIntoView({ behavior: "smooth" });
                // Highlight it briefly
                el.classList.add("ring-2", "ring-[var(--foreground)]");
                setTimeout(() => el.classList.remove("ring-2", "ring-[var(--foreground)]"), 2000);
              }
            }, 500);
          }
        } catch (err) {
          console.error("Deep link handling failed for form", err);
        }
      }
    };

    handleDeepLink();
  }, [deepLinkedEventId, deepLinkedFormId, isAuthResolved, role, router, navigateToMenu, t]);

  // Only meaningful while an executive is signed in; derived so no reset is needed.
  const hasPendingRSVP = !!role && isExecutive(role) && fetchedPendingRSVP;

  useEffect(() => {
    if (!role || !isExecutive(role)) {
      return;
    }

    const checkEvents = async () => {
      try {
        const response = await fetch("/api/events");
        if (response.ok) {
          const data = await response.json();
          const events: EventRecord[] = data.events || [];

          // Detect pending RSVPs for executives (non-founders)
          if (isExecutive(role) && !isFounder(role)) {
             const user = await getCurrentUser();
             if (user) {
               const now = new Date();
               const pending = events.some((event) => {
                 const isPastDeadline = event.deadline && now > new Date(event.deadline);
                 if (isPastDeadline) return false;
                 return event.event_dates.some((date) =>
                   !date.event_responses.some((r) => r.user_id === user.id)
                 );
               });
               setFetchedPendingRSVP(pending);
             }
          } else {
            setFetchedPendingRSVP(false);
          }
        }
      } catch (err) {
        console.error("Failed to check events", err);
      }
    };

    const checkForms = async () => {
      try {
        const response = await fetch("/api/forms");
        if (response.ok) {
          const data = await response.json();
          const forms = data.forms || [];
          setHasForms(forms.length > 0);
        }
      } catch (err) {
        console.error("Failed to check forms", err);
      }
    };

    if (isExecutive(role)) {
      checkEvents();
      checkForms();
    }
  }, [role]);

  // Only meaningful for founders/course managers; derived so no reset is needed.
  const trashCount =
    role && canManageCourses(role) && !(isExecutive(role) && !isFounder(role))
      ? fetchedTrashCount
      : 0;

  useEffect(() => {
    if (!role || !canManageCourses(role) || (isExecutive(role) && !isFounder(role))) {
      return;
    }

    const checkTrash = async () => {
      try {
        const response = await fetch("/api/courses?trash=true");
        if (response.ok) {
          const data = await response.json();
          setFetchedTrashCount(data.courses?.length ?? 0);
        }
      } catch (err) {
        console.error("Failed to check trash", err);
      }
    };

    checkTrash();

    const handleRefresh = () => checkTrash();
    window.addEventListener("refresh-trash", handleRefresh);
    return () => {
      window.removeEventListener("refresh-trash", handleRefresh);
    };
  }, [role, active]);

  // A dot on the Chat tab while any course chat has unread messages. The Chat
  // page shows its own badges, so the dot is only kept current elsewhere.
  const [fetchedChatUnread, setFetchedChatUnread] = useState(false);
  const hasChatUnread = !!role && active !== "chat" && fetchedChatUnread;
  const checkChatUnread = useCallback(async () => {
    const response = await fetch("/api/chat", { cache: "no-store" });
    if (!response.ok) return;
    const data = (await response.json()) as { channels?: { unread: number }[] };
    setFetchedChatUnread((data.channels ?? []).some((channel) => channel.unread > 0));
  }, []);
  useEffect(() => {
    if (!role) {
      return;
    }
    const check = () => {
      checkChatUnread().catch(() => null);
    };
    check();
    window.addEventListener(chatUnreadEvent, check);
    return () => window.removeEventListener(chatUnreadEvent, check);
  }, [role, active, checkChatUnread]);
  useLiveRefresh(checkChatUnread, { enabled: !!role && active !== "chat", intervalMs: 60000 });

  // Grouped navigation: a handful of direct tabs plus labeled dropdown groups.
  // Every visibility condition is preserved verbatim from the previous flat list.
  const navEntries = useMemo<NavEntry[]>(() => {
    // Analytics sits here rather than under Admin: the dashboard is public, so
    // signed-out visitors get it too.
    const explore: MenuItem[] = [
      { key: "all_courses_table", label: t("Courses table") },
      { key: "our_team", label: t("Our team") },
      { key: "impact", label: t("Impact") },
      { key: "analytics", label: t("Analytics") },
      { key: "sponsors", label: t("For Sponsors") },
    ];

    const teaching: MenuItem[] = [];
    if (role && canManageCourses(role)) {
      // The trio's list holds every course and is where a course is edited, so
      // for them it is not "My courses". Tutors see only their own.
      teaching.push({ key: "manage_courses", label: isFounder(role) ? t("Manage courses") : t("My courses") });
      // Single unified requests page (founders will have approve/reject controls)
      teaching.push({ key: "manage_course_requests", label: t("Course requests") });
    }
    if (isExecutive(role)) {
      // The tutor handbook; it replaced the Discord #readme channel.
      teaching.push({ key: "readme", label: t("Readme") });
      teaching.push({ key: "events", label: t("Events") });
    }
    if (isFounder(role) || (isExecutive(role) && (hasForms || active === "forms"))) {
      teaching.push({ key: "forms", label: t("Forms") });
    }

    const admin: MenuItem[] = [];
    if (isFounder(role)) {
      admin.push({ key: "tutor_recruitment", label: t("Tutor recruitment") });
      admin.push({ key: "founder_tools", label: t("Manage accounts") });
      admin.push({ key: "manage_enrollments", label: t("Manage enrollments") });
      admin.push({ key: "course_feedback", label: t("Course feedback") });
      admin.push({ key: "schedule_reports", label: t("Schedule reports") });
    }
    if (role && isHighRankingChiefExecutive(role)) {
      admin.push({ key: "emails", label: t("Emails") });
      admin.push({ key: "withdrawals", label: t("Withdraw hours") });
      admin.push({ key: "site_settings", label: t("Site Settings") });
    }
    if (isFounder(role)) {
      admin.push({ key: "roles_manager", label: t("Roles") });
    }
    // Founders/high-level roles should always see trash if there is something in it
    if (trashCount > 0 && (!isExecutive(role) || isFounder(role))) {
      admin.push({ key: "trash", label: t("Trash") });
    }

    const entries: NavEntry[] = [
      { type: "item", item: { key: "home", label: t("Home") } },
      { type: "item", item: { key: "all_courses", label: t("Courses") } },
    ];
    if (role) {
      entries.push({ type: "item", item: { key: "my_classes", label: t("My classes") } });
      entries.push({ type: "item", item: { key: "chat", label: t("Chat") } });
      entries.push({ type: "item", item: { key: "enrolled_courses", label: t("My enrollments") } });
    }
    entries.push({ type: "group", key: "explore", label: t("Explore"), items: explore });
    if (teaching.length > 0) {
      entries.push({ type: "group", key: "teaching", label: t("Teaching"), items: teaching });
    }
    if (admin.length > 0) {
      entries.push({ type: "group", key: "admin", label: t("Admin"), items: admin });
    }
    entries.push({ type: "item", item: { key: "help", label: t("Help") } });
    // The founder's own paid business. The tab says that it is separate from YanLearn.
    entries.push({ type: "item", item: { key: "yanstudio", label: "YanStudio" } });
    return entries;
  }, [role, hasForms, trashCount, active, t]);

  const menus = useMemo<MenuItem[]>(
    () => navEntries.flatMap((entry) => (entry.type === "item" ? [entry.item] : entry.items)),
    [navEntries]
  );

  const activeMenu: MenuKey = menus.some((item) => item.key === active)
    ? active
    : "home";

  if (!isAuthResolved) {
    return null;
  }

  return (
    <div className="space-y-6">
      {isOnboardingCompleted === false && (
        <div className="animate-in fade-in slide-in-from-top duration-500">
          <div className="relative overflow-hidden rounded-xl border border-amber-500/20 bg-amber-500/10 px-4 py-3.5 text-amber-900 dark:text-amber-200 shadow-[0_0_15px_rgba(245,158,11,0.05)] backdrop-blur">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-500 dark:bg-amber-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-600 dark:bg-amber-500"></span>
                </span>
                <div className="space-y-0.5">
                  <p className="text-xs font-bold uppercase tracking-wider text-amber-800 dark:text-amber-400">
                    {t("Mandatory Action Required")}
                  </p>
                  <p className="text-xs text-amber-900/90 dark:text-amber-100/90">
                    {t("Your executive onboarding is incomplete. Please submit the Tutor Consent & Honor Agreement form.")}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsFormOpen(true)}
                className="self-start rounded-full bg-amber-500 hover:bg-amber-400 px-4 py-1.5 text-xs font-bold text-black transition-all sm:self-auto shadow-md"
              >
                {t("Complete Onboarding")}
              </button>
            </div>
          </div>
        </div>
      )}
      {hasPendingRSVP && activeMenu !== "events" && (
        <div className="animate-in fade-in slide-in-from-top duration-500">
          <EventReminderBanner onAction={() => navigateToMenu("events")} />
        </div>
      )}
      <div className="sticky top-0 z-20 -mx-6 border-b border-[var(--border)] bg-[var(--background)]/90 px-6 backdrop-blur">
        <nav className="scrollbar-hide flex overflow-x-auto">
          {navEntries.map((entry) => {
            // A group that ends up with a single item renders as a plain tab.
            const singleItem =
              entry.type === "item"
                ? entry.item
                : entry.items.length === 1
                  ? entry.items[0]
                  : null;
            if (singleItem) {
              return (
                <button
                  key={singleItem.key}
                  type="button"
                  onClick={() => {
                    navigateToMenu(singleItem.key);
                    if (singleItem.key === "home") {
                      document.getElementById("home")?.scrollIntoView({
                        behavior: "smooth",
                      });
                    }
                  }}
                  className={
                    activeMenu === singleItem.key
                      ? "whitespace-nowrap border-b-2 border-[var(--foreground)] px-4 py-3 text-sm font-semibold text-[var(--foreground)] transition-colors"
                      : "whitespace-nowrap border-b-2 border-transparent px-4 py-3 text-sm font-medium text-[var(--muted)] transition-colors hover:text-[var(--foreground)]"
                  }
                >
                  {singleItem.label}
                  {singleItem.key === "chat" && hasChatUnread ? (
                    <span
                      aria-label={t("Unread messages")}
                      className="ml-1.5 inline-block h-2 w-2 rounded-full bg-red-600 align-middle"
                    />
                  ) : null}
                </button>
              );
            }
            const group = entry as Extract<NavEntry, { type: "group" }>;
            return (
              <NavDropdown
                key={group.key}
                label={group.label}
                items={group.items}
                activeKey={activeMenu}
                onSelect={(key) => navigateToMenu(key)}
              />
            );
          })}
        </nav>
      </div>

      {activeMenu === "home" ? <HomeMenu onOpenTeamTab={() => navigateToMenu("our_team")} onOpenCourses={() => navigateToMenu("all_courses")} /> : null}
      {activeMenu === "all_courses" ? <CoursesMenu initialCourseId={searchParams.get("course_id")} /> : null}
      {activeMenu === "all_courses_table" ? <AllCoursesTableMenu /> : null}
      {activeMenu === "our_team" ? <OurTeamMenu /> : null}
      {activeMenu === "enrolled_courses" ? <EnrolledCoursesMenu /> : null}
      {activeMenu === "my_classes" ? <MyClassesMenu /> : null}
      {activeMenu === "chat" ? <ChatMenu /> : null}
      {activeMenu === "manage_course_requests" ? <CourseRequestsMenu /> : null}
      {activeMenu === "manage_courses" ? <ManageMyCoursesMenu /> : null}
      {activeMenu === "manage_enrollments" ? <ManageEnrollmentsMenu /> : null}
      {activeMenu === "course_feedback" ? <CourseFeedbackMenu /> : null}
      {activeMenu === "schedule_reports" ? <ScheduleReportsMenu /> : null}
      {activeMenu === "founder_tools" ? <AdminUserManager /> : null}
      {activeMenu === "tutor_recruitment" ? <TutorRecruitmentGuide /> : null}
      {activeMenu === "emails" && isHighRankingChiefExecutive(role) ? <EmailHistoryMenu /> : null}
      {activeMenu === "withdrawals" ? <WithdrawHoursMenu /> : null}
      {activeMenu === "help" ? <HelpMenu /> : null}
      {activeMenu === "yanstudio" ? <YanStudioMenu /> : null}
      {activeMenu === "readme" ? <ReadmeMenu /> : null}
      {activeMenu === "events" ? <EventsMenu /> : null}
      {activeMenu === "forms" ? <FormsMenu /> : null}
      {activeMenu === "trash" ? <ManageMyCoursesMenu isTrashMode={true} /> : null}
      {activeMenu === "roles_manager" ? <RolesManagerMenu /> : null}
      {activeMenu === "sponsors" ? <SponsorsMenu /> : null}
      {activeMenu === "site_settings" ? <SiteSettingsMenu /> : null}
      {activeMenu === "analytics" ? <AnalyticsMenu /> : null}
      {activeMenu === "impact" ? <ImpactMenu /> : null}

      <TutorApplicationFormModal
        isOpen={isFormOpen}
        onClose={() => setIsFormOpen(false)}
        onSubmitSuccess={() => {
          if (currentUser) {
            setOnboardingFetch({ forUserId: currentUser.id, completed: true });
          }
        }}
        initialEmail={currentUser?.email || ""}
        initialFullName={currentUser?.full_name || ""}
      />
    </div>
  );
}
