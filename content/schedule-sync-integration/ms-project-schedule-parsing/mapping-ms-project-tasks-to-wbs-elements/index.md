---
title: "Mapping MS Project Tasks to WBS Elements"
description: "Resolve each Microsoft Project task to a canonical PROJ-NNN-DIV-NN WBS element in Python via an OutlineNumber or custom-field crosswalk, using the site-canonical confidence bands to auto-route, review, or quarantine."
slug: mapping-ms-project-tasks-to-wbs-elements
type: article
breadcrumb: "Map MS Project Tasks to WBS"
datePublished: 2026-07-15
dateModified: 2026-07-15
---

# Mapping MS Project Tasks to WBS Elements

A parsed Microsoft Project task knows its `OutlineNumber` and its name, but it does not know where it sits in the enterprise cost structure. This page solves one precise problem: **how to resolve each MSP task to a canonical `PROJ-NNN-DIV-NN` Work Breakdown Structure element through an `OutlineNumber` or custom-field crosswalk, scored by the site-canonical confidence bands so an exact match auto-routes, a fuzzy or division-level match waits for human review, and an unmapped task is quarantined rather than posted against a guessed node.** Binding schedule activities to the wrong WBS element is not a cosmetic error: it silently mis-attributes float, criticality, and eventual cost impact to a scope that never incurred them, and the mistake stays invisible until a reconciliation exposes it. This resolver is the second stage of [MS Project schedule parsing](https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/), consuming the typed tasks the reader produces and emitting a bound node ready for the `ScheduleActivity` contract. It targets Python automation builders who need schedule tasks bound to the same WBS taxonomy their cost data already uses.

