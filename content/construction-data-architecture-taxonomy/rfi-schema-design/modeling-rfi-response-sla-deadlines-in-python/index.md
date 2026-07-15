---
title: "Modeling RFI Response SLA Deadlines in Python"
description: "Model contractual RFI response SLAs in Python: timezone-aware ISO 8601 deadlines, business-day vs calendar-day clocks, breach detection, and escalation so a missed response has a defensible timestamped basis."
slug: modeling-rfi-response-sla-deadlines-in-python
type: article
breadcrumb: "Model RFI Response SLAs"
datePublished: 2026-07-15
dateModified: 2026-07-15
---

# Modeling RFI Response SLA Deadlines in Python

A construction contract almost always fixes how long the design team has to answer a Request for Information — commonly ten business days — and a late answer is the documented predicate for a time extension. But that entitlement only holds if the clock is defensible. This page solves one precise problem: **how to model an RFI's contractual response SLA in Python — timezone-aware [ISO 8601](https://www.iso.org/iso-8601-date-and-time-format.html) deadlines, business-day versus calendar-day clocks, breach detection, and escalation — so that a missed response has a defensible, timestamped basis for a time extension.** The model pins the submission instant to a real UTC offset, computes the due instant by the contract's own clock convention, classifies the record as on-track, imminent, or breached, and routes a breach for escalation with the evidence attached. It is a concrete slice of [RFI schema design](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/) within a deterministic [construction data architecture and taxonomy](https://www.construction-automation.org/construction-data-architecture-taxonomy/), and it targets Python automation builders and project engineers who need SLA math that survives a claims review.

<figure class="diagram">
<svg class="diagram__svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 840 590" role="img" aria-label="A timezone-aware RFI submission timestamp drives a deadline calculator that picks a business-day or calendar-day clock, producing a due instant that a breach classifier compares against now and routes to on-track, imminent, or breached with escalation." fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" font-family="system-ui, sans-serif">
  <title>RFI response SLA modeling: deadline, clock, breach, escalation</title>
  <desc>A timezone-aware created_at timestamp and a contractual response-days term feed a deadline calculator that branches on the clock convention: a business-day clock walks forward skipping weekends and holidays, while a calendar-day clock adds days directly, both preserving the offset. The result is a timezone-aware due_at instant. A breach classifier computes the fraction of the window consumed against now and routes by site-canonical bands: below 0.75 consumed is on-track, 0.75 to 0.92 is on-watch, 0.92 and above is imminent, and past due_at is breached. A breached record escalates to the fallback alert router with the created_at, due_at, and now timestamps attached as evidence.</desc>
  <defs>
    <marker id="sla-arr" markerWidth="9" markerHeight="9" refX="6.5" refY="3" orient="auto">
      <polygon points="0,0 0,6 8,3" fill="currentColor" stroke="none"/>
    </marker>
  </defs>
  <!-- inputs -->
  <rect x="40" y="20" width="260" height="52" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="170" y="41" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">created_at (tz-aware)</text>
  <text x="170" y="59" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">2026-07-15T09:00:00-05:00</text>
  <rect x="540" y="20" width="260" height="52" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="670" y="41" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">contract term</text>
  <text x="670" y="59" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">response_days = 10</text>
  <line x1="170" y1="72" x2="380" y2="96" stroke="currentColor" stroke-width="1.5" marker-end="url(#sla-arr)"/>
  <line x1="670" y1="72" x2="460" y2="96" stroke="currentColor" stroke-width="1.5" marker-end="url(#sla-arr)"/>
  <!-- clock decision -->
  <polygon points="420,86 500,124 420,162 340,124" fill="none" stroke="#f59e0b" stroke-width="1.6"/>
  <text x="420" y="120" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor" stroke="none">clock</text>
  <text x="420" y="134" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor" stroke="none">convention?</text>
  <!-- business-day path -->
  <line x1="340" y1="124" x2="230" y2="124" stroke="currentColor" stroke-width="1.5" marker-end="url(#sla-arr)"/>
  <text x="285" y="116" text-anchor="middle" font-size="9.5" fill="currentColor" stroke="none">business</text>
  <rect x="40" y="98" width="190" height="52" rx="8" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="135" y="120" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor" stroke="none">walk forward</text>
  <text x="135" y="138" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">skip weekends + holidays</text>
  <!-- calendar-day path -->
  <line x1="500" y1="124" x2="610" y2="124" stroke="currentColor" stroke-width="1.5" marker-end="url(#sla-arr)"/>
  <text x="555" y="116" text-anchor="middle" font-size="9.5" fill="currentColor" stroke="none">calendar</text>
  <rect x="610" y="98" width="190" height="52" rx="8" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="705" y="120" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor" stroke="none">add days directly</text>
  <text x="705" y="138" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">offset preserved</text>
  <!-- due_at -->
  <line x1="135" y1="150" x2="360" y2="188" stroke="currentColor" stroke-width="1.5" marker-end="url(#sla-arr)"/>
  <line x1="705" y1="150" x2="480" y2="188" stroke="currentColor" stroke-width="1.5" marker-end="url(#sla-arr)"/>
  <rect x="300" y="190" width="240" height="50" rx="8" fill="currentColor" opacity="0.14" stroke="currentColor" stroke-width="1.6"/>
  <text x="420" y="211" text-anchor="middle" font-size="11.5" font-weight="700" fill="currentColor" stroke="none">due_at (tz-aware)</text>
  <text x="420" y="229" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">ISO 8601 instant</text>
  <line x1="420" y1="240" x2="420" y2="266" stroke="currentColor" stroke-width="1.5" marker-end="url(#sla-arr)"/>
  <!-- breach classifier -->
  <rect x="250" y="268" width="340" height="42" rx="8" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="420" y="289" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">breach classifier</text>
  <text x="420" y="303" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">fraction of window consumed vs now</text>
  <path d="M310,310 L150,336 L150,362" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#sla-arr)"/>
  <path d="M373,310 L330,336 L330,362" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#sla-arr)"/>
  <path d="M467,310 L520,336 L520,362" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#sla-arr)"/>
  <path d="M530,310 L700,336 L700,362" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#sla-arr)"/>
  <!-- band boxes -->
  <rect x="60" y="364" width="180" height="54" rx="8" fill="currentColor" opacity="0.14" stroke="currentColor" stroke-width="1.5"/>
  <text x="150" y="386" text-anchor="middle" font-size="11" font-weight="700" fill="currentColor" stroke="none">on_track</text>
  <text x="150" y="404" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">&#60; 0.75 consumed</text>
  <rect x="250" y="364" width="160" height="54" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="330" y="386" text-anchor="middle" font-size="11" font-weight="700" fill="currentColor" stroke="none">on_watch</text>
  <text x="330" y="404" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">0.75 &#8211; 0.92</text>
  <rect x="440" y="364" width="160" height="54" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="520" y="386" text-anchor="middle" font-size="11" font-weight="700" fill="currentColor" stroke="none">imminent</text>
  <text x="520" y="404" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">&#8805; 0.92 consumed</text>
  <rect x="620" y="364" width="160" height="54" rx="8" fill="currentColor" opacity="0.07" stroke="currentColor" stroke-width="1.6" stroke-dasharray="5 4"/>
  <text x="700" y="386" text-anchor="middle" font-size="11" font-weight="700" fill="currentColor" stroke="none">breached</text>
  <text x="700" y="404" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">now &#62; due_at</text>
  <text x="420" y="440" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor" stroke="none" opacity="0.85">site-canonical severity bands</text>
  <!-- escalation -->
  <line x1="700" y1="418" x2="700" y2="470" stroke="currentColor" stroke-width="1.5" marker-end="url(#sla-arr)"/>
  <rect x="520" y="472" width="280" height="54" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="660" y="494" text-anchor="middle" font-size="11.5" font-weight="700" fill="currentColor" stroke="none">escalate &#8594; fallback alert router</text>
  <text x="660" y="512" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">created_at &#183; due_at &#183; now attached as evidence</text>
  <line x1="150" y1="418" x2="150" y2="498" stroke="currentColor" stroke-width="1.5"/>
  <line x1="150" y1="498" x2="230" y2="498" stroke="currentColor" stroke-width="1.5" marker-end="url(#sla-arr)"/>
  <rect x="60" y="472" width="170" height="54" rx="8" fill="currentColor" opacity="0.16" stroke="currentColor" stroke-width="1.6"/>
  <text x="145" y="494" text-anchor="middle" font-size="11" font-weight="700" fill="currentColor" stroke="none">no action</text>
  <text x="145" y="512" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">within SLA window</text>
</svg>
<figcaption>A single timezone-aware due instant is the anchor every downstream decision — imminent warning, breach, and escalation — is computed against.</figcaption>
</figure>

## Key Rules and Specification

An SLA clock is only defensible if every instant it touches is unambiguous. These rules govern the model:

- **Timestamps are timezone-aware, always.** `created_at` and `due_at` carry a real UTC offset per ISO 8601. A naive timestamp is rejected at construction time, because subtracting a naive from an aware datetime raises, and — worse — a portal that emits local time without an offset would silently mis-date the deadline across project sites in different zones.
- **The clock convention is part of the contract.** A *business-day* clock advances only on working days, skipping weekends and a configured holiday calendar; a *calendar-day* clock adds days directly. The convention is an explicit `Literal` field, never inferred, because a ten-business-day and a ten-calendar-day deadline can differ by four days or more.
- **Business days count forward from the day after submission.** Day zero is the submission day; the first business day is the next working day. The walk skips Saturdays, Sundays, and holidays, and lands `due_at` at the same wall-clock time as submission in the original zone.
- **Breach is a comparison against a trusted `now`.** Pass an explicit timezone-aware `now` (never an implicit `datetime.now()` buried in the logic) so the classification is reproducible in a test and in a claims review. A record is breached the instant `now` passes `due_at`.
- **Severity uses the site-canonical bands.** The fraction of the SLA window consumed is scored against the same numbers used everywhere: **below 0.75 is on-track**, **0.75 to 0.92 is on-watch**, **0.92 and above is imminent**, and past the deadline is **breached** — the only state that escalates.
- **Discipline and status are closed vocabularies.** The RFI carries a discipline drawn from a `Literal` of `ARCH`, `STR`, `MEP`, `CIV`, `ELEC`, `PLMB` and a status `Literal`, so SLA reporting aggregates cleanly and a typo can never create a phantom bucket.

| Consumed fraction | Severity | Action |
|-------------------|----------|--------|
| `< 0.75` | `on_track` | none |
| `0.75 – 0.92` | `on_watch` | notify assignee |
| `≥ 0.92` (before due) | `imminent` | warn approver |
| `now > due_at` | `breached` | escalate to fallback alert router |

## Production Code Example

The model below is a strict Pydantic v2 contract: both instants are validated timezone-aware in a `model_validator(mode="after")`, the discipline and clock convention are `Literal` vocabularies, and status is a closed set. The deadline is never stored loosely — it is computed once by an explicit calculator so the convention that produced it is auditable.

```python
from __future__ import annotations

import logging
from datetime import datetime, timedelta
from enum import Enum
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)-8s | %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
logger = logging.getLogger("rfi_sla")

# Discipline is a controlled vocabulary, never a free string.
Discipline = Literal["ARCH", "STR", "MEP", "CIV", "ELEC", "PLMB"]
ClockConvention = Literal["business", "calendar"]
Severity = Literal["on_track", "on_watch", "imminent", "breached"]

# Site-canonical bands, applied here to the fraction of the SLA window consumed.
IMMINENT = 0.92   # >= 0.92 of the window elapsed: warn the approver
ON_WATCH = 0.75   # 0.75–0.92 elapsed: notify the assignee


class RFIStatus(str, Enum):
    SUBMITTED = "Submitted"
    IN_REVIEW = "In Review"
    ANSWERED = "Answered"
    CLOSED = "Closed"


class RFISLA(BaseModel):
    """Contractual response-SLA contract for a single RFI, with a defensible clock."""

    model_config = ConfigDict(frozen=True)

    rfi_number: str = Field(..., pattern=r"^RFI-\d{4}-\d{3}$")
    discipline: Discipline
    status: RFIStatus
    created_at: datetime          # timezone-aware submission instant (ISO 8601)
    due_at: datetime              # timezone-aware contractual deadline
    clock: ClockConvention
    responded_at: datetime | None = None

    @model_validator(mode="after")
    def _validate_instants(self) -> RFISLA:
        # Naive timestamps corrupt SLA math across project time zones — reject them.
        for label, value in (("created_at", self.created_at),
                             ("due_at", self.due_at),
                             ("responded_at", self.responded_at)):
            if value is not None and value.tzinfo is None:
                raise ValueError(f"{label} must be timezone-aware (ISO 8601)")
        if self.due_at <= self.created_at:
            raise ValueError("due_at must fall after created_at")
        return self
```

The deadline calculator is the load-bearing piece. It advances one working day at a time so a holiday landing mid-window pushes the deadline correctly, and it re-attaches the original wall-clock time so `due_at` is the contractual close of business in the submission's own zone.

```python
def business_day_deadline(
    created_at: datetime,
    response_days: int,
    holidays: frozenset[datetime.date] | None = None,
) -> datetime:
    """Deadline counting only working days from the day after submission.

    Day zero is the submission day; counting starts the next calendar day and
    skips Saturdays, Sundays, and any configured holiday. The result keeps the
    submission's UTC offset, so it reads as the same wall-clock time in-zone.
    """
    if created_at.tzinfo is None:
        raise ValueError("created_at must be timezone-aware")
    holidays = holidays or frozenset()
    cursor = created_at
    counted = 0
    while counted < response_days:
        cursor = cursor + timedelta(days=1)
        if cursor.weekday() < 5 and cursor.date() not in holidays:  # Mon–Fri, not a holiday
            counted += 1
    return cursor


def calendar_day_deadline(created_at: datetime, response_days: int) -> datetime:
    """Deadline that adds calendar days directly, offset preserved."""
    if created_at.tzinfo is None:
        raise ValueError("created_at must be timezone-aware")
    return created_at + timedelta(days=response_days)


def deadline_for(created_at: datetime, response_days: int, clock: ClockConvention,
                 holidays: frozenset[datetime.date] | None = None) -> datetime:
    """Dispatch on the contractual clock convention. Never infer it."""
    if clock == "business":
        return business_day_deadline(created_at, response_days, holidays)
    return calendar_day_deadline(created_at, response_days)
```

Breach classification takes an explicit `now` so the outcome is reproducible, scores the consumed fraction against the canonical bands, and — when the deadline has passed with no answer — routes to escalation with the three instants attached, which is exactly the evidence a time-extension claim needs.

```python
def classify_breach(sla: RFISLA, now: datetime) -> Severity:
    """Classify SLA health at an explicit, timezone-aware `now`."""
    if now.tzinfo is None:
        raise ValueError("now must be timezone-aware")
    # An answered RFI stops its clock at the response instant.
    stop = sla.responded_at or now
    if stop > sla.due_at:
        return "breached"
    window = (sla.due_at - sla.created_at).total_seconds()
    consumed = (stop - sla.created_at).total_seconds() / window
    if consumed >= IMMINENT:
        return "imminent"
    if consumed >= ON_WATCH:
        return "on_watch"
    return "on_track"


def route_sla(sla: RFISLA, now: datetime) -> Severity:
    """Classify and escalate a breach with a defensible, timestamped basis."""
    severity = classify_breach(sla, now)
    if severity == "breached":
        logger.warning(
            "ESCALATE | %s breached SLA | created=%s due=%s now=%s | -> fallback alert router",
            sla.rfi_number, sla.created_at.isoformat(), sla.due_at.isoformat(), now.isoformat(),
        )
    return severity


if __name__ == "__main__":
    from datetime import timezone

    central = timezone(timedelta(hours=-5))
    created = datetime(2026, 7, 15, 9, 0, tzinfo=central)
    due = deadline_for(created, response_days=10, clock="business",
                       holidays=frozenset({datetime(2026, 7, 20).date()}))
    sla = RFISLA(
        rfi_number="RFI-2026-014", discipline="ELEC", status=RFIStatus.IN_REVIEW,
        created_at=created, due_at=due, clock="business",
    )
    now = datetime(2026, 7, 31, 12, 0, tzinfo=central)
    print(f"due_at:   {sla.due_at.isoformat()}")
    print(f"severity: {route_sla(sla, now)}")
```

## Common Mistakes and Gotchas

**Naive timestamps that silently mis-date the deadline.** A portal that emits `2026-07-15T09:00:00` with no offset validates against a loose schema and then computes a deadline in whatever zone the server happens to run in. Under a claims review that ambiguity is fatal. Reject naive datetimes at the boundary, normalize to a known offset in extraction, and keep the original string in the audit trail so the submission instant is never in dispute.

**Confusing business days with calendar days.** Ten business days from a Wednesday, with one holiday in the window, is not "Wednesday plus ten days" — it can be four or more calendar days later. Storing the convention as an inferred default rather than an explicit contract field is how a deadline drifts and an otherwise valid time extension gets denied. Make `clock` a required `Literal` and compute the deadline through the dispatcher every time.

**Classifying breach against an implicit `now`.** Burying `datetime.now()` inside the classifier makes the result untestable and non-reproducible: the same record classifies differently every second, and a claims reviewer cannot re-derive the state. Pass an explicit timezone-aware `now`, so the classification is a pure function of its inputs and a breached record hands [schedule impact logging](https://www.construction-automation.org/schedule-sync-integration/schedule-impact-logging/) a stable, timestamped basis to bind the delay to the schedule.

## Where This Fits in the Pipeline

This SLA model is the time dimension of [RFI schema design](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/) under the [construction data architecture and taxonomy](https://www.construction-automation.org/construction-data-architecture-taxonomy/): the schema pins down identity, classification, and quantified impact, while this layer pins down *when the answer is contractually due and whether it arrived in time*. A breached record does not just raise an alert — it feeds [schedule impact logging](https://www.construction-automation.org/schedule-sync-integration/schedule-impact-logging/), which binds the documented delay to the affected activities so a critical-path slip is traceable to a specific late response. The escalation itself is owned by [fallback alert routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/), which applies the escalation policy to the breached record, and the same timezone-aware, ISO 8601 instants and closed vocabularies used here carry through to [submittal metadata frameworks](https://www.construction-automation.org/construction-data-architecture-taxonomy/submittal-metadata-frameworks/), so a submittal review clock and an RFI response clock speak the same language. Because the severity bands reuse the site-canonical `0.92` and `0.75` thresholds, an approver watching an imminent RFI reads the same signal vocabulary they see on every other routed record.

## Frequently Asked Questions

<details class="faq-item">
<summary>Why must every timestamp be timezone-aware?</summary>

A contractual deadline is meaningless without a zone: `2026-07-15T09:00:00` is a different instant in Denver than in Boston, and subtracting a naive datetime from an aware one raises in Python anyway. Storing `created_at` and `due_at` as timezone-aware ISO 8601 instants makes the SLA math unambiguous across project sites and gives a claims review an exact, defensible submission and deadline.

</details>

<details class="faq-item">
<summary>How is a business-day deadline different from a calendar-day one?</summary>

A calendar-day clock adds the response days directly, so ten calendar days is always ten days later. A business-day clock advances only on working days, skipping weekends and configured holidays, so ten business days from a Wednesday can land two or more weeks out. The convention is a required contract field, never inferred, because the two can differ by several days and that difference decides a time extension.

</details>

<details class="faq-item">
<summary>Why pass an explicit `now` instead of calling datetime.now inside the classifier?</summary>

An explicit timezone-aware `now` makes breach classification a pure, reproducible function of its inputs. A test can assert the state at a fixed instant, and a claims reviewer can re-derive exactly the classification the automation made, rather than trusting a wall-clock read that changed every second the code ran.

</details>

<details class="faq-item">
<summary>How do the severity bands map to the site-canonical thresholds?</summary>

They reuse the same numbers used everywhere. The fraction of the SLA window consumed is scored: below `0.75` is on-track, `0.75` to `0.92` is on-watch and notifies the assignee, `0.92` and above is imminent and warns the approver, and any record where `now` passes `due_at` is breached and escalates. Only the breached state routes to the fallback alert router.

</details>

<details class="faq-item">
<summary>What makes a breach defensible for a time extension?</summary>

The three timezone-aware instants — `created_at`, `due_at`, and the `now` at which breach was detected — are logged together with the RFI number and the clock convention that produced the deadline. That record shows precisely when the response was contractually due, by which convention, and that it had not arrived, which is exactly the timestamped basis a time-extension claim rests on.

</details>

## Related

- [RFI Schema Design](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/)
- [Schedule Impact Logging](https://www.construction-automation.org/schedule-sync-integration/schedule-impact-logging/)
- [Fallback Alert Routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/)
- [Submittal Metadata Frameworks](https://www.construction-automation.org/construction-data-architecture-taxonomy/submittal-metadata-frameworks/)
- [Schema Validation Rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/)

← Back to [RFI Schema Design](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Model RFI response SLA deadlines in Python",
  "description": "Model a contractual RFI response SLA with timezone-aware ISO 8601 timestamps, compute the deadline by a business-day or calendar-day clock, classify breach severity against an explicit now, and escalate a breach with a defensible timestamped basis.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Define the timezone-aware SLA contract",
      "text": "Model the RFI SLA as a frozen Pydantic v2 schema whose created_at and due_at are validated timezone-aware, with Literal discipline, clock convention, and a closed status vocabulary.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/modeling-rfi-response-sla-deadlines-in-python/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Compute the deadline by the contract clock",
      "text": "Dispatch on the clock convention: walk forward over working days skipping weekends and holidays for a business-day deadline, or add calendar days directly, preserving the UTC offset either way.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/modeling-rfi-response-sla-deadlines-in-python/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Classify breach severity against an explicit now",
      "text": "Score the fraction of the SLA window consumed at an explicit timezone-aware now against site-canonical bands, returning on_track, on_watch, imminent, or breached.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/modeling-rfi-response-sla-deadlines-in-python/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Escalate a breach with a defensible basis",
      "text": "Route a breached record to the fallback alert router with created_at, due_at, and now attached, giving a missed response a timestamped basis for a time extension.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/modeling-rfi-response-sla-deadlines-in-python/#production-code-example"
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
      "name": "Why must every timestamp be timezone-aware?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "A contractual deadline is meaningless without a zone, since the same wall-clock time is a different instant in Denver than in Boston, and subtracting a naive datetime from an aware one raises in Python anyway. Storing created_at and due_at as timezone-aware ISO 8601 instants makes SLA math unambiguous across sites and gives a claims review an exact submission and deadline."
      }
    },
    {
      "@type": "Question",
      "name": "How is a business-day deadline different from a calendar-day one?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "A calendar-day clock adds the response days directly, so ten calendar days is always ten days later. A business-day clock advances only on working days, skipping weekends and configured holidays, so ten business days from a Wednesday can land two or more weeks out. The convention is a required contract field because the two can differ by several days and that difference decides a time extension."
      }
    },
    {
      "@type": "Question",
      "name": "Why pass an explicit now instead of calling datetime.now inside the classifier?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "An explicit timezone-aware now makes breach classification a pure, reproducible function of its inputs. A test can assert the state at a fixed instant, and a claims reviewer can re-derive exactly the classification the automation made rather than trusting a wall-clock read that changed every second the code ran."
      }
    },
    {
      "@type": "Question",
      "name": "How do the severity bands map to the site-canonical thresholds?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "They reuse the same numbers used everywhere. The fraction of the SLA window consumed is scored: below 0.75 is on-track, 0.75 to 0.92 is on-watch and notifies the assignee, 0.92 and above is imminent and warns the approver, and any record where now passes due_at is breached and escalates. Only the breached state routes to the fallback alert router."
      }
    },
    {
      "@type": "Question",
      "name": "What makes a breach defensible for a time extension?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The three timezone-aware instants, created_at, due_at, and the now at which breach was detected, are logged together with the RFI number and the clock convention that produced the deadline. That record shows precisely when the response was contractually due, by which convention, and that it had not arrived, which is the timestamped basis a time-extension claim rests on."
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
      "name": "Construction Data Architecture & Taxonomy",
      "item": "https://www.construction-automation.org/construction-data-architecture-taxonomy/"
    },
    {
      "@type": "ListItem",
      "position": 3,
      "name": "RFI Schema Design",
      "item": "https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/"
    },
    {
      "@type": "ListItem",
      "position": 4,
      "name": "Model RFI Response SLAs",
      "item": "https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/modeling-rfi-response-sla-deadlines-in-python/"
    }
  ]
}
</script>
