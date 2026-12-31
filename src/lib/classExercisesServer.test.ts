import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { SessionUser } from "./authServer";
const mocks = vi.hoisted(() => ({ getAdminClient: vi.fn(), getRequestUser: vi.fn(), getRequestActor: vi.fn(), getRecorderUser: vi.fn(), announce: vi.fn() }));
vi.mock("@/lib/authServer", () => ({ getAdminClient: mocks.getAdminClient, getRequestUser: mocks.getRequestUser, getRequestActor: mocks.getRequestActor }));
vi.mock("@/lib/recorderAuth", () => ({ getRecorderUser: mocks.getRecorderUser }));
vi.mock("@/lib/notificationsServer", () => ({ sendDiscordCourseRoleMessage: mocks.announce }));
import { GET as studentGet, POST as studentPost } from "@/app/api/class-exercises/[classId]/route";
import { GET as tutorGet, POST as tutorPost } from "@/app/api/recorder/exercises/[classId]/route";

const classId = "01234567-1234-1234-1234-012345678901";
const questionId = "01234567-1234-1234-1234-012345678902";
const user = { id: "student-id", email: "student@example.test", role: "student" } as SessionUser;
const lesson = { id: classId, title: "Class 1", starts_at: "2026-09-13T20:00:00Z", course: { id: "course", title: "Python", created_by: "tutor-id", co_tutor_id: "co-tutor-id", deleted_at: null } };
type Query = { table: string; filters: Record<string, unknown>; select: string };
let queries: Query[];
let enrolled: boolean;
let dbError: unknown;
let preMigration: boolean;
let correct: string[];
let bank: { data: unknown; error: unknown };
const rpc = vi.fn();
const context = { params: Promise.resolve({ classId }) };
const request = (body?: unknown, staff = false) => new NextRequest(`https://learn.ethanyanxu.com/api/class-exercises/${classId}${staff ? "?view=tutor" : ""}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});

beforeEach(() => {
  vi.clearAllMocks(); queries = []; enrolled = true; dbError = null; preMigration = false; correct = [];
  bank = { data: [{ title: "1.1: Made up", prompt: "Print 1.", starter: "x = 1\n\n" }, { title: "1.2: Also made up", prompt: "Print 2.", starter: null }], error: null };
  mocks.getRequestUser.mockResolvedValue(user);
  mocks.getRecorderUser.mockResolvedValue({ ...user, id: "tutor-id", role: "executive" });
  mocks.announce.mockResolvedValue(true);
  rpc.mockResolvedValue({ data: null, error: null });
  mocks.getAdminClient.mockReturnValue({ rpc, from: (table: string) => {
    const q: Query = { table, filters: {}, select: "" }; queries.push(q);
    const result = () => table === "python_question_bank" ? bank : ({ error: dbError ?? (preMigration && /(?:language|code_comments)/.test(q.select)
      ? {code:"42703",message:"column class_exercise_questions.language does not exist"} : null), data: table === "course_classes" ? lesson
      : table === "course_enrollments" ? (enrolled ? { id: "enrolled" } : null)
      : table === "class_exercise_rooms" ? { current_question_id: questionId, announced_at: "2026-09-13" }
      : table === "class_exercise_questions" ? [{ id: questionId, class_id: classId, number: 1, prompt: "Hello", opened_at: "2026-09-13T20:00:00Z", closes_at: "2026-09-13T20:03:00Z", stopped_at: null }]
      : table === "class_exercise_submissions" && q.filters.status === "correct" ? correct.map(id => ({ student_id: id }))
      : table === "class_exercise_submissions" ? ["student-id", "someone-else"].filter(id => !q.filters.student_id || q.filters.student_id === id).map((id, index) => ({ id: `submission-${index}`, question_id: questionId, student_id: id, answer: "private code", status: "pending", attempt: 1, ...(q.select.includes("app_users") ? { student: { full_name: "Student Name", email: "private@example.test" } } : {}) })) : [] });
    const builder = {
      select: (value: string) => { q.select = value; return builder; },
      eq: (key: string, value: unknown) => { q.filters[key] = value; return builder; },
      in: (key: string, value: unknown) => { q.filters[key] = value; return builder; },
      order: () => builder, range: () => builder, limit: () => builder, maybeSingle: () => Promise.resolve(result()),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve),
    };
    return builder;
  } });
});

describe("private exercise endpoints", () => {
  it("filters students in the database and never embeds classmates' identities", async () => {
    const response = await studentGet(request(), context); const data = await response.json();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(data.submissions).toHaveLength(1);
    expect(data.submissions[0].student_id).toBe(user.id);
    const query = queries.find(q => q.table === "class_exercise_submissions")!;
    expect(query.filters.student_id).toBe(user.id); expect(query.select).not.toContain("app_users");
    expect(JSON.stringify(data)).not.toContain("someone-else");
  });
  it("tells students how many people are perfect on the current question, never who", async () => {
    expect((await (await studentGet(request(), context)).json()).perfectCount).toBe(0);
    correct = ["someone-else", "third-student", "someone-else"];
    const data = await (await studentGet(request(), context)).json();
    expect(data.perfectCount).toBe(2);
    expect(JSON.stringify(data)).not.toMatch(/someone-else|third-student/);
    const query = queries.findLast(q => q.filters.status === "correct")!;
    expect(query.select).toBe("student_id");
    expect(query.filters.question_id).toBe(questionId);
  });
  it("gives the course tutor named submissions", async () => {
    const response = await tutorGet(request(), context); const data = await response.json();
    expect(response.status).toBe(200); expect(data.submissions).toHaveLength(2);
    expect(data.submissions[0].studentName).toBe("Student Name");
  });
  it("blocks an unrelated tutor, even if enrolled as a student", async () => {
    mocks.getRecorderUser.mockResolvedValue({ ...user, role: "executive" });
    expect((await tutorGet(request(), context)).status).toBe(403);
    expect(queries.some(q => q.table === "class_exercise_submissions")).toBe(false);
  });
  it("allows the co-tutor and leadership Shadows to manage", async () => {
    for (const actor of [{ ...user, id: "co-tutor-id", role: "executive" }, { ...user, role: "CEO Shadow" }]) {
      mocks.getRecorderUser.mockResolvedValue(actor);
      expect((await tutorGet(request(), context)).status).toBe(200);
    }
  });
  it("rejects non-enrolled students and expired sessions without reading answers", async () => {
    enrolled = false;
    expect((await studentGet(request(), context)).status).toBe(403);
    mocks.getRequestUser.mockResolvedValue(null);
    expect((await studentGet(request(), context)).status).toBe(401);
    mocks.getRecorderUser.mockResolvedValue(null);
    expect((await tutorGet(request(), context)).status).toBe(401);
    expect(queries.some(q => q.table === "class_exercise_submissions")).toBe(false);
  });
  it("fails closed on database lookup failures", async () => {
    dbError = { message: "database unavailable" };
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await studentGet(request(), context)).status).toBe(500);
    expect(rpc).not.toHaveBeenCalled(); quiet.mockRestore();
  });
  it("ignores a forged student identity and preserves the exact answer", async () => {
    const answer = "\n\tdef hi():\n    return 1\n";
    const response = await studentPost(request({ action: "submit", id: questionId, questionId, answer, student_id: "someone-else" }), context);
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("class_exercise_action", expect.objectContaining({ p_actor: user.id, p_action: "submit", p_input: expect.objectContaining({ answer }) }));
  });
  it("rejects grading/stop/announcement RPC actions on the student endpoint", async () => {
    for (const action of ["grade", "publish", "stop", "timer", "announce", "finish_announcement"]) expect((await studentPost(request({ action }), context)).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("returns database deadline failures as a conflict", async () => {
    rpc.mockResolvedValue({ error: { code: "P0001", message: "This question is closed." } });
    const response = await studentPost(request({ action: "submit", id: questionId, questionId, answer: "Hi" }), context);
    expect(response.status).toBe(409); expect((await response.json()).error).toContain("closed");
  });
  it("announces the stable class link only after claiming it", async () => {
    rpc.mockImplementation((_name, args) => Promise.resolve({ data: args.p_action === "claim_announcement" ? "2026-09-13T00:00:00Z" : null, error: null }));
    expect((await tutorPost(request({ action: "publish", id: questionId, prompt: "Hello", durationSeconds: 180 }), context)).status).toBe(200);
    const [courseId, content, options] = mocks.announce.mock.calls[0];
    expect(courseId).toBe("course"); expect(content("role123")).toContain(`<@&role123>`);
    expect(content("role123")).toContain(`/class-exercises/${classId}`);
    expect(content("role123")).not.toContain(questionId);
    expect(options.nonce.length).toBeLessThanOrEqual(25);
    mocks.announce.mockClear(); rpc.mockResolvedValue({ data: false, error: null });
    await tutorPost(request({ action: "announce" }), context); expect(mocks.announce).not.toHaveBeenCalled();
  });
  it("surfaces Discord failures after saving without losing the question", async () => {
    rpc.mockImplementation((_name, args) => Promise.resolve({ data: args.p_action === "claim_announcement" ? "claim" : null, error: null }));
    mocks.announce.mockResolvedValue(false);
    const response = await tutorPost(request({ action: "publish", id: questionId, prompt: "Hello", durationSeconds: 180 }), context);
    expect(response.status).toBe(502); expect((await response.json()).error).toContain("question is live");
    expect(rpc).toHaveBeenCalledWith("class_exercise_action", expect.objectContaining({ p_action: "finish_announcement", p_input: { claim: "claim", sent: false } }));
  });
  it("authorizes meeting tutor access server-side and never announces on publish", async () => {
    expect((await studentGet(request(undefined, true), context)).status).toBe(403);
    mocks.getRequestUser.mockResolvedValue({ ...user, id: "tutor-id", role: "executive" });
    const response = await studentPost(request({ action:"publish",id:questionId,prompt:"Write a loop.",durationSeconds:180,language:"python" }, true), context);
    expect(response.status).toBe(200);
    expect(mocks.announce).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith("class_exercise_action", expect.objectContaining({p_action:"publish",p_actor:"tutor-id"}));
  });
  it("does not trust student-provided validation status", async () => {
    const answer = "def test(\n";
    const response = await studentPost(request({ action:"submit",id:questionId,questionId,answer,syntaxValid:true }),context);
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("class_exercise_action",expect.objectContaining({p_input:expect.objectContaining({answer,syntaxValid:false})}));
  });
  it("keeps legacy exercise reads and grades working, but pauses Python publishing before migration", async () => {
    preMigration = true;
    const student = await studentGet(request(), context);
    expect(student.status).toBe(200);
    expect(await student.json()).toMatchObject({ pythonReady:false, submissions:[{ student_id:user.id }] });
    expect(queries.some(q => q.table==="class_exercise_submissions" && q.select.includes("code_comments"))).toBe(false);
    mocks.getRequestUser.mockResolvedValue({ ...user, id:"tutor-id", role:"executive" });
    const make = await studentPost(request({action:"publish",id:questionId,prompt:"Write Python",durationSeconds:180,language:"python"},true),context);
    expect(make.status).toBe(503);
    expect(rpc).not.toHaveBeenCalled();
    const mark = await studentPost(request({action:"grade",submissionId:questionId,status:"correct",feedback:"Good"},true),context);
    expect(mark.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("class_exercise_action",expect.objectContaining({p_action:"grade"}));
  });
});

describe("the Python question bank", () => {
  const verified = { email_verified_at: "2026-01-01T00:00:00Z" };
  const owner = { ...user, ...verified, id: "owner-id", email: "EthanXuCoder@gmail.com", role: "CEO" } as SessionUser;
  const founder = { ...user, ...verified, id: "founder-id", email: "founder@example.test", role: "founder" } as SessionUser;
  const tutor = { ...user, ...verified, id: "tutor-id", email: "tutor@example.test", role: "executive" } as SessionUser;
  const coTutor = { ...tutor, id: "co-tutor-id" } as SessionUser;
  const open = (account: SessionUser | null, actor = account) => {
    mocks.getRequestUser.mockResolvedValue(account); mocks.getRequestActor.mockResolvedValue(actor);
    return studentGet(new NextRequest(`https://learn.ethanyanxu.com/api/class-exercises/${classId}?view=tutor&outline=1`), context);
  };
  it("opens for its owner", async () => {
    const response = await open(owner);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([
      { title: "1.1: Made up", prompt: "Print 1.", starter: "x = 1\n\n" }, { title: "1.2: Also made up", prompt: "Print 2." },
    ]);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });
  it.each([
    ["another founder", founder, founder],
    ["the course's own tutor", tutor, tutor],
    ["a co-tutor", coTutor, coTutor],
    ["a student", user, user],
    ["a founder viewing the owner's account", owner, founder],
    ["the owner viewing a tutor's account", tutor, owner],
    ["an unverified account with the owner's address", { ...owner, email_verified_at: null }, { ...owner, email_verified_at: null }],
  ])("is refused to %s", async (_name, account, actor) => {
    const response = await open(account, actor);
    expect(response.status).toBe(403);
    expect(Object.keys(await response.json())).toEqual(["error"]);
    expect(queries.some(q => q.table === "python_question_bank")).toBe(false);
  });
  it.each([
    ["is empty", { data: [], error: null }],
    ["has no table yet", { data: null, error: { code: "PGRST205", message: "Could not find the table" } }],
  ])("sends an empty list, not an error, when the bank %s", async (_name, state) => {
    bank = state;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await open(owner);
    expect(response.status).toBe(200); expect(await response.json()).toEqual([]);
    log.mockRestore();
  });
  it("needs a signed-in account", async () => expect((await open(null)).status).toBe(401));
  it("never goes to a student who leaves out the tutor view", async () => {
    mocks.getRequestUser.mockResolvedValue(user); mocks.getRequestActor.mockResolvedValue(user);
    const response = await studentGet(new NextRequest(`https://learn.ethanyanxu.com/api/class-exercises/${classId}?outline=1`), context);
    expect(JSON.stringify(await response.json())).not.toContain("Made up");
  });
  it("leaves other management and tutors able to run exercises", async () => {
    for (const account of [founder, tutor, coTutor]) {
      mocks.getRequestUser.mockResolvedValue(account);
      expect((await studentGet(request(undefined, true), context)).status).toBe(200);
    }
  });
});