<figure class="diagram">
<svg class="diagram__svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 840 520" role="img" aria-label="Resolving a Microsoft Project task to a WBS element through crosswalk tiers scored by confidence: a stable custom-field hit scores 0.98, an OutlineNumber hit scores 0.94, a parent-division rollup scores 0.83, and no match scores 0.00. Each score crosses the site-canonical confidence gate: 0.92 and above auto-routes, 0.75 to 0.92 goes to human review, and below 0.75 quarantines." fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" font-family="system-ui, sans-serif">
  <title>MS Project task to WBS crosswalk with confidence gate</title>
  <desc>A top-down diagram. A parsed MSP task enters a crosswalk resolver that tries tiers in order and stops at the first match: a stable custom-field enterprise-WBS attribute scored 0.98, an OutlineNumber crosswalk hit scored 0.94, a parent-division rollup scored 0.83, or no mapping scored 0.00. Each tier feeds a confidence gate with three site-canonical bands: below 0.75 quarantines the task, 0.75 to 0.92 sends it to human review where a scheduler confirms, and 0.92 or above auto-routes it as a bound PROJ-NNN-DIV-NN node.</desc>
  <!-- input -->
  <rect x="300" y="14" width="240" height="50" rx="8" stroke-width="1.5"/>
  <text x="420" y="36" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Parsed MSP task</text>
  <text x="420" y="54" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">OutlineNumber · custom field · name</text>
  <line x1="420" y1="64" x2="420" y2="86" stroke-width="1.5"/>
  <polygon points="415,86 425,86 420,94" fill="currentColor" stroke="none"/>
  <!-- resolver band -->
  <rect x="70" y="96" width="700" height="34" rx="8" stroke-width="1.5"/>
  <text x="420" y="117" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">crosswalk resolver — first matching tier wins</text>
  <!-- fan-out -->
  <line x1="420" y1="130" x2="130" y2="160" stroke-width="1.5"/>
  <polygon points="126,154 135,158 128,165" fill="currentColor" stroke="none"/>
  <line x1="420" y1="130" x2="325" y2="160" stroke-width="1.5"/>
  <polygon points="322,153 330,157 323,164" fill="currentColor" stroke="none"/>
  <line x1="420" y1="130" x2="520" y2="160" stroke-width="1.5"/>
  <polygon points="516,153 524,157 517,164" fill="currentColor" stroke="none"/>
  <line x1="420" y1="130" x2="715" y2="160" stroke-width="1.5"/>
  <polygon points="711,154 720,158 713,165" fill="currentColor" stroke="none"/>
  <!-- tier chips -->
  <rect x="24" y="164" width="192" height="60" rx="8" stroke-width="1.5"/>
  <text x="120" y="188" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor" stroke="none">custom field</text>
  <text x="120" y="207" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">stable WBS attr · 0.98</text>
  <rect x="228" y="164" width="192" height="60" rx="8" stroke-width="1.5"/>
  <text x="324" y="188" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor" stroke="none">outline hit</text>
  <text x="324" y="207" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">OutlineNumber · 0.94</text>
  <rect x="432" y="164" width="192" height="60" rx="8" stroke-width="1.5"/>
  <text x="528" y="188" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor" stroke="none">division rollup</text>
  <text x="528" y="207" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">parent only · 0.83</text>
  <rect x="636" y="164" width="180" height="60" rx="8" stroke="#f59e0b" stroke-width="1.5"/>
  <text x="726" y="188" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor" stroke="none">no match</text>
  <text x="726" y="207" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">conf 0.00</text>
  <!-- tier to gate -->
  <line x1="120" y1="224" x2="150" y2="300" stroke-width="1.5"/>
  <polygon points="145,294 154,297 147,304" fill="currentColor" stroke="none"/>
  <line x1="324" y1="224" x2="410" y2="300" stroke-width="1.5"/>
  <polygon points="405,294 413,299 404,303" fill="currentColor" stroke="none"/>
  <line x1="528" y1="224" x2="440" y2="300" stroke-width="1.5"/>
  <polygon points="437,293 446,297 439,304" fill="currentColor" stroke="none"/>
  <line x1="726" y1="224" x2="690" y2="300" stroke-width="1.5"/>
  <polygon points="685,294 694,297 687,304" fill="currentColor" stroke="none"/>
  <!-- confidence gate -->
  <text x="420" y="285" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor" stroke="none">confidence gate — site-canonical bands</text>
  <rect x="24" y="302" width="244" height="54" rx="8" stroke-width="1.5"/>
  <text x="146" y="325" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">&lt; 0.75</text>
  <text x="146" y="343" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">→ quarantine</text>
  <rect x="284" y="302" width="272" height="54" rx="8" stroke-width="1.5"/>
  <text x="420" y="325" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">0.75 – 0.92</text>
  <text x="420" y="343" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">→ human review</text>
  <rect x="572" y="302" width="244" height="54" rx="8" stroke-width="1.5"/>
  <text x="694" y="325" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">&#8805; 0.92</text>
  <text x="694" y="343" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">→ auto-route</text>
  <!-- gate to outputs -->
  <line x1="146" y1="356" x2="146" y2="392" stroke-width="1.5"/>
  <polygon points="141,392 151,392 146,400" fill="currentColor" stroke="none"/>
  <line x1="420" y1="356" x2="420" y2="392" stroke-width="1.5"/>
  <polygon points="415,392 425,392 420,400" fill="currentColor" stroke="none"/>
  <line x1="694" y1="356" x2="694" y2="392" stroke-width="1.5"/>
  <polygon points="689,392 699,392 694,400" fill="currentColor" stroke="none"/>
  <rect x="40" y="400" width="212" height="56" rx="8" stroke-width="1.5"/>
  <text x="146" y="424" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor" stroke="none">quarantine</text>
  <text x="146" y="442" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">held — never bound</text>
  <rect x="314" y="400" width="212" height="56" rx="8" stroke-width="1.5"/>
  <text x="420" y="424" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor" stroke="none">human review</text>
  <text x="420" y="442" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">scheduler confirms node</text>
  <rect x="588" y="400" width="212" height="56" rx="8" stroke-width="1.5"/>
  <text x="694" y="424" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor" stroke="none">auto-route</text>
  <text x="694" y="442" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">bind PROJ-NNN-DIV-NN</text>
