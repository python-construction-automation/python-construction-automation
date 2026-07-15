---
title: "Linking RFI Response Delays to Schedule Slippage"
description: "Correlate an RFI's SLA breach to downstream activity slippage in Python: timezone-aware response-latency math, business-day SLA handling, and a dependency-gated join to affected WBS activities' float loss."
slug: linking-rfi-response-delays-to-schedule-slippage
type: article
breadcrumb: "Link RFI Delays to Slippage"
datePublished: 2026-07-15
dateModified: 2026-07-15
---

# Linking RFI Response Delays to Schedule Slippage

A request for information sits open for three weeks past its answer-by date, and the activity it was blocking slips. Everyone on site knows the two are connected; proving it for a time-extension claim is another matter. This page solves one precise problem: **how to correlate an RFI's response-clock breach against its SLA to the downstream activity slippage it caused, so the delay has a documented, defensible basis rather than a hunch.** The correlation has two halves — measure how late the answer actually was against the agreed response window, then join that breach to the specific activities that depended on the answer and lost float while it was outstanding. It belongs to [schedule impact logging](https://www.construction-automation.org/schedule-sync-integration/schedule-impact-logging/) within [schedule sync integration](https://www.construction-automation.org/schedule-sync-integration/), and it consumes the timestamps defined by [RFI schema design](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/) — submitted, due, and answered — to compute a latency the claim can stand on. This page targets Python automation builders and schedulers who need RFI-driven delay evidence tied to real activity dependencies.

<figure class="diagram">
<svg class="diagram__svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 420" role="img" aria-label="An RFI carrying submitted, due, and answered timestamps enters response-latency computation, which measures the breach against the SLA in business days. A dependency gate then asks whether an activity actually depended on the RFI answer: if yes, the breach joins to that activity's float loss to produce an attributed slippage record; if no, the slippage is left unattributed for review rather than blamed on the RFI." fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" font-family="system-ui, sans-serif">
  <title>RFI response-delay to activity-slippage correlation</title>
  <desc>A left-to-right flow. An RFI record carrying submitted, due, and answered timestamps enters response-latency computation, which subtracts the due date from the answered date in business days to produce a breach in days. That breach reaches a dependency decision that asks whether an affected activity actually depended on the RFI answer. If yes, the breach joins to the activity's float loss and produces an attributed slippage record. If no, the path routes to an unattributed-slippage box held for review, so slippage is never blamed on an RFI without a dependency link.</desc>
  <!-- RFI input -->
  <rect x="24" y="150" width="180" height="66" rx="8" stroke-width="1.5"/>
  <text x="114" y="178" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">RFI record</text>
  <text x="114" y="196" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">submitted · due</text>
  <text x="114" y="210" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">answered</text>
  <line x1="204" y1="183" x2="256" y2="183" stroke-width="1.5"/>
  <polygon points="256,178 256,188 264,183" fill="currentColor" stroke="none"/>
  <!-- latency -->
  <rect x="264" y="150" width="190" height="66" rx="8" stroke-width="1.5"/>
  <text x="359" y="178" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Response latency</text>
  <text x="359" y="196" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">answered − due</text>
  <text x="359" y="210" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">business days</text>
  <line x1="454" y1="183" x2="500" y2="183" stroke-width="1.5"/>
  <polygon points="500,178 500,188 508,183" fill="currentColor" stroke="none"/>
  <!-- dependency diamond -->
  <polygon points="600,120 690,183 600,246 510,183" stroke="#f59e0b" stroke-width="1.5"/>
  <text x="600" y="180" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor" stroke="none">Activity depended</text>
  <text x="600" y="196" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor" stroke="none">on answer?</text>
  <!-- yes -->
  <line x1="600" y1="246" x2="600" y2="288" stroke-width="1.5"/>
  <polygon points="595,288 605,288 600,296" fill="currentColor" stroke="none"/>
  <text x="610" y="270" text-anchor="start" font-size="10" fill="currentColor" stroke="none">Yes</text>
  <rect x="490" y="296" width="220" height="60" rx="8" stroke-width="1.5"/>
  <text x="600" y="320" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Attributed slippage</text>
  <text x="600" y="338" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">breach joined to float loss</text>
  <!-- no -->
  <line x1="690" y1="183" x2="740" y2="183" stroke-width="1.5"/>
  <polygon points="740,178 740,188 748,183" fill="currentColor" stroke="none"/>
  <text x="716" y="175" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">No</text>
  <rect x="628" y="40" width="164" height="60" rx="8" stroke-width="1.5" stroke-dasharray="5 4"/>
  <text x="710" y="64" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">Unattributed</text>
  <text x="710" y="82" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">held for review</text>
  <line x1="740" y1="178" x2="740" y2="100" stroke-width="1.5"/>
  <polygon points="735,108 745,108 740,100" fill="currentColor" stroke="none"/>
