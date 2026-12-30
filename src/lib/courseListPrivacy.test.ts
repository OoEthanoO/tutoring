import { describe, expect, it } from "vitest";
import { withTutorEmailsFor } from "./courseListPrivacy";

const course = {
  title: "Grade 9 Science",
  created_by_name: "Tutor One",
  created_by_email: "one@example.com",
  co_tutor_name: "Tutor Two",
  co_tutor_email: "two@example.com",
};

describe("withTutorEmailsFor", () => {
  it("hides both tutors' emails from everyone but management, keeping their names", () => {
    expect(withTutorEmailsFor(course, { isManagement: false })).toEqual({
      ...course,
      created_by_email: null,
      co_tutor_email: null,
    });
  });

  it("leaves the course as it is for management", () => {
    expect(withTutorEmailsFor(course, { isManagement: true })).toEqual(course);
  });
});