</svg>
<figcaption>The crosswalk tries the most stable key first and assigns each tier a confidence, then the site-canonical gate decides auto-route, review, or quarantine — never binding a task to a guessed node.</figcaption>
</figure>

## Key Rules and Specification

Binding a schedule task to cost scope is a resolution problem, and it obeys the same discipline as every other match on the site:

- **Canonical WBS target.** Every bound node matches `^PROJ-\d{3}-(ARCH|STR|MEP|CIV|ELEC|PLMB)-\d{2}$` — for example `PROJ-014-STR-02` — and is regex-validated before it leaves the resolver, so a malformed target never enters an activity record.
- **Prefer the stable key.** A custom text field carrying an enterprise WBS attribute (set once in Project and preserved across updates) is the highest-confidence key. Fall back to `OutlineNumber` only when no custom field is present, because outline paths renumber.
- **Confidence bands are site-canonical.** A stable custom-field hit or exact `OutlineNumber` crosswalk scores `0.92` or above and auto-routes; a parent-division rollup or a fuzzy name match scores in the `0.75`–`0.92` band and waits for a scheduler; anything below `0.75` quarantines. These are the same thresholds used in [WBS mapping strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/).
- **Leaf tasks only.** Summary tasks (`<Summary>1</Summary>`) roll up their children and carry no independent scope; binding them double-counts. Resolve leaf tasks and reconstruct the rollup separately if needed.
- **Never bind on a guess.** An unmapped task goes to quarantine — a held record with a low score — never to a catch-all WBS bucket. A guessed binding hides the gap until reconciliation.

| Match tier | Trigger | Confidence | Route state |
|------------|---------|-----------:|-------------|
| `custom_field` | Stable enterprise-WBS attribute present | 0.98 | auto_route |
| `outline` | `OutlineNumber` in the crosswalk | 0.94 | auto_route |
| `division` | Only the parent outline maps | 0.83 | human_review |
| `quarantine` | No mapping, or summary task | 0.00 | quarantine |

## Production Code Example

The resolver reuses the confidence-band pattern verbatim: a `Decimal` score per tier, classified into `auto_route`, `human_review`, or `quarantine` by the same `0.92` / `0.75` thresholds used everywhere else on the site. Pydantic makes the output a frozen contract so an invalid WBS node raises at construction time rather than corrupting an activity downstream.