</svg>
<figcaption>The breach is only half the story: slippage is attributed to the RFI only when an activity genuinely depended on the answer, otherwise it is held for review rather than blamed on the delay.</figcaption>
</figure>

## Key Rules and Specification

Correlating an RFI delay to slippage is a two-step contract, and each step has rules that keep the result defensible:

- **Measure latency against the SLA, not the calendar.** The breach is `answered_at − due_at`, and the due date itself is derived from `submitted_at` plus the SLA. If the SLA is stated in business days, the arithmetic must skip weekends and holidays — a calendar-day count overstates the breach and hands the other side a reason to reject the whole figure.
- **Timestamps are timezone-aware.** `submitted_at`, `due_at`, and `answered_at` are all timezone-aware per [ISO 8601](https://www.iso.org/iso-8601-date-and-time-format.html); a naive datetime is rejected because a latency computed across mixed zones is indefensible.
- **A breach is signed.** A negative latency means the answer came early or on time — no breach, no slippage to attribute. Only a positive breach can be joined to a slip.
- **Attribution requires a dependency link.** Slippage is joined to the breach only for activities that actually depended on the RFI answer. An activity that slipped for an unrelated reason must never be attributed to the RFI just because the dates overlap.
- **Float loss is integer days.** The float an activity lost while the RFI was outstanding is an integer number of working days, matching how the schedule engine reports total float.

| Field | Type / rule | Purpose |
|-------|-------------|---------|
| `submitted_at` / `due_at` / `answered_at` | tz-aware `datetime` | The RFI response clock |
| `sla_business_days` | `int`, `ge=1` | Agreed response window |
| `breach_days` | `int`, derived | Business-day lateness of the answer |
| `depends_on_rfi` | `bool` per activity | Gates attribution |
| `float_lost_days` | `int`, `ge=0` | Float the activity burned |

## Production Code Example

The code computes the response breach in business days from timezone-aware timestamps, then joins it to affected activities only where a dependency link exists. Money is out of scope here — the RFI impact is measured in days — but every timestamp is validated at the boundary.

```python
from __future__ import annotations

import logging
from datetime import date, datetime, timedelta, timezone
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator

logger = logging.getLogger("schedule.impact.rfi")

WBS_PATTERN = r"^PROJ-\d{3}-(ARCH|STR|MEP|CIV|ELEC|PLMB)-\d{2}$"


def business_days_between(start: datetime, end: datetime, holidays: set[date]) -> int:
    """Count whole business days from start to end, skipping weekends and holidays."""
    if end <= start:
        return -business_days_between(end, start, holidays) if end < start else 0
    days = 0
    cursor = start.date() + timedelta(days=1)
    last = end.date()
    while cursor <= last:
        if cursor.weekday() < 5 and cursor not in holidays:  # Mon–Fri, not a holiday
            days += 1
        cursor += timedelta(days=1)
    return days


class RFIResponse(BaseModel):
    """An RFI's response clock, used to measure an SLA breach."""

    rfi_id: str = Field(min_length=1, max_length=40)
    project_uuid: UUID
    submitted_at: datetime
    answered_at: datetime
    sla_business_days: int = Field(ge=1)

    @field_validator("submitted_at", "answered_at")
    @classmethod
    def tz_aware(cls, v: datetime) -> datetime:
        if v.tzinfo is None:
            raise ValueError("RFI timestamps must be timezone-aware (ISO 8601)")
        return v.astimezone(timezone.utc)

    @model_validator(mode="after")
    def answered_after_submitted(self) -> "RFIResponse":
        if self.answered_at < self.submitted_at:
            raise ValueError("answered_at cannot precede submitted_at")
        return self

    def breach_days(self, holidays: set[date]) -> int:
        """Business days the answer ran past its SLA. Negative means on time."""
        elapsed = business_days_between(self.submitted_at, self.answered_at, holidays)
        return elapsed - self.sla_business_days


class AffectedActivity(BaseModel):
    """A schedule activity and whether it genuinely depended on the RFI answer."""

    activity_id: str = Field(min_length=1, max_length=40)
    wbs_node: str = Field(pattern=WBS_PATTERN)
    depends_on_rfi: bool
    float_lost_days: int = Field(ge=0)


AttributionState = Literal["attributed", "unattributed"]


class RFISlippageLink(BaseModel):
    """The correlation between an RFI breach and one activity's float loss."""

    rfi_id: str
    activity_id: str
    wbs_node: str
    breach_days: int
    float_lost_days: int
    state: AttributionState


def link_rfi_to_slippage(
    rfi: RFIResponse,
    activities: list[AffectedActivity],
    holidays: set[date],
) -> list[RFISlippageLink]:
    """Join a positive SLA breach to activities that depended on the answer."""
    breach = rfi.breach_days(holidays)
    links: list[RFISlippageLink] = []
    for act in activities:
        # No breach, or no dependency, means no defensible attribution.
        attributed = breach > 0 and act.depends_on_rfi
        state: AttributionState = "attributed" if attributed else "unattributed"
        if not attributed:
            logger.info(
                "rfi.slippage.unattributed | rfi=%s activity=%s breach=%d dep=%s",
                rfi.rfi_id, act.activity_id, breach, act.depends_on_rfi,
            )
        links.append(
            RFISlippageLink(
                rfi_id=rfi.rfi_id, activity_id=act.activity_id, wbs_node=act.wbs_node,
                breach_days=max(breach, 0), float_lost_days=act.float_lost_days,
                state=state,
            )
        )
    return links


if __name__ == "__main__":
    holidays = {date(2026, 7, 3)}  # observed holiday inside the window
    rfi = RFIResponse(
        rfi_id="RFI-0117", project_uuid=UUID(int=14),
        submitted_at=datetime(2026, 6, 22, 9, 0, tzinfo=timezone.utc),
        answered_at=datetime(2026, 7, 13, 16, 0, tzinfo=timezone.utc),
        sla_business_days=5,
    )
    activities = [
        AffectedActivity(activity_id="A1440", wbs_node="PROJ-014-STR-02",
                         depends_on_rfi=True, float_lost_days=9),
        AffectedActivity(activity_id="A1500", wbs_node="PROJ-014-ARCH-01",
                         depends_on_rfi=False, float_lost_days=2),
    ]
    for link in link_rfi_to_slippage(rfi, activities, holidays):
        print(f"{link.activity_id}: breach={link.breach_days}d "
              f"float_lost={link.float_lost_days}d -> {link.state}")
```

The `business_days_between` helper is what keeps the breach honest: an answer that lands fifteen calendar days late may only be ten business days late once two weekends and a holiday are removed, and it is the business-day figure the SLA was written against.

## Common Mistakes and Gotchas

**Counting calendar days when the SLA is in business days.** RFI SLAs are almost always stated in business days ("respond within five working days"), yet the naive `(answered_at - due_at).days` counts weekends and holidays. That inflates every breach, and once the opposing scheduler shows one overstated figure, the entire correlation is called into question. Compute the elapsed time in business days against the same calendar the SLA assumes, holidays included.

**Timezone-naive timestamps.** An RFI submitted in one site's local time and answered in another, both stored naive, produces a latency that is wrong by the zone offset — and at a day boundary, wrong by a whole business day. The validator rejects naive datetimes so a mixed-zone latency never reaches the claim; attach each site's zone at capture, per [RFI schema design](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/).

**Attributing slippage with no dependency link.** The most damaging shortcut is to blame every nearby slip on the late RFI because the dates line up. An activity that lost float for an unrelated reason — a subcontractor no-show, weather — must not be attributed to the RFI. Gate attribution on an explicit `depends_on_rfi` link so only activities that genuinely waited on the answer carry the RFI cause; everything else is held as unattributed for a scheduler to review.

## Where This Fits in the Pipeline

This correlation is the RFI-delay path of [schedule impact logging](https://www.construction-automation.org/schedule-sync-integration/schedule-impact-logging/) under [schedule sync integration](https://www.construction-automation.org/schedule-sync-integration/). It reads RFI timestamps modeled by [RFI schema design](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/) and joins them to activity float loss reported by [critical path delta detection](https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/). An attributed link becomes an impact record with cause `rfi_delay`, chained into the same tamper-evident trail that its sibling [logging change order schedule impacts to an audit trail](https://www.construction-automation.org/schedule-sync-integration/schedule-impact-logging/logging-change-order-schedule-impacts-to-an-audit-trail/) writes for approved change orders, so both delay sources share one auditable record. Unattributed slippage hands off to [fallback alert routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/) for a scheduler to triage rather than being dropped.

## Frequently Asked Questions

<details class="faq-item">
<summary>Should the SLA clock use business days or calendar days?</summary>

Whatever the contract or RFI procedure specifies — and it is almost always business days. The point is consistency: measure the breach against the same calendar the SLA was written against, holidays included. Mixing a business-day SLA with a calendar-day breach overstates the delay and undermines the whole correlation the moment it is reviewed.

</details>

<details class="faq-item">
<summary>Why gate attribution on an explicit dependency flag?</summary>

Because temporal overlap is not causation. Several activities can slip during the weeks an RFI is open for reasons that have nothing to do with the answer, and attributing all of them to the RFI inflates the claim and invites rejection. The `depends_on_rfi` link ensures only activities that actually waited on the answer carry the RFI cause; the rest are held as unattributed for review.

</details>

<details class="faq-item">
<summary>What does a negative breach mean?</summary>

The answer arrived early or exactly on time, so there is no SLA breach and nothing to attribute. The code clamps the stored `breach_days` at zero and marks every activity unattributed, because a schedule slip during that period cannot be blamed on a response that met its window.

</details>

<details class="faq-item">
<summary>Is the float loss the same as the breach?</summary>

No, and conflating them is a common error. The breach is how late the answer was against its SLA; the float loss is how much total float the dependent activity actually burned while blocked. They are usually correlated but rarely identical, because an activity may have started with slack that absorbed part of the delay. The record keeps both figures so the relationship is visible.

</details>

<details class="faq-item">
<summary>How does this become an entry in the audit trail?</summary>

An attributed link is converted into a schedule impact record with cause `rfi_delay` and the `rfi_id` as its source linkage, then chained into the append-only trail described in [schedule impact logging](https://www.construction-automation.org/schedule-sync-integration/schedule-impact-logging/). From that point it is tamper-evident evidence, indistinguishable in form from a change-order impact except for the cause and the id that proves it.

</details>

## Related

- [Schedule Impact Logging](https://www.construction-automation.org/schedule-sync-integration/schedule-impact-logging/)
- [Logging Change Order Schedule Impacts to an Audit Trail](https://www.construction-automation.org/schedule-sync-integration/schedule-impact-logging/logging-change-order-schedule-impacts-to-an-audit-trail/)
- [RFI Schema Design](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/)
- [Critical Path Delta Detection](https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/)
- [Fallback Alert Routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/)

← Back to [Schedule Impact Logging](https://www.construction-automation.org/schedule-sync-integration/schedule-impact-logging/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Link an RFI response delay to schedule slippage in Python",
  "description": "Compute an RFI's SLA breach in business days from timezone-aware timestamps, then join a positive breach to the float loss of activities that genuinely depended on the answer to produce a defensible slippage attribution.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Compute the response breach in business days",
      "text": "From timezone-aware submitted and answered timestamps, count elapsed business days skipping weekends and holidays, then subtract the SLA to get a signed breach where positive means late.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/schedule-impact-logging/linking-rfi-response-delays-to-schedule-slippage/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Gate attribution on a dependency link",
      "text": "Attribute slippage to the RFI only for activities whose depends_on_rfi flag is true and only when the breach is positive, holding everything else as unattributed.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/schedule-impact-logging/linking-rfi-response-delays-to-schedule-slippage/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Join the breach to activity float loss",
      "text": "Produce a slippage link per affected activity carrying the breach days, the integer float lost, and the attribution state, ready to be logged as an rfi_delay impact record.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/schedule-impact-logging/linking-rfi-response-delays-to-schedule-slippage/#production-code-example"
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
      "name": "Should the SLA clock use business days or calendar days?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Whatever the contract or RFI procedure specifies, and it is almost always business days. Measure the breach against the same calendar the SLA was written against, holidays included. Mixing a business-day SLA with a calendar-day breach overstates the delay and undermines the correlation the moment it is reviewed."
      }
    },
    {
      "@type": "Question",
      "name": "Why gate attribution on an explicit dependency flag?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Because temporal overlap is not causation. Several activities can slip during the weeks an RFI is open for unrelated reasons, and attributing all of them to the RFI inflates the claim and invites rejection. The depends_on_rfi link ensures only activities that actually waited on the answer carry the RFI cause; the rest are held as unattributed for review."
      }
    },
    {
      "@type": "Question",
      "name": "What does a negative breach mean?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The answer arrived early or exactly on time, so there is no SLA breach and nothing to attribute. The code clamps the stored breach days at zero and marks every activity unattributed, because a schedule slip during that period cannot be blamed on a response that met its window."
      }
    },
    {
      "@type": "Question",
      "name": "Is the float loss the same as the breach?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "No. The breach is how late the answer was against its SLA; the float loss is how much total float the dependent activity actually burned while blocked. They are usually correlated but rarely identical, because an activity may have started with slack that absorbed part of the delay, so the record keeps both figures."
      }
    },
    {
      "@type": "Question",
      "name": "How does this become an entry in the audit trail?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "An attributed link is converted into a schedule impact record with cause rfi_delay and the rfi_id as its source linkage, then chained into the append-only trail described in schedule impact logging. From there it is tamper-evident evidence, indistinguishable in form from a change-order impact except for the cause and the id that proves it."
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
      "name": "Schedule Impact Logging",
      "item": "https://www.construction-automation.org/schedule-sync-integration/schedule-impact-logging/"
    },
    {
      "@type": "ListItem",
      "position": 4,
      "name": "Linking RFI Response Delays to Schedule Slippage",
      "item": "https://www.construction-automation.org/schedule-sync-integration/schedule-impact-logging/linking-rfi-response-delays-to-schedule-slippage/"
    }
  ]
}
</script>
