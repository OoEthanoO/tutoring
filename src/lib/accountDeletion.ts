/**
 * Deleting your own account (December 2026), from the website or the YanLearn
 * app; the App Store requires apps with accounts to offer it.
 *
 * The account row is deleted, and with it everything that belongs to the
 * account (enrollments, applications, chat read marks, feedback, sessions and
 * the rest cascade in the database; chat messages stay with no author, shown
 * as "Former member", so replies still make sense). Courses the person
 * created stay, without a tutor, exactly as when management deletes an
 * account in Manage accounts.
 *
 * Rules only; the database work is in api/auth/delete-account.
 */

export type DeletionCheck = {
  /** The founder, CEO or COO (or their shadows). */
  isManagement: boolean;
  /** Management signed in as someone else. */
  isImpersonating: boolean;
  /** Courses this person tutors or co-tutors that still have a class to come. */
  teachingTitles: string[];
};

/** Why this account cannot delete itself now, or null when it can. */
export const deletionRefusal = ({ isManagement, isImpersonating, teachingTitles }: DeletionCheck): string | null => {
  if (isImpersonating) return "You can't delete an account while signed in as someone else.";
  if (isManagement) {
    return "Management accounts can't be deleted here. Ask another member of management to remove the account in Manage accounts.";
  }
  if (teachingTitles.length > 0) {
    const list = teachingTitles.slice(0, 3).join(", ") + (teachingTitles.length > 3 ? ", and more" : "");
    return `You still teach ${list}. Ask YanLearn's management to hand your classes to another tutor first, then delete your account.`;
  }
  return null;
};

/** What #management reads after someone deletes their own account. */
export const deletionNotice = (name: string, role: string): string =>
  `**${name}** (${role}) deleted their own YanLearn account. Their enrollments and account data are gone; ` +
  "nothing needs doing unless they come back.";