```python
from __future__ import annotations

import logging
import re
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

logger = logging.getLogger("mspdi.wbs")

WBS_RE = re.compile(r"^PROJ-\d{3}-(ARCH|STR|MEP|CIV|ELEC|PLMB)-\d{2}$")

AUTO_ROUTE = Decimal("0.92")    # site-canonical: >= 0.92 binds automatically
REVIEW_FLOOR = Decimal("0.75")  # 0.75–0.92 holds for a scheduler; < 0.75 quarantines

MatchTier = Literal["custom_field", "outline", "division", "quarantine"]
RouteState = Literal["auto_route", "human_review", "quarantine"]


def classify_confidence(score: Decimal) -> RouteState:
    """The single site-canonical band function; identical wherever routing happens."""
    if score >= AUTO_ROUTE:
        return "auto_route"
    if score >= REVIEW_FLOOR:
        return "human_review"
    return "quarantine"


class WBSBinding(BaseModel):
    """A validated task-to-WBS resolution carrying its own routing decision."""

    model_config = ConfigDict(frozen=True)

    task_uid: int = Field(ge=1)
    outline_number: str = Field(description="Preserved for audit, even when unused")
    wbs_node: str | None
    match_tier: MatchTier
    confidence: Decimal = Field(ge=0, le=1)

    @field_validator("wbs_node")
    @classmethod
    def _valid_or_none(cls, v: str | None) -> str | None:
        if v is not None and not WBS_RE.match(v):
            raise ValueError(f"WBS node violates PROJ-NNN-DIV-NN: {v!r}")
        return v

    @property
    def route_state(self) -> RouteState:
        return classify_confidence(self.confidence)


class TaskWBSResolver:
    """Deterministic MSP-task -> WBS crosswalk, most stable key first."""

    def __init__(
        self,
        custom_field_map: dict[str, str],  # stable enterprise-WBS attribute -> node
        outline_map: dict[str, str],       # OutlineNumber -> node
        division_map: dict[str, str],      # parent outline -> division rollup node
    ) -> None:
        self.custom_field_map = custom_field_map
        self.outline_map = outline_map
        self.division_map = division_map

    def resolve(
        self,
        task_uid: int,
        outline_number: str,
        is_summary: bool,
        custom_wbs_attr: str | None = None,
    ) -> WBSBinding:
        # 0. Summary tasks carry no independent scope — never bind them.
        if is_summary:
            logger.info("Summary task UID %s skipped for binding", task_uid)
            return WBSBinding(
                task_uid=task_uid, outline_number=outline_number,
                wbs_node=None, match_tier="quarantine", confidence=Decimal("0.0"),
            )

        # 1. Stable custom field — highest confidence, survives outline renumbering.
        if custom_wbs_attr and custom_wbs_attr in self.custom_field_map:
            return WBSBinding(
                task_uid=task_uid, outline_number=outline_number,
                wbs_node=self.custom_field_map[custom_wbs_attr],
                match_tier="custom_field", confidence=Decimal("0.98"),
            )

        # 2. Exact OutlineNumber crosswalk hit.
        if outline_number in self.outline_map:
            return WBSBinding(
                task_uid=task_uid, outline_number=outline_number,
                wbs_node=self.outline_map[outline_number],
                match_tier="outline", confidence=Decimal("0.94"),
            )

        # 3. Parent-division rollup -> valid, but ask a scheduler to confirm.
        parent = outline_number.rsplit(".", 1)[0] if "." in outline_number else outline_number
        if parent in self.division_map:
            return WBSBinding(
                task_uid=task_uid, outline_number=outline_number,
                wbs_node=self.division_map[parent],
                match_tier="division", confidence=Decimal("0.83"),
            )

        # 4. Nothing matched -> quarantine, never bind to a guessed bucket.
        logger.warning("No WBS mapping for task UID %s (%s); quarantining",
                       task_uid, outline_number)
        return WBSBinding(
            task_uid=task_uid, outline_number=outline_number,
            wbs_node=None, match_tier="quarantine", confidence=Decimal("0.0"),
        )


if __name__ == "__main__":
    resolver = TaskWBSResolver(
        custom_field_map={"STR-STEEL-L3": "PROJ-014-STR-02"},
        outline_map={"1.2.3": "PROJ-014-STR-02", "1.4.1": "PROJ-014-ELEC-07"},
        division_map={"1.2": "PROJ-014-STR-00"},
    )
    rows = [
        (12, "1.2.3", False, "STR-STEEL-L3"),  # custom field -> auto
        (13, "1.2.3", False, None),            # outline hit  -> auto
        (14, "1.2.9", False, None),            # division rollup -> review
        (15, "9.9.9", False, None),            # unmapped     -> quarantine
        (1, "1", True, None),                  # summary      -> skipped
    ]
    for uid, outline, summary, attr in rows:
        b = resolver.resolve(uid, outline, summary, attr)
        print(f"UID {uid:>3}  {str(b.wbs_node):<16} {b.match_tier:<12} {b.route_state}")
```

## Common Mistakes and Gotchas

