---
title: "Comparing Baseline and Current Schedules in Python"
description: "Align two construction activity sets by a stable key in Python and compute start, finish, and duration variance in working days without being fooled by added or removed activities."
slug: comparing-baseline-and-current-schedules-in-python
type: article
breadcrumb: "Compare Baseline vs Current"
datePublished: 2026-07-15
dateModified: 2026-07-15
---

# Comparing Baseline and Current Schedules in Python

Two exports of the same construction schedule — the approved baseline and this month's update — look like they should line up row for row, but they never do. Activities get added as the design develops, dropped when scopes merge, and occasionally renumbered wholesale. This page solves one precise problem: **how to align two activity sets by a stable key and compute start, finish, and duration variance without being fooled by activities that were added or removed between the two snapshots**, so a variance number is only ever produced for a pair that genuinely represents the same work. Getting the comparison right is the whole basis of [schedule baseline variance](https://www.construction-automation.org/schedule-sync-integration/schedule-baseline-variance/) reporting inside [Schedule Sync & Critical Path Integration](https://www.construction-automation.org/schedule-sync-integration/): a variance computed against the wrong pair, or a fabricated variance for an activity that has no baseline, poisons every rollup and every time-impact claim downstream. It targets Python automation builders comparing typed activity records already parsed from [Primavera P6 export parsing](https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/) or [MS Project schedule parsing](https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/).

<figure class="diagram">
<svg class="diagram__svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 780 540" role="img" aria-label="Comparing two schedules: a baseline set and a current update set are indexed by activity_id, then split by set operations into matched activities in both, added activities only in the current update, and deleted activities only in the baseline; only matched pairs produce typed variance rows, while added and deleted activities are flagged with no variance to compute." fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" font-family="system-ui, sans-serif">
  <title>Aligning baseline and current schedules by a stable key</title>
  <desc>A top-down diagram. A baseline set of approved dates and a current update set both feed an index-by-activity_id stage that builds a dictionary keyed on the id. The index fans out into three set-operation chips: matched equals baseline intersect current in the middle, added equals current minus baseline on the right, and deleted equals baseline minus current on the left. Only the matched chip flows down into typed variance rows carrying start, finish, and duration variance in integer working days. The added and deleted chips route down and inward into a single flag box labelled no variance to compute, reconcile with the planner, because an activity present in only one schedule has nothing to subtract against.</desc>
  <!-- inputs -->
  <rect x="90" y="24" width="230" height="52" rx="8" stroke-width="1.5"/>
  <text x="205" y="46" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Baseline set</text>
  <text x="205" y="64" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">approved dates</text>
  <rect x="440" y="24" width="230" height="52" rx="8" stroke-width="1.5"/>
  <text x="555" y="46" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Current update set</text>
  <text x="555" y="64" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">this month's dates</text>
  <!-- to index -->
  <line x1="205" y1="76" x2="330" y2="130" stroke-width="1.5"/>
  <polygon points="326,124 335,129 326,134" fill="currentColor" stroke="none"/>
  <line x1="555" y1="76" x2="450" y2="130" stroke-width="1.5"/>
  <polygon points="454,124 445,129 454,134" fill="currentColor" stroke="none"/>
  <!-- index -->
  <rect x="260" y="132" width="260" height="56" rx="8" stroke-width="1.5"/>
  <text x="390" y="156" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Index by activity_id</text>
  <text x="390" y="174" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">dict keyed on stable id</text>
  <!-- fan to three chips -->
  <line x1="390" y1="188" x2="145" y2="246" stroke-width="1.5"/>
  <polygon points="149,240 140,246 149,251" fill="currentColor" stroke="none"/>
  <line x1="390" y1="188" x2="390" y2="246" stroke-width="1.5"/>
  <polygon points="385,246 395,246 390,254" fill="currentColor" stroke="none"/>
  <line x1="390" y1="188" x2="635" y2="246" stroke-width="1.5"/>
  <polygon points="631,240 640,246 631,251" fill="currentColor" stroke="none"/>
  <!-- deleted chip -->
  <rect x="30" y="248" width="230" height="54" rx="8" stroke-width="1.5" stroke-dasharray="5 4"/>
  <text x="145" y="270" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor" stroke="none">deleted</text>
  <text x="145" y="288" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">base &#8722; current</text>
  <!-- matched chip -->
  <rect x="290" y="248" width="200" height="54" rx="8" stroke-width="1.5"/>
  <text x="390" y="270" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor" stroke="none">matched</text>
  <text x="390" y="288" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">base &#8745; current</text>
  <!-- added chip -->
  <rect x="520" y="248" width="230" height="54" rx="8" stroke-width="1.5" stroke-dasharray="5 4"/>
  <text x="635" y="270" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor" stroke="none">added</text>
  <text x="635" y="288" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">current &#8722; base</text>
  <!-- matched to variance rows -->
  <line x1="390" y1="302" x2="390" y2="344" stroke-width="1.5"/>
  <polygon points="385,344 395,344 390,352" fill="currentColor" stroke="none"/>
  <rect x="250" y="352" width="280" height="64" rx="8" stroke-width="1.5"/>
  <text x="390" y="376" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Typed variance rows</text>
  <text x="390" y="394" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">start / finish / duration</text>
  <text x="390" y="409" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">integer working days</text>
  <!-- added & deleted to flag -->
  <line x1="145" y1="302" x2="145" y2="481" stroke-width="1.5"/>
  <line x1="145" y1="481" x2="248" y2="481" stroke-width="1.5"/>
  <polygon points="248,476 248,486 256,481" fill="currentColor" stroke="none"/>
  <line x1="635" y1="302" x2="635" y2="481" stroke-width="1.5"/>
  <line x1="635" y1="481" x2="532" y2="481" stroke-width="1.5"/>
  <polygon points="532,476 532,486 524,481" fill="currentColor" stroke="none"/>
  <rect x="256" y="456" width="268" height="52" rx="8" stroke-width="1.5" stroke-dasharray="5 4"/>
  <text x="390" y="479" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">No variance to compute</text>
  <text x="390" y="497" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">reconcile with planner</text>
