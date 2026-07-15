---
title: "Calculating Total Float Erosion Across Schedule Updates"
description: "Quantify total-float erosion per activity across construction schedule updates in Python: compute the per-activity float delta, classify severity, and route eroding paths by confidence bands before they hit zero float."
slug: calculating-total-float-erosion-across-schedule-updates
type: article
breadcrumb: "Calculate Total Float Erosion"
datePublished: 2026-07-15
dateModified: 2026-07-15
---

# Calculating Total Float Erosion Across Schedule Updates

An activity does not enter the critical path without warning — it spends the prior few updates bleeding total float, and every one of those days lost is a signal that nobody read. This page solves one precise problem: **how to quantify total-float erosion per activity across two schedule updates, so a path trending toward critical is flagged while it still has float to lose rather than the moment it hits zero.** The calculator takes the total-float value for each activity from two updates, computes the signed per-activity delta in integer working days, classifies how severe the erosion is, and routes each eroding activity by the site-canonical confidence bands onto a watch list. It is a companion operation inside [critical path delta detection](https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/) under [schedule sync integration](https://www.construction-automation.org/schedule-sync-integration/), turning delta detection from a report of what already went critical into an early warning of what is about to. It targets Python automation builders and schedulers who need float trends tracked activity by activity across a monthly update cycle.

<figure class="diagram">
<svg class="diagram__svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 720" role="img" aria-label="Total float erosion pipeline: a prior float map and a current float map feed a per-activity float delta computation in integer days, an erosion severity classifier sorts each activity into eroded to critical, near critical, or watch, and an identity confidence decision routes the record to an auto-routed erosion alert on the watch list, scheduler review, or quarantine." fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" font-family="system-ui, sans-serif">
  <title>Total float erosion pipeline</title>
  <desc>A top-down data-flow diagram. A prior float map and a current float map converge into a per-activity float delta computation, current minus prior in integer working days. The delta feeds an erosion severity classifier that fans out to three chips: eroded to critical when float is at or below zero, near critical when float is between zero and five days, and watch when the activity is still eroding with more than five days of float. The three chips converge into an identity confidence decision that routes three ways: at or above 0.92 auto-routes down to an erosion alert added to a critical-path watch list and on to the schedule impact log; the 0.75 to 0.92 band routes right to scheduler review; below 0.75 routes left to quarantine.</desc>
  <!-- inputs -->
  <rect x="70" y="24" width="250" height="50" rx="8" stroke-width="1.5"/>
  <text x="195" y="54" text-anchor="middle" font-size="12.5" font-weight="600" fill="currentColor" stroke="none">Prior float map</text>
  <rect x="400" y="24" width="250" height="50" rx="8" stroke-width="1.5"/>
  <text x="525" y="54" text-anchor="middle" font-size="12.5" font-weight="600" fill="currentColor" stroke="none">Current float map</text>
  <line x1="195" y1="74" x2="305" y2="112" stroke-width="1.5"/>
  <polygon points="300,104 309,107 301,114" fill="currentColor" stroke="none"/>
  <line x1="525" y1="74" x2="415" y2="112" stroke-width="1.5"/>
  <polygon points="419,104 411,114 409,105" fill="currentColor" stroke="none"/>
  <!-- delta -->
  <rect x="180" y="116" width="360" height="54" rx="8" stroke-width="1.5"/>
  <text x="360" y="140" text-anchor="middle" font-size="12.5" font-weight="600" fill="currentColor" stroke="none">Per-activity float delta</text>
  <text x="360" y="157" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">prior &#8722; current (int days)</text>
  <line x1="360" y1="170" x2="360" y2="204" stroke-width="1.5"/>
  <polygon points="355,204 365,204 360,212" fill="currentColor" stroke="none"/>
  <!-- severity -->
  <rect x="215" y="212" width="290" height="50" rx="8" stroke-width="1.5"/>
  <text x="360" y="242" text-anchor="middle" font-size="12.5" font-weight="600" fill="currentColor" stroke="none">Classify erosion severity</text>
  <!-- fan to chips -->
  <line x1="360" y1="262" x2="130" y2="298" stroke-width="1.5"/>
  <polygon points="127,290 136,293 127,300" fill="currentColor" stroke="none"/>
  <line x1="360" y1="262" x2="360" y2="298" stroke-width="1.5"/>
  <polygon points="355,298 365,298 360,306" fill="currentColor" stroke="none"/>
  <line x1="360" y1="262" x2="590" y2="298" stroke-width="1.5"/>
  <polygon points="584,290 593,293 584,300" fill="currentColor" stroke="none"/>
  <!-- chips -->
  <rect x="30" y="300" width="200" height="60" rx="8" stroke-width="1.5"/>
  <text x="130" y="326" text-anchor="middle" font-size="11.5" font-weight="700" fill="currentColor" stroke="none">eroded_to_critical</text>
  <text x="130" y="345" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">float &#8804; 0</text>
  <rect x="260" y="300" width="200" height="60" rx="8" stroke-width="1.5"/>
  <text x="360" y="326" text-anchor="middle" font-size="11.5" font-weight="700" fill="currentColor" stroke="none">near_critical</text>
  <text x="360" y="345" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">0 &lt; float &#8804; 5</text>
  <rect x="490" y="300" width="200" height="60" rx="8" stroke-width="1.5"/>
  <text x="590" y="326" text-anchor="middle" font-size="11.5" font-weight="700" fill="currentColor" stroke="none">watch</text>
  <text x="590" y="345" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">eroding, float &gt; 5</text>
  <!-- chips to diamond -->
  <line x1="130" y1="360" x2="330" y2="406" stroke-width="1.5"/>
  <line x1="360" y1="360" x2="360" y2="404" stroke-width="1.5"/>
  <polygon points="355,404 365,404 360,412" fill="currentColor" stroke="none"/>
  <line x1="590" y1="360" x2="390" y2="406" stroke-width="1.5"/>
  <!-- diamond -->
  <polygon points="360,406 468,458 360,510 252,458" stroke="#f59e0b" stroke-width="1.5"/>
  <text x="360" y="454" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">Identity</text>
  <text x="360" y="470" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">confidence?</text>
  <!-- down -->
  <line x1="360" y1="510" x2="360" y2="548" stroke-width="1.5"/>
  <polygon points="355,548 365,548 360,556" fill="currentColor" stroke="none"/>
  <text x="370" y="534" text-anchor="start" font-size="10" fill="currentColor" stroke="none">&#8805; 0.92</text>
  <!-- right -->
  <line x1="468" y1="458" x2="564" y2="458" stroke-width="1.5"/>
  <polygon points="564,453 564,463 572,458" fill="currentColor" stroke="none"/>
  <text x="516" y="450" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">0.75 – 0.92</text>
  <!-- left -->
  <line x1="252" y1="458" x2="132" y2="458" stroke-width="1.5"/>
  <polygon points="132,453 132,463 124,458" fill="currentColor" stroke="none"/>
  <text x="192" y="450" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">&lt; 0.75</text>
  <!-- auto box -->
  <rect x="235" y="556" width="250" height="52" rx="8" stroke-width="1.5"/>
  <text x="360" y="578" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Auto-route erosion alert</text>
  <text x="360" y="595" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">add to critical-path watch list</text>
  <line x1="360" y1="608" x2="360" y2="640" stroke-width="1.5"/>
  <polygon points="355,640 365,640 360,648" fill="currentColor" stroke="none"/>
  <!-- log -->
  <rect x="225" y="648" width="270" height="48" rx="8" stroke-width="1.5"/>
  <text x="360" y="677" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Schedule impact log</text>
  <!-- review -->
  <rect x="572" y="432" width="140" height="52" rx="8" stroke-width="1.5"/>
  <text x="642" y="456" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">Scheduler</text>
  <text x="642" y="472" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">review</text>
  <!-- quarantine -->
  <rect x="12" y="432" width="140" height="52" rx="8" stroke-width="1.5"/>
  <text x="82" y="463" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">Quarantine</text>
</svg>
<figcaption>Erosion is a signed day count: the classifier sorts each activity by how much float remains and how fast it is falling, and the confidence bands decide whether the alert auto-routes to the watch list, waits for a scheduler, or is quarantined.</figcaption>
</figure>

## Key Rules and Specification

Float erosion is a difference of two integer day counts, and the value is only meaningful under a few strict conventions:

- **Fix the sign convention once.** Erosion is `prior_float − current_float`. A positive result means float was *lost* (the activity moved toward critical); a negative result means float was *gained*. Pick this direction and hold it everywhere, because a flipped sign turns an improving activity into a false alarm and hides a real one.
- **Float and erosion are integer working days.** Total float is a whole-day difference of two CPM day indices, so the delta is an `int`. No `Decimal` or float appears in the day math; currency only enters later when a downstream stage prices a slip.
- **Severity is remaining float first, rate second.** An activity already at or below zero float is `eroded_to_critical`; one inside the near-critical window is `near_critical`; one still comfortable but losing float faster than the flag rate is `watch`. Remaining float decides urgency; erosion rate decides whether a comfortable activity is trending the wrong way.
- **Only compare activities present in both updates, keyed on the stable id.** An activity in one update only has no prior float to erode from. Join on the immutable `activity_id`, never the display name, so a rename is not read as an activity vanishing and reappearing.
- **One shared calendar.** Total float is counted in working days, so two updates computed on different calendars produce a spurious erosion for every activity. Reconcile to a single calendar before differencing.
- **Route by confidence and severity together.** A trusted, high-severity erosion auto-routes; a fuzzy identity match holds for review regardless of severity; a low-confidence pairing is quarantined so no watch-list alert fires against the wrong activity.

| Severity | Condition | Route (at ≥ 0.92 confidence) |
|----------|-----------|------------------------------|
| `eroded_to_critical` | `current_float ≤ 0` | auto_route |
| `near_critical` | `0 < current_float ≤ 5` | auto_route |
| `watch` | `current_float > 5` and `erosion ≥ 3` days | human_review |
| `stable` | float steady or improving | file_for_record |

## Production Code Example

The calculator takes the total-float value for each activity from two updates and produces a validated `FloatErosion` record carrying the signed delta and its severity. The record is a frozen Pydantic contract so the sign convention and the day-integer types are enforced at construction. Identity confidence is a bounded `Decimal` — the same site-canonical bands used across every routing decision — and it gates the watch-list alert.

```python
from __future__ import annotations

from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

ACTIVITY_ID_PATTERN = r"^[A-Z]{1,4}\d{3,5}$"    # stable key, e.g. MEP2210

NEAR_CRITICAL_DAYS = 5      # remaining float at or below this is near-critical
EROSION_FLAG_DAYS = 3       # losing this many float days in one update is material

AUTO_ROUTE = Decimal("0.92")     # site-canonical: >= 0.92 identity auto-routes
REVIEW_FLOOR = Decimal("0.75")   # 0.75-0.92 holds for a scheduler; < 0.75 quarantines

Severity = Literal["eroded_to_critical", "near_critical", "watch", "stable"]
RouteState = Literal["auto_route", "human_review", "quarantine", "file_for_record"]


class FloatErosion(BaseModel):
    """A signed, per-activity total-float change between two schedule updates."""

    model_config = ConfigDict(frozen=True)

    activity_id: str = Field(pattern=ACTIVITY_ID_PATTERN)
    prior_float_days: int
    current_float_days: int
    identity_confidence: Decimal = Field(ge=0, le=1)

    @property
    def erosion_days(self) -> int:
        # Positive == float LOST (trending toward critical). Sign fixed here, once.
        return self.prior_float_days - self.current_float_days

    @property
    def severity(self) -> Severity:
        cf = self.current_float_days
        if cf <= 0:
            return "eroded_to_critical"
        if cf <= NEAR_CRITICAL_DAYS:
            return "near_critical"
        if self.erosion_days >= EROSION_FLAG_DAYS:
            return "watch"
        return "stable"

    @property
    def route_state(self) -> RouteState:
        if self.severity == "stable":
            return "file_for_record"
        if self.identity_confidence < REVIEW_FLOOR:
            return "quarantine"
        if self.identity_confidence >= AUTO_ROUTE and self.severity in (
            "eroded_to_critical", "near_critical"
        ):
            return "auto_route"
        return "human_review"


def compute_float_erosion(
    prior_float: dict[str, int],
    current_float: dict[str, int],
    identity: dict[str, Decimal],
) -> list[FloatErosion]:
    """Quantify erosion for every activity in both updates; skip steady activities."""
    shared = prior_float.keys() & current_float.keys()
    records: list[FloatErosion] = []
    for aid in sorted(shared):
        record = FloatErosion(
            activity_id=aid,
            prior_float_days=prior_float[aid],
            current_float_days=current_float[aid],
            identity_confidence=identity.get(aid, Decimal("1.0")),
        )
        if record.severity != "stable":
            records.append(record)
    # Most urgent first: least remaining float, then fastest erosion.
    records.sort(key=lambda r: (r.current_float_days, -r.erosion_days))
    return records


if __name__ == "__main__":
    prior_float = {"STR1010": 8, "MEP2210": 12, "ELEC3100": 1, "CIV4000": 20}
    current_float = {"STR1010": 2, "MEP2210": 9, "ELEC3100": 0, "CIV4000": 19}
    identity = {"STR1010": Decimal("1.0"), "MEP2210": Decimal("0.88"),
                "ELEC3100": Decimal("1.0"), "CIV4000": Decimal("1.0")}
    for r in compute_float_erosion(prior_float, current_float, identity):
        print(f"{r.activity_id:<10} float {r.prior_float_days:>2} -> {r.current_float_days:<2} "
              f"(lost {r.erosion_days:>2}d)  {r.severity:<18} {r.route_state}")
```

The run flags `ELEC3100` as `eroded_to_critical` and auto-routes it, `STR1010` as `near_critical` and auto-routed, and `MEP2210` as a `watch` item that lands in scheduler review because its identity match scored `0.88` — inside the review band. `CIV4000`, losing a single day of float from a comfortable twenty, stays `stable` and never reaches the watch list. Serializing each record with `model_dump_json()` posts it to the audit store where the watch list lives.

## Common Mistakes and Gotchas

**Flipping the erosion sign.** Defining erosion as `current − prior` instead of `prior − current` inverts the meaning: an activity that lost six days of float now reports `−6`, reads as an improvement, and never fires. Worse, an activity that *gained* float shows a positive number and triggers a false alert. Fix the convention in one property — `prior_float − current_float`, positive means float lost — and let every consumer read it from there rather than re-deriving the subtraction and getting it backwards.

**Treating unbounded float on open ends as real.** An activity with no successors inherits float equal to the whole remaining project — an "open end" the network never constrains. Its float swings wildly between updates as the project finish moves, generating enormous phantom erosion that means nothing about that activity's urgency. Close open ends by linking every activity to a successor (ultimately the completion milestone) before computing float, or exclude open-ended activities from the erosion calculation so their meaningless swings do not swamp the watch list.

**Mixing calendars between the two updates.** Float is measured in working days, so if the prior update ran on a five-day calendar and the current one on a calendar that folded in a holiday week, every activity's float shifts by the calendar difference and the calculator reports wholesale erosion that reflects the calendar, not the schedule. Reconcile both float maps to one calendar and record which one, exactly as the sibling operation [detecting critical path changes between schedule updates](https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/detecting-critical-path-changes-between-schedule-updates/) requires, so the two analyses agree on the same day scale.

## Where This Fits in the Pipeline

Float erosion is the leading-indicator half of [critical path delta detection](https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/): where the sibling diff reports which activities have already entered or left the critical path, this calculator flags the ones bleeding float toward it, using the two float maps the same CPM pass produced. It shares its stable-key and calendar rules with [detecting critical path changes between schedule updates](https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/detecting-critical-path-changes-between-schedule-updates/), and every non-stable record it emits is persisted and priced by [schedule impact logging](https://www.construction-automation.org/schedule-sync-integration/schedule-impact-logging/), which ties the erosion to the approved change order or delayed RFI response driving it. The confidence bands used to route an erosion alert are the same `0.92` and `0.75` thresholds applied everywhere on the site, keeping the watch list's behavior consistent with the rest of the schedule pipeline.

## Frequently Asked Questions

<details class="faq-item">
<summary>Why track float erosion when delta detection already reports the critical path?</summary>

Because by the time an activity appears in the critical-path diff it has already gone critical — that is a lagging signal. Float erosion is the leading signal: it flags an activity while it still has float to lose, so a scheduler can intervene before the path flips. The two run on the same CPM results and complement each other, one reporting what changed and the other warning what is about to.

</details>

<details class="faq-item">
<summary>How is the erosion sign defined?</summary>

Erosion is `prior_float − current_float`, so a positive value means the activity lost float and is trending toward critical, and a negative value means it gained float. Fixing the convention in a single property keeps every downstream consumer consistent and prevents the classic bug where a flipped subtraction turns an improving activity into a false alarm.

</details>

<details class="faq-item">
<summary>What makes an activity "near critical" rather than just eroding?</summary>

Remaining float, not the rate of loss, decides urgency first. An activity within the near-critical window — five working days or fewer of total float, but still above zero — is one estimate revision from driving the finish, so it auto-routes at high confidence. An activity with plenty of float that is nonetheless shedding days faster than the flag rate is a `watch` item: worth a scheduler's eye, but not yet urgent.

</details>

<details class="faq-item">
<summary>Why do open-ended activities distort the calculation?</summary>

An activity with no successor is unconstrained on its finish, so the network assigns it float equal to the entire remaining project. That number moves every time the project finish moves, producing huge erosion swings that say nothing about the activity. Closing open ends by linking every activity through to the completion milestone — or excluding open ends from the calculation — keeps those meaningless swings off the watch list.

</details>

<details class="faq-item">
<summary>How do the confidence bands route an erosion alert?</summary>

They gate on identity, exactly as elsewhere on the site. A high-severity erosion whose activity was matched by a stable id at `0.92` or above auto-routes onto the watch list. A pairing recovered by a fuzzy match in the `0.75`–`0.92` band holds for a scheduler to confirm regardless of severity, and anything below `0.75` is quarantined so no alert fires against the wrong activity.

</details>

## Related

- [Critical Path Delta Detection](https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/)
- [Detecting Critical Path Changes Between Schedule Updates](https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/detecting-critical-path-changes-between-schedule-updates/)
- [Schedule Impact Logging](https://www.construction-automation.org/schedule-sync-integration/schedule-impact-logging/)
- [Primavera P6 Export Parsing](https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/)
- [Fallback Alert Routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/)

← Back to [Critical Path Delta Detection](https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Calculate total float erosion across construction schedule updates in Python",
  "description": "Compute the signed per-activity total-float delta between two updates in integer working days, classify erosion severity by remaining float and rate, and route each eroding activity onto a watch list by the site-canonical confidence bands.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Compute the per-activity float delta",
      "text": "For every activity present in both updates, subtract current total float from prior total float in integer working days so a positive value means float was lost.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/calculating-total-float-erosion-across-schedule-updates/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Classify erosion severity",
      "text": "Sort each activity into eroded to critical, near critical, watch, or stable using remaining float first and erosion rate second.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/calculating-total-float-erosion-across-schedule-updates/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Route the erosion alert by confidence",
      "text": "Auto-route a high-severity erosion whose activity matched at 0.92 or above, hold a fuzzy match between 0.75 and 0.92 for scheduler review, and quarantine anything below 0.75.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/calculating-total-float-erosion-across-schedule-updates/#production-code-example"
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
      "name": "Why track float erosion when delta detection already reports the critical path?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "By the time an activity appears in the critical-path diff it has already gone critical, which is a lagging signal. Float erosion is the leading signal: it flags an activity while it still has float to lose, so a scheduler can intervene before the path flips. The two run on the same CPM results and complement each other."
      }
    },
    {
      "@type": "Question",
      "name": "How is the erosion sign defined?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Erosion is prior_float minus current_float, so a positive value means the activity lost float and is trending toward critical, and a negative value means it gained float. Fixing the convention in a single property keeps every consumer consistent and prevents the bug where a flipped subtraction turns an improving activity into a false alarm."
      }
    },
    {
      "@type": "Question",
      "name": "What makes an activity near critical rather than just eroding?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Remaining float decides urgency first. An activity within the near-critical window of five working days or fewer but still above zero is one estimate from driving the finish, so it auto-routes at high confidence. An activity with plenty of float that is shedding days faster than the flag rate is a watch item, worth a scheduler's eye but not yet urgent."
      }
    },
    {
      "@type": "Question",
      "name": "Why do open-ended activities distort the calculation?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "An activity with no successor is unconstrained on its finish, so the network assigns it float equal to the entire remaining project. That number moves every time the project finish moves, producing huge erosion swings that say nothing about the activity. Closing open ends or excluding them keeps those meaningless swings off the watch list."
      }
    },
    {
      "@type": "Question",
      "name": "How do the confidence bands route an erosion alert?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "They gate on identity. A high-severity erosion whose activity was matched by a stable id at 0.92 or above auto-routes onto the watch list. A pairing recovered by a fuzzy match in the 0.75 to 0.92 band holds for a scheduler to confirm regardless of severity, and anything below 0.75 is quarantined so no alert fires against the wrong activity."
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
      "name": "Calculating Total Float Erosion Across Schedule Updates",
      "item": "https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/calculating-total-float-erosion-across-schedule-updates/"
    }
  ]
}
</script>