**Keying the crosswalk on OutlineNumber alone.** MS Project renumbers `OutlineNumber` whenever a summary task is inserted, deleted, or moved, so a crosswalk built against last week's outline resolves this week's tasks to the wrong node — and because both are valid-looking `PROJ-NNN-DIV-NN` codes, nothing raises. Anchor the crosswalk on a stable custom text field (an enterprise WBS attribute set in Project) as the `0.98` tier and demote `OutlineNumber` to a fallback. When only the outline is available, treat any post-update binding as provisional until a scheduler confirms it.

**Binding summary tasks as if they were leaves.** A `<Summary>1</Summary>` row aggregates the duration and float of its children. Emit a binding for it and its children, and the same scope posts twice — the rollup and the detail both count. Filter to leaf tasks before resolving, and if the comparators need the hierarchy, rebuild it from `OutlineLevel` separately rather than binding the summary rows.

**Routing unmapped tasks to a real WBS bucket.** The tempting shortcut sends anything unrecognized to a catch-all node so the batch "completes." That buries the failure: the mis-bound task's float and criticality look reconciled until an audit or a cost reconciliation exposes them. Quarantine instead — a `0.00` score and a held record force triage, exactly how [fallback alert routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/) is meant to surface the gap. Quarantine here is the schedule-side cousin of a dead-letter queue.

## Where This Fits in the Pipeline

