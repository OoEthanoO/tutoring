export type EmailAccount = { id: string; name: string; email: string };
export type EmailCourse = { id: string; title: string; completed: boolean; studentIds: string[] };
export type EmailDirectory = { accounts: EmailAccount[]; courses: EmailCourse[] };
export type EmailResult = { sentCount: number; failedIds: string[] };

export const subjectLimit = 200;
export const messageLimit = 20_000;
