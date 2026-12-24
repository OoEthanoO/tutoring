type HoursCourse = {
  unlisted?: boolean | null;
  is_completed?: boolean | null;
  completed_class_count?: number | null;
  course_classes?: { starts_at: string; duration_hours?: number | string | null }[] | null;
};

/**
 * Hours taught across the listed courses, by the same rules as the home and
 * impact pages (computeCoreTotals in impactStats.ts), so every page shows one
 * figure. Unlisted courses never count, even for management, who can see them.
 */
export const listedHoursTaught = (courses: HoursCourse[], nowMs: number): number => {
  let hours = 0;
  for (const course of courses) {
    if (course.unlisted === true) continue;
    const legacy = Number(course.completed_class_count ?? 0);
    if (course.is_completed && Number.isFinite(legacy) && legacy > 0) hours += legacy;
    for (const cls of course.course_classes ?? []) {
      const duration = Number(cls.duration_hours ?? 0);
      if (new Date(cls.starts_at).getTime() <= nowMs && Number.isFinite(duration)) hours += duration;
    }
  }
  return Math.round(hours);
};