</svg>
<figcaption>Indexing both schedules by a stable id splits them into three sets; only the intersection yields variance, while activities present in just one schedule are surfaced for reconciliation rather than silently zeroed.</figcaption>
</figure>

## Key Rules and Specification

A comparison is only trustworthy if it refuses to invent data. These rules govern every run:

- **Join on the stable key.** The `activity_id` is minted at baseline and preserved across updates; it is the only field safe to align on. Names, WBS paths, and row order all drift between exports.
- **Compute the symmetric difference explicitly.** Intersection gives matched pairs; `current − baseline` gives added activities; `baseline − current` gives deleted ones. All three sets are outputs, not internal details — the added and deleted sets are the reconciliation report.
- **Never null-fill an unmatched activity.** An added activity has no baseline dates, so it has no variance; a deleted one has no current dates. Substituting a zero fabricates an on-time result that hides real scope change.
- **Measure in working days.** Variance is an integer count of working days on the project calendar, not calendar days, so a slip across a weekend is not over-reported.
- **Fix the sign convention.** A positive variance means the current date is *later* than baseline — a slip. Keep the convention identical for start, finish, and duration so a report never mixes signs.
- **Reject duplicate keys.** If either schedule contains a repeated `activity_id`, the index is ambiguous; raise before comparing rather than letting one row silently overwrite another.

| Set operation | Definition | Yields | What to do |
|---------------|-----------|--------|------------|
| Intersection | `id` in both schedules | Matched pairs | Compute variance rows |
| Current − baseline | `id` only in current | Added activities | Flag; no baseline to vary against |
| Baseline − current | `id` only in baseline | Deleted activities | Flag; work removed or merged |
| Duplicate key | `id` repeated in one set | Ambiguous index | Raise before comparing |

## Production Code Example

