/**
 * The Python question bank belongs to one tutor, so management and other tutors
 * are refused too. Email addresses are verified and cannot be changed on the
 * site, so the address identifies the account.
 */
const questionBankOwnerEmail = "ethanxucoder@gmail.com";

type Account = { email: string; email_verified_at: string | null } | null;

const isOwner = (account: Account) =>
  !!account?.email_verified_at && account.email.trim().toLowerCase() === questionBankOwnerEmail;

/** `actor` is who signed in and `user` is whose account they are viewing, so viewing the owner's account as someone else is not enough. */
export const canOpenQuestionBank = (actor: Account, user: Account) => isOwner(actor) && isOwner(user);
