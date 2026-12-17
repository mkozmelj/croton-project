import { localDate, localMidnight } from "../utils/dates.js";
import { activeMinutes, plannedComparableSeconds, type Workout } from "./plan.js";

// Which planned workout a synced activity fulfilled. Used for the feedback questions
// (ADR-018) and to give the Strava activity the planned session's title and description.

// Plan sports that a synced activity of this sport fits best, best fit first. Only used to
// choose between several sessions on the same day: the day alone decides whether it matches.
const PLAN_SPORTS_FOR: Record<string, readonly string[]> = {
  run: ["run", "trail_run", "brick"],
  trail_run: ["trail_run", "run", "brick"],
  bike: ["bike", "brick"],
};

// Within this share of the planned duration it more likely was that session than another
// one on the same day.
const MIN_DURATION_SHARE = 0.4;
const MAX_DURATION_SHARE = 2.5;

export type MatchableActivity = {
  id: number;
  sport: string;
  startedAt: Date;
  durationSeconds: number;
  elapsedSeconds?: number | null;
};

// The planned workout this activity most likely was: any session on the same local day that
// no other activity fulfilled yet, whatever the sport or duration (a ski tour on a run day
// still counts). Among several, the one it was already matched to wins, then the closer
// sport, then a plausible duration, then the closer start time.
export function matchPlannedWorkout<T extends Workout>(
  activity: MatchableActivity,
  workouts: readonly T[],
  timeZone: string,
): T | undefined {
  const day = localDate(activity.startedAt, timeZone);
  const sports = PLAN_SPORTS_FOR[activity.sport] ?? [activity.sport];
  const startMinute =
    (activity.startedAt.getTime() - localMidnight(day, timeZone).getTime()) / 60_000;

  const scored = workouts.flatMap((workout) => {
    if (workout.date !== day) return [];
    const linked = workout.activity_id ?? null;
    if (linked !== null && linked !== activity.id) return [];
    const sportRank = sports.indexOf(workout.sport);
    return [
      {
        workout,
        rank: [
          linked === activity.id ? 0 : 1,
          sportRank === -1 ? sports.length : sportRank,
          plausibleDuration(workout, plannedComparableSeconds(activity)) ? 0 : 1,
          Math.abs(minuteOfDay(workout.start_time) - startMinute),
        ],
      },
    ];
  });
  scored.sort((a, b) => compareRanks(a.rank, b.rank));
  return scored[0]?.workout;
}

function plausibleDuration(workout: Workout, durationSeconds: number): boolean {
  // A brick is one plan entry for two activities, so either part is shorter than planned.
  if (workout.sport === "brick" || workout.duration_minutes <= 0) return true;
  // Strava's moving time leaves out rest, so it's compared with the active minutes (ADR-021).
  const share = durationSeconds / 60 / activeMinutes(workout);
  return share >= MIN_DURATION_SHARE && share <= MAX_DURATION_SHARE;
}

function minuteOfDay(time: string): number {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

function compareRanks(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < a.length; i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}
