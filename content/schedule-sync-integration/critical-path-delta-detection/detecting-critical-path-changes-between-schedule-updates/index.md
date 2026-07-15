---
title: "Detecting Critical Path Changes Between Schedule Updates"
description: "Diff the critical-activity set between two construction schedule updates in Python: classify each change as entered, left, longer, or shorter path using a stable activity key and a near-critical float threshold."
slug: detecting-critical-path-changes-between-schedule-updates
type: article
breadcrumb: "Detect Critical Path Changes"
datePublished: 2026-07-15
dateModified: 2026-07-15
---

# Detecting Critical Path Changes Between Schedule Updates

Two schedule updates from the same project, a month apart, describe the same work — but the set of activities driving the finish date has quietly changed, and nobody flagged it. This page solves one precise problem: **how to diff the critical-activity set between two updates and classify each change — an activity that entered the critical path, one that left it, and whether the overall path got longer or shorter — using a stable activity key so the comparison survives renamed and re-sequenced activities.** The classifier consumes a computed CPM result for each update and emits one typed record per changed activity plus a path-length verdict, so a project controls engineer sees exactly what moved between updates instead of re-reading the whole network. It is one operation inside [critical path delta detection](https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/) under [schedule sync integration](https://www.construction-automation.org/schedule-sync-integration/), and it targets Python automation builders who need the diff to be reproducible and keyed on identity, not on a display label that a scheduler edited last week.

<figure class="diagram">
<svg class="diagram__svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 440" role="img" aria-label="Diffing two critical sets: a prior critical set and a current critical set are matched by stable activity id, each change is classified, the two path lengths are compared, and the outputs are entered critical path, left critical path, path longer, and path shorter." fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" font-family="system-ui, sans-serif">
  <title>Critical-set diff and classification</title>
  <desc>A flow diagram. A prior critical set and a current critical set, each a small set of activity ids, feed a matcher that pairs activities by their stable activity id rather than by name. The matched pairs pass to a classify step that also compares the two project finish lengths. Four outputs fan out at the bottom: entered critical path (was off, now on), left critical path (was on, now off), path longer (finish later), and path shorter (finish earlier).</desc>
  <!-- prior -->
  <rect x="60" y="30" width="220" height="70" rx="8" stroke-width="1.5"/>
  <text x="170" y="56" text-anchor="middle" font-size="12.5" font-weight="600" fill="currentColor" stroke="none">Prior critical set</text>
  <text x="170" y="78" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">{A1000, A1010, A1030}</text>
  <!-- current -->
  <rect x="480" y="30" width="220" height="70" rx="8" stroke-width="1.5"/>
  <text x="590" y="56" text-anchor="middle" font-size="12.5" font-weight="600" fill="currentColor" stroke="none">Current critical set</text>
  <text x="590" y="78" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">{A1000, A1010, A1050}</text>
  <!-- matcher -->
  <rect x="280" y="140" width="200" height="56" rx="8" stroke-width="1.5"/>
  <text x="380" y="164" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Match by activity_id</text>
  <text x="380" y="181" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">(stable key)</text>
  <line x1="170" y1="100" x2="320" y2="138" stroke-width="1.5"/>
  <polygon points="314,130 324,133 316,140" fill="currentColor" stroke="none"/>
  <line x1="590" y1="100" x2="440" y2="138" stroke-width="1.5"/>
  <polygon points="444,130 436,140 434,131" fill="currentColor" stroke="none"/>
  <line x1="380" y1="196" x2="380" y2="232" stroke-width="1.5"/>
  <polygon points="375,232 385,232 380,240" fill="currentColor" stroke="none"/>
  <!-- classify -->
  <rect x="250" y="240" width="260" height="54" rx="8" stroke-width="1.5"/>
  <text x="380" y="263" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Classify each change</text>
  <text x="380" y="280" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">+ compare project finish length</text>
  <!-- fan-out -->
  <line x1="380" y1="294" x2="99" y2="356" stroke-width="1.5"/>
  <polygon points="97,348 106,351 96,357" fill="currentColor" stroke="none"/>
  <line x1="380" y1="294" x2="285" y2="356" stroke-width="1.5"/>
  <polygon points="281,348 290,352 282,358" fill="currentColor" stroke="none"/>
  <line x1="380" y1="294" x2="471" y2="356" stroke-width="1.5"/>
  <polygon points="466,352 475,348 476,358" fill="currentColor" stroke="none"/>
  <line x1="380" y1="294" x2="657" y2="356" stroke-width="1.5"/>
  <polygon points="652,352 661,348 662,358" fill="currentColor" stroke="none"/>
  <!-- outputs -->
  <rect x="14" y="358" width="170" height="66" rx="8" stroke-width="1.5"/>
  <text x="99" y="384" text-anchor="middle" font-size="11.5" font-weight="700" fill="currentColor" stroke="none">entered_cp</text>
  <text x="99" y="403" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">was off, now on</text>
  <rect x="200" y="358" width="170" height="66" rx="8" stroke-width="1.5"/>
  <text x="285" y="384" text-anchor="middle" font-size="11.5" font-weight="700" fill="currentColor" stroke="none">left_cp</text>
  <text x="285" y="403" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">was on, now off</text>
  <rect x="386" y="358" width="170" height="66" rx="8" stroke-width="1.5"/>
  <text x="471" y="384" text-anchor="middle" font-size="11.5" font-weight="700" fill="currentColor" stroke="none">path_longer</text>
  <text x="471" y="403" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">finish later</text>
  <rect x="572" y="358" width="170" height="66" rx="8" stroke-width="1.5"/>
  <text x="657" y="384" text-anchor="middle" font-size="11.5" font-weight="700" fill="currentColor" stroke="none">path_shorter</text>
  <text x="657" y="403" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">finish earlier</text>
</svg>
<figcaption>The diff pairs activities by their stable id, classifies each membership change, and compares the two project finish lengths to report whether the driving path grew or shrank.</figcaption>
</figure>

## Key Rules and Specification

A critical-set diff is trustworthy only when it compares like with like. These rules govern every comparison:

- **Key on the stable activity id, never the name.** The comparison must join the two updates on the scheduling tool's immutable `activity_id`. Display names get edited between updates — "Pour Level 3 slab" becomes "L3 slab pour" — and a name-keyed diff would report the same activity as one that left the path and a different one that entered it.
- **A membership change has exactly one direction.** For each activity present in both updates, it either `entered_cp` (was off the critical path, now on), `left_cp` (was on, now off), or is unchanged. An id present in only one update is a churn signal handled separately, not a membership change.
- **Compare the path length, not just membership.** Two updates can share an identical critical set while the project finish moves, because a critical activity's duration grew. Report `path_longer` or `path_shorter` from the two `project_finish` values so a slip with no membership change is still visible.
- **Honour a near-critical threshold.** An activity sitting at one or two days of total float is one estimate away from critical. Surface those within a `NEAR_CRITICAL_DAYS` window so a path about to flip is reported before it does, rather than treated as a non-event.
- **Both updates must share a calendar.** Total float is counted in working days, so the two `CpmResult` objects are only comparable when they were computed against the same working calendar. Reconcile the calendar before diffing.
- **The diff is a pure function.** Given the same two results it returns the identical classification, so a broker retry is a no-op and the audit record is reproducible.

| Classification | Trigger | Reported from |
|----------------|---------|---------------|
| `entered_cp` | `id ∉ prior_critical` and `id ∈ current_critical` | Per-activity membership |
| `left_cp` | `id ∈ prior_critical` and `id ∉ current_critical` | Per-activity membership |
| `near_critical` | `0 < current_float ≤ NEAR_CRITICAL_DAYS` | Per-activity float |
| `path_longer` | `current.project_finish > prior.project_finish` | Whole-schedule length |
| `path_shorter` | `current.project_finish < prior.project_finish` | Whole-schedule length |

## Production Code Example

The classifier below builds on a `CpmResult` — the early/late dates, total float, and project finish already computed for each update. It is deliberately narrow: it does not re-run CPM, it diffs two results. Each change becomes a frozen Pydantic record keyed on the stable `activity_id`, so an invalid classification raises at construction rather than corrupting a report downstream. Durations and float are integer working days throughout; the only reason `Decimal` would appear here is money, and this stage carries none.

```python
from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from pydantic import BaseModel, Field

ACTIVITY_ID_PATTERN = r"^[A-Z]{1,4}\d{3,5}$"   # stable key, e.g. STR1010
NEAR_CRITICAL_DAYS = 2                          # float at or below this is one estimate from critical

ChangeKind = Literal["entered_cp", "left_cp", "near_critical"]
PathTrend = Literal["path_longer", "path_shorter", "path_unchanged"]


@dataclass(frozen=True)
class CpmResult:
    """The minimum CPM output this diff needs from each update."""
    total_float: dict[str, int]     # int working days per activity_id
    project_finish: int             # int working days from data date

    def critical_set(self) -> set[str]:
        return {aid for aid, tf in self.total_float.items() if tf <= 0}


class CriticalPathChange(BaseModel):
    activity_id: str = Field(pattern=ACTIVITY_ID_PATTERN)
    kind: ChangeKind
    prior_float_days: int | None = None
    current_float_days: int | None = None


class CriticalPathDiff(BaseModel):
    prior_finish_days: int
    current_finish_days: int
    trend: PathTrend
    changes: list[CriticalPathChange]

    @property
    def finish_slip_days(self) -> int:
        return self.current_finish_days - self.prior_finish_days


def diff_critical_path(prior: CpmResult, current: CpmResult) -> CriticalPathDiff:
    """Classify every critical-path membership change, keyed on the stable activity id."""
    prior_crit = prior.critical_set()
    curr_crit = current.critical_set()
    changes: list[CriticalPathChange] = []

    # Only activities present in BOTH updates are real membership changes;
    # an id in one update only is churn, resolved before this function runs.
    shared = prior.total_float.keys() & current.total_float.keys()
    for aid in sorted(shared):
        was, now = aid in prior_crit, aid in curr_crit
        pf, cf = prior.total_float[aid], current.total_float[aid]
        if not was and now:
            changes.append(CriticalPathChange(
                activity_id=aid, kind="entered_cp",
                prior_float_days=pf, current_float_days=cf))
        elif was and not now:
            changes.append(CriticalPathChange(
                activity_id=aid, kind="left_cp",
                prior_float_days=pf, current_float_days=cf))
        elif not now and 0 < cf <= NEAR_CRITICAL_DAYS and cf < pf:
            # Not critical yet, but eroding toward it — surface early.
            changes.append(CriticalPathChange(
                activity_id=aid, kind="near_critical",
                prior_float_days=pf, current_float_days=cf))

    if current.project_finish > prior.project_finish:
        trend: PathTrend = "path_longer"
    elif current.project_finish < prior.project_finish:
        trend = "path_shorter"
    else:
        trend = "path_unchanged"

    return CriticalPathDiff(
        prior_finish_days=prior.project_finish,
        current_finish_days=current.project_finish,
        trend=trend,
        changes=changes,
    )


if __name__ == "__main__":
    # Update U01: A1030 drives the finish. Update U02: A1030 gained float,
    # A1050 went critical, and the project finish slipped four working days.
    prior = CpmResult(total_float={"A1000": 0, "A1010": 0, "A1030": 0, "A1050": 6},
                      project_finish=120)
    current = CpmResult(total_float={"A1000": 0, "A1010": 0, "A1030": 5, "A1050": 0},
                        project_finish=124)
    result = diff_critical_path(prior, current)
    print(f"trend={result.trend} slip={result.finish_slip_days}d")
    for change in result.changes:
        print(f"  {change.activity_id}: {change.kind} "
              f"({change.prior_float_days} -> {change.current_float_days} days float)")
```

The run reports `A1050` entering the critical path, `A1030` leaving it, a `path_longer` trend, and a four-day slip — the whole story of what moved between the two updates in four lines of output. Serializing `result.model_dump_json()` writes that story straight into the audit store, where [schedule impact logging](https://www.construction-automation.org/schedule-sync-integration/schedule-impact-logging/) attaches it to the change order or delayed RFI that caused it.

## Common Mistakes and Gotchas

**Diffing by activity name instead of id.** The single most common failure. When a scheduler renames an activity between updates, a name-keyed diff reports the old name as `left_cp` and the new name as `entered_cp`, inventing two phantom changes for one unchanged activity. Always join on the immutable `activity_id`; if the id itself churned — the activity was deleted and re-added — resolve the pairing with a fuzzy match before this function runs, and treat the recovered pair as review-band rather than trusting it outright.

**Ignoring near-critical activities within the float threshold.** Reporting only membership changes hides the activity sitting at one day of float that will flip on the next update's first slip. That activity is the early warning. The `near_critical` classification exists precisely so a path trending critical surfaces before it crosses zero; dropping it turns delta detection into a lagging indicator that only ever reports changes after they have already bitten the finish date.

**Calendar drift between the two updates.** If one update was computed on a five-day calendar and the other on a calendar that absorbed a holiday week, their float values are measured in different day scales and every activity appears to have gained or lost float. The diff then reports a flood of `near_critical` changes that reflect the calendar mismatch, not real erosion. Reconcile both `CpmResult` objects to one calendar before diffing, and record which calendar was used so the discrepancy is auditable.

## Where This Fits in the Pipeline

This diff is the classification step of [critical path delta detection](https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/), which is where the two `CpmResult` inputs are computed from parsed activity graphs. Upstream, the results come from the CPM pass over records produced by [Primavera P6 export parsing](https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/); downstream, each `CriticalPathChange` is priced and persisted by [schedule impact logging](https://www.construction-automation.org/schedule-sync-integration/schedule-impact-logging/), which links the movement to the approved change order or delayed RFI response that caused it. The companion operation on the same two results, [calculating total float erosion across schedule updates](https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/calculating-total-float-erosion-across-schedule-updates/), quantifies the float drift that this diff only flags. Keying on the stable activity id is what makes all three stages reconcile to the same audit record.

## Frequently Asked Questions

<details class="faq-item">
<summary>Why does the diff only consider activities present in both updates?</summary>

Because a membership change is only meaningful for an activity that exists on both sides. An id that appears in one update only is either genuinely new scope or the result of id churn — an activity deleted and re-added. Either way it is not an activity that "entered" or "left" the critical path, so it is resolved by the churn-and-identity check in the parent stage before this pure diff runs.

</details>

<details class="faq-item">
<summary>How is a longer or shorter path different from an activity entering the path?</summary>

They answer different questions. Membership tells you which activities now drive the finish; path length tells you whether the finish itself moved. The critical set can be identical between two updates while the project finish slips, because a critical activity's duration grew without changing which activities are critical. Reporting the trend from the two project-finish values catches that slip when membership alone would show nothing.

</details>

<details class="faq-item">
<summary>What is the near-critical threshold for?</summary>

It converts delta detection from a lagging to a leading indicator. An activity at one or two days of total float has not entered the critical path yet, but it is one estimate revision away. Flagging it with `near_critical` lets a scheduler act before the path flips, rather than being notified after the finish date has already moved. The window is configurable; a default of two working days catches imminent flips without drowning the report in noise.

</details>

<details class="faq-item">
<summary>Why key the comparison on activity id rather than the activity name?</summary>

Names are edited constantly between updates while the underlying activity is unchanged. A name-keyed diff sees the edit as one activity leaving and another entering the critical path, fabricating two changes from zero. The scheduling tool's immutable `activity_id` is the only key that survives a rename, so the diff joins on it and treats a genuinely changed id as churn to be resolved, not as a silent membership change.

</details>

<details class="faq-item">
<summary>Can I run this diff on more than two updates at once?</summary>

Run it pairwise on consecutive updates and chain the results. Each call compares one prior and one current `CpmResult`, so a sequence of monthly updates produces a series of diffs — U01 to U02, U02 to U03 — that together trace how the critical path migrated across the project. Keeping each call to exactly two updates keeps the classification unambiguous and the function pure.

</details>

## Related

- [Critical Path Delta Detection](https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/)
- [Calculating Total Float Erosion Across Schedule Updates](https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/calculating-total-float-erosion-across-schedule-updates/)
- [Schedule Impact Logging](https://www.construction-automation.org/schedule-sync-integration/schedule-impact-logging/)
- [Primavera P6 Export Parsing](https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/)
- [MS Project Schedule Parsing](https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/)

← Back to [Critical Path Delta Detection](https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Detect critical path changes between two schedule updates in Python",
  "description": "Diff the critical-activity set of two CPM results keyed on the stable activity id, classify each change as entered, left, or near critical, and compare the two project finish lengths to report a longer or shorter path.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Reduce each update to its critical set",
      "text": "From each update's CPM result take the activities with zero or negative total float as the critical set, keyed on the immutable activity id.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/detecting-critical-path-changes-between-schedule-updates/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Classify each membership change",
      "text": "For every activity present in both updates, record entered_cp, left_cp, or near_critical using a stable activity key and a near-critical float threshold.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/detecting-critical-path-changes-between-schedule-updates/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Compare the path length",
      "text": "Compare the two project finish values to report path_longer, path_shorter, or path_unchanged so a slip with no membership change is still surfaced.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/detecting-critical-path-changes-between-schedule-updates/#production-code-example"
    }
  ]
}
</script>

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "FAQPage",
  "mainEntity": [
    {
      "@type": "Question",
      "name": "Why does the diff only consider activities present in both updates?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "A membership change is only meaningful for an activity that exists on both sides. An id in one update only is either new scope or id churn — an activity deleted and re-added. Either way it is not an activity that entered or left the critical path, so it is resolved by the churn-and-identity check in the parent stage before this pure diff runs."
      }
    },
    {
      "@type": "Question",
      "name": "How is a longer or shorter path different from an activity entering the path?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Membership tells you which activities now drive the finish; path length tells you whether the finish moved. The critical set can be identical between two updates while the project finish slips because a critical activity's duration grew. Reporting the trend from the two project-finish values catches that slip when membership alone shows nothing."
      }
    },
    {
      "@type": "Question",
      "name": "What is the near-critical threshold for?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "It converts delta detection from a lagging to a leading indicator. An activity at one or two days of float has not entered the critical path yet but is one estimate revision away. Flagging it as near_critical lets a scheduler act before the path flips rather than after the finish date has already moved. The window is configurable, defaulting to two working days."
      }
    },
    {
      "@type": "Question",
      "name": "Why key the comparison on activity id rather than the activity name?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Names are edited between updates while the activity is unchanged. A name-keyed diff sees the edit as one activity leaving and another entering the critical path, fabricating two changes from zero. The immutable activity_id is the only key that survives a rename, so the diff joins on it and treats a genuinely changed id as churn to be resolved."
      }
    },
    {
      "@type": "Question",
      "name": "Can I run this diff on more than two updates at once?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Run it pairwise on consecutive updates and chain the results. Each call compares one prior and one current CPM result, so a sequence of monthly updates produces a series of diffs that together trace how the critical path migrated across the project. Keeping each call to exactly two updates keeps the classification unambiguous and the function pure."
      }
    }
  ]
}
</script>

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  "itemListElement": [
    {
      "@type": "ListItem",
      "position": 1,
      "name": "Home",
      "item": "https://www.construction-automation.org/"
    },
    {
      "@type": "ListItem",
      "position": 2,
      "name": "Schedule Sync & Critical Path Integration",
      "item": "https://www.construction-automation.org/schedule-sync-integration/"
    },
    {
      "@type": "ListItem",
      "position": 3,
      "name": "Critical Path Delta Detection",
      "item": "https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/"
    },
    {
      "@type": "ListItem",
      "position": 4,
      "name": "Detecting Critical Path Changes Between Schedule Updates",
      "item": "https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/detecting-critical-path-changes-between-schedule-updates/"
    }
  ]
}
</script>
