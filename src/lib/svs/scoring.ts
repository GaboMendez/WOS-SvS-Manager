import type { DayKey, Submission, Weights } from "./types";

export function scoreFor(day: DayKey, s: Submission, w: Weights): number {
  if (day === "monday") {
    const minutes = s.mon_speedup_days * w.daysToMinutes;
    return (
      s.mon_normal_fc * w.normalFireCrystal +
      s.mon_refined_fc * w.refinedFireCrystal +
      minutes * w.constructionSpeedupMinute
    );
  }
  if (day === "tuesday") {
    const minutes = s.tue_speedup_days * w.daysToMinutes;
    return s.tue_shards * w.fireCrystalShard + minutes * w.researchSpeedupMinute;
  }
  return s.thu_speedup_days * w.trainingSpeedupDay;
}

export function requestsDay(day: DayKey, s: Submission): boolean {
  if (day === "monday") return s.requests_monday;
  if (day === "tuesday") return s.requests_tuesday;
  return s.requests_thursday;
}

/** Preferred half-hour slots ("HH:MM"); hour numbers from older imports expand to both halves. */
export function preferredSlots(day: DayKey, s: Submission): string[] {
  const times =
    (day === "monday" ? s.mon_hours : day === "tuesday" ? s.tue_hours : s.thu_hours) ?? [];
  return times.flatMap((t) => {
    if (typeof t === "string") return [t];
    const hh = String(t).padStart(2, "0");
    return [`${hh}:00`, `${hh}:30`];
  });
}

export function formatScore(n: number): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(n);
}