The comparator indexes each schedule into a dictionary keyed on `activity_id`, derives the three sets with plain set algebra, and builds a typed `VarianceRow` only for matched pairs. Working-day arithmetic uses the project calendar so a weekend never inflates a slip; pattern and precision details follow the standard [Python `decimal` documentation](https://docs.python.org/3/library/decimal.html).

```python
from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

logging.basicConfig(level=logging.INFO, format="%(levelname)-8s | %(message)s")
logger = logging.getLogger("schedule.compare")

Discipline = Literal["ARCH", "STR", "MEP", "CIV", "ELEC", "PLMB"]


@dataclass(frozen=True)
class ActivitySnapshot:
    """A typed activity from a parsed P6 (XER/XML) or MS Project (XML) export."""

    activity_id: str
    wbs_node: str
    discipline: Discipline
    start: datetime
    finish: datetime


class VarianceRow(BaseModel):
    """Start, finish, and duration variance for one matched activity pair."""

    model_config = ConfigDict(frozen=True)

    activity_id: str = Field(min_length=1, max_length=40)
    wbs_node: str
    start_variance_days: int      # + = current start later than baseline (a slip)
    finish_variance_days: int     # + = current finish later than baseline
    duration_variance_days: int   # + = activity is longer than at baseline


class ScheduleComparison(BaseModel):
    """The full result of comparing two schedules: variance plus scope changes."""

    model_config = ConfigDict(frozen=True)

    rows: list[VarianceRow]
    added_ids: list[str]          # in current only — no baseline to vary against
    deleted_ids: list[str]        # in baseline only — work removed or merged


def net_working_days(start: date, end: date, holidays: frozenset[date]) -> int:
    """Signed working-day count from start to end (Mon–Fri minus holidays)."""
    if start == end:
        return 0
    step = 1 if end > start else -1
    lo, hi = (start, end) if end > start else (end, start)
    days, cursor = 0, lo
    while cursor < hi:
        cursor += timedelta(days=1)
        if cursor.weekday() < 5 and cursor not in holidays:
            days += 1
    return days * step


def _index(activities: list[ActivitySnapshot], label: str) -> dict[str, ActivitySnapshot]:
    by_id = {a.activity_id: a for a in activities}
    if len(by_id) != len(activities):
        raise ValueError(f"duplicate activity_id in {label} schedule")
    return by_id


def compare_schedules(
    baseline: list[ActivitySnapshot],
    current: list[ActivitySnapshot],
    holidays: frozenset[date] = frozenset(),
) -> ScheduleComparison:
    """Align two schedules by activity_id and compute variance for matched pairs only."""
    base_by_id = _index(baseline, "baseline")
    curr_by_id = _index(current, "current")

    matched = base_by_id.keys() & curr_by_id.keys()
    added = curr_by_id.keys() - base_by_id.keys()
    deleted = base_by_id.keys() - curr_by_id.keys()

    if added:
        logger.info("added activities (no baseline): %s", sorted(added))
    if deleted:
        logger.info("deleted activities (no current): %s", sorted(deleted))

    rows: list[VarianceRow] = []
    for activity_id in sorted(matched):
        base, curr = base_by_id[activity_id], curr_by_id[activity_id]
        base_dur = net_working_days(base.start.date(), base.finish.date(), holidays)
        curr_dur = net_working_days(curr.start.date(), curr.finish.date(), holidays)
        rows.append(
            VarianceRow(
                activity_id=activity_id,
                wbs_node=curr.wbs_node,
                start_variance_days=net_working_days(
                    base.start.date(), curr.start.date(), holidays
                ),
                finish_variance_days=net_working_days(
                    base.finish.date(), curr.finish.date(), holidays
                ),
                duration_variance_days=curr_dur - base_dur,
            )
        )

    return ScheduleComparison(
        rows=rows, added_ids=sorted(added), deleted_ids=sorted(deleted)
    )


if __name__ == "__main__":
    def _dt(y: int, m: int, d: int) -> datetime:
        return datetime(y, m, d, 12, 0, tzinfo=timezone.utc)

    baseline = [
        ActivitySnapshot("A1000", "PROJ-014-STR-02", "STR", _dt(2026, 3, 2), _dt(2026, 3, 6)),
        ActivitySnapshot("A1010", "PROJ-014-STR-02", "STR", _dt(2026, 3, 9), _dt(2026, 3, 13)),
    ]
    current = [
        # A1000 finish slips from Fri to the next Tue: two working days, not four.
        ActivitySnapshot("A1000", "PROJ-014-STR-02", "STR", _dt(2026, 3, 2), _dt(2026, 3, 10)),
        # A1010 is gone (merged); A2000 is new (no baseline to vary against).
        ActivitySnapshot("A2000", "PROJ-014-MEP-01", "MEP", _dt(2026, 3, 16), _dt(2026, 3, 20)),
    ]
    result = compare_schedules(baseline, current)
    for row in result.rows:
        print(f"{row.activity_id}: finish {row.finish_variance_days:+d}d "
              f"duration {row.duration_variance_days:+d}d")
    print("added:", result.added_ids, "deleted:", result.deleted_ids)
```

The result object is deliberately three-part: the variance rows for reporting, and the added and deleted id lists so a planner can reconcile scope change before the numbers are trusted. Serializing it with `model_dump_json()` writes the whole comparison — variance and scope delta together — straight into the audit store.

## Common Mistakes and Gotchas

**Aligning by name or row order.** Zipping the two schedules together by position, or joining on activity name, is the classic failure. A single inserted activity shifts every subsequent row, so `zip` pairs each activity against its neighbour and reports a wall of fictional variance; a renamed activity joins against nothing. Index both sides into a dictionary keyed on `activity_id` and join on the key — the only field that survives a re-sequence or a rename.

**Ignoring added and removed activities.** Treating the comparison as a pure subtraction and iterating only the baseline (or only the current) list silently drops one side of the symmetric difference. Worse is null-filling: substituting a zero baseline for an added activity manufactures a spurious slip, while zeroing a deleted one hides removed scope. Surface both sets explicitly and hand them to reconciliation, exactly as the parent [schedule baseline variance](https://www.construction-automation.org/schedule-sync-integration/schedule-baseline-variance/) pipeline routes its added-and-deleted branch.

**Mixing calendars between the two snapshots.** If the baseline was built on a five-day week and the current update switched to six days, identical dates yield different working-day durations and a duration variance appears where no work changed. Confirm both schedules reference the same calendar and holiday set before comparing, and if the calendar genuinely changed, report that delta separately rather than letting it contaminate the duration numbers.

## Where This Fits in the Pipeline

This comparator is the alignment stage of [schedule baseline variance](https://www.construction-automation.org/schedule-sync-integration/schedule-baseline-variance/) under [Schedule Sync & Critical Path Integration](https://www.construction-automation.org/schedule-sync-integration/). Upstream, both schedules arrive as typed records from [Primavera P6 export parsing](https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/) or [MS Project schedule parsing](https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/). Downstream, the matched variance rows roll up the WBS and route by severity, while the added and deleted sets feed reconciliation. A clean date comparison is also the precondition for [detecting out-of-sequence progress](https://www.construction-automation.org/schedule-sync-integration/schedule-baseline-variance/detecting-out-of-sequence-progress-in-schedule-updates/): you cannot judge whether an activity progressed ahead of its predecessors until you have reliably matched it to the same activity in the prior snapshot.

## Frequently Asked Questions

<details class="faq-item">
<summary>Why not just <code>zip</code> the two schedules together?</summary>

Because `zip` pairs by position, and the two exports are almost never in the same order or the same length. One activity added near the top shifts every row below it, so `zip` compares each activity against a different one and reports variance that is entirely an artefact of ordering. Indexing both into dictionaries keyed on `activity_id` and joining on the key is the only alignment that survives insertion, deletion, and re-sorting.

</details>

<details class="faq-item">
<summary>What should happen to an activity that only exists in the current update?</summary>

It goes into the added set and gets no variance row. An activity with no baseline has nothing to be compared against, so any number you compute for it is fabricated. The right move is to surface it for reconciliation — a planner confirms it is genuinely new scope rather than a renumbered old activity — before it influences any rollup.

</details>

<details class="faq-item">
<summary>Why measure duration in working days rather than calendar days?</summary>

Because a construction activity's duration is the number of days crews actually work, and slip is judged the same way. A finish that moves from Friday to Monday is one working day late, not three. Computing every start, finish, and duration difference with a working-day count against the project calendar keeps the comparison aligned with how the schedule tool itself calculates dates.

</details>

<details class="faq-item">
<summary>How do I tell a renumbered activity apart from a genuine add and delete?</summary>

A wholesale ID renumber shows up as a large added set and an equally large deleted set at once — the same work appears on both sides under different ids. When you see that pattern, recover the tool's old-to-new ID crosswalk if it exists, or fuzzy-match the added and deleted sets on WBS node plus name and dates, stamping the resulting confidence so the re-paired rows land in review rather than auto-publishing.

</details>

<details class="faq-item">
<summary>Should the comparison output the scope changes or just the variance?</summary>

Both, in one object. The variance rows answer "how far did matched work move," and the added and deleted lists answer "what work changed shape." Emitting them together means a reviewer sees, in a single record, that a WBS node's apparent improvement was really an activity being deleted rather than accelerated — a distinction that a variance-only report hides.

</details>

## Related

- [Schedule Baseline Variance](https://www.construction-automation.org/schedule-sync-integration/schedule-baseline-variance/)
- [Detecting Out-of-Sequence Progress in Schedule Updates](https://www.construction-automation.org/schedule-sync-integration/schedule-baseline-variance/detecting-out-of-sequence-progress-in-schedule-updates/)
- [Primavera P6 Export Parsing](https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/)
- [MS Project Schedule Parsing](https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/)
- [Critical Path Delta Detection](https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/)

← Back to [Schedule Baseline Variance](https://www.construction-automation.org/schedule-sync-integration/schedule-baseline-variance/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Compare a baseline and current construction schedule in Python",
  "description": "Index two activity sets by a stable activity_id key, derive matched, added, and deleted activities with set algebra, and compute start, finish, and duration variance in working days only for genuinely matched pairs.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Index both schedules by activity_id",
      "text": "Build a dictionary keyed on the stable activity_id for each schedule and raise if either contains a duplicate id, so the join is unambiguous.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/schedule-baseline-variance/comparing-baseline-and-current-schedules-in-python/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Derive the symmetric difference",
      "text": "Intersect the two key sets for matched pairs and subtract them for added and deleted activities, surfacing both scope-change sets as explicit outputs.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/schedule-baseline-variance/comparing-baseline-and-current-schedules-in-python/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Compute variance for matched pairs only",
      "text": "For each matched activity compute start, finish, and duration variance as integer working-day counts on the project calendar, never null-filling an unmatched activity.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/schedule-baseline-variance/comparing-baseline-and-current-schedules-in-python/#production-code-example"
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
      "name": "Why not just zip the two schedules together?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Because zip pairs by position, and the two exports are almost never in the same order or length. One activity added near the top shifts every row below it, so zip compares each activity against a different one and reports variance that is an artefact of ordering. Indexing both into dictionaries keyed on activity_id and joining on the key is the only alignment that survives insertion, deletion, and re-sorting."
      }
    },
    {
      "@type": "Question",
      "name": "What should happen to an activity that only exists in the current update?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "It goes into the added set and gets no variance row. An activity with no baseline has nothing to be compared against, so any number computed for it is fabricated. The right move is to surface it for reconciliation so a planner confirms it is genuinely new scope rather than a renumbered old activity before it influences any rollup."
      }
    },
    {
      "@type": "Question",
      "name": "Why measure duration in working days rather than calendar days?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Because an activity's duration is the number of days crews actually work, and slip is judged the same way. A finish that moves from Friday to Monday is one working day late, not three. Computing every start, finish, and duration difference with a working-day count against the project calendar keeps the comparison aligned with how the schedule tool calculates dates."
      }
    },
    {
      "@type": "Question",
      "name": "How do I tell a renumbered activity apart from a genuine add and delete?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "A wholesale ID renumber shows up as a large added set and an equally large deleted set at once, with the same work on both sides under different ids. When you see that pattern, recover the tool's old-to-new ID crosswalk if it exists, or fuzzy-match the added and deleted sets on WBS node plus name and dates, stamping the confidence so the re-paired rows land in review."
      }
    },
    {
      "@type": "Question",
      "name": "Should the comparison output the scope changes or just the variance?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Both, in one object. The variance rows answer how far matched work moved, and the added and deleted lists answer what work changed shape. Emitting them together means a reviewer sees that a WBS node's apparent improvement was really an activity being deleted rather than accelerated, a distinction a variance-only report hides."
      }
    }
  ]
}
</script>
