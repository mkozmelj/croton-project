import { describe, expect, it } from "vitest";
import type { Workout } from "./plan.js";
import { matchPlannedWorkout } from "./plan-match.js";

const TZ = "Europe/Ljubljana";

function workout(overrides: Partial<Workout>): Workout {
  return {
    date: "2026-09-22",
    start_time: "07:00",
    sport: "run",
    session_type: "run_threshold",
    brick_with_previous: false,
    title: "Tempo",
    duration_minutes: 45,
    intensity: "hard",
    steps: null,
    structure: [],
    targets: null,
    field_test: null,
    notes: null,
    ...overrides,
  };
}

// Tue 22 Sep 2026, 07:00 in Ljubljana, 42:36 of moving time.
const run = {
  id: 111,
  sport: "run",
  startedAt: new Date("2026-09-22T05:00:00Z"),
  durationSeconds: 2556,
};

const title = (w: Workout | undefined) => w?.title;

describe("matchPlannedWorkout", () => {
  it("matches the local day and a fitting sport, counting a trail run or brick as a run", () => {
    const workouts = [
      workout({ date: "2026-09-21", title: "Monday run" }),
      workout({ sport: "brick", title: "Brick" }),
      workout({ sport: "swim", title: "Swim" }),
    ];
    expect(title(matchPlannedWorkout({ ...run, sport: "trail_run" }, workouts, TZ))).toBe("Brick");
    expect(title(matchPlannedWorkout({ ...run, sport: "swim" }, workouts, TZ))).toBe("Swim");
    expect(
      matchPlannedWorkout({ ...run, sport: "bike" }, workouts.slice(0, 1), TZ),
    ).toBeUndefined();
  });

  it("uses the local day, not the UTC one", () => {
    // 23:30 UTC on the 21st is already the 22nd in Ljubljana.
    const late = { ...run, startedAt: new Date("2026-09-21T23:30:00Z") };
    expect(title(matchPlannedWorkout(late, [workout({})], TZ))).toBe("Tempo");
  });

  it("prefers the exact sport, then the closer start time", () => {
    const workouts = [
      workout({ sport: "brick", start_time: "07:00", title: "Brick" }),
      workout({ start_time: "18:00", title: "Evening run" }),
      workout({ start_time: "06:30", title: "Morning run" }),
    ];
    expect(title(matchPlannedWorkout(run, workouts, TZ))).toBe("Morning run");
  });

  it("skips a session another activity already fulfilled, but keeps its own", () => {
    const workouts = [
      workout({ title: "Taken", activity_id: 999 }),
      workout({ start_time: "18:00", title: "Free" }),
    ];
    expect(title(matchPlannedWorkout(run, workouts, TZ))).toBe("Free");
    expect(title(matchPlannedWorkout({ ...run, id: 999 }, workouts, TZ))).toBe("Taken");
  });

  it("compares with the active minutes, so a swim's wall rest doesn't count against it", () => {
    const swim = workout({
      sport: "swim",
      duration_minutes: 60,
      active_minutes: 20,
      title: "Swim",
    });
    // 15 minutes is under 40% of the whole hour, but 75% of the active time.
    const short = { ...run, sport: "swim", durationSeconds: 15 * 60 };
    expect(title(matchPlannedWorkout(short, [swim], TZ))).toBe("Swim");
  });

  it("matches any session on the same day, whatever the sport or duration", () => {
    const monday = [workout({ title: "Easy run", duration_minutes: 45 })];
    const skiTour = { ...run, sport: "backcountry_ski", durationSeconds: 4 * 60 * 60 };
    expect(title(matchPlannedWorkout(skiTour, monday, TZ))).toBe("Easy run");
    expect(title(matchPlannedWorkout({ ...run, durationSeconds: 10 * 60 }, monday, TZ))).toBe(
      "Easy run",
    );
    expect(matchPlannedWorkout(skiTour, [workout({ date: "2026-09-21" })], TZ)).toBeUndefined();
  });

  it("prefers a fitting sport, then a plausible duration, over the closer start time", () => {
    const workouts = [
      workout({ sport: "strength", start_time: "07:00", title: "Gym" }),
      workout({ start_time: "06:00", duration_minutes: 120, title: "Long run" }),
      workout({ start_time: "18:00", duration_minutes: 40, title: "Evening run" }),
    ];
    expect(title(matchPlannedWorkout(run, workouts, TZ))).toBe("Evening run");
    expect(title(matchPlannedWorkout(run, workouts.slice(0, 2), TZ))).toBe("Long run");
    const brick = [
      workout({ sport: "brick", duration_minutes: 120, title: "Brick" }),
      workout({ start_time: "07:00", duration_minutes: 120, title: "Long run" }),
    ];
    expect(
      title(matchPlannedWorkout({ ...run, sport: "bike", durationSeconds: 15 * 60 }, brick, TZ)),
    ).toBe("Brick");
  });
});
