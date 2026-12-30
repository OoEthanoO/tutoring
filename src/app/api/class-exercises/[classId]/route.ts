import type { NextRequest } from "next/server";
import { exerciseIdValid } from "@/lib/classExercises";
import { getRequestActor, getRequestUser } from "@/lib/authServer";
import { canOpenQuestionBank } from "@/lib/questionBankAccess";
import { isAllowedRequestOrigin } from "@/lib/requestOrigin";
import { getExerciseAccess, readExerciseState, mutateExercise, exerciseJson, exerciseFailure, exerciseBody, ExerciseError } from "@/lib/classExercisesServer";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ classId: string }> };
export async function GET(request: NextRequest, context: Context) {
  try {
    const staff = request.nextUrl.searchParams.get("view") === "tutor";
    const review = request.nextUrl.searchParams.get("review");
    const access = await getExerciseAccess(await getRequestUser(request), (await context.params).classId, staff);
    if (staff && request.nextUrl.searchParams.get("outline") === "1") {
      if (!canOpenQuestionBank(await getRequestActor(request), access.user)) {
        throw new ExerciseError("The question bank is not available to this account.", 403);
      }
      const { intermediatePython } = await import("@/lib/intermediatePython");
      return exerciseJson(intermediatePython);
    }
    return exerciseJson(await readExerciseState(access, staff, exerciseIdValid(review) ? review : null));
  } catch (error) { return exerciseFailure(error); }
}
export async function POST(request: NextRequest, context: Context) {
  try {
    if (!isAllowedRequestOrigin(request)) throw new ExerciseError("Invalid request origin.", 403);
    const staff = request.nextUrl.searchParams.get("view") === "tutor";
    const review = request.nextUrl.searchParams.get("review");
    const access = await getExerciseAccess(await getRequestUser(request), (await context.params).classId, staff);
    const body = await exerciseBody(request);
    if (body.action === "announce") throw new ExerciseError("Meeting exercises do not send Discord announcements.");
    await mutateExercise(access, body, !staff, { announce: false });
    return exerciseJson(await readExerciseState(access, staff, exerciseIdValid(review) ? review : null));
  } catch (error) { return exerciseFailure(error); }
}
