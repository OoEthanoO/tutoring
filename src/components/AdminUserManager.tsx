"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  broadcastAuthChange,
  getAuthContext,
  onAuthChange,
} from "@/lib/authClient";
import { isExecutive, isFounder, isTopLeadership, resolveUserRole, resolveAccountRole, canManageAccountAccess, canAssignRole, type UserRole } from "@/lib/roles";
import AdminBannedEmails from "@/components/AdminBannedEmails";
import AdminApprovedDiscordAccounts from "@/components/AdminApprovedDiscordAccounts";
import AdminRecorderStatus from "@/components/AdminRecorderStatus";
import AdminClassTrials from "@/components/AdminClassTrials";
import CourseAttendance from "@/components/CourseAttendance";
import CourseNeedsList, { type CourseNeed } from "@/components/CourseNeedsList";
import { summariseCourseNeedsSend } from "@/lib/courseNeeds";
import { MAX_PAYMENT_NOTE_LENGTH } from "@/lib/paidCourses";
import TutorApplicationFormModal from "@/components/TutorApplicationFormModal";
import { lateNoticesPerStrike } from "@/lib/lateNotices";

type AdminUser = {
  id: string;
  email: string | null;
  fullName: string;
  role: UserRole;
  donationLink?: string;
  tutorPromotedAt?: string | null;
  discordUserId?: string | null;
  discordUsername?: string | null;
  // true = joined the server, false = not joined, null/undefined = membership unknown
  discordJoined?: boolean | null;
  hasUpcomingClasses?: boolean;
  discordConnectedAt?: string | null;
  isJunior: boolean;
  // Owns or co-teaches at least one course: false means Pending in Discord.
  teachesCourse?: boolean;
  // Founder-set: keep the Executive role without teaching a course.
  pendingRoleExempt?: boolean;
  // Management-set: may teach paid courses.
  seniorTutor?: boolean;
  // How families pay this tutor for a paid course.
  paymentNote?: string;
  grade?: string;
  school?: string;
  strikeCount?: number;
  chatStrikeCount?: number;
  // Late notices of a cancelled class (src/lib/lateNotices.ts); the fifth becomes a strike.
  lateNoticeCount?: number;
  legalName?: string | null;
  customRole?: string | null;
  // true = receiving class reminder emails, false = opted out, null = unknown.
  classReminderEmails?: boolean | null;
  generation?: string | null;
};

type RemindersOffTutor = {
  id: string;
  fullName: string;
  email: string;
};

type StatusState = {
  type: "idle" | "error" | "success";
  message: string;
};

type UserCourseEntry = {
  id: string;
  title: string;
  tutor: string;
  classCount: number;
  startsAt: string | null;
  endsAt: string | null;
};

type UserCourses = {
  completed: UserCourseEntry[];
  ongoing: UserCourseEntry[];
  future: UserCourseEntry[];
};

type DiscordEmailRecipientMode = "blacklist" | "whitelist";

type DiscordSyncStatus = {
  ran_at: string;
  ok: boolean;
  skipped_reason: string | null;
  error_count: number;
  errors: string[];
  kicked_member_count: number;
};

type FeedbackEntry = {
  id: string;
  userId: string | null;
  userEmail: string | null;
  userName: string | null;
  message: string;
  status: string | null;
  createdAt: string;
};

type StudentApplication = {
  id: string;
  course_id: string;
  course?: { title: string };
  guardian_email: string;
  student_full_name: string;
  school_name: string;
  grade: string;
  parent_guardian_name: string;
  parent_guardian_phone: string;
  consent_name: string;
  created_at: string;
};

// Shape returned by /api/admin/tutor-applications (fields the UI reads).
type TutorApplication = {
  user_id: string;
  full_name: string;
  email: string;
  phone_number: string;
  current_grade: string;
  parents_phone_number: string;
  subject_grades: string | null;
  programming_proficiency: string | null;
  debate_experience: string | null;
  other_courses_experience: string | null;
  consent_signature: string;
  created_at: string;
};

