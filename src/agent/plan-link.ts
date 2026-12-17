import type { Logger } from "pino";
import type { Activity } from "../db/activities.js";
import type { TrainingPlanStore } from "../db/training-plans.js";
import type { StravaClient } from "../integrations/strava/client.js";
import { planBlock, withPlanBlock } from "../integrations/strava/plan-description.js";
import { completionStatus, plannedComparableSeconds, type Workout } from "../training/plan.js";
import { matchPlannedWorkout } from "../training/plan-match.js";
import { localDate, weekStart } from "../utils/dates.js";

type LinkerDeps = {
  plans: Pick<TrainingPlanStore, "forWeek" | "setMatch">;
  strava: Pick<StravaClient, "updateActivity">;
  // False until the athlete grants `activity:write` (/reauth strava).
  canWrite: () => Promise<boolean>;
  timeZone: string;
  logger: Logger;
};

// Two steps, because they belong at opposite ends of a new activity's handling:
export type PlanLinker = {
  // Matches a new activity to the week's confirmed plan and records the match and the
  // session's status (ADR-021). Runs before anything reads the plan for this activity (the
  // coach's comment counts the week's done sessions), so the session already shows as done.
  // Returns the matched workout, or null when the activity wasn't a planned session.
  record(activity: Activity): Promise<Workout | null>;
  // Gives the Strava activity the plan/compliance description. Runs last, so a Strava API
  // failure can't hold back the Telegram messages.
  annotate(activity: Activity, workout: Workout): Promise<void>;
};

export function createPlanLinker(deps: LinkerDeps): PlanLinker {
  const log = deps.logger.child({ module: "plan-link" });

  return {
    async record(activity) {
      const stored = await deps.plans.forWeek(
        weekStart(localDate(activity.startedAt, deps.timeZone)),
      );
      if (!stored) return null;
      const matched = matchPlannedWorkout(activity, stored.plan.workouts, deps.timeZone);
      if (!matched || matched.id === undefined) return null;

      // Recorded before the Strava update, so a second activity that day can't take the same
      // session even if that update fails.
      const status = completionStatus(matched, plannedComparableSeconds(activity));
      if (matched.activity_id !== activity.id || matched.status !== status) {
        await deps.plans.setMatch(matched.id, activity.id, status);
      }
      log.info(
        { externalId: activity.externalId, workout: matched.title, status },
        "activity matched",
      );
      return { ...matched, activity_id: activity.id, status };
    },

    async annotate(activity, workout) {
      if (activity.source !== "strava") return;
      if (!(await deps.canWrite())) {
        log.info("no activity:write scope, Strava activity left as is");
        return;
      }
      const description = withPlanBlock(activity.notes, planBlock({ workout, activity }));
      const updated = await deps.strava.updateActivity(Number(activity.externalId), {
        description,
      });
      if (!updated) log.warn({ externalId: activity.externalId }, "activity gone before update");
    },
  };
}