This resolver is the binding stage of [MS Project schedule parsing](https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/), taking the typed rows produced by [reading MS Project XML exports with Python](https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/reading-ms-project-xml-exports-with-python/) and attaching each to a canonical node. The crosswalk it consults is defined once under [WBS mapping strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/) inside the [construction data architecture and taxonomy](https://www.construction-automation.org/construction-data-architecture-taxonomy/), which is what lets a schedule task and a cost code that describe the same scope land on the identical WBS element. A cleanly bound task becomes part of the shared `ScheduleActivity` contract that feeds critical-path and baseline comparison; a quarantined or review-band task holds until a scheduler resolves it, and the `0.92` / `0.75` bands used here are the same ones applied across every routing decision on the site, keeping audit behavior consistent from schedule intake to ledger.

## Frequently Asked Questions

<details class="faq-item">
<summary>Why prefer a custom field over OutlineNumber as the crosswalk key?</summary>

`OutlineNumber` is positional: MS Project renumbers it whenever a summary task is inserted, deleted, or moved, so a crosswalk keyed on it silently mis-binds after any structural edit. A custom text field carrying the enterprise WBS attribute is set once and travels with the task across updates, which is why it scores the `0.98` auto-route tier while the outline hit sits just below it at `0.94`.

</details>

<details class="faq-item">
<summary>What confidence does a division-level rollup get, and why?</summary>

A parent-division rollup scores `0.83`, which lands in the `0.75`–`0.92` human-review band. The binding is plausible — the task genuinely belongs under that division — but posting a leaf task straight to a parent bucket buries detail the schedule may need. The score routes it to a scheduler who either confirms the rollup or adds the missing granular mapping.

</details>

<details class="faq-item">
<summary>What happens to a task with no WBS mapping at all?</summary>

It is quarantined with a `0.00` score and a null node, not routed to a catch-all bucket. The held record forces triage instead of letting a mis-bound task look reconciled. Binding unmapped schedule scope to a real WBS element is what makes misattributed float and cost invisible until an audit.

</details>

<details class="faq-item">
<summary>Why are summary tasks excluded from binding?</summary>

A summary task aggregates the duration and float of its children, so binding both the summary and its leaves double-counts the same scope against the WBS node. The resolver quarantines summary rows and binds only leaf tasks; the rollup, if the comparators need it, is reconstructed separately from `OutlineLevel`.

</details>

<details class="faq-item">
<summary>Are these confidence thresholds the same as the cost-side resolver?</summary>

Yes. The `0.92` auto-route and `0.75` review floor are site-canonical and identical to the thresholds used when mapping MasterFormat cost codes to WBS. Reusing one band function everywhere means a scheduler and an estimator interpret a confidence score the same way, and audit behavior is uniform whether a record originated in a schedule or a cost ledger.

</details>

## Related

- [MS Project Schedule Parsing](https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/)
- [Reading MS Project XML Exports with Python](https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/reading-ms-project-xml-exports-with-python/)
- [WBS Mapping Strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/)
- [Construction Data Architecture & Taxonomy](https://www.construction-automation.org/construction-data-architecture-taxonomy/)
- [Fallback Alert Routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/)

← Back to [MS Project Schedule Parsing](https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Map Microsoft Project tasks to canonical WBS elements in Python",
  "description": "Resolve each MSP task to a PROJ-NNN-DIV-NN WBS node through a stable custom-field or OutlineNumber crosswalk, scoring each tier by the site-canonical confidence bands to auto-route, flag for review, or quarantine.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Try the stable custom-field key first",
      "text": "Look up the task's enterprise-WBS custom attribute in the crosswalk; a hit scores 0.98 and auto-routes because the key survives OutlineNumber renumbering.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/mapping-ms-project-tasks-to-wbs-elements/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Fall back to the OutlineNumber crosswalk",
      "text": "When no custom field is present, resolve the exact OutlineNumber against the crosswalk, scoring the hit 0.94 for auto-route.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/mapping-ms-project-tasks-to-wbs-elements/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Roll up to the parent division for review",
      "text": "If only the parent outline maps, bind to the division rollup node at 0.83 so it lands in the human-review band for a scheduler to confirm.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/mapping-ms-project-tasks-to-wbs-elements/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Quarantine anything unmapped",
      "text": "Return a 0.00 score and a null node for summary tasks and unmapped tasks so they are held for triage rather than bound to a guessed bucket.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/mapping-ms-project-tasks-to-wbs-elements/#production-code-example"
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
      "name": "Why prefer a custom field over OutlineNumber as the crosswalk key?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "OutlineNumber is positional: MS Project renumbers it whenever a summary task is inserted, deleted, or moved, so a crosswalk keyed on it silently mis-binds after any structural edit. A custom text field carrying the enterprise WBS attribute is set once and travels with the task across updates, which is why it scores the 0.98 auto-route tier while the outline hit sits at 0.94."
      }
    },
    {
      "@type": "Question",
      "name": "What confidence does a division-level rollup get, and why?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "A parent-division rollup scores 0.83, which lands in the 0.75 to 0.92 human-review band. The binding is plausible but posting a leaf task straight to a parent bucket buries detail the schedule may need, so the score routes it to a scheduler who either confirms the rollup or adds the missing granular mapping."
      }
    },
    {
      "@type": "Question",
      "name": "What happens to a task with no WBS mapping at all?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "It is quarantined with a 0.00 score and a null node, not routed to a catch-all bucket. The held record forces triage instead of letting a mis-bound task look reconciled. Binding unmapped schedule scope to a real WBS element is what makes misattributed float and cost invisible until an audit."
      }
    },
    {
      "@type": "Question",
      "name": "Why are summary tasks excluded from binding?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "A summary task aggregates the duration and float of its children, so binding both the summary and its leaves double-counts the same scope against the WBS node. The resolver quarantines summary rows and binds only leaf tasks; the rollup, if needed, is reconstructed separately from OutlineLevel."
      }
    },
    {
      "@type": "Question",
      "name": "Are these confidence thresholds the same as the cost-side resolver?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Yes. The 0.92 auto-route and 0.75 review floor are site-canonical and identical to the thresholds used when mapping MasterFormat cost codes to WBS. Reusing one band function everywhere means a scheduler and an estimator interpret a confidence score the same way, and audit behavior is uniform across schedule and cost data."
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
      "name": "MS Project Schedule Parsing",
      "item": "https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/"
    },
    {
      "@type": "ListItem",
      "position": 4,
      "name": "Mapping MS Project Tasks to WBS Elements",
      "item": "https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/mapping-ms-project-tasks-to-wbs-elements/"
    }
  ]
}
</script>
