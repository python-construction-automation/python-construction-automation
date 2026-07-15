---
title: "Detecting Out-of-Sequence Progress in Schedule Updates"
description: "Detect construction activities reporting progress before their predecessors complete in Python, honour FS, SS, FF, and SF relationships and lags, and route out-of-sequence violations by severity."
slug: detecting-out-of-sequence-progress-in-schedule-updates
type: article
breadcrumb: "Detect Out-of-Sequence Progress"
datePublished: 2026-07-15
dateModified: 2026-07-15
---

# Detecting Out-of-Sequence Progress in Schedule Updates

When a schedule update reports an activity as started or partly complete while the activity it logically depends on has not finished, the schedule has recorded **out-of-sequence progress** — work that happened, or was reported as happening, in an order the network logic says is impossible. This page solves one precise problem: **how to scan a schedule update, find every in-progress activity whose predecessors are not yet satisfied under the relationship graph, and route those violations by severity so a real logic break is escalated while a legitimately re-sequenced activity is not.** Out-of-sequence progress quietly corrupts two things at once: earned-value math credits progress that the plan says cannot exist, and the forward pass mis-computes the [critical path delta](https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/) because retained-logic and progress-override calculation modes disagree about what the remaining path even is. It sits alongside [schedule baseline variance](https://www.construction-automation.org/schedule-sync-integration/schedule-baseline-variance/) inside [Schedule Sync & Critical Path Integration](https://www.construction-automation.org/schedule-sync-integration/), consuming typed activity and relationship records from [Primavera P6 export parsing](https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/) or [MS Project schedule parsing](https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/). It targets Python automation builders enforcing schedule integrity before variance and earned-value numbers are trusted.

<figure class="diagram">
<svg class="diagram__svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 620" role="img" aria-label="Out-of-sequence detection: a schedule update's activities and relationship graph feed a scan that selects in-progress successors and checks each predecessor gate for its relationship type and lag; if the gating event has occurred the activity is in sequence, otherwise a violation is raised and routed by confidence and severity into quarantine, human review, a flag report, or escalation for a critical activity." fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" font-family="system-ui, sans-serif">
  <title>Detecting out-of-sequence progress and routing violations</title>
  <desc>A top-down flow. A schedule update carrying activities and a relationship graph feeds a stage that selects in-progress successors, defined as activities with an actual start and no actual finish. Each selected successor passes to a check-predecessor-gate stage that reads the relationship type — FS, SS, FF, or SF — and its lag. A decision diamond asks whether the gating event occurred: yes routes right to an in-sequence, no-violation box; no drops to a sequence-violation box. The violation fans out by confidence and severity into four outcomes: quarantine below 0.75 for re-logic noise, human review between 0.75 and 0.92, a flag report for a confident non-critical violation, and escalation for a confident violation on a critical activity.</desc>
  <!-- input -->
  <rect x="250" y="24" width="300" height="54" rx="8" stroke-width="1.5"/>
  <text x="400" y="46" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Schedule update</text>
  <text x="400" y="64" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">activities + relationship graph</text>
  <line x1="400" y1="78" x2="400" y2="112" stroke-width="1.5"/>
  <polygon points="395,112 405,112 400,120" fill="currentColor" stroke="none"/>
  <!-- select in-progress -->
  <rect x="270" y="120" width="260" height="52" rx="8" stroke-width="1.5"/>
  <text x="400" y="142" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Select in-progress successors</text>
  <text x="400" y="160" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">actual start, no actual finish</text>
  <line x1="400" y1="172" x2="400" y2="204" stroke-width="1.5"/>
  <polygon points="395,204 405,204 400,212" fill="currentColor" stroke="none"/>
  <!-- check gate -->
  <rect x="250" y="212" width="300" height="56" rx="8" stroke-width="1.5"/>
  <text x="400" y="234" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Check predecessor gate</text>
  <text x="400" y="252" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">FS / SS / FF / SF · honour lag</text>
  <line x1="400" y1="268" x2="400" y2="288" stroke-width="1.5"/>
  <polygon points="395,288 405,288 400,296" fill="currentColor" stroke="none"/>
  <!-- diamond -->
  <polygon points="400,296 505,356 400,416 295,356" stroke="#f59e0b" stroke-width="1.5"/>
  <text x="400" y="350" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Gating event</text>
  <text x="400" y="367" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">occurred?</text>
  <!-- yes -->
  <line x1="505" y1="356" x2="605" y2="356" stroke-width="1.5"/>
  <polygon points="605,351 605,361 613,356" fill="currentColor" stroke="none"/>
  <text x="555" y="348" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">yes</text>
  <rect x="615" y="330" width="165" height="52" rx="8" stroke-width="1.5"/>
  <text x="697" y="352" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">In sequence</text>
  <text x="697" y="369" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">no violation</text>
  <!-- no -->
  <line x1="400" y1="416" x2="400" y2="448" stroke-width="1.5"/>
  <polygon points="395,448 405,448 400,456" fill="currentColor" stroke="none"/>
  <text x="412" y="436" text-anchor="start" font-size="10" fill="currentColor" stroke="none">no · out of sequence</text>
  <!-- violation box -->
  <rect x="305" y="456" width="190" height="48" rx="8" stroke-width="1.5" stroke-dasharray="5 4"/>
  <text x="400" y="485" text-anchor="middle" font-size="12.5" font-weight="700" fill="currentColor" stroke="none">Sequence violation</text>
  <!-- fan to four outcomes -->
  <line x1="400" y1="504" x2="110" y2="536" stroke-width="1.5"/>
  <polygon points="114,530 105,536 115,541" fill="currentColor" stroke="none"/>
  <line x1="400" y1="504" x2="300" y2="536" stroke-width="1.5"/>
  <polygon points="304,530 295,536 305,541" fill="currentColor" stroke="none"/>
  <line x1="400" y1="504" x2="497" y2="536" stroke-width="1.5"/>
  <polygon points="493,530 502,536 493,541" fill="currentColor" stroke="none"/>
  <line x1="400" y1="504" x2="690" y2="536" stroke-width="1.5"/>
  <polygon points="686,530 695,536 686,541" fill="currentColor" stroke="none"/>
  <!-- outcome chips -->
  <rect x="20" y="540" width="180" height="58" rx="8" stroke-width="1.5" stroke-dasharray="5 4"/>
  <text x="110" y="563" text-anchor="middle" font-size="11.5" font-weight="700" fill="currentColor" stroke="none">quarantine</text>
  <text x="110" y="581" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">&lt; 0.75 · re-logic noise</text>
  <rect x="210" y="540" width="180" height="58" rx="8" stroke-width="1.5"/>
  <text x="300" y="563" text-anchor="middle" font-size="11.5" font-weight="700" fill="currentColor" stroke="none">human review</text>
  <text x="300" y="581" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">0.75 – 0.92</text>
  <rect x="400" y="540" width="180" height="58" rx="8" stroke-width="1.5"/>
  <text x="490" y="563" text-anchor="middle" font-size="11.5" font-weight="700" fill="currentColor" stroke="none">flag report</text>
  <text x="490" y="581" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">&#8805; 0.92 · non-critical</text>
  <rect x="600" y="540" width="180" height="58" rx="8" stroke-width="1.5"/>
  <text x="690" y="563" text-anchor="middle" font-size="11.5" font-weight="700" fill="currentColor" stroke="none">escalate</text>
  <text x="690" y="581" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">&#8805; 0.92 · critical</text>
</svg>
<figcaption>Only in-progress successors are checked, each against the gating event its relationship type demands; a confirmed violation routes by confidence first — quarantining likely re-logic noise — and by criticality second, escalating only a confident break on a critical activity.</figcaption>
</figure>

## Key Rules and Specification

Out-of-sequence detection is a graph problem with construction-specific gates. The rules:

- **Only in-progress successors can be out of sequence.** An activity that has not started cannot have progressed ahead of anything. Select activities with an actual start and no actual finish (or a percent-complete strictly between 0 and 100) before checking predecessors.
- **The gating event depends on the relationship type.** A finish-to-start (FS) predecessor gates the successor's *start* on the predecessor's *finish*; start-to-start (SS) gates start on start; finish-to-finish (FF) gates the successor's *finish* on the predecessor's finish; start-to-finish (SF) gates the successor's finish on the predecessor's start. Applying an FS rule to an SS link is the most common source of false positives.
- **Lag is part of the constraint, not decoration.** A relationship carries a lag in working days that can be negative (a lead). A lead legitimately permits overlap, so a successor starting before an FS predecessor finishes is not automatically a violation — the lead may allow it.
- **Re-logicked activities are not violations.** When a planner deliberately re-sequences work this period, the update legitimately shows progress against changed logic. Detections touching activities whose relationships changed are low-confidence and belong in review, not escalation.
- **Route by confidence, then severity.** Scores are site-canonical: **0.92 and above** is a confident detection, **0.75 to 0.92** goes to human review, and **below 0.75** quarantines. Among confident detections, a violation on a critical activity escalates while a non-critical one is flagged.

| Relationship | Gates successor's… | On predecessor's… | Violation when in-progress successor… |
|--------------|--------------------|-------------------|---------------------------------------|
| FS | start | finish | started, predecessor not finished |
| SS | start | start | started, predecessor not started |
| FF | finish | finish | finished, predecessor not finished |
| SF | finish | start | finished, predecessor not started |

## Production Code Example

The detector indexes activities by id, walks the relationship graph, and — for each relationship whose successor has reached the milestone the link gates — checks whether the predecessor's gating event has occurred. Lag and re-logic status feed a confidence score, and each violation carries its own routing decision.

```python
from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field

logging.basicConfig(level=logging.INFO, format="%(levelname)-8s | %(message)s")
logger = logging.getLogger("schedule.sequence")

RelType = Literal["FS", "SS", "FF", "SF"]
RouteAction = Literal["escalate_alert", "flag_report", "human_review", "quarantine"]

AUTO_ROUTE = Decimal("0.92")     # >= 0.92 -> confident detection
REVIEW_FLOOR = Decimal("0.75")   # 0.75–0.92 -> human review; < 0.75 -> quarantine


@dataclass(frozen=True)
class ActivityProgress:
    """An activity's reported progress from a parsed schedule update."""

    activity_id: str
    is_critical: bool
    actual_start: Optional[datetime]
    actual_finish: Optional[datetime]
    percent_complete: Decimal

    def started(self) -> bool:
        return self.actual_start is not None or self.percent_complete > 0

    def finished(self) -> bool:
        return self.actual_finish is not None or self.percent_complete >= 100


@dataclass(frozen=True)
class Relationship:
    """A precedence link. lag_days may be negative (a lead permitting overlap)."""

    predecessor_id: str
    successor_id: str
    rel_type: RelType
    lag_days: int = 0


class SequenceViolation(BaseModel):
    """One detected out-of-sequence progress event, carrying its routing decision."""

    model_config = ConfigDict(frozen=True)

    successor_id: str
    predecessor_id: str
    rel_type: RelType
    reason: str
    is_critical: bool
    confidence: Decimal = Field(ge=0, le=1, decimal_places=2)

    @property
    def route_state(self) -> RouteAction:
        if self.confidence < REVIEW_FLOOR:
            return "quarantine"
        if self.confidence < AUTO_ROUTE:
            return "human_review"
        return "escalate_alert" if self.is_critical else "flag_report"


def _violation_reason(rel: Relationship, pred: ActivityProgress, succ: ActivityProgress) -> str | None:
    """Return a reason if the relationship's gating event has not occurred, else None."""
    # FS and SS gate the successor's START on a predecessor event.
    if rel.rel_type == "FS" and succ.started() and not pred.finished():
        return "successor started before FS predecessor finished"
    if rel.rel_type == "SS" and succ.started() and not pred.started():
        return "successor started before SS predecessor started"
    # FF and SF gate the successor's FINISH on a predecessor event.
    if rel.rel_type == "FF" and succ.finished() and not pred.finished():
        return "successor finished before FF predecessor finished"
    if rel.rel_type == "SF" and succ.finished() and not pred.started():
        return "successor finished before SF predecessor started"
    return None


def _confidence(rel: Relationship, relogicked_ids: frozenset[str]) -> Decimal:
    """Score how sure we are the detection is a real logic break, not legitimate re-sequencing."""
    if rel.successor_id in relogicked_ids or rel.predecessor_id in relogicked_ids:
        return Decimal("0.70")   # logic changed this period -> likely a deliberate re-sequence
    if rel.lag_days < 0:
        return Decimal("0.80")   # a lead permits overlap -> a human must confirm the dates
    return Decimal("0.97")


def detect_out_of_sequence(
    activities: list[ActivityProgress],
    relationships: list[Relationship],
    relogicked_ids: frozenset[str] = frozenset(),
) -> list[SequenceViolation]:
    """Find every in-progress activity that has run ahead of its predecessors."""
    by_id = {a.activity_id: a for a in activities}
    violations: list[SequenceViolation] = []

    for rel in relationships:
        pred, succ = by_id.get(rel.predecessor_id), by_id.get(rel.successor_id)
        if pred is None or succ is None:
            logger.warning(
                "dangling relationship %s -> %s", rel.predecessor_id, rel.successor_id
            )
            continue

        reason = _violation_reason(rel, pred, succ)
        if reason is None:
            continue

        violations.append(
            SequenceViolation(
                successor_id=rel.successor_id,
                predecessor_id=rel.predecessor_id,
                rel_type=rel.rel_type,
                reason=reason,
                is_critical=succ.is_critical,
                confidence=_confidence(rel, relogicked_ids),
            )
        )
    return violations


if __name__ == "__main__":
    def _dt(y: int, m: int, d: int) -> datetime:
        return datetime(y, m, d, 12, 0, tzinfo=timezone.utc)

    activities = [
        # Formwork not finished, but the pour it gates has already started: FS break.
        ActivityProgress("A100", True, _dt(2026, 4, 6), None, Decimal("60")),
        ActivityProgress("A110", True, _dt(2026, 4, 8), None, Decimal("25")),
        # A wall started before its SS predecessor even began — but it was re-logicked.
        ActivityProgress("A200", False, None, None, Decimal("0")),
        ActivityProgress("A210", False, _dt(2026, 4, 9), None, Decimal("10")),
    ]
    relationships = [
        Relationship("A100", "A110", "FS", lag_days=0),
        Relationship("A200", "A210", "SS", lag_days=0),
    ]
    for v in detect_out_of_sequence(activities, relationships, relogicked_ids=frozenset({"A210"})):
        print(f"{v.successor_id}: {v.reason} (conf {v.confidence}) -> {v.route_state}")
```

Serializing each violation with `model_dump_json()` writes the detection, its reason, and its routing decision into the audit store, so a schedule reviewer sees not just *that* an activity is out of sequence but *why* and *how confident* the detector is.

## Common Mistakes and Gotchas

**Applying a finish-to-start rule to every link.** The most frequent false positive comes from treating all predecessors as FS. Two activities joined start-to-start are *meant* to run in parallel, so a successor that starts while the predecessor is still in progress is perfectly legal — flagging it buries the real FS breaks in noise. Branch on `rel_type` and check the gating event each link actually constrains, as the table above specifies. Finish-to-finish and start-to-finish links gate the successor's *finish*, not its start, and must not be checked until the successor completes.

**Treating every lag as zero.** A relationship with a negative lag is a lead, and a lead explicitly permits the successor to overlap its predecessor. Assuming zero lag turns every legitimate overlap into a violation. Read the lag off the relationship and let a lead lower the detection's confidence so it lands in review, where a scheduler can confirm the overlap is within the lead rather than beyond it, instead of escalating it as a hard break.

**Escalating legitimately re-logicked work.** When a planner deliberately re-sequences activities this period, progress against the new logic looks out-of-sequence relative to the old network but is entirely intentional. Feeding the set of re-logicked activities into the confidence score drops those detections into the review band, so a real logic error is escalated while a documented re-sequence is surfaced quietly for confirmation — the same confidence discipline the parent [schedule baseline variance](https://www.construction-automation.org/schedule-sync-integration/schedule-baseline-variance/) pipeline uses to gate its rollups.

## Where This Fits in the Pipeline

Out-of-sequence detection is a schedule-integrity check that runs before variance and earned value are trusted, under [Schedule Sync & Critical Path Integration](https://www.construction-automation.org/schedule-sync-integration/). It shares its inputs with [schedule baseline variance](https://www.construction-automation.org/schedule-sync-integration/schedule-baseline-variance/): both consume the typed activities and relationships parsed from [Primavera P6 export parsing](https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/) and [MS Project schedule parsing](https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/). Its output matters most to [critical path delta detection](https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/), because out-of-sequence progress is exactly what makes retained-logic and progress-override scheduling modes compute different critical paths — clearing or accounting for the violations first is what keeps the delta comparison meaningful. Escalated violations hand off to the alert router just as material variance does.

## Frequently Asked Questions

<details class="faq-item">
<summary>What exactly counts as out-of-sequence progress?</summary>

An activity reports progress — an actual start, or a percent-complete above zero — while a predecessor that its network logic depends on has not reached the state the relationship requires. For a finish-to-start link that means the predecessor has not finished; for start-to-start it means the predecessor has not started. The activity has effectively jumped ahead of its plan, which is why earned-value and critical-path calculations built on the network can no longer be trusted until it is reconciled.

</details>

<details class="faq-item">
<summary>Why check the relationship type instead of just comparing dates?</summary>

Because the same pair of dates is a violation under one relationship type and completely legal under another. A successor starting while its predecessor runs is a breach for a finish-to-start link but the intended behaviour for a start-to-start link. Only by branching on the relationship type — and honouring its lag — can the detector separate a genuine logic break from parallel work that the planner designed.

</details>

<details class="faq-item">
<summary>How are lags and leads handled?</summary>

The lag is read straight off the relationship in working days. A positive lag makes the gate stricter, and an out-of-sequence start against it is a clear violation. A negative lag is a lead that permits the successor to overlap its predecessor, so the detector lowers the confidence of any such detection into the review band, where a scheduler confirms whether the overlap stayed within the lead or genuinely ran ahead of it.

</details>

<details class="faq-item">
<summary>Won't deliberately re-sequenced work generate false alarms?</summary>

It would, if every detection were treated equally. That is why the set of activities whose logic changed this period feeds the confidence score: detections touching re-logicked activities score below the auto-route band and route to human review rather than escalation. A planner's intentional re-sequence is surfaced quietly for confirmation, while an undocumented logic break on a critical activity still escalates.

</details>

<details class="faq-item">
<summary>How does out-of-sequence progress affect the critical path?</summary>

Scheduling engines resolve out-of-sequence progress with either retained logic or progress override, and the two modes compute different remaining paths — retained logic holds the successor until its predecessor finishes, while progress override lets the started work continue. That divergence is what makes an unreconciled violation distort critical-path delta detection, so clearing or accounting for out-of-sequence progress first is a precondition for a trustworthy path comparison.

</details>

## Related

- [Schedule Baseline Variance](https://www.construction-automation.org/schedule-sync-integration/schedule-baseline-variance/)
- [Comparing Baseline and Current Schedules in Python](https://www.construction-automation.org/schedule-sync-integration/schedule-baseline-variance/comparing-baseline-and-current-schedules-in-python/)
- [Critical Path Delta Detection](https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/)
- [Primavera P6 Export Parsing](https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/)
- [MS Project Schedule Parsing](https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/)

← Back to [Schedule Baseline Variance](https://www.construction-automation.org/schedule-sync-integration/schedule-baseline-variance/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Detect out-of-sequence progress in a construction schedule update with Python",
  "description": "Select in-progress successors, check each predecessor gate against its FS, SS, FF, or SF relationship type and lag, and route confirmed out-of-sequence violations by confidence and severity.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Select in-progress successors",
      "text": "Index activities by id and keep only those with an actual start and no actual finish, or a percent complete strictly between zero and one hundred, since only started work can be out of sequence.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/schedule-baseline-variance/detecting-out-of-sequence-progress-in-schedule-updates/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Check the predecessor gate by relationship type",
      "text": "For each relationship branch on FS, SS, FF, or SF to test the gating event the link actually constrains, honouring the lag and treating a negative lag as a legitimate lead.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/schedule-baseline-variance/detecting-out-of-sequence-progress-in-schedule-updates/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Score confidence and route the violation",
      "text": "Lower confidence for leads and re-logicked activities, then route by the 0.92 and 0.75 bands so a confident violation on a critical activity escalates while re-logic noise quarantines.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/schedule-baseline-variance/detecting-out-of-sequence-progress-in-schedule-updates/#production-code-example"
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
      "name": "What exactly counts as out-of-sequence progress?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "An activity reports progress, an actual start or a percent complete above zero, while a predecessor its network logic depends on has not reached the state the relationship requires. For a finish-to-start link that means the predecessor has not finished; for start-to-start it means the predecessor has not started. The activity has jumped ahead of its plan, so earned-value and critical-path calculations can no longer be trusted until it is reconciled."
      }
    },
    {
      "@type": "Question",
      "name": "Why check the relationship type instead of just comparing dates?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Because the same pair of dates is a violation under one relationship type and legal under another. A successor starting while its predecessor runs is a breach for a finish-to-start link but the intended behaviour for a start-to-start link. Only by branching on the relationship type and honouring its lag can the detector separate a genuine logic break from parallel work the planner designed."
      }
    },
    {
      "@type": "Question",
      "name": "How are lags and leads handled?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The lag is read off the relationship in working days. A positive lag makes the gate stricter, so an out-of-sequence start against it is a clear violation. A negative lag is a lead that permits the successor to overlap its predecessor, so the detector lowers the confidence of such a detection into the review band, where a scheduler confirms whether the overlap stayed within the lead."
      }
    },
    {
      "@type": "Question",
      "name": "Won't deliberately re-sequenced work generate false alarms?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "It would if every detection were treated equally, which is why the set of activities whose logic changed this period feeds the confidence score. Detections touching re-logicked activities score below the auto-route band and route to human review rather than escalation, so a planner's intentional re-sequence is surfaced quietly while an undocumented break on a critical activity still escalates."
      }
    },
    {
      "@type": "Question",
      "name": "How does out-of-sequence progress affect the critical path?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Scheduling engines resolve out-of-sequence progress with either retained logic or progress override, and the two modes compute different remaining paths. Retained logic holds the successor until its predecessor finishes while progress override lets the started work continue, so an unreconciled violation distorts critical-path delta detection. Clearing or accounting for the violation first is a precondition for a trustworthy path comparison."
      }
    }
  ]
}
</script>