export default function AdminUserManager() {
  const router = useRouter();
  const backdropClickedRef = useRef(false);
  const [actorRole, setActorRole] = useState<UserRole | null>(null);
  const [isFounderAccess, setIsFounderAccess] = useState(false);
  const [users, setUsers] = useState<AdminUser[]>([]);
  // Every tutor who has opted out, not just those on the current page.
  const [remindersOffTutors, setRemindersOffTutors] = useState<RemindersOffTutor[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<"all" | "student" | "executive">("all");
  const [discordFilter, setDiscordFilter] = useState<
    "all" | "not_connected" | "connected_not_joined" | "connected_joined"
  >("all");
  const [classesFilter, setClassesFilter] = useState<"all" | "upcoming" | "none">("all");
  const [availableCustomRoles, setAvailableCustomRoles] = useState<{name: string; role_level: string}[]>([]);
  const [verifiedFilter, setVerifiedFilter] = useState<"all" | "verified" | "unverified">(
    "all"
  );
  const [status, setStatus] = useState<StatusState>({
    type: "idle",
    message: "",
  });
  const [isLoading, setIsLoading] = useState(false);
  const [maintenanceEnabled, setMaintenanceEnabled] = useState(false);
  const [isSavingMaintenance, setIsSavingMaintenance] = useState(false);
  const [isSendingDiscordReminder, setIsSendingDiscordReminder] =
    useState(false);
  const [isSendingDiscordTransition, setIsSendingDiscordTransition] =
    useState(false);
  const [isSendingJoinReminder, setIsSendingJoinReminder] = useState(false);
  const [activeTab, setActiveTab] = useState<
    "accounts" | "tools" | "feedback" | "discord" | "trials" | "recorders" | "banned"
  >("accounts");
  // Rendering every account card at once makes the tab sluggish with hundreds
  // of users, so the list renders in pages with a "Show all" escape hatch.
  const userListPageSize = 60;
  const [visibleUserCount, setVisibleUserCount] = useState(userListPageSize);
  const [discordSyncStatus, setDiscordSyncStatus] = useState<DiscordSyncStatus | null>(null);
  const [isLoadingDiscordSyncStatus, setIsLoadingDiscordSyncStatus] = useState(false);
  const [expandedUserId, setExpandedUserId] = useState<string | null>(null);
  const [userCoursesById, setUserCoursesById] = useState<Record<string, UserCourses>>({});
  const [coursesLoadingId, setCoursesLoadingId] = useState<string | null>(null);
  const [coursesErrorById, setCoursesErrorById] = useState<Record<string, string>>({});
  const [attendanceCourseId, setAttendanceCourseId] = useState<string | null>(null);
  const [isFixingClasses, setIsFixingClasses] = useState(false);
  const [isSyncingNames, setIsSyncingNames] = useState(false);
  const [courseNeeds, setCourseNeeds] = useState("");
  const [isSendingCourseNeeds, setIsSendingCourseNeeds] = useState(false);
  const [courseNeedsList, setCourseNeedsList] = useState<CourseNeed[]>([]);
  const [isLoadingCourseNeeds, setIsLoadingCourseNeeds] = useState(true);
  const [courseNeedsError, setCourseNeedsError] = useState("");
  const [courseNeedsChannel, setCourseNeedsChannel] = useState("executives");
  const [removingCourseNeedId, setRemovingCourseNeedId] = useState<string | null>(null);
  const [isAnnouncingCourseNeeds, setIsAnnouncingCourseNeeds] = useState(false);
  const [discordReminderRecipientMode, setDiscordReminderRecipientMode] =
    useState<DiscordEmailRecipientMode>("blacklist");
  const [discordReminderEmailList, setDiscordReminderEmailList] = useState("");
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [impersonatedUserId, setImpersonatedUserId] = useState<string | null>(
    null
  );
  const [donationLinks, setDonationLinks] = useState<Record<string, string>>({});
  const [paymentNotes, setPaymentNotes] = useState<Record<string, string>>({});
  const [promotedDates, setPromotedDates] = useState<Record<string, string>>(
    {}
  );
  const [grades, setGrades] = useState<Record<string, string>>({});
  const [schools, setSchools] = useState<Record<string, string>>({});
  const [allSchools, setAllSchools] = useState<string[]>([]);

  const [feedback, setFeedback] = useState<FeedbackEntry[]>([]);
  const [isLoadingFeedback, setIsLoadingFeedback] = useState(false);
  const [feedbackError, setFeedbackError] = useState("");
  const [pendingFeedbackId, setPendingFeedbackId] = useState<string | null>(
    null
  );
  const [selectedApplications, setSelectedApplications] = useState<StudentApplication[]>([]);
  const [isLoadingApplication, setIsLoadingApplication] = useState(false);
  const [applicationError, setApplicationError] = useState("");

  const [tutorApplications, setTutorApplications] = useState<TutorApplication[]>([]);
  const [selectedTutorApp, setSelectedTutorApp] = useState<TutorApplication | null>(null);
  const [onboardingFilter, setOnboardingFilter] = useState<"all" | "pending" | "completed" | "exempt">("all");

  useEffect(() => {
    setVisibleUserCount(userListPageSize);
  }, [searchQuery, roleFilter, verifiedFilter, onboardingFilter, discordFilter, classesFilter]);

  useEffect(() => {
    if (!isFounderAccess) {
      return;
    }

    const fetchDiscordSyncStatus = async () => {
      setIsLoadingDiscordSyncStatus(true);
      try {
        const response = await fetch("/api/admin/discord-sync-status");
        if (response.ok) {
          const data = (await response.json()) as {
            syncStatus?: DiscordSyncStatus | null;
          };
          setDiscordSyncStatus(data.syncStatus ?? null);
        }
      } catch {
        // Leave the status unknown on network errors.
      } finally {
        setIsLoadingDiscordSyncStatus(false);
      }
    };

    fetchDiscordSyncStatus();
  }, [isFounderAccess]);

  const [isPreviewFormOpen, setIsPreviewFormOpen] = useState(false);

  const toLocalDateTimeInput = (value: string) => {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      return "";
    }
    const pad = (num: number) => String(num).padStart(2, "0");
    return [
      `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}`,
      `${pad(parsed.getHours())}:${pad(parsed.getMinutes())}`,
    ].join("T");
  };

  const formatPromotedDate = (value?: string | null) => {
    if (!value) {
      return "Unknown";
    }
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      return "Unknown";
    }
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(parsed);
  };

  const formatFeedbackDate = (value: string) => {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      return "Unknown time";
    }
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(parsed);
  };

  useEffect(() => {
    const load = async () => {
      const auth = await getAuthContext();
      const user = auth.user;
      const role = resolveUserRole(user?.email ?? null, user?.role ?? null);
      setIsFounderAccess(isFounder(role));
      setActorRole(auth.actor ? resolveAccountRole(auth.actor) : null);
      if (isFounder(role)) {
        setImpersonatedUserId(auth.impersonatedUserId);
        const rolesRes = await fetch("/api/admin/roles");
        if (rolesRes.ok) {
          setAvailableCustomRoles((await rolesRes.json()).roles || []);
        }
      } else {
        setUsers([]);
      }
    };

    load();

    return onAuthChange(load);
  }, []);

  useEffect(() => {
    if (!isFounderAccess) {
      return;
    }

    const fetchUsers = async () => {
      const base = "/api/admin/users";
      let url = base;
      if (verifiedFilter === "unverified") {
        url = `${base}?unverified=true`;
      } else if (verifiedFilter === "all") {
        url = `${base}?all=true`;
      }

      const response = await fetch(url);
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as
          | { error?: string }
          | null;
        setStatus({
          type: "error",
          message:
            payload?.error ??
            "Unable to load users. Please try again.",
        });
        return;
      }

      const data = (await response.json()) as {
        users: AdminUser[];
        remindersOffTutors?: RemindersOffTutor[];
      };
      setUsers(data.users);
      setRemindersOffTutors(data.remindersOffTutors ?? []);
      setDonationLinks(
        Object.fromEntries(
          (data.users ?? []).map((user) => [
            user.id,
            user.donationLink ?? "",
          ])
        )
      );
      setPaymentNotes(
        Object.fromEntries(
          (data.users ?? []).map((user) => [user.id, user.paymentNote ?? ""])
        )
      );
      setPromotedDates(
        Object.fromEntries(
          (data.users ?? []).map((user) => [
            user.id,
            user.tutorPromotedAt
              ? toLocalDateTimeInput(user.tutorPromotedAt)
              : "",
          ])
        )
      );
      setGrades(
        Object.fromEntries(
          (data.users ?? []).map((user) => [user.id, user.grade ?? ""])
        )
      );
      setSchools(
        Object.fromEntries(
          (data.users ?? []).map((user) => [user.id, user.school ?? ""])
        )
      );
    };

    const fetchTutorApps = async () => {
      try {
        const res = await fetch("/api/admin/tutor-applications");
        if (res.ok) {
          const data = await res.json();
          setTutorApplications(data.applications || []);
        }
      } catch (err) {
        console.error("Failed to load tutor applications:", err);
      }
    };

    const loadData = async () => {
      setIsLoading(true);
      setStatus({ type: "idle", message: "" });
      try {
        await Promise.all([fetchUsers(), fetchTutorApps()]);
      } catch (e) {
        console.error(e);
      } finally {
        setIsLoading(false);
      }
    };

    loadData();
  }, [isFounderAccess, verifiedFilter]);

  useEffect(() => {
    if (!isFounderAccess) {
      return;
    }

    const fetchSchools = async () => {
      const response = await fetch("/api/admin/users?schools=true");
      if (!response.ok) {
        return;
      }
      const data = (await response.json()) as { schools?: string[] };
      setAllSchools(data.schools ?? []);
    };

    fetchSchools();
  }, [isFounderAccess]);

  useEffect(() => {
    if (!isFounderAccess) {
      return;
    }

    const loadCourseNeeds = async () => {
      setIsLoadingCourseNeeds(true);
      setCourseNeedsError("");
      const response = await fetch("/api/course-needs").catch(() => null);
      if (!response || !response.ok) {
        // An empty list and a list that failed to load look identical
        // otherwise, and this one is the list of work nobody is doing.
        setCourseNeedsError("Could not load the course needs.");
        setIsLoadingCourseNeeds(false);
        return;
      }
      const data = (await response.json()) as { needs?: CourseNeed[]; channel?: string };
      setCourseNeedsList(data.needs ?? []);
      if (data.channel) {
        setCourseNeedsChannel(data.channel);
      }
      setIsLoadingCourseNeeds(false);
    };

    loadCourseNeeds();
  }, [isFounderAccess]);

  useEffect(() => {
    if (!isFounderAccess) {
      return;
    }

    const loadMaintenance = async () => {
      const response = await fetch("/api/admin/maintenance");
      if (!response.ok) {
        return;
      }
      const data = (await response.json()) as { enabled?: boolean };
      setMaintenanceEnabled(data.enabled === true);
    };

    loadMaintenance();
  }, [isFounderAccess]);

  useEffect(() => {
    if (!isFounderAccess) {
      return;
    }

    const fetchFeedback = async () => {
      setIsLoadingFeedback(true);
      setFeedbackError("");
      const response = await fetch("/api/admin/feedback");
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as
          | { error?: string }
          | null;
        setFeedbackError(payload?.error ?? "Unable to load feedback.");
        setIsLoadingFeedback(false);
        return;
      }

      const data = (await response.json()) as { feedback?: FeedbackEntry[] };
      setFeedback(data.feedback ?? []);
      setIsLoadingFeedback(false);
    };

    fetchFeedback();
  }, [isFounderAccess]);

  const applicationsByUserId = useMemo(() => {
    const map = new Map<string, TutorApplication>();
    tutorApplications.forEach((app) => map.set(app.user_id, app));
    return map;
  }, [tutorApplications]);

  const onboardingStats = useMemo(() => {
    let required = 0;
    let completed = 0;
    let pending = 0;
    let exempt = 0;

    users.forEach((user) => {
      if (!isExecutive(user.role)) {
        return;
      }

      const email = user.email || "";
      const baseRole = user.role || null;
      const customRoleLevels = user.customRole ? [user.customRole] : [];
      const resolved = resolveUserRole(email, baseRole, customRoleLevels);

      const isExemptRole = isFounder(resolved);

      if (isExemptRole) {
        exempt++;
      } else {
        required++;
        if (applicationsByUserId.has(user.id)) {
          completed++;
        } else {
          pending++;
        }
      }
    });

    return { required, completed, pending, exempt };
  }, [users, applicationsByUserId]);

  const filteredUsers = useMemo(() => {
    const normalizedSearch = searchQuery.trim().toLowerCase();

    return users
      .filter((user) => {
        if (roleFilter === "all") {
          return true;
        }
        return roleFilter === "executive" ? isExecutive(user.role) : user.role === roleFilter;
      })
      .filter((user) => {
        if (onboardingFilter === "all") {
          return true;
        }

        const isUserExec = isExecutive(user.role);
        const email = user.email || "";
        const baseRole = user.role || null;
        const customRoleLevels = user.customRole ? [user.customRole] : [];
        const resolved = resolveUserRole(email, baseRole, customRoleLevels);
        const isExemptRole = isFounder(resolved);

        if (onboardingFilter === "completed") {
          return isUserExec && applicationsByUserId.has(user.id);
        }
        if (onboardingFilter === "pending") {
          return isUserExec && !isExemptRole && !applicationsByUserId.has(user.id);
        }
        if (onboardingFilter === "exempt") {
          return isUserExec && isExemptRole;
        }
        return true;
      })
      .filter((user) => {
        if (discordFilter === "all") {
          return true;
        }
        const isConnected = Boolean(user.discordUserId);
        if (discordFilter === "not_connected") {
          return !isConnected;
        }
        if (discordFilter === "connected_not_joined") {
          return isConnected && user.discordJoined === false;
        }
        if (discordFilter === "connected_joined") {
          return isConnected && user.discordJoined === true;
        }
        return true;
      })
      .filter((user) => {
        if (classesFilter === "all") {
          return true;
        }
        if (classesFilter === "upcoming") {
          return user.hasUpcomingClasses === true;
        }
        return !user.hasUpcomingClasses;
      })
      .filter((user) => {
        if (!normalizedSearch) {
          return true;
        }
        const fullName = (user.fullName ?? "").toLowerCase();
        const email = (user.email ?? "").toLowerCase();
        const discordUsername = (user.discordUsername ?? "").toLowerCase();
        return (
          fullName.includes(normalizedSearch) ||
          email.includes(normalizedSearch) ||
          discordUsername.includes(normalizedSearch)
        );
      });
  }, [users, searchQuery, roleFilter, discordFilter, classesFilter, onboardingFilter, applicationsByUserId]);

  const deleteFeedback = async (feedbackId: string) => {
    const confirmed = window.confirm("Delete this feedback entry?");
    if (!confirmed) {
      return;
    }

    setPendingFeedbackId(feedbackId);
    setFeedbackError("");

    const response = await fetch("/api/admin/feedback", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ feedbackId }),
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as
        | { error?: string }
        | null;
      setFeedbackError(payload?.error ?? "Unable to delete feedback.");
      setPendingFeedbackId(null);
      return;
    }

    setFeedback((current) => current.filter((entry) => entry.id !== feedbackId));
    setPendingFeedbackId(null);
  };

  const updateRole = async (userId: string, role: "executive" | "student") => {
    const target = users.find((user) => user.id === userId);
    const name = target?.fullName || target?.email || "this user";
    const action =
      isExecutive(role)
        ? `Promote ${name} to executive?`
        : `Demote ${name} to student?`;
    if (!window.confirm(action)) {
      return;
    }

    setPendingId(userId);
    setStatus({ type: "idle", message: "" });

    const response = await fetch("/api/admin/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, role }),
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as
        | { error?: string }
        | null;
      setStatus({
        type: "error",
        message:
          payload?.error ??
          "Could not update role. Please try again.",
      });
      setPendingId(null);
      return;
    }

    const data = (await response.json()) as { user: AdminUser };

    setUsers((current) =>
      current.map((user) => (user.id === data.user.id ? data.user : user))
    );
    setPromotedDates((current) => ({
      ...current,
      [data.user.id]: data.user.tutorPromotedAt
        ? toLocalDateTimeInput(data.user.tutorPromotedAt)
        : current[data.user.id] ?? "",
    }));
    setStatus({
      type: "success",
      message: `Updated ${data.user.fullName || data.user.email || "user"}.`,
    });
    setPendingId(null);
  };

  const startImpersonation = async (user: AdminUser) => {
    const name = user.fullName || user.email || "this user";
    const confirmed = window.confirm(`Impersonate ${name}?`);
    if (!confirmed) {
      return;
    }

    setPendingId(user.id);
    setStatus({ type: "idle", message: "" });

    const response = await fetch("/api/auth/impersonation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: user.id }),
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as
        | { error?: string }
        | null;
      setStatus({
        type: "error",
        message: payload?.error ?? "Could not start impersonation.",
      });
      setPendingId(null);
      return;
    }

    setStatus({
      type: "success",
      message: `Now impersonating ${name}.`,
    });
    setPendingId(null);
    broadcastAuthChange();
  };

  const updatePromotedDate = async (userId: string) => {
    setPendingId(userId);
    setStatus({ type: "idle", message: "" });

    const dateValue = promotedDates[userId] ?? "";
    const isoDate = dateValue ? new Date(dateValue).toISOString() : null;

    const response = await fetch("/api/admin/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId,
        tutorPromotedAt: isoDate,
      }),
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as
        | { error?: string }
        | null;
      setStatus({
        type: "error",
        message:
          payload?.error ??
          "Could not update promotion date. Please try again.",
      });
      setPendingId(null);
      return;
    }

    const data = (await response.json()) as { user: AdminUser };
    setUsers((current) =>
      current.map((user) => (user.id === data.user.id ? data.user : user))
    );
    setPromotedDates((current) => ({
      ...current,
      [data.user.id]: data.user.tutorPromotedAt
        ? toLocalDateTimeInput(data.user.tutorPromotedAt)
        : "",
    }));
    setStatus({
      type: "success",
      message: `Updated promotion date for ${data.user.fullName || data.user.email || "user"}.`,
    });
    setPendingId(null);
  };

  const transferDiscord = async (userId: string) => {
    const sourceEmail = window.prompt("Enter the email of the user to transfer the Discord connection FROM:");
    if (!sourceEmail) return;

    setPendingId(userId);
    setStatus({ type: "idle", message: "" });

    const response = await fetch("/api/admin/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId,
        transferDiscordFromEmail: sourceEmail,
      }),
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as
        | { error?: string }
        | null;
      setStatus({
        type: "error",
        message: payload?.error ?? "Could not transfer Discord connection.",
      });
      setPendingId(null);
      return;
    }

    const data = (await response.json()) as { user: AdminUser };
    setUsers((current) =>
      current.map((user) => (user.id === data.user.id ? data.user : user))
    );
    setStatus({
      type: "success",
      message: `Transferred Discord connection to ${data.user.fullName || data.user.email || "user"}. Please reload to see changes for the source user.`,
    });
    setPendingId(null);
  };

  const updateDonationLink = async (userId: string) => {
    setPendingId(userId);
    setStatus({ type: "idle", message: "" });

    const response = await fetch("/api/admin/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId,
        donationLink: donationLinks[userId] ?? "",
      }),
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as
        | { error?: string }
        | null;
      setStatus({
        type: "error",
        message: payload?.error ?? "Could not update donation link.",
      });
      setPendingId(null);
      return;
    }

    const data = (await response.json()) as { user: AdminUser };
    setUsers((current) =>
      current.map((user) => (user.id === data.user.id ? data.user : user))
    );
    setStatus({
      type: "success",
      message: `Updated donation link for ${data.user.fullName || data.user.email || "user"}.`,
    });
    setPendingId(null);
  };

  const toggleJuniorStatus = async (userId: string, isJunior: boolean) => {
    setPendingId(userId);
    setStatus({ type: "idle", message: "" });

    const response = await fetch("/api/admin/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, isJunior }),
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as
        | { error?: string }
        | null;
      setStatus({
        type: "error",
        message: payload?.error ?? "Could not update junior status.",
      });
      setPendingId(null);
      return;
    }

    const data = (await response.json()) as { user: AdminUser };
    setUsers((current) =>
      current.map((user) => (user.id === data.user.id ? data.user : user))
    );
    setStatus({
      type: "success",
      message: `Updated junior status for ${data.user.fullName || data.user.email || "user"}.`,
    });
    setPendingId(null);
  };

  // An executive with no course of their own holds Pending in Discord. Some
  // people are on the team without ever teaching, so the trio can exempt them.
  const togglePendingExemption = async (userId: string, pendingRoleExempt: boolean) => {
    setPendingId(userId);
    setStatus({ type: "idle", message: "" });

    const response = await fetch("/api/admin/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, pendingRoleExempt }),
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as { error?: string } | null;
      setStatus({
        type: "error",
        message: payload?.error ?? "Could not update the Pending exception.",
      });
      setPendingId(null);
      return;
    }

    const data = (await response.json()) as { user: AdminUser };
    setUsers((current) => current.map((user) => (user.id === data.user.id ? data.user : user)));
    const who = data.user.fullName || data.user.email || "User";
    setStatus({
      type: "success",
      message: pendingRoleExempt
        ? `${who} keeps the Executive role without teaching a course. It applies on the next Discord sync.`
        : data.user.teachesCourse
          ? `${who} teaches a course, so they stay an Executive.`
          : `${who} holds Pending until they upload a course they teach. It applies on the next Discord sync.`,
    });
    setPendingId(null);
  };

  // Only senior tutors can teach paid courses (PAID_COURSES.md). The server
  // refuses to remove the tick while one of their paid courses is running.
  const toggleSeniorTutor = async (userId: string, seniorTutor: boolean) => {
    setPendingId(userId);
    setStatus({ type: "idle", message: "" });

    const response = await fetch("/api/admin/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, seniorTutor }),
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as { error?: string } | null;
      setStatus({
        type: "error",
        message: payload?.error ?? "Could not update the senior tutor setting.",
      });
      setPendingId(null);
      return;
    }

    const data = (await response.json()) as { user: AdminUser };
    // Only this field: the response leaves out what the list worked out itself.
    setUsers((current) =>
      current.map((user) =>
        user.id === data.user.id ? { ...user, seniorTutor: Boolean(data.user.seniorTutor) } : user
      )
    );
    const who = data.user.fullName || data.user.email || "User";
    setStatus({
      type: "success",
      message: data.user.seniorTutor
        ? `${who} is now a senior tutor and can request paid courses.`
        : `${who} is no longer a senior tutor.`,
    });
    setPendingId(null);
  };

  const updatePaymentNote = async (userId: string) => {
    setPendingId(userId);
    setStatus({ type: "idle", message: "" });

    const response = await fetch("/api/admin/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, paymentNote: paymentNotes[userId] ?? "" }),
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as { error?: string } | null;
      setStatus({
        type: "error",
        message: payload?.error ?? "Could not update the payment note.",
      });
      setPendingId(null);
      return;
    }

    const data = (await response.json()) as { user: AdminUser };
    const saved = data.user.paymentNote ?? "";
    setPaymentNotes((current) => ({ ...current, [userId]: saved }));
    setUsers((current) =>
      current.map((user) => (user.id === userId ? { ...user, paymentNote: saved } : user))
    );
    setStatus({
      type: "success",
      message: saved
        ? `Updated the payment note for ${data.user.fullName || data.user.email || "user"}.`
        : `Removed the payment note for ${data.user.fullName || data.user.email || "user"}.`,
    });
    setPendingId(null);
  };

  // Strikes are counted, not toggled: the class-reminder bot warns tutors that a
  // second strike means removal from the organization, so the panel has to be
  // able to record that second one. Raising the count notifies the tutor in the
  // executives channel (see the PATCH handler).
  const updateStrikeCount = async (userId: string, strikeCount: number) => {
    setPendingId(userId);
    setStatus({ type: "idle", message: "" });

    const response = await fetch("/api/admin/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, strikeCount: Math.max(0, strikeCount) }),
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as { error?: string } | null;
      setStatus({ type: "error", message: payload?.error ?? "Could not update strike." });
      setPendingId(null);
      return;
    }

    const data = (await response.json()) as { user: AdminUser };
    setUsers((current) => current.map((user) => (user.id === data.user.id ? data.user : user)));
    setStatus({
      type: "success",
      message: `${data.user.fullName || data.user.email || "User"} now has ${
        data.user.strikeCount ?? 0
      } strike${(data.user.strikeCount ?? 0) === 1 ? "" : "s"}.`,
    });
    setPendingId(null);
  };

  // A late notice: the tutor told management about a cancelled class less than 24
  // hours before it. The server turns the fifth into a strike and tells the tutor.
  const updateLateNotice = async (userId: string, change: "add" | "remove") => {
    setPendingId(userId);
    setStatus({ type: "idle", message: "" });

    const response = await fetch("/api/admin/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, lateNotice: change }),
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as { error?: string } | null;
      setStatus({ type: "error", message: payload?.error ?? "Could not update late notices." });
      setPendingId(null);
      return;
    }

    const data = (await response.json()) as { user: AdminUser };
    const before = users.find((user) => user.id === data.user.id);
    setUsers((current) => current.map((user) => (user.id === data.user.id ? data.user : user)));
    const name = data.user.fullName || data.user.email || "User";
    const struck = change === "add" && (data.user.strikeCount ?? 0) > (before?.strikeCount ?? 0);
    setStatus({
      type: "success",
      message: struck
        ? `${name} reached ${lateNoticesPerStrike} late notices and now has ${data.user.strikeCount} strike${data.user.strikeCount === 1 ? "" : "s"}.`
        : `${name} now has ${data.user.lateNoticeCount ?? 0} of ${lateNoticesPerStrike} late notices.`,
    });
    setPendingId(null);
  };

  const updateCustomRole = async (userId: string, customRole: string | null) => {
    setPendingId(userId);
    setStatus({ type: "idle", message: "" });

    const response = await fetch("/api/admin/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, customRole }),
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as { error?: string } | null;
      setStatus({ type: "error", message: payload?.error ?? "Could not update custom role." });
      setPendingId(null);
      return;
    }

    const data = (await response.json()) as { user: AdminUser };
    setUsers((current) => current.map((user) => (user.id === data.user.id ? data.user : user)));
    setStatus({ type: "success", message: `Updated custom role for ${data.user.fullName || data.user.email || "user"}.` });
    setPendingId(null);
  };

  const updateGradeSchool = async (userId: string) => {
    setPendingId(userId);
    setStatus({ type: "idle", message: "" });

    const response = await fetch("/api/admin/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId,
        grade: grades[userId] ?? "",
        school: schools[userId] ?? "",
      }),
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as
        | { error?: string }
        | null;
      setStatus({
        type: "error",
        message: payload?.error ?? "Could not update grade/school.",
      });
      setPendingId(null);
      return;
    }

    const data = (await response.json()) as { user: AdminUser };
    setUsers((current) =>
      current.map((user) => (user.id === data.user.id ? data.user : user))
    );
    setStatus({
      type: "success",
      message: `Updated grade/school for ${data.user.fullName || data.user.email || "user"}.`,
    });
    setPendingId(null);

    // Refresh school suggestions
    const schoolsResponse = await fetch("/api/admin/users?schools=true");
    if (schoolsResponse.ok) {
      const schoolsData = (await schoolsResponse.json()) as { schools?: string[] };
      setAllSchools(schoolsData.schools ?? []);
    }
  };

  const deleteAccount = async (user: AdminUser) => {
    const name = user.fullName || user.email || "this user";
    const firstConfirm = window.confirm(
      `Delete account for ${name}? This cannot be undone.`
    );
    if (!firstConfirm) {
      return;
    }

    const secondConfirm = window.confirm(
      `Please confirm again to permanently delete ${name}.`
    );
    if (!secondConfirm) {
      return;
    }

    const typedEmail = window.prompt(
      `Type the full email for ${name} to confirm deletion.`
    );
    if (!typedEmail || typedEmail.trim() !== (user.email ?? "").trim()) {
      setStatus({
        type: "error",
        message: "Deletion cancelled. Email did not match.",
      });
      return;
    }

    setPendingId(user.id);
    setStatus({ type: "idle", message: "" });

    const response = await fetch("/api/admin/users", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: user.id }),
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as
        | { error?: string }
        | null;
      setStatus({
        type: "error",
        message: payload?.error ?? "Could not delete account.",
      });
      setPendingId(null);
      return;
    }

    setUsers((current) => current.filter((entry) => entry.id !== user.id));
    setStatus({
      type: "success",
      message: `Deleted account for ${name}.`,
    });
    setPendingId(null);
  };

  const viewApplication = async (studentId: string) => {
    setIsLoadingApplication(true);
    setApplicationError("");
    setSelectedApplications([]);

    const response = await fetch(`/api/admin/student-applications/${studentId}`);
    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as
        | { error?: string }
        | null;
      setApplicationError(payload?.error ?? "Unable to load applications.");
      setIsLoadingApplication(false);
      return;
    }

    const data = (await response.json()) as { applications: StudentApplication[] };
    if (!data.applications || data.applications.length === 0) {
      setApplicationError("No applications found for this user.");
    } else {
      setSelectedApplications(data.applications);
    }
    setIsLoadingApplication(false);
  };

  const toggleMaintenanceMode = async () => {
    setIsSavingMaintenance(true);
    setStatus({ type: "idle", message: "" });

    const nextValue = !maintenanceEnabled;
    const response = await fetch("/api/admin/maintenance", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: nextValue }),
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as
        | { error?: string }
        | null;
      setStatus({
        type: "error",
        message: payload?.error ?? "Could not update maintenance mode.",
      });
      setIsSavingMaintenance(false);
      return;
    }

    setMaintenanceEnabled(nextValue);
    setStatus({
      type: "success",
      message: nextValue
        ? "Maintenance mode enabled."
        : "Maintenance mode disabled.",
    });
    setIsSavingMaintenance(false);
    router.refresh();
  };

  const parseDiscordReminderEmails = () =>
    Array.from(
      new Set(
        discordReminderEmailList
          .split(/[\s,;]+/)
          .map((value) => value.trim().toLowerCase())
          .filter(Boolean)
      )
    );

  const notifyDiscordUnlinkedUsers = async () => {
    const emails = parseDiscordReminderEmails();
    if (discordReminderRecipientMode === "whitelist" && emails.length === 0) {
      setStatus({
        type: "error",
        message: "Add at least one email before sending in whitelist mode.",
      });
      return;
    }

    let confirmationMessage =
      "Send an email to every account without a connected Discord account?";
    if (discordReminderRecipientMode === "whitelist") {
      confirmationMessage = `Send an email only to listed accounts without a connected Discord account? ${emails.length} email(s) are whitelisted.`;
    } else if (emails.length > 0) {
      confirmationMessage = `Send an email to every account without a connected Discord account? ${emails.length} email(s) in the skip list will be excluded.`;
    }

    const confirmed = window.confirm(confirmationMessage);
    if (!confirmed) {
      return;
    }

    setIsSendingDiscordReminder(true);
    setStatus({ type: "idle", message: "" });

    const response = await fetch("/api/admin/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "notify_discord_unlinked",
        recipientMode: discordReminderRecipientMode,
        emails,
      }),
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as
        | { error?: string }
        | null;
      setStatus({
        type: "error",
        message: payload?.error ?? "Could not send Discord reminder emails.",
      });
      setIsSendingDiscordReminder(false);
      return;
    }

    const data = (await response.json()) as {
      targetCount: number;
      sentCount: number;
      failedCount: number;
      skippedCount: number;
      recipientMode?: DiscordEmailRecipientMode;
    };
    const skippedLabel =
      data.recipientMode === "whitelist" ? "not whitelisted" : "skipped";
    const skipSummary =
      data.skippedCount > 0 ? ` (${data.skippedCount} ${skippedLabel})` : "";

    setStatus({
      type: data.failedCount > 0 ? "error" : "success",
      message:
        data.failedCount > 0
          ? `Sent ${data.sentCount} of ${data.targetCount} Discord reminder emails (${data.failedCount} failed)${skipSummary}.`
          : `Sent ${data.sentCount} Discord reminder emails${skipSummary}.`,
    });
    setIsSendingDiscordReminder(false);
  };

  const notifyDiscordTransition = async () => {
    const emails = parseDiscordReminderEmails();
    if (discordReminderRecipientMode === "whitelist" && emails.length === 0) {
      setStatus({
        type: "error",
        message: "Add at least one email before sending in whitelist mode.",
      });
      return;
    }

    let confirmationMessage =
      "Send the Discord transition email to EVERY verified student account?";
    if (discordReminderRecipientMode === "whitelist") {
      confirmationMessage = `Send the Discord transition email only to listed verified student accounts? ${emails.length} email(s) are whitelisted.`;
    } else if (emails.length > 0) {
      confirmationMessage = `Send the Discord transition email to EVERY verified student account? ${emails.length} email(s) in the skip list will be excluded.`;
    }

    const confirmed = window.confirm(confirmationMessage);
    if (!confirmed) {
      return;
    }

    setIsSendingDiscordTransition(true);
    setStatus({ type: "idle", message: "" });

    const response = await fetch("/api/admin/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "notify_discord_transition",
        recipientMode: discordReminderRecipientMode,
        emails,
      }),
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as
        | { error?: string }
        | null;
      setStatus({
        type: "error",
        message: payload?.error ?? "Could not send Discord transition emails.",
      });
      setIsSendingDiscordTransition(false);
      return;
    }

    const data = (await response.json()) as {
      targetCount: number;
      sentCount: number;
      failedCount: number;
      skippedCount: number;
      recipientMode?: DiscordEmailRecipientMode;
    };
    const skippedLabel =
      data.recipientMode === "whitelist" ? "not whitelisted" : "skipped";
    const skipSummary =
      data.skippedCount > 0 ? ` (${data.skippedCount} ${skippedLabel})` : "";

    setStatus({
      type: data.failedCount > 0 ? "error" : "success",
      message:
        data.failedCount > 0
          ? `Sent ${data.sentCount} of ${data.targetCount} Discord transition emails (${data.failedCount} failed)${skipSummary}.`
          : `Sent ${data.sentCount} Discord transition emails${skipSummary}.`,
    });
    setIsSendingDiscordTransition(false);
  };

  const notifyStudentsToJoinDiscord = async () => {
    const emails = parseDiscordReminderEmails();
    if (discordReminderRecipientMode === "whitelist" && emails.length === 0) {
      setStatus({
        type: "error",
        message: "Add at least one email before sending in whitelist mode.",
      });
      return;
    }

    let confirmationMessage =
      "Send one BCC email to all students with upcoming classes who haven't connected Discord or haven't joined the server?";
    if (discordReminderRecipientMode === "whitelist") {
      confirmationMessage = `Send the join reminder only to listed students with upcoming classes who haven't finished Discord setup? ${emails.length} email(s) are whitelisted.`;
    } else if (emails.length > 0) {
      confirmationMessage = `Send a BCC email to all students with upcoming classes who haven't finished Discord setup? ${emails.length} email(s) in the skip list will be excluded.`;
    }

    const confirmed = window.confirm(confirmationMessage);
    if (!confirmed) {
      return;
    }

    setIsSendingJoinReminder(true);
    setStatus({ type: "idle", message: "" });

    const response = await fetch("/api/admin/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "notify_unjoined_students_with_classes",
        recipientMode: discordReminderRecipientMode,
        emails,
      }),
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as
        | { error?: string }
        | null;
      setStatus({
        type: "error",
        message: payload?.error ?? "Could not send Discord join reminder emails.",
      });
      setIsSendingJoinReminder(false);
      return;
    }

    const data = (await response.json()) as {
      targetCount: number;
      sentCount: number;
      failedCount: number;
      skippedCount: number;
      recipientMode?: DiscordEmailRecipientMode;
      membershipKnown?: boolean;
    };
    const skippedLabel =
      data.recipientMode === "whitelist" ? "not whitelisted" : "skipped";
    const skipSummary =
      data.skippedCount > 0 ? ` (${data.skippedCount} ${skippedLabel})` : "";
    const membershipNote =
      data.membershipKnown === false
        ? " Note: Discord membership couldn't be verified, so only students with no connected Discord account were targeted."
        : "";

    if (data.targetCount === 0) {
      setStatus({
        type: "success",
        message: `No matching students to email${skipSummary}.${membershipNote}`,
      });
      setIsSendingJoinReminder(false);
      return;
    }

    setStatus({
      type: data.failedCount > 0 ? "error" : "success",
      message:
        data.failedCount > 0
          ? `BCC'd ${data.sentCount} of ${data.targetCount} students (${data.failedCount} failed)${skipSummary}.${membershipNote}`
          : `BCC'd ${data.sentCount} student${data.sentCount !== 1 ? "s" : ""} to connect & join Discord${skipSummary}.${membershipNote}`,
    });
    setIsSendingJoinReminder(false);
  };

  const toggleUserCourses = async (userId: string) => {
    if (expandedUserId === userId) {
      setExpandedUserId(null);
      return;
    }
    setExpandedUserId(userId);

    // Cache per user so re-opening doesn't refetch.
    if (userCoursesById[userId]) {
      return;
    }

    setCoursesLoadingId(userId);
    setCoursesErrorById((current) => ({ ...current, [userId]: "" }));

    try {
      const response = await fetch(`/api/admin/users/${userId}/courses`);
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as
          | { error?: string }
          | null;
        setCoursesErrorById((current) => ({
          ...current,
          [userId]: payload?.error ?? "Could not load courses.",
        }));
        setCoursesLoadingId(null);
        return;
      }
      const data = (await response.json()) as Partial<UserCourses>;
      setUserCoursesById((current) => ({
        ...current,
        [userId]: {
          completed: data.completed ?? [],
          ongoing: data.ongoing ?? [],
          future: data.future ?? [],
        },
      }));
    } catch {
      setCoursesErrorById((current) => ({
        ...current,
        [userId]: "Could not load courses.",
      }));
    }
    setCoursesLoadingId(null);
  };

  const formatCourseRange = (startsAt: string | null, endsAt: string | null) => {
    const fmt = (value: string | null) => {
      if (!value) {
        return null;
      }
      const parsed = new Date(value);
      if (Number.isNaN(parsed.getTime())) {
        return null;
      }
      return parsed.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      });
    };
    const start = fmt(startsAt);
    const end = fmt(endsAt);
    if (start && end) {
      return `${start} – ${end}`;
    }
    if (start) {
      return `From ${start}`;
    }
    if (end) {
      return `Until ${end}`;
    }
    return "No scheduled dates";
  };

  const renderCourseSection = (
    label: string,
    entries: UserCourseEntry[],
    labelClass: string
  ) => (
    <div className="space-y-2">
      <p className={`text-xs font-bold uppercase tracking-wider ${labelClass}`}>
        {label} ({entries.length})
      </p>
      {entries.length === 0 ? (
        <p className="text-xs text-[var(--muted)]">None</p>
      ) : (
        <div className="space-y-2">
          {entries.map((course) => (
            <div
              key={course.id}
              className="rounded-lg border border-[var(--border)] px-3 py-2"
            >
              <p className="text-xs font-semibold text-[var(--foreground)]">
                {course.title}
              </p>
              <p className="text-xs text-[var(--muted)]">Tutor: {course.tutor}</p>
              <p className="text-xs text-[var(--muted)]">
                {course.classCount} class{course.classCount !== 1 ? "es" : ""} ·{" "}
                {formatCourseRange(course.startsAt, course.endsAt)}
              </p>
              <button
                type="button"
                onClick={() =>
                  setAttendanceCourseId((current) => (current === course.id ? null : course.id))
                }
                className="mt-1 text-xs font-semibold text-[var(--foreground)] underline-offset-2 hover:underline"
              >
                {attendanceCourseId === course.id ? "Hide attendance" : "View attendance"}
              </button>
              {attendanceCourseId === course.id ? (
                <div className="mt-2">
                  <CourseAttendance courseId={course.id} />
                </div>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </div>
  );

  const fixClassNumbering = async () => {
    const confirmed = window.confirm(
      "Re-number all classes sequentially across all courses?"
    );
    if (!confirmed) {
      return;
    }

    setIsFixingClasses(true);
    setStatus({ type: "idle", message: "" });

    const response = await fetch("/api/admin/fix-classes", {
      method: "POST",
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as
        | { error?: string }
        | null;
      setStatus({
        type: "error",
        message: payload?.error ?? "Could not re-label classes.",
      });
      setIsFixingClasses(false);
      return;
    }

    const data = (await response.json()) as { count: number };
    setStatus({
      type: "success",
      message: `Successfully verified and fixed class numbering for ${data.count} courses.`,
    });
    setIsFixingClasses(false);
  };

  // Add courses nobody teaches yet to the running list. Adding is what makes
  // YanBot ask the tutors for them; courses already on the list are not
  // announced again.
  const sendCourseNeeds = async () => {
    const typed = courseNeeds.trim();
    if (!typed || isSendingCourseNeeds) {
      return;
    }

    setIsSendingCourseNeeds(true);
    setStatus({ type: "idle", message: "" });

    const response = await fetch("/api/course-needs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ needs: typed }),
    });

    const payload = (await response.json().catch(() => null)) as
      | {
          error?: string;
          added?: string[];
          alreadyListed?: string[];
          channel?: string;
          needs?: CourseNeed[];
        }
      | null;

    // The list comes back either way: a Discord failure still saved the
    // courses, and the panel should show that rather than look unchanged.
    if (payload?.needs) {
      setCourseNeedsList(payload.needs);
    }

    if (!response.ok) {
      setStatus({
        type: "error",
        message: payload?.error ?? "Could not send the course needs.",
      });
      setIsSendingCourseNeeds(false);
      return;
    }

    setStatus({
      type: "success",
      message: summariseCourseNeedsSend({
        added: payload?.added ?? [],
        alreadyListed: payload?.alreadyListed ?? [],
        channel: payload?.channel ?? courseNeedsChannel,
      }),
    });
    setCourseNeeds("");
    setIsSendingCourseNeeds(false);
  };

  // Someone took the course on (or it is no longer wanted): cross it off.
  const removeCourseNeed = async (need: CourseNeed) => {
    if (removingCourseNeedId) {
      return;
    }

    setRemovingCourseNeedId(need.id);
    setStatus({ type: "idle", message: "" });

    const response = await fetch("/api/course-needs", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: need.id }),
    });

    const payload = (await response.json().catch(() => null)) as
      | { error?: string; needs?: CourseNeed[] }
      | null;

    if (!response.ok) {
      setStatus({
        type: "error",
        message: payload?.error ?? "Could not remove that course need.",
      });
      setRemovingCourseNeedId(null);
      return;
    }

    setCourseNeedsList(payload?.needs ?? courseNeedsList.filter((entry) => entry.id !== need.id));
    setStatus({ type: "success", message: `Removed “${need.need}” from the course needs.` });
    setRemovingCourseNeedId(null);
  };

  // Retry for courses that reached the list but never reached Discord.
  const announcePendingCourseNeeds = async () => {
    if (isAnnouncingCourseNeeds) {
      return;
    }

    setIsAnnouncingCourseNeeds(true);
    setStatus({ type: "idle", message: "" });

    const response = await fetch("/api/course-needs", { method: "PATCH" });
    const payload = (await response.json().catch(() => null)) as
      | { error?: string; announced?: string[]; channel?: string; needs?: CourseNeed[] }
      | null;

    if (payload?.needs) {
      setCourseNeedsList(payload.needs);
    }

    if (!response.ok) {
      setStatus({
        type: "error",
        message: payload?.error ?? "Could not announce the course needs.",
      });
      setIsAnnouncingCourseNeeds(false);
      return;
    }

    const announced = payload?.announced ?? [];
    setStatus({
      type: "success",
      message:
        announced.length === 0
          ? "Every course on the list has already been announced."
          : summariseCourseNeedsSend({
              added: announced,
              alreadyListed: [],
              channel: payload?.channel ?? courseNeedsChannel,
            }),
    });
    setIsAnnouncingCourseNeeds(false);
  };

  const syncProfileNames = async () => {
    const confirmed = window.confirm(
      "Sync all profile names to denormalized fields in courses and enrollments?"
    );
    if (!confirmed) {
      return;
    }

    setIsSyncingNames(true);
    setStatus({ type: "idle", message: "" });

    const response = await fetch("/api/admin/sync-names", {
      method: "POST",
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as
        | { error?: string }
        | null;
      setStatus({
        type: "error",
        message: payload?.error ?? "Could not sync names.",
      });
      setIsSyncingNames(false);
      return;
    }

    const data = (await response.json()) as { 
      coursesUpdated: number; 
      enrollmentsUpdated: number; 
      requestsUpdated: number; 
    };
    
    setStatus({
      type: "success",
      message: `Successfully synced names. Updated ${data.coursesUpdated} courses, ${data.enrollmentsUpdated} enrollments, and ${data.requestsUpdated} requests.`,
    });
    setIsSyncingNames(false);
  };

  if (!isFounderAccess) {
    return null;
  }

  return (
    <>
    <section className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--muted)]">
            Manage accounts
          </p>
          <h2 className="text-lg font-semibold text-[var(--foreground)]">
            Manage student and executive accounts
          </h2>
        </div>
        <a
          href="/api/admin/student-applications/export"
          download="student_applications.xlsx"
          className="flex items-center gap-2 rounded-full border border-green-600 bg-green-50 px-4 py-2 text-xs font-bold text-green-700 transition hover:bg-green-600 hover:text-white active:scale-95 dark:bg-green-950/30 dark:text-green-400 dark:hover:bg-green-600 dark:hover:text-white"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
          </svg>
          Export to Excel (.xlsx)
        </a>
      </header>

      <div className="flex flex-wrap gap-1 border-b border-[var(--border)]">
        {(
          [
            { key: "accounts", label: "Accounts" },
            { key: "tools", label: "Admin Tools" },
            {
              key: "feedback",
              label: feedback.length > 0 ? `Feedback (${feedback.length})` : "Feedback",
            },
            { key: "discord", label: "Approved Discord" },
            { key: "trials", label: "Trial classes" },
            { key: "recorders", label: "Recorders" },
            { key: "banned", label: "Banned Emails" },
          ] as const
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setActiveTab(tab.key)}
            className={
              activeTab === tab.key
                ? "rounded-t-lg border-b-2 border-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--foreground)]"
                : "rounded-t-lg border-b-2 border-transparent px-4 py-2 text-xs font-semibold text-[var(--muted)] transition hover:text-[var(--foreground)]"
            }
          >
            {tab.label}
          </button>
        ))}
      </div>

      {status.type !== "idle" ? (
        <div
          className={
            status.type === "error"
              ? "rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-400"
              : "rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-400"
          }
        >
          {status.message}
        </div>
      ) : null}

      {activeTab === "tools" ? (
      <>
      <div className="space-y-3 rounded-xl border border-[var(--border)] px-4 py-3">
        <div className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--muted)]">
            Course needs
          </p>
          <p className="text-xs text-[var(--muted)]">
            The running list of courses we have no tutor for. Adding one makes YanBot ask the tutors
            to send a course request; the list stays in Course requests for them to check, so remove
            a course once somebody takes it on. One course per line — a course already on the list is
            not announced twice.
          </p>
        </div>
        <textarea
          value={courseNeeds}
          onChange={(event) => setCourseNeeds(event.target.value)}
          rows={3}
          placeholder={"Grade 6 French\nGrade 9 Math"}
          className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--muted)]"
        />
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={sendCourseNeeds}
            disabled={isSendingCourseNeeds || courseNeeds.trim().length === 0}
            className="rounded-full border border-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] transition hover:bg-[var(--border)] disabled:cursor-not-allowed disabled:opacity-70"
          >
            {isSendingCourseNeeds ? "Sending..." : "Send course needs"}
          </button>
          {courseNeedsList.some((need) => !need.announced_at) ? (
            <button
              type="button"
              onClick={announcePendingCourseNeeds}
              disabled={isAnnouncingCourseNeeds}
              className="rounded-full border border-amber-500 px-4 py-2 text-xs font-semibold text-amber-700 transition hover:bg-amber-50 disabled:cursor-not-allowed disabled:opacity-70 dark:text-amber-300 dark:hover:bg-amber-900/20"
            >
              {isAnnouncingCourseNeeds ? "Announcing..." : "Announce again"}
            </button>
          ) : null}
          <span className="text-xs text-[var(--muted)]">
            Posted in #{courseNeedsChannel}, mentioning the tutor roles.
          </span>
        </div>

        <div className="space-y-2 border-t border-[var(--border)] pt-3">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--muted)]">
            On the list {isLoadingCourseNeeds ? "" : `(${courseNeedsList.length})`}
          </p>
          {isLoadingCourseNeeds ? (
            <p className="text-xs text-[var(--muted)]">Loading...</p>
          ) : courseNeedsError ? (
            <p className="text-xs text-red-600 dark:text-red-400">{courseNeedsError}</p>
          ) : (
            <CourseNeedsList
              needs={courseNeedsList}
              onRemove={removeCourseNeed}
              busyId={removingCourseNeedId}
              emptyMessage="Nothing on the list — every course we need has a tutor."
            />
          )}
        </div>
      </div>

      <div className="space-y-3 rounded-xl border border-[var(--border)] px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--muted)]">
            Discord sync health
          </p>
          {isLoadingDiscordSyncStatus ? (
            <span className="text-xs text-[var(--muted)]">Loading...</span>
          ) : discordSyncStatus ? (
            discordSyncStatus.ok ? (
              <span className="rounded-full bg-green-50 px-2.5 py-1 text-xs font-semibold text-green-700 dark:bg-green-950/30 dark:text-green-400">
                OK
              </span>
            ) : (
              <span className="rounded-full bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 dark:bg-red-950/30 dark:text-red-400">
                Failing
              </span>
            )
          ) : (
            <span className="text-xs text-[var(--muted)]">
              No status recorded yet — it appears after the next cron run.
            </span>
          )}
        </div>
        {discordSyncStatus ? (
          <div className="space-y-2">
            <p className="text-xs text-[var(--muted)]">
              Last run: {new Date(discordSyncStatus.ran_at).toLocaleString()}
              {discordSyncStatus.kicked_member_count > 0
                ? ` · kicked ${discordSyncStatus.kicked_member_count} member${
                    discordSyncStatus.kicked_member_count !== 1 ? "s" : ""
                  }`
                : ""}
            </p>
            {discordSyncStatus.skipped_reason ? (
              <p className="text-xs text-amber-600 dark:text-amber-400">
                Skipped: {discordSyncStatus.skipped_reason}
              </p>
            ) : null}
            {discordSyncStatus.errors.length > 0 ? (
              <ul className="space-y-1">
                {discordSyncStatus.errors.map((message, index) => (
                  <li
                    key={index}
                    className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950/30 dark:text-red-400"
                  >
                    {message}
                  </li>
                ))}
                {discordSyncStatus.error_count > discordSyncStatus.errors.length ? (
                  <li className="text-xs text-[var(--muted)]">
                    …and {discordSyncStatus.error_count - discordSyncStatus.errors.length} more
                    errors not shown.
                  </li>
                ) : null}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>
      <div className="space-y-3 rounded-xl border border-[var(--border)] px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-xs text-[var(--muted)]">
            Maintenance mode:{" "}
            <span className="font-semibold text-[var(--foreground)]">
              {maintenanceEnabled ? "ON" : "OFF"}
            </span>
          </p>
          <button
            type="button"
            onClick={toggleMaintenanceMode}
            disabled={isSavingMaintenance}
            className="rounded-full border border-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] transition hover:bg-[var(--border)] disabled:cursor-not-allowed disabled:opacity-70"
          >
            {isSavingMaintenance
              ? "Saving..."
              : maintenanceEnabled
                ? "Turn off maintenance"
                : "Turn on maintenance"}
          </button>
          <button
            type="button"
            onClick={notifyDiscordUnlinkedUsers}
            disabled={isSendingDiscordReminder || isSendingDiscordTransition || isSendingJoinReminder}
            className="rounded-full border border-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] transition hover:bg-[var(--border)] disabled:cursor-not-allowed disabled:opacity-70"
          >
            {isSendingDiscordReminder
              ? "Sending emails..."
              : "Notify users to connect Discord"}
          </button>
          <button
            type="button"
            onClick={notifyDiscordTransition}
            disabled={isSendingDiscordReminder || isSendingDiscordTransition || isSendingJoinReminder}
            className="rounded-full border border-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] transition hover:bg-[var(--border)] disabled:cursor-not-allowed disabled:opacity-70"
          >
            {isSendingDiscordTransition
              ? "Sending emails..."
              : "Notify students of Discord transition"}
          </button>
          <button
            type="button"
            onClick={notifyStudentsToJoinDiscord}
            disabled={isSendingDiscordReminder || isSendingDiscordTransition || isSendingJoinReminder}
            className="rounded-full border border-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] transition hover:bg-[var(--border)] disabled:cursor-not-allowed disabled:opacity-70"
          >
            {isSendingJoinReminder
              ? "Sending email..."
              : "Notify students to connect & join Discord"}
          </button>
          <button
            type="button"
            onClick={fixClassNumbering}
            disabled={isFixingClasses}
            className="rounded-full border border-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] transition hover:bg-[var(--border)] disabled:cursor-not-allowed disabled:opacity-70"
          >
            {isFixingClasses ? "Fixing classes..." : "Fix class numbering"}
          </button>
          <button
            type="button"
            onClick={syncProfileNames}
            disabled={isSyncingNames}
            className="rounded-full border border-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] transition hover:bg-[var(--border)] disabled:cursor-not-allowed disabled:opacity-70"
          >
            {isSyncingNames ? "Syncing names..." : "Sync profile names"}
          </button>
        </div>
        <div className="space-y-2">
          <div className="space-y-1">
            <p className="text-xs text-[var(--muted)]">
              Discord notification recipient filter
            </p>
            <div className="flex flex-wrap gap-2">
              <label className="flex items-center gap-2 rounded-full border border-[var(--border)] px-3 py-1.5 text-xs text-[var(--foreground)]">
                <input
                  type="radio"
                  name="discord-recipient-mode"
                  value="blacklist"
                  checked={discordReminderRecipientMode === "blacklist"}
                  onChange={() => setDiscordReminderRecipientMode("blacklist")}
                />
                Blacklist listed emails
              </label>
              <label className="flex items-center gap-2 rounded-full border border-[var(--border)] px-3 py-1.5 text-xs text-[var(--foreground)]">
                <input
                  type="radio"
                  name="discord-recipient-mode"
                  value="whitelist"
                  checked={discordReminderRecipientMode === "whitelist"}
                  onChange={() => setDiscordReminderRecipientMode("whitelist")}
                />
                Whitelist listed emails
              </label>
            </div>
          </div>
          <label
            htmlFor="discord-reminder-email-list"
            className="text-xs text-[var(--muted)]"
          >
            {discordReminderRecipientMode === "whitelist"
              ? "Only send Discord emails to these addresses"
              : "Do not send Discord emails to these addresses"}{" "}
            (comma, space, semicolon, or new line separated)
          </label>
          <textarea
            id="discord-reminder-email-list"
            value={discordReminderEmailList}
            onChange={(event) => setDiscordReminderEmailList(event.target.value)}
            rows={2}
            placeholder="example1@email.com, example2@email.com"
            className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--foreground)] outline-none transition focus:border-[var(--foreground)]"
          />
        </div>
      </div>
      </>
      ) : null}

      {activeTab === "accounts" ? (
      <>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <input
          type="text"
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
          placeholder="Search by name, email, or Discord username"
          className="w-full rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-xs text-[var(--foreground)] outline-none transition focus:border-[var(--foreground)] sm:max-w-sm"
        />
        <select
          value={roleFilter}
          onChange={(event) =>
            setRoleFilter(
              event.target.value as "all" | "student" | "executive"
            )
          }
          className="w-full rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-xs text-[var(--foreground)] outline-none transition focus:border-[var(--foreground)] sm:w-44"
        >
          <option value="all">All roles</option>
          <option value="student">Students</option>
          <option value="executive">Executives</option>
        </select>
        <select
          value={verifiedFilter}
          onChange={(event) =>
            setVerifiedFilter(event.target.value as "all" | "verified" | "unverified")
          }
          className="w-full rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-xs text-[var(--foreground)] outline-none transition focus:border-[var(--foreground)] sm:w-44"
        >
          <option value="all">All verification</option>
          <option value="verified">Verified</option>
          <option value="unverified">Unverified</option>
        </select>
        <select
          value={onboardingFilter}
          onChange={(event) =>
            setOnboardingFilter(
              event.target.value as "all" | "pending" | "completed" | "exempt"
            )
          }
          className="w-full rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-xs text-[var(--foreground)] outline-none transition focus:border-[var(--foreground)] sm:w-48"
        >
          <option value="all">All Onboarding Statuses</option>
          <option value="completed">Onboarded & Verified</option>
          <option value="pending">Pending Onboarding</option>
          <option value="exempt">Exempt (Chief Execs)</option>
        </select>
        <select
          value={discordFilter}
          onChange={(event) =>
            setDiscordFilter(
              event.target.value as
                | "all"
                | "not_connected"
                | "connected_not_joined"
                | "connected_joined"
            )
          }
          className="w-full rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-xs text-[var(--foreground)] outline-none transition focus:border-[var(--foreground)] sm:w-56"
        >
          <option value="all">All Discord states</option>
          <option value="not_connected">Not connected and not joined</option>
          <option value="connected_not_joined">Connected but not joined</option>
          <option value="connected_joined">Connected and joined</option>
        </select>
        <select
          value={classesFilter}
          onChange={(event) =>
            setClassesFilter(event.target.value as "all" | "upcoming" | "none")
          }
          className="w-full rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-xs text-[var(--foreground)] outline-none transition focus:border-[var(--foreground)] sm:w-52"
        >
          <option value="all">All class statuses</option>
          <option value="upcoming">Has upcoming classes</option>
          <option value="none">No upcoming classes</option>
        </select>
      </div>

      {/* Onboarding Compliance Stats */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 rounded-xl border border-[var(--border)] p-4 bg-[var(--surface-raised)]">
        <div className="space-y-1">
          <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">Total Req. Onboarding</p>
          <p className="text-xl font-bold text-[var(--foreground)]">{onboardingStats.required}</p>
        </div>
        <div className="space-y-1">
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-500">Onboarded & Verified</p>
          <p className="text-xl font-bold text-emerald-500">{onboardingStats.completed}</p>
        </div>
        <div className="space-y-1">
          <p className="text-xs font-bold uppercase tracking-wider text-amber-500">Pending Onboarding</p>
          <p className="text-xl font-bold text-amber-500">{onboardingStats.pending}</p>
        </div>
        <div className="space-y-1">
          <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">Exempt (Chief Execs)</p>
          <p className="text-xl font-bold text-[var(--foreground)]">{onboardingStats.exempt}</p>
        </div>
      </div>

      {/* Covers every tutor, not just the current page, so opted-out tutors are
          discoverable without paging through the whole list. */}
      {remindersOffTutors.length > 0 ? (
        <div className="space-y-2 rounded-xl border border-orange-500/30 bg-orange-500/5 p-4">
          <p className="text-xs font-bold uppercase tracking-wider text-orange-500">
            Class reminder emails off ({remindersOffTutors.length})
          </p>
          <p className="text-xs text-[var(--muted)]">
            These tutors are not BCC&apos;d on the 24-hour, 1-hour, or 15-minute class
            reminder emails. Their students still receive theirs. Only the tutor can
            change this, from their account menu.
          </p>
          <div className="flex flex-wrap gap-2">
            {remindersOffTutors.map((tutor) => (
              <span
                key={tutor.id}
                title={tutor.email}
                className="rounded-full border border-[var(--border)] bg-[var(--background)] px-3 py-1 text-xs text-[var(--foreground)]"
              >
                {tutor.fullName}
              </span>
            ))}
          </div>
        </div>
      ) : null}

      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => setIsPreviewFormOpen(true)}
          className="rounded-full border border-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] transition hover:bg-[var(--border)]"
        >
          Preview Executive Onboarding Form
        </button>
      </div>

      {isLoading ? (
        <p className="text-sm text-[var(--muted)]">Loading users...</p>
      ) : null}

      {!isLoading && filteredUsers.length === 0 ? (
        <p className="text-sm text-[var(--muted)]">No users found.</p>
      ) : null}

      {!isLoading && filteredUsers.length > 0 && (
        <p className="text-sm text-[var(--muted)] mb-2">
          {filteredUsers.length > visibleUserCount
            ? `Showing first ${visibleUserCount} of ${filteredUsers.length} accounts`
            : `Showing ${filteredUsers.length} account${filteredUsers.length !== 1 ? "s" : ""}`}
        </p>
      )}

      <div className="space-y-3">
        {filteredUsers.slice(0, visibleUserCount).map((user) => {
          const isPending = pendingId === user.id;
          const canChangeAccess = canManageAccountAccess(actorRole, user.role);
          return (
            <div
              key={user.id}
              className="rounded-xl border border-[var(--border)]"
            >
              <div className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div
                role="button"
                tabIndex={0}
                onClick={() => toggleUserCourses(user.id)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    toggleUserCourses(user.id);
                  }
                }}
                className="flex-1 cursor-pointer rounded-lg transition hover:opacity-80"
                title="Click to view this user's courses"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-semibold text-[var(--foreground)]">
                    {user.fullName || "Unnamed user"}
                  </p>
                  {user.legalName && isExecutive(user.role) ? (
                    <span className="rounded bg-[var(--border)] px-1.5 py-0.5 text-xs font-medium text-[var(--foreground)]">
                      Legal: {user.legalName}
                    </span>
                  ) : null}
                  {/* Only tutors can opt out, so the badge is meaningless elsewhere.
                      Shown only when off — a badge on every opted-in tutor would be
                      noise, since that is the default. */}
                  {isExecutive(user.role) && user.classReminderEmails === false ? (
                    <span
                      className="rounded bg-orange-500/10 border border-orange-500/20 px-1.5 py-0.5 text-xs font-medium text-orange-400"
                      title="This tutor has turned off the 24-hour, 1-hour and 15-minute class reminder emails. Their students still receive theirs."
                    >
                      Reminder emails off
                    </span>
                  ) : null}
                  {isExecutive(user.role) ? (() => {
                    const email = user.email || "";
                    const baseRole = user.role || null;
                    const customRoleLevels = user.customRole ? [user.customRole] : [];
                    const resolved = resolveUserRole(email, baseRole, customRoleLevels);
                    const isExemptRole = isFounder(resolved);

                    if (isExemptRole) {
                      return (
                        <span className="rounded bg-blue-500/10 border border-blue-500/20 px-1.5 py-0.5 text-xs font-medium text-blue-400">
                          Exempt (Chief Exec/Founder)
                        </span>
                      );
                    }
                    if (applicationsByUserId.has(user.id)) {
                      return (
                        <span className="rounded bg-emerald-500/10 border border-emerald-500/20 px-1.5 py-0.5 text-xs font-medium text-emerald-400">
                          Onboarded & Verified
                        </span>
                      );
                    }
                    return (
                      <span className="rounded bg-amber-500/10 border border-amber-500/20 px-1.5 py-0.5 text-xs font-medium text-amber-400">
                        Pending Onboarding
                      </span>
                    );
                  })() : null}
                </div>
                <p className="text-xs text-[var(--muted)]">{user.email}</p>
                <p className="mt-1 text-xs text-[var(--muted)]">
                  Role: {user.role}
                </p>
                <p className="text-xs text-[var(--muted)]">
                  Discord:{" "}
                  {!user.discordUserId ? (
                    <span className="text-red-600">Not connected and not joined</span>
                  ) : user.discordJoined === false ? (
                    <span className="text-amber-600">
                      Connected but not joined
                      {user.discordUsername ? ` (${user.discordUsername})` : ""}
                    </span>
                  ) : user.discordJoined ? (
                    <span className="text-green-600">
                      Connected and joined
                      {user.discordUsername ? ` (${user.discordUsername})` : ""}
                    </span>
                  ) : (
                    // Membership unknown (Discord not configured / lookup failed)
                    <span>Connected{user.discordUsername ? ` (${user.discordUsername})` : ""}</span>
                  )}
                </p>
                {isExecutive(user.role) ? (
                  <p className="text-xs text-[var(--muted)]">
                    Promoted: {formatPromotedDate(user.tutorPromotedAt)}
                  </p>
                ) : null}
                {impersonatedUserId === user.id ? (
                  <p className="text-xs font-semibold text-amber-600">
                    Currently impersonating this user
                  </p>
                ) : null}
                <p className="mt-1 text-xs font-semibold text-[var(--foreground)]">
                  {expandedUserId === user.id ? "▾ Hide courses" : "▸ View courses"}
                </p>
              </div>
              <div className="flex flex-col gap-2">
                {!canChangeAccess && <p className="text-xs text-[var(--muted)]">Top leadership access is protected.</p>}
                {!isTopLeadership(user.role) && canChangeAccess ? (
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => startImpersonation(user)}
                    className="rounded-full border border-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] transition hover:bg-[var(--border)] disabled:cursor-not-allowed disabled:opacity-70"
                  >
                    {isPending ? "Working..." : "Impersonate"}
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={isPending || !canChangeAccess}
                  onClick={() => transferDiscord(user.id)}
                  className="rounded-full border border-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] transition hover:bg-[var(--border)] disabled:cursor-not-allowed disabled:opacity-70"
                >
                  {isPending ? "Working..." : "Transfer Discord here"}
                </button>
                {!isExecutive(user.role) && !isFounder(user.role) ? (
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => updateRole(user.id, "executive")}
                    className="rounded-full border border-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] transition hover:bg-[var(--border)] disabled:cursor-not-allowed disabled:opacity-70"
                  >
                    {isPending ? "Updating..." : "Make executive"}
                  </button>
                ) : (
                  <>
                    {!isTopLeadership(user.role) && canChangeAccess ? (
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => updateRole(user.id, "student")}
                        className="rounded-full border border-[var(--border)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] transition hover:border-[var(--foreground)] disabled:cursor-not-allowed disabled:opacity-70"
                      >
                        {isPending ? "Updating..." : "Make student"}
                      </button>
                    ) : null}
                    <div className="space-y-4 rounded-xl border border-[var(--border)]/70 bg-[var(--surface)] px-3 py-3">
                      <div className="space-y-2">
                        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--muted)]">
                          {isFounder(user.role) ? "Leadership settings" : "Executive settings"}
                        </p>
                        
                        {availableCustomRoles.length > 0 && (
                          <div className="flex flex-col gap-1 mt-2">
                            <label className="text-xs text-[var(--muted)]">Custom Role</label>
                            <select
                              value={user.customRole || ""}
                              onChange={(e) => updateCustomRole(user.id, e.target.value || null)}
                              disabled={isPending || !canChangeAccess}
                              className="rounded-lg border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)] w-full max-w-xs focus:border-[var(--foreground)] focus:outline-none"
                            >
                              <option value="">None (Default)</option>
                              {availableCustomRoles.map((r) => (
                                <option key={r.name} value={r.name} disabled={!canAssignRole(actorRole, resolveAccountRole({ custom_role: r.name, custom_roles: r }))}>{r.name}</option>
                              ))}
                            </select>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-col gap-1">
                        <label className="text-xs font-semibold uppercase text-[var(--muted)] tracking-wider">
                          Generation
                        </label>
                        <input
                          type="text"
                          value={user.generation || ""}
                          onChange={async (e) => {
                            const val = e.target.value.trim() || null;
                            const previous = [...users];
                            setUsers((current) => current.map((u) => u.id === user.id ? { ...u, generation: val } : u));
                            const response = await fetch("/api/admin/users", {
                              method: "PATCH",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ userId: user.id, generation: val }),
                            });
                            if (!response.ok) {
                              setUsers(previous);
                              setStatus({ type: "error", message: "Failed to update generation" });
                            }
                          }}
                          placeholder="e.g. 25-26"
                          disabled={isPending}
                          className="rounded-lg border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)] w-24 focus:border-[var(--foreground)] focus:outline-none"
                        />
                      </div>
                      
                      {!isTopLeadership(user.role) && canChangeAccess ? (
                        <div className="flex items-center gap-2">
                          <input
                            id={`junior-toggle-${user.id}`}
                            type="checkbox"
                            checked={!!user.isJunior}
                            disabled={isPending}
                            onChange={(event) => toggleJuniorStatus(user.id, event.target.checked)}
                            className="h-4 w-4 rounded border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] transition focus:ring-0"
                          />
                          <label
                            htmlFor={`junior-toggle-${user.id}`}
                            className="text-xs font-medium text-[var(--foreground)]"
                          >
                            Hidden from &quot;Our Team&quot; until they own a course
                          </label>
                        </div>
                      ) : null}
                      {user.role === "executive" ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            id={`pending-exempt-${user.id}`}
                            type="checkbox"
                            checked={!!user.pendingRoleExempt}
                            disabled={isPending}
                            onChange={(event) => togglePendingExemption(user.id, event.target.checked)}
                            className="h-4 w-4 rounded border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] transition focus:ring-0"
                          />
                          <label
                            htmlFor={`pending-exempt-${user.id}`}
                            className="text-xs font-medium text-[var(--foreground)]"
                          >
                            Executive without a course (skip Pending)
                          </label>
                          {user.teachesCourse ? null : user.pendingRoleExempt ? (
                            <span className="rounded-full bg-[var(--border)] px-2 py-0.5 text-xs font-semibold text-[var(--muted)]">
                              Exempt
                            </span>
                          ) : (
                            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">
                              Pending
                            </span>
                          )}
                        </div>
                      ) : null}
                      {isExecutive(user.role) && canChangeAccess ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            id={`senior-tutor-${user.id}`}
                            type="checkbox"
                            checked={!!user.seniorTutor}
                            disabled={isPending}
                            onChange={(event) => toggleSeniorTutor(user.id, event.target.checked)}
                            className="h-4 w-4 rounded border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] transition focus:ring-0"
                          />
                          <label
                            htmlFor={`senior-tutor-${user.id}`}
                            className="text-xs font-medium text-[var(--foreground)]"
                          >
                            Senior tutor (can teach paid courses)
                          </label>
                        </div>
                      ) : null}
                      {!isTopLeadership(user.role) && canChangeAccess ? (
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-medium text-red-500">
                            {user.strikeCount ?? 0} strike{(user.strikeCount ?? 0) === 1 ? "" : "s"}
                          </span>
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => updateStrikeCount(user.id, (user.strikeCount ?? 0) + 1)}
                            className="rounded-full border border-red-200 px-2 py-0.5 text-xs font-semibold text-red-500 transition hover:border-red-400 disabled:cursor-not-allowed disabled:opacity-70"
                          >
                            Add strike
                          </button>
                          {(user.strikeCount ?? 0) > 0 ? (
                            <button
                              type="button"
                              disabled={isPending}
                              onClick={() => updateStrikeCount(user.id, 0)}
                              className="rounded-full border border-[var(--border)] px-2 py-0.5 text-xs font-semibold text-[var(--foreground)] transition hover:border-[var(--foreground)] disabled:cursor-not-allowed disabled:opacity-70"
                            >
                              Clear
                            </button>
                          ) : null}
                          {(user.chatStrikeCount ?? 0) > 0 ? (
                            <span className="text-xs font-medium text-amber-700 dark:text-amber-300">{user.chatStrikeCount} chat strikes</span>
                          ) : null}
                          {(user.strikeCount ?? 0) < 2 && (user.strikeCount ?? 0) + (user.chatStrikeCount ?? 0) >= 2 ? (
                            <span className="text-xs font-medium text-amber-700 dark:text-amber-300">Review chat strikes</span>
                          ) : null}
                          {(user.strikeCount ?? 0) >= 2 ? (
                            <span className="text-xs font-semibold uppercase tracking-wider text-red-500">
                              Removal threshold
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                      {!isTopLeadership(user.role) && canChangeAccess ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className="text-xs font-medium text-amber-600"
                            title="Told management about a cancelled class less than 24 hours before it. The fifth becomes a strike; the count resets after 3 months without a new one."
                          >
                            {user.lateNoticeCount ?? 0} of {lateNoticesPerStrike} late notices
                          </span>
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => updateLateNotice(user.id, "add")}
                            className="rounded-full border border-amber-200 px-2 py-0.5 text-xs font-semibold text-amber-600 transition hover:border-amber-400 disabled:cursor-not-allowed disabled:opacity-70"
                          >
                            Add late notice
                          </button>
                          {(user.lateNoticeCount ?? 0) > 0 ? (
                            <button
                              type="button"
                              disabled={isPending}
                              onClick={() => updateLateNotice(user.id, "remove")}
                              className="rounded-full border border-[var(--border)] px-2 py-0.5 text-xs font-semibold text-[var(--foreground)] transition hover:border-[var(--foreground)] disabled:cursor-not-allowed disabled:opacity-70"
                            >
                              Remove one
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="text-xs text-[var(--muted)]">
                          Donation link
                        </label>
                        <input
                          type="url"
                          value={donationLinks[user.id] ?? ""}
                          onChange={(event) =>
                            setDonationLinks((current) => ({
                              ...current,
                              [user.id]: event.target.value,
                            }))
                          }
                          placeholder="Donation link"
                          className="min-w-[12rem] flex-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-xs text-[var(--foreground)] outline-none transition focus:border-[var(--foreground)]"
                        />
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => updateDonationLink(user.id)}
                          className="rounded-full border border-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] transition hover:bg-[var(--border)] disabled:cursor-not-allowed disabled:opacity-70"
                        >
                          {isPending ? "Saving..." : "Save link"}
                        </button>
                      </div>
                      {user.seniorTutor && canChangeAccess ? (
                        <div className="flex flex-wrap items-start gap-2">
                          <label
                            htmlFor={`payment-note-${user.id}`}
                            className="pt-2 text-xs text-[var(--muted)]"
                          >
                            Payment note
                          </label>
                          <textarea
                            id={`payment-note-${user.id}`}
                            value={paymentNotes[user.id] ?? ""}
                            onChange={(event) =>
                              setPaymentNotes((current) => ({
                                ...current,
                                [user.id]: event.target.value,
                              }))
                            }
                            rows={2}
                            maxLength={MAX_PAYMENT_NOTE_LENGTH}
                            placeholder="How families pay this tutor for a paid course"
                            className="min-w-[12rem] flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-xs text-[var(--foreground)] outline-none transition focus:border-[var(--foreground)]"
                          />
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => updatePaymentNote(user.id)}
                            className="rounded-full border border-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] transition hover:bg-[var(--border)] disabled:cursor-not-allowed disabled:opacity-70"
                          >
                            {isPending ? "Saving..." : "Save note"}
                          </button>
                        </div>
                      ) : null}
                      {!isTopLeadership(user.role) && canChangeAccess ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="text-xs text-[var(--muted)]">
                            Promotion time
                          </label>
                          <input
                            type="datetime-local"
                            value={promotedDates[user.id] ?? ""}
                            onChange={(event) =>
                              setPromotedDates((current) => ({
                                ...current,
                                [user.id]: event.target.value,
                              }))
                            }
                            className="w-56 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-xs text-[var(--foreground)] outline-none transition focus:border-[var(--foreground)]"
                          />
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => updatePromotedDate(user.id)}
                            className="rounded-full border border-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] transition hover:bg-[var(--border)] disabled:cursor-not-allowed disabled:opacity-70"
                          >
                            {isPending ? "Saving..." : "Save time"}
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </>
                )}
                {!isTopLeadership(user.role) && canChangeAccess ? (
                  <>
                    <div className="space-y-2 rounded-xl border border-[var(--border)]/70 bg-[var(--surface)] px-3 py-3">
                      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--muted)]">
                        Student info
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="text-xs text-[var(--muted)]">Grade</label>
                        <input
                          type="text"
                          value={grades[user.id] ?? ""}
                          onChange={(event) =>
                            setGrades((current) => ({
                              ...current,
                              [user.id]: event.target.value,
                            }))
                          }
                          placeholder="e.g. 10"
                          className="w-24 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-xs text-[var(--foreground)] outline-none transition focus:border-[var(--foreground)]"
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="text-xs text-[var(--muted)]">School</label>
                        <input
                          type="text"
                          list={`school-options-${user.id}`}
                          value={schools[user.id] ?? ""}
                          onChange={(event) =>
                            setSchools((current) => ({
                              ...current,
                              [user.id]: event.target.value,
                            }))
                          }
                          placeholder="School name"
                          className="min-w-[12rem] flex-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-xs text-[var(--foreground)] outline-none transition focus:border-[var(--foreground)]"
                        />
                        <datalist id={`school-options-${user.id}`}>
                          {allSchools.map((name) => (
                            <option key={name} value={name} />
                          ))}
                        </datalist>
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => updateGradeSchool(user.id)}
                          className="rounded-full border border-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] transition hover:bg-[var(--border)] disabled:cursor-not-allowed disabled:opacity-70"
                        >
                          {isPending ? "Saving..." : "Save info"}
                        </button>
                      </div>
                    </div>
                    {user.role === "student" ? (
                      <button
                        type="button"
                        disabled={isLoadingApplication && pendingId === user.id}
                        onClick={() => {
                          setPendingId(user.id);
                          viewApplication(user.id).finally(() => setPendingId(null));
                        }}
                        className="rounded-full border border-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] transition hover:bg-[var(--border)] disabled:cursor-not-allowed disabled:opacity-70"
                      >
                        {isLoadingApplication && pendingId === user.id ? "Loading..." : "View Applications"}
                      </button>
                    ) : null}
                    {isExecutive(user.role) && applicationsByUserId.has(user.id) ? (
                      <button
                        type="button"
                        onClick={() => {
                          const app = applicationsByUserId.get(user.id);
                          setSelectedTutorApp(app ?? null);
                        }}
                        className="rounded-full border border-emerald-500/30 text-emerald-500 hover:bg-emerald-500/10 px-4 py-2 text-xs font-semibold transition"
                      >
                        View Onboarding
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={isPending || !canChangeAccess}
                      onClick={() => deleteAccount(user)}
                      className="rounded-full border border-red-200 px-4 py-2 text-xs font-semibold text-red-500 transition hover:border-red-400 disabled:cursor-not-allowed disabled:opacity-70"
                    >
                      {isPending ? "Working..." : "Delete account"}
                    </button>
                  </>
                ) : null}
              </div>
              </div>
              {expandedUserId === user.id ? (
                <div className="border-t border-[var(--border)] px-4 py-3">
                  {coursesLoadingId === user.id ? (
                    <p className="text-xs text-[var(--muted)]">Loading courses...</p>
                  ) : coursesErrorById[user.id] ? (
                    <p className="text-xs text-red-500">{coursesErrorById[user.id]}</p>
                  ) : userCoursesById[user.id] ? (
                    (() => {
                      const data = userCoursesById[user.id];
                      const total =
                        data.completed.length + data.ongoing.length + data.future.length;
                      if (total === 0) {
                        return (
                          <p className="text-xs text-[var(--muted)]">
                            No enrolled courses.
                          </p>
                        );
                      }
                      return (
                        <div className="grid gap-4 sm:grid-cols-3">
                          {renderCourseSection("Completed courses", data.completed, "text-emerald-500")}
                          {renderCourseSection("Ongoing courses", data.ongoing, "text-amber-500")}
                          {renderCourseSection("Future courses", data.future, "text-sky-500")}
                        </div>
                      );
                    })()
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {filteredUsers.length > visibleUserCount ? (
        <div className="flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => setVisibleUserCount((count) => count + userListPageSize)}
            className="rounded-full border border-[var(--border)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] transition hover:bg-[var(--border)]"
          >
            Show {Math.min(userListPageSize, filteredUsers.length - visibleUserCount)} more
          </button>
          <button
            type="button"
            onClick={() => setVisibleUserCount(filteredUsers.length)}
            className="rounded-full border border-[var(--border)] px-4 py-2 text-xs font-semibold text-[var(--muted)] transition hover:bg-[var(--border)]"
          >
            Show all {filteredUsers.length}
          </button>
        </div>
      ) : null}
      </>
      ) : null}

      {activeTab === "feedback" ? (
      <div className="space-y-3 rounded-xl border border-[var(--border)] px-4 py-4">
        <div className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--muted)]">
            Feedback inbox
          </p>
          <p className="text-sm text-[var(--muted)]">
            Recent submissions from logged-in users.
          </p>
        </div>
        {isLoadingFeedback ? (
          <p className="text-sm text-[var(--muted)]">Loading feedback...</p>
        ) : null}
        {feedbackError ? (
          <p className="text-sm text-red-500">{feedbackError}</p>
        ) : null}
        {!isLoadingFeedback && !feedbackError && feedback.length === 0 ? (
          <p className="text-sm text-[var(--muted)]">No feedback yet.</p>
        ) : null}
        {!isLoadingFeedback && !feedbackError && feedback.length > 0 ? (
          <div className="space-y-2">
            {feedback.map((entry) => (
              <div
                key={entry.id}
                className="relative space-y-2 rounded-xl border border-[var(--border)] px-3 py-3 pr-28"
              >
                <button
                  type="button"
                  disabled={pendingFeedbackId === entry.id}
                  onClick={() => deleteFeedback(entry.id)}
                  className="absolute top-3 rounded-full border border-red-200 px-3 py-1 text-xs font-semibold text-red-500 transition hover:border-red-400 disabled:cursor-not-allowed disabled:opacity-70"
                  style={{ right: "0.75rem" }}
                >
                  {pendingFeedbackId === entry.id ? "Deleting..." : "Delete"}
                </button>
                <p className="text-xs text-[var(--muted)]">
                  {formatFeedbackDate(entry.createdAt)}
                </p>
                <p className="text-sm font-semibold text-[var(--foreground)]">
                  {entry.userName?.trim() || "Unnamed user"}
                </p>
                <p className="text-xs text-[var(--muted)]">
                  Account: {entry.userEmail || "Unknown"}
                </p>
                <p className="text-sm text-[var(--foreground)]">{entry.message}</p>
              </div>
            ))}
          </div>
        ) : null}
      </div>
      ) : null}

      {activeTab === "discord" ? <AdminApprovedDiscordAccounts /> : null}
      {activeTab === "trials" ? <AdminClassTrials /> : null}
      {activeTab === "recorders" ? <AdminRecorderStatus /> : null}
      {activeTab === "banned" ? <AdminBannedEmails /> : null}
    </section >

      {/* Student Application Modal */}
      {(selectedApplications.length > 0 || applicationError) && (
        <div
          className="fixed inset-0 z-50 grid place-items-center p-4 bg-black/50 overflow-y-auto"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              backdropClickedRef.current = true;
            } else {
              backdropClickedRef.current = false;
            }
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && backdropClickedRef.current) {
              setSelectedApplications([]);
              setApplicationError("");
            }
            backdropClickedRef.current = false;
          }}
        >
          <div className="w-full max-w-2xl flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="p-6 space-y-4 overflow-y-auto max-h-[90vh]">
              <div className="flex items-start justify-between">
                <div className="space-y-1">
                  <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--muted)]">
                    Registration details
                  </p>
                  <h3 className="text-lg font-semibold text-[var(--foreground)]">
                    Student Application History
                  </h3>
                </div>
                <button
                  onClick={() => {
                    setSelectedApplications([]);
                    setApplicationError("");
                  }}
                  className="group flex items-center justify-center w-8 h-8 rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] transition-all hover:border-[var(--foreground)] hover:text-[var(--foreground)] active:scale-95"
                  aria-label="Close modal"
                >
                  <svg className="w-4 h-4 transition-transform group-hover:rotate-90" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>

              {applicationError ? (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-400">
                  {applicationError}
                </div>
              ) : (
                <div className="space-y-6">
                  {selectedApplications.map((app, index) => (
                    <div key={app.id} className="space-y-3 rounded-xl border border-[var(--border)] p-4 bg-[var(--surface-muted)]">
                      <div className="flex flex-wrap justify-between items-start gap-2 border-b border-[var(--border)] pb-2 mb-2">
                        <div className="space-y-0.5">
                          <p className="text-xs font-bold uppercase tracking-wider text-amber-600">
                             Application #{selectedApplications.length - index}
                          </p>
                          <p className="text-sm font-semibold text-[var(--foreground)]">
                            Course: {app.course?.title || "Unknown Course"}
                          </p>
                        </div>
                        <p className="text-xs text-[var(--muted)]">
                          Submitted: {formatFeedbackDate(app.created_at)}
                        </p>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="space-y-1">
                          <p className="text-xs uppercase tracking-wider text-[var(--muted)]">Guardian Email</p>
                          <p className="text-sm text-[var(--foreground)] break-all">{app.guardian_email}</p>
                        </div>
                        <div className="space-y-1">
                          <p className="text-xs uppercase tracking-wider text-[var(--muted)]">Student Name</p>
                          <p className="text-sm text-[var(--foreground)]">{app.student_full_name}</p>
                        </div>
                        <div className="space-y-1">
                          <p className="text-xs uppercase tracking-wider text-[var(--muted)]">School & Grade</p>
                          <p className="text-sm text-[var(--foreground)]">{app.school_name} (Grade {app.grade})</p>
                        </div>
                        <div className="space-y-1">
                          <p className="text-xs uppercase tracking-wider text-[var(--muted)]">Parent Contact</p>
                          <p className="text-sm text-[var(--foreground)]">{app.parent_guardian_name} ({app.parent_guardian_phone})</p>
                        </div>
                      </div>
                      <div className="space-y-1 pt-2 border-t border-[var(--border)]/50">
                        <p className="text-xs uppercase tracking-wider text-[var(--muted)]">Consent Signature</p>
                        <p className="text-xs italic text-[var(--foreground)] underline decoration-amber-500/30 underline-offset-4">{app.consent_name}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex justify-end pt-4">
                <button
                  onClick={() => {
                    setSelectedApplications([]);
                    setApplicationError("");
                  }}
                  className="rounded-full border border-[var(--foreground)] bg-[var(--surface)] px-8 py-2.5 text-xs font-bold text-[var(--foreground)] transition-all hover:bg-[var(--foreground)] hover:text-[var(--surface)] active:scale-[0.98]"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Onboarding Form Audit Modal */}
      {selectedTutorApp && (
        <div
          className="fixed inset-0 z-50 grid place-items-center p-4 bg-black/60 backdrop-blur-sm overflow-y-auto"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              backdropClickedRef.current = true;
            } else {
              backdropClickedRef.current = false;
            }
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && backdropClickedRef.current) {
              setSelectedTutorApp(null);
            }
            backdropClickedRef.current = false;
          }}
        >
          <div className="w-full max-w-lg flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
            {/* Header */}
            <div className="border-b border-[var(--border)] px-6 py-4 flex items-center justify-between bg-[var(--surface-raised)]">
              <div>
                <h3 className="text-base font-bold text-[var(--foreground)]">
                  Tutor Onboarding Submission
                </h3>
                <p className="text-xs text-[var(--muted)] mt-0.5">
                  Detailed information submitted by the tutor.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTutorApp(null)}
                className="rounded-full p-1 text-[var(--muted)] hover:bg-[var(--border)] hover:text-[var(--foreground)] transition"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18"></line>
                  <line x1="6" y1="6" x2="18" y2="18"></line>
                </svg>
              </button>
            </div>

            {/* Content */}
            <div className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">Legal Full Name</p>
                  <p className="text-sm font-semibold text-[var(--foreground)] mt-1">{selectedTutorApp.full_name}</p>
                </div>
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">Current Grade</p>
                  <p className="text-sm font-semibold text-[var(--foreground)] mt-1">{selectedTutorApp.current_grade}</p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">Tutor Email</p>
                  <p className="text-sm font-semibold text-[var(--foreground)] mt-1">{selectedTutorApp.email}</p>
                </div>
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">Tutor Phone Number</p>
                  <p className="text-sm font-semibold text-[var(--foreground)] mt-1">{selectedTutorApp.phone_number}</p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">Parents&apos; Phone Number</p>
                  <p className="text-sm font-semibold text-[var(--foreground)] mt-1">{selectedTutorApp.parents_phone_number}</p>
                </div>
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">Submitted At</p>
                  <p className="text-sm font-semibold text-[var(--foreground)] mt-1">
                    {new Date(selectedTutorApp.created_at).toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </p>
                </div>
              </div>

              {selectedTutorApp.subject_grades && (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-raised)] p-4 space-y-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">Subject Grades</p>
                  <p className="text-sm text-[var(--foreground)] whitespace-pre-wrap">{selectedTutorApp.subject_grades}</p>
                </div>
              )}

              {selectedTutorApp.programming_proficiency && (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-raised)] p-4 space-y-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">Programming Proficiency</p>
                  <p className="text-sm text-[var(--foreground)] whitespace-pre-wrap">{selectedTutorApp.programming_proficiency}</p>
                </div>
              )}

              {selectedTutorApp.debate_experience && (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-raised)] p-4 space-y-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">Debate Experience</p>
                  <p className="text-sm text-[var(--foreground)] whitespace-pre-wrap">{selectedTutorApp.debate_experience}</p>
                </div>
              )}

              {selectedTutorApp.other_courses_experience && (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-raised)] p-4 space-y-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">Other Courses Experience</p>
                  <p className="text-sm text-[var(--foreground)] whitespace-pre-wrap">{selectedTutorApp.other_courses_experience}</p>
                </div>
              )}

              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-raised)] p-4 space-y-2">
                <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">Signed Consent Signature</p>
                <p className="text-sm font-medium italic text-[var(--foreground)] underline decoration-amber-500/30 underline-offset-4 font-mono select-none">
                  {selectedTutorApp.consent_signature}
                </p>
                <div className="flex items-center gap-1.5 text-xs text-emerald-500">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="20 6 9 17 4 12"></polyline>
                  </svg>
                  Signed and agreed legally online
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="border-t border-[var(--border)] px-6 py-4 flex justify-end bg-[var(--surface-raised)]">
              <button
                type="button"
                onClick={() => setSelectedTutorApp(null)}
                className="rounded-full bg-[var(--foreground)] px-6 py-2 text-xs font-semibold text-[var(--surface)] hover:opacity-90 transition"
              >
                Close Audit View
              </button>
            </div>
          </div>
        </div>
      )}

      <TutorApplicationFormModal
        isOpen={isPreviewFormOpen}
        onClose={() => setIsPreviewFormOpen(false)}
        onSubmitSuccess={() => {
          setIsPreviewFormOpen(false);
        }}
        initialEmail=""
        initialFullName=""
      />
    </>
  );
}
