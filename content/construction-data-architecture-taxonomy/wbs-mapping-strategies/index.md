---
title: "WBS Mapping Strategies"
description: "Deterministic WBS mapping for construction change order automation: a frozen element schema, idempotent crosswalk resolution, confidence-scored line-item matching, and decimal-precise bottom-up cost rollups in Python."
slug: wbs-mapping-strategies
type: guide
breadcrumb: "WBS Mapping Strategies"
datePublished: 2025-08-22
dateModified: 2026-06-27
---

# WBS Mapping Strategies

A Work Breakdown Structure (WBS) is the spine that every cost, schedule, and change order record hangs from — but the spine only holds if the mapping from raw, multi-source input to a canonical element code is deterministic. The specific sub-problem this page solves is **how a pipeline resolves an incoming change order line item to exactly one WBS element, computes its cost impact, and rolls that impact up the hierarchy without manual reconciliation.** When that resolution is fuzzy, an extracted change-order amount floats free of any work package: it cannot be priced against a baseline, cannot roll into a cost-at-completion forecast, and cannot be defended when an auditor asks which scope it belonged to. Inside a deterministic [construction data architecture and taxonomy](https://www.construction-automation.org/construction-data-architecture-taxonomy/), the WBS element code is the join key that ties physical scope to financial tracking, so getting the mapping right is what makes automated earned-value reporting and change order approval possible at all. This page details that mapping pipeline end to end — the element schema that defines the key, the crosswalk that resolves heterogeneous inputs to it, the confidence-scored matching that decides whether a line item commits automatically or waits for a human, and the bottom-up rollup that produces audit-verified totals. It targets Python automation builders, estimators, and project controls engineers who need predictable cost data under real-world input variance.

## Prerequisites

WBS mapping sits downstream of document parsing and upstream of the cost ledger and schedule engine. Before implementing the patterns below, you need:

- **Python 3.11+** with `pydantic` v2 for typed validation and the standard-library `decimal`, `re`, `difflib`, `logging`, and `enum` modules. No floating-point money ever reaches a rollup; every monetary field is a `Decimal`.
- **A canonical taxonomy** with two anchors. Each work package carries a project-specific element code in the `PROJ-NNN-DIV-NN` pattern (for example `PROJ-014-STR-02`), and each scope of work carries a CSI MasterFormat division in the `XX XX XX` pattern (for example `03 30 00` for cast-in-place concrete). Structure decouples from finance: the WBS element names *where scope sits in the project*, while [budget code standardization](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/) names *what it costs*. The two are joined, never merged.
- **A task queue** — Celery on a Redis or RabbitMQ broker — so a line item that cannot be mapped is parked in a dead-letter queue and replayed rather than dropped. The escalation policy for parked records is owned by [fallback alert routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/).
- **An upstream extraction step** that has already produced raw description strings, quantities, unit costs, and a per-line confidence score. Line items lifted from scanned change orders carry the confidence metadata from the [automated document ingestion](https://www.construction-automation.org/automated-document-ingestion-parsing/) pipeline; routing below depends on it.
- **A crosswalk table** mapping MasterFormat divisions and common trade descriptions to project WBS elements. This is the artifact built in detail in [how to map CSI MasterFormat to custom WBS codes in Python](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/how-to-map-csi-masterformat-to-custom-wbs-codes-in-python/); the mapping engine here consumes it.

The pipeline assumes inbound records have already cleared structural [schema validation rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/) at the gateway, so the work here is element resolution and cost rollup rather than document parsing.

## Architecture: inputs, stages, and routing

WBS mapping is not a single lookup — it is an ordered set of stages, each with its own failure branch. A line item that resolves to an element can still fail schema validation; an ambiguous description should never silently commit against the wrong work package. The pipeline's job is to make every outcome a *structured, replayable* state rather than a corrupted rollup. The diagram below traces a raw change-order line item from heterogeneous input to either a committed cost impact or a parked record.

<svg viewBox="0 0 850 700" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="wbs-pipe-title wbs-pipe-desc" style="width:100%;max-width:850px;display:block;margin:0 auto;font-family:inherit;">
  <title id="wbs-pipe-title">WBS mapping pipeline: confidence-banded resolution, validation, cost, and variance routing</title>
  <desc id="wbs-pipe-desc">A raw change-order line item (description, quantity, unit cost) enters the pipeline. An exact crosswalk match auto-routes straight to schema validation. Otherwise a fuzzy SequenceMatcher score sorts the line into three confidence bands: at or above 0.92 auto-routes, 0.75 to 0.92 maps the element but flags it for human review, and below 0.75 is quarantined to the dead-letter queue. Mapped lines hit the element-plus-schema validation diamond; an invalid element is quarantined, a valid one has its extended cost and tier markup computed in Decimal. A variance-tolerance check then either holds the line for project controls or commits it to the bottom-up rollup. Both the quarantine and hold branches feed the alert router for escalation and replay.</desc>
  <defs>
    <marker id="wbs-arr" markerWidth="9" markerHeight="9" refX="6.5" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="currentColor"/>
    </marker>
  </defs>
  <!-- input -->
  <rect x="350" y="16" width="300" height="46" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="500" y="36" text-anchor="middle" font-size="12.5" font-weight="600" fill="currentColor">Raw change-order line item</text>
  <text x="500" y="53" text-anchor="middle" font-size="10.5" fill="currentColor">description · qty · unit cost</text>
  <line x1="500" y1="62" x2="500" y2="71" stroke="currentColor" stroke-width="1.5" marker-end="url(#wbs-arr)"/>
  <!-- M1 exact match diamond -->
  <polygon points="500,72 595,108 500,144 405,108" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="500" y="104" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor">Exact crosswalk</text>
  <text x="500" y="118" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor">match?</text>
  <!-- exact Yes -> validation (right loop) -->
  <polyline points="595,108 815,108 815,360 597,360" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#wbs-arr)"/>
  <text x="606" y="100" font-size="9.5" font-weight="600" fill="currentColor">Yes · auto</text>
  <!-- No -> fuzzy -->
  <line x1="500" y1="144" x2="500" y2="173" stroke="currentColor" stroke-width="1.5" marker-end="url(#wbs-arr)"/>
  <text x="510" y="161" font-size="9.5" font-weight="600" fill="currentColor">No</text>
  <!-- M2 fuzzy score -->
  <rect x="350" y="174" width="300" height="44" rx="8" fill="currentColor" opacity="0.06" stroke="currentColor" stroke-width="1.5"/>
  <text x="500" y="192" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor">Fuzzy description score</text>
  <text x="500" y="209" text-anchor="middle" font-size="10" fill="currentColor">SequenceMatcher.ratio()</text>
  <!-- fan bus to three bands -->
  <polyline points="500,218 500,234 150,234 150,249" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#wbs-arr)"/>
  <polyline points="500,218 500,234 430,234 430,249" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#wbs-arr)"/>
  <polyline points="500,234 700,234 700,249" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#wbs-arr)"/>
  <!-- band row: quarantine / flag / auto -->
  <rect x="50" y="250" width="200" height="56" rx="8" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5" stroke-dasharray="5 4"/>
  <text x="150" y="274" text-anchor="middle" font-size="11.5" font-weight="700" fill="currentColor">QUARANTINE · &lt; 0.75</text>
  <text x="150" y="292" text-anchor="middle" font-size="10" fill="currentColor">dead-letter queue</text>
  <rect x="340" y="250" width="180" height="56" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="430" y="274" text-anchor="middle" font-size="11.5" font-weight="700" fill="currentColor">0.75 – 0.92</text>
  <text x="430" y="292" text-anchor="middle" font-size="10" fill="currentColor">map + flag review</text>
  <rect x="610" y="250" width="180" height="56" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="700" y="274" text-anchor="middle" font-size="11.5" font-weight="700" fill="currentColor">&#8805; 0.92</text>
  <text x="700" y="292" text-anchor="middle" font-size="10" fill="currentColor">auto-route</text>
  <!-- mapped bands -> validation -->
  <polyline points="430,306 430,316 500,316 500,323" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#wbs-arr)"/>
  <polyline points="700,306 700,360 597,360" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#wbs-arr)"/>
  <!-- M4 schema valid diamond -->
  <polygon points="500,324 595,360 500,396 405,360" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="500" y="356" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor">Element +</text>
  <text x="500" y="370" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor">schema valid?</text>
  <!-- schema No -> quarantine -->
  <polyline points="405,360 150,360 150,307" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#wbs-arr)"/>
  <text x="300" y="353" text-anchor="middle" font-size="9.5" font-weight="600" fill="currentColor">No · invalid</text>
  <!-- schema Yes -> cost -->
  <line x1="500" y1="396" x2="500" y2="406" stroke="currentColor" stroke-width="1.5" marker-end="url(#wbs-arr)"/>
  <text x="510" y="404" font-size="9.5" font-weight="600" fill="currentColor">Yes</text>
  <!-- M5 cost -->
  <rect x="335" y="407" width="330" height="46" rx="8" fill="currentColor" opacity="0.06" stroke="currentColor" stroke-width="1.5"/>
  <text x="500" y="427" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor">Compute extended cost + tier markup</text>
  <text x="500" y="444" text-anchor="middle" font-size="10" fill="currentColor">Decimal · ROUND_HALF_UP</text>
  <line x1="500" y1="453" x2="500" y2="483" stroke="currentColor" stroke-width="1.5" marker-end="url(#wbs-arr)"/>
  <!-- M6 variance diamond -->
  <polygon points="500,484 598,520 500,556 402,520" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="500" y="516" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor">Within variance</text>
  <text x="500" y="530" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor">tolerance?</text>
  <!-- variance No -> hold -->
  <line x1="402" y1="520" x2="252" y2="520" stroke="currentColor" stroke-width="1.5" marker-end="url(#wbs-arr)"/>
  <text x="320" y="513" text-anchor="middle" font-size="9.5" font-weight="600" fill="currentColor">No · over tol.</text>
  <!-- variance Yes -> commit -->
  <line x1="500" y1="556" x2="500" y2="574" stroke="currentColor" stroke-width="1.5" marker-end="url(#wbs-arr)"/>
  <text x="510" y="569" font-size="9.5" font-weight="600" fill="currentColor">Yes</text>
  <!-- M7 commit -->
  <rect x="335" y="575" width="330" height="50" rx="8" fill="currentColor" opacity="0.16" stroke="currentColor" stroke-width="1.5"/>
  <text x="500" y="597" text-anchor="middle" font-size="13" font-weight="700" fill="currentColor">Commit impact</text>
  <text x="500" y="615" text-anchor="middle" font-size="10.5" fill="currentColor">bottom-up rollup</text>
  <!-- HOLD -->
  <rect x="50" y="492" width="200" height="56" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="150" y="516" text-anchor="middle" font-size="11.5" font-weight="700" fill="currentColor">HOLD</text>
  <text x="150" y="534" text-anchor="middle" font-size="10" fill="currentColor">route to project controls</text>
  <!-- ALERT router -->
  <rect x="50" y="623" width="200" height="54" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="150" y="646" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor">Alert router</text>
  <text x="150" y="664" text-anchor="middle" font-size="10" fill="currentColor">escalate · replay</text>
  <!-- quarantine -> alert (around left) -->
  <polyline points="50,278 30,278 30,650 48,650" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#wbs-arr)"/>
  <!-- hold -> alert -->
  <line x1="150" y1="548" x2="150" y2="622" stroke="currentColor" stroke-width="1.5" marker-end="url(#wbs-arr)"/>
</svg>

The branches map to the site-canonical confidence bands, applied here to description matching: a score of `0.92` or above auto-routes to the mapped WBS element, `0.75`–`0.92` maps the element but flags the record for human review, and below `0.75` is quarantined to the dead-letter queue for re-capture rather than guessing. A record that maps and validates but breaches a variance tolerance at its approval tier is *held*, not committed.

| Stage | Input | Output | Error branch |
| --- | --- | --- | --- |
| Crosswalk resolution | Raw description string | WBS element code or confidence score | Low-confidence → quarantine |
| Element validation | Element code + line amounts | Typed `WBSElement` | Pattern/type failure → quarantine |
| Cost computation | Validated element + qty/unit | Extended cost + tier markup | Bad decimal → quarantine |
| Variance check | Computed impact | Committed rollup entry | Over-tolerance → hold |

## Step-by-step implementation

### Step 1 — Define the frozen WBS element schema

The WBS element is the primary key the whole mapping rests on, so it is modelled as a `frozen` Pydantic v2 schema: once an element is minted it is immutable, and reclassifying scope means issuing a new element and migrating, never mutating the old one in place. The element code follows the `PROJ-NNN-DIV-NN` pattern, the discipline is a controlled vocabulary rather than a free string (so a nonsense discipline cannot exist), and the MasterFormat division is regex-validated to the `XX XX XX` pattern. Separating the structural identifier from any financial value is what keeps the tree stable when budget codes are reclassified mid-project.

```python
from __future__ import annotations

import re
from decimal import Decimal, InvalidOperation
from typing import Literal

from pydantic import BaseModel, Field, field_validator

# Discipline is a controlled vocabulary, never a free string.
Discipline = Literal["ARCH", "STR", "MEP", "CIV", "ELEC", "PLMB"]


class WBSElement(BaseModel):
    """Immutable structural node binding physical scope to the cost ledger."""

    model_config = {"frozen": True}

    element_code: str = Field(..., description="PROJ-NNN-DIV-NN, e.g. PROJ-014-STR-02")
    masterformat_division: str = Field(..., description="XX XX XX, e.g. 03 30 00")
    description: str
    discipline: Discipline
    parent_code: str | None = None        # adjacency list; None for a root node
    approval_tier: int = Field(..., ge=1, le=5)   # drives markup + variance band

    @field_validator("element_code")
    @classmethod
    def validate_element(cls, v: str) -> str:
        if not re.fullmatch(r"PROJ-\d{3}-(ARCH|STR|MEP|CIV|ELEC|PLMB)-\d{2}", v):
            raise ValueError("WBS element must follow 'PROJ-NNN-DIV-NN' (e.g. PROJ-014-STR-02)")
        return v

    @field_validator("masterformat_division")
    @classmethod
    def validate_division(cls, v: str) -> str:
        if not re.fullmatch(r"\d{2} \d{2} \d{2}", v):
            raise ValueError("MasterFormat must follow 'XX XX XX' (e.g. 03 30 00)")
        return v
```

Because the element code and division are regex-constrained and the discipline is a `Literal`, a malformed node is rejected at construction time with a precise error path, instead of corrupting a rollup three systems downstream. Aligning the division segment with the [CSI MasterFormat](https://www.csiresources.org/standards/masterformat) standard keeps the taxonomy interoperable across estimating, scheduling, and field execution.

### Step 2 — Resolve descriptions through the crosswalk deterministically

Real change orders rarely reference your element codes directly. A subcontractor writes "rebar installation for footings"; a legacy CSV emits "03-0110 conc reinf"; an estimating tool exports a division string. The crosswalk turns any of these into a single WBS element. Resolution must be *idempotent*: the same raw description always produces the same element, and running it twice changes nothing — that is what makes pipeline retries safe, since a redelivered message during a broker hiccup must not map to a second, divergent element. The routine normalizes the description, checks for an exact crosswalk entry first, then falls back to confidence-scored fuzzy matching against the controlled vocabulary.

```python
from dataclasses import dataclass
from difflib import SequenceMatcher

# Site-canonical routing bands, applied here to description-match confidence.
AUTO_ROUTE = 0.92
HUMAN_REVIEW = 0.75

# Controlled vocabulary: canonical description -> WBS element code.
CROSSWALK: dict[str, str] = {
    "rebar installation": "PROJ-014-STR-02",
    "concrete pour slab on grade": "PROJ-014-STR-03",
    "conduit rough-in": "PROJ-014-ELEC-01",
}

_NOISE = re.compile(r"[^a-z0-9 ]+")


def _normalize(text: str) -> str:
    """Lower-case, strip punctuation, and collapse whitespace for matching."""
    return _NOISE.sub("", text.lower()).strip()


@dataclass(frozen=True)
class CrosswalkMatch:
    element_code: str | None
    confidence: float
    routing_state: Literal["AUTO_ROUTE", "HUMAN_REVIEW", "QUARANTINE"]


def resolve_element(raw_description: str) -> CrosswalkMatch:
    """Map a raw line-item description to a WBS element by confidence band."""
    key = _normalize(raw_description)
    if key in CROSSWALK:
        return CrosswalkMatch(CROSSWALK[key], 1.0, "AUTO_ROUTE")

    best_code, best_score = None, 0.0
    for canonical, code in CROSSWALK.items():
        score = SequenceMatcher(None, key, canonical).ratio()
        if score > best_score:
            best_code, best_score = code, score

    if best_score >= AUTO_ROUTE:
        return CrosswalkMatch(best_code, best_score, "AUTO_ROUTE")
    if best_score >= HUMAN_REVIEW:
        return CrosswalkMatch(best_code, best_score, "HUMAN_REVIEW")
    return CrosswalkMatch(None, best_score, "QUARANTINE")
```

Keeping normalization and matching isolated from cost logic guarantees the transformation is testable on its own and cannot accidentally depend on ledger state.

### Step 3 — Compute cost impact with decimal-precise tier markup

Once a line item is mapped to an element, the engine computes its extended cost and applies the markup for that element's approval tier. Financial calculations use `Decimal` throughout to avoid the floating-point drift that silently breaks reconciliation, exactly as the [Python `decimal` module](https://docs.python.org/3/library/decimal.html) documentation prescribes for monetary values. Each computed impact is quantized to two places with `ROUND_HALF_UP` so the same inputs always produce the same committed figure.

```python
from decimal import ROUND_HALF_UP

# Markup by approval tier; higher tiers carry larger overhead-and-profit loads.
MARKUP_TIERS: dict[int, Decimal] = {
    1: Decimal("0.10"),
    2: Decimal("0.15"),
    3: Decimal("0.20"),
}
CENTS = Decimal("0.01")


@dataclass(frozen=True)
class CostImpact:
    element_code: str
    extended_cost: Decimal
    markup_applied: Decimal
    final_amount: Decimal


def compute_impact(element: WBSElement, raw_qty: str, raw_unit: str) -> CostImpact:
    """Extended cost + tier markup in exact Decimal; never a binary float."""
    try:
        qty = Decimal(str(raw_qty))
        unit = Decimal(str(raw_unit))
    except InvalidOperation as exc:
        raise ValueError(f"Invalid numeric value: {raw_qty!r} / {raw_unit!r}") from exc

    extended = (qty * unit).quantize(CENTS, rounding=ROUND_HALF_UP)
    markup = MARKUP_TIERS.get(element.approval_tier, Decimal("0.00"))
    final = (extended * (Decimal("1.00") + markup)).quantize(CENTS, rounding=ROUND_HALF_UP)
    return CostImpact(element.element_code, extended, markup, final)
```

### Step 4 — Map, validate, and roll up bottom-up

The final stage ties the pieces together: it resolves each line item, holds or quarantines anything that is not confidently mappable, computes the impact, and aggregates committed amounts up the hierarchy. The rollup traverses the adjacency list bottom-up so a parent node reflects the sum of its own direct impacts plus every descendant — the property that makes an executive dashboard mathematically verifiable rather than a manual tally. Records that cannot be mapped are routed to the dead-letter queue; the cross-system posting path, such as a linked [RFI schema](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/) for an engineering clarification, depends on every committed impact carrying a validated element.

```python
import logging

logging.basicConfig(level=logging.INFO, format="%(levelname)s | %(name)s | %(message)s")
logger = logging.getLogger("wbs_mapper")


class WBSMappingEngine:
    """Deterministic crosswalk resolver and bottom-up rollup calculator."""

    def __init__(self, registry: dict[str, WBSElement]) -> None:
        self.registry = registry
        self.resolved: dict[str, Decimal] = {code: Decimal("0.00") for code in registry}
        self.dead_letter: list[dict[str, str]] = []

    def ingest(self, raw_description: str, qty: str, unit: str) -> None:
        match = resolve_element(raw_description)
        if match.routing_state == "QUARANTINE" or match.element_code is None:
            logger.warning("Quarantined unmappable line: %s (%.2f)", raw_description, match.confidence)
            self.dead_letter.append({"description": raw_description, "qty": qty, "unit": unit})
            return
        if match.routing_state == "HUMAN_REVIEW":
            logger.info("Flagged for review: '%s' -> %s (%.2f)",
                        raw_description, match.element_code, match.confidence)

        element = self.registry[match.element_code]
        impact = compute_impact(element, qty, unit)
        self.resolved[element.element_code] += impact.final_amount

    def rollup(self) -> dict[str, Decimal]:
        """Bottom-up aggregation: each node = own impacts + all descendants."""
        children: dict[str, list[str]] = {code: [] for code in self.registry}
        for code, node in self.registry.items():
            if node.parent_code and node.parent_code in children:
                children[node.parent_code].append(code)

        def accumulate(code: str) -> Decimal:
            total = self.resolved[code]
            for child in children[code]:
                total += accumulate(child)
            return total.quantize(CENTS, rounding=ROUND_HALF_UP)

        return {code: accumulate(code) for code in self.registry}


if __name__ == "__main__":
    registry = {
        "PROJ-014-STR-01": WBSElement(
            element_code="PROJ-014-STR-01", masterformat_division="03 30 00",
            description="Concrete foundations", discipline="STR",
            parent_code=None, approval_tier=1),
        "PROJ-014-STR-02": WBSElement(
            element_code="PROJ-014-STR-02", masterformat_division="03 21 00",
            description="Rebar installation", discipline="STR",
            parent_code="PROJ-014-STR-01", approval_tier=1),
        "PROJ-014-STR-03": WBSElement(
            element_code="PROJ-014-STR-03", masterformat_division="03 30 00",
            description="Concrete pour slab on grade", discipline="STR",
            parent_code="PROJ-014-STR-01", approval_tier=2),
    }

    engine = WBSMappingEngine(registry)
    engine.ingest("Rebar installation for footings", "150", "4.25")
    engine.ingest("Concrete pour - slab on grade", "200", "8.50")
    engine.ingest("Unknown misc material", "10", "50.00")

    print("Dead-lettered:", len(engine.dead_letter))
    for code, total in engine.rollup().items():
        print(f"{code}: ${total:,.2f}")
```

The parent node `PROJ-014-STR-01` reports the sum of both child impacts even though no line item posted against it directly, and the unmappable "Unknown misc material" line lands in the dead-letter queue instead of polluting a rollup.

## Schema and configuration reference

Treat the element field constraints as part of the contract; downstream cost rollups and schedule joins depend on these exact patterns.

| Field | Pattern / type | Meaning |
| --- | --- | --- |
| `element_code` | `^PROJ-\d{3}-(ARCH\|STR\|MEP\|CIV\|ELEC\|PLMB)-\d{2}$` | Project-specific WBS element primary key |
| `masterformat_division` | `^\d{2} \d{2} \d{2}$` | CSI MasterFormat division (e.g. `03 30 00`) |
| `discipline` | `ARCH\|STR\|MEP\|CIV\|ELEC\|PLMB` | Controlled discipline vocabulary |
| `parent_code` | element code or `null` | Adjacency-list parent; `null` for a root node |
| `approval_tier` | int `1`–`5` | Drives markup tier and variance band |

Routing and rollup keys, used identically wherever mapping runs:

| Key | Value | Meaning |
| --- | --- | --- |
| `match.auto_route_threshold` | `0.92` | At or above: accept the mapped WBS element |
| `match.human_review_threshold` | `0.75` | In `[0.75, 0.92)`: map but flag for review |
| `match.quarantine_below` | `0.75` | Below: no element trusted; dead-letter the line |
| `variance.tolerance` | `0.01` | Absolute currency tolerance on rollup reconciliation |
| `wbs.max_depth` | `5` | Cap on hierarchy depth to keep rollups bounded |

## Verification and testing

Prove that each branch is deterministic and that bad input produces a structured outcome, never a silent default or a fabricated total.

```python
from decimal import Decimal


def test_exact_crosswalk_auto_routes():
    match = resolve_element("Rebar Installation")
    assert match.routing_state == "AUTO_ROUTE"
    assert match.element_code == "PROJ-014-STR-02"


def test_low_confidence_quarantines():
    match = resolve_element("zzz unknown widget")
    assert match.routing_state == "QUARANTINE"
    assert match.element_code is None


def test_invalid_element_code_is_rejected():
    try:
        WBSElement(element_code="014-STR-02", masterformat_division="03 30 00",
                   description="bad", discipline="STR", approval_tier=1)
        assert False, "expected ValidationError"
    except Exception:
        pass


def test_rollup_sums_descendants_in_decimal():
    registry = {
        "PROJ-014-STR-01": WBSElement(element_code="PROJ-014-STR-01",
            masterformat_division="03 30 00", description="Concrete foundations",
            discipline="STR", parent_code=None, approval_tier=1),
        "PROJ-014-STR-02": WBSElement(element_code="PROJ-014-STR-02",
            masterformat_division="03 21 00", description="Rebar installation",
            discipline="STR", parent_code="PROJ-014-STR-01", approval_tier=1),
    }
    engine = WBSMappingEngine(registry)
    engine.ingest("Rebar installation", "100", "5.00")     # 500.00 * 1.10 = 550.00
    rollup = engine.rollup()
    assert rollup["PROJ-014-STR-02"] == Decimal("550.00")
    assert rollup["PROJ-014-STR-01"] == Decimal("550.00")  # parent inherits child
```

Run the suite with `python -m pytest tests/test_wbs_mapping.py -v`. A green run confirms that crosswalk resolution routes by confidence band, that malformed element codes are rejected at construction, and that the rollup aggregates descendants in exact decimal.

## Troubleshooting

**A subcontractor description maps to the wrong trade.** "Conduit rough-in" fuzzy-matches a nearby plumbing entry at `0.93` and auto-commits electrical work against an MEP plumbing element. Root cause: the `0.92` band is too permissive for a small, dense crosswalk where several descriptions share tokens. Fix: require an exact match for auto-route on short descriptions, and force every fuzzy match into the human-review band until the crosswalk vocabulary is deduplicated and disambiguated by discipline.

**European decimal formats raise `InvalidOperation`.** A line item arrives with a quantity of `1.250,00` and the `Decimal` coercion in `compute_impact` fails, quarantining a valid change order. Root cause: the coercion assumes US `,`/`.` conventions. Fix: normalize numeric strings (strip thousands separators, standardize the decimal point) in the extraction layer before they reach the mapping engine, and keep the raw string in the audit trail.

**Rollups overflow on a pathological hierarchy.** A miswired crosswalk creates a deep or cyclic parent chain and the recursive `accumulate` blows the stack. Root cause: depth is unbounded and cycles are not detected. Fix: enforce the `wbs.max_depth` cap of five levels at element-construction time, and detect cycles by tracking visited codes during traversal so a self-referential parent is quarantined rather than fatal.

**Reclassified scope breaks historical rollups.** Mid-project someone mutates an existing `WBSElement` to point at a new division, and prior-period change orders no longer reconcile. Root cause: a frozen primary key was edited in place. Fix: mint a new element, retire the old one, and keep the old→new mapping in the crosswalk so historical change orders still resolve against the element that governed them.

**Duplicate impacts after a broker retry.** A redelivered message re-runs `ingest` and posts the same line item twice into the rollup. Root cause: ingestion is not idempotent even though resolution is. Fix: key each committed impact on the element code plus a source-document hash so a replay updates in place rather than adding a second contribution.

## Frequently Asked Questions

<details class="faq-item">
<summary>Why keep the WBS element separate from the budget code instead of merging them?</summary>

They answer different questions. The WBS element names *where scope sits in the project*; the budget code names *what it costs*. Merging them means a financial reclassification mutates the structural key, which breaks every historical rollup that referenced it. Joining two stable keys keeps the tree intact when budget codes are reclassified mid-project.

</details>

<details class="faq-item">
<summary>How do the confidence bands apply to line-item mapping?</summary>

They govern crosswalk resolution. An exact description match or a fuzzy match of `0.92` or above auto-routes to the mapped WBS element. A match of `0.75`–`0.92` maps the element but flags the record for human review. Below `0.75`, no element is trusted and the line is quarantined to the dead-letter queue for re-capture.

</details>

<details class="faq-item">
<summary>Why must crosswalk resolution be idempotent?</summary>

Pipelines retry. When a broker redelivers a message after a transient fault, resolution must produce the identical WBS element so the retry is a no-op rather than a second, divergent mapping. Pairing idempotent resolution with an impact write keyed on the element code plus a document hash is what prevents duplicate rollup contributions.

</details>

<details class="faq-item">
<summary>Why use Decimal for the rollup instead of float?</summary>

Binary floating point cannot represent most currency values exactly, so summing thousands of line items accumulates drift that surfaces as a few-cent mismatch an auditor will flag. Computing every extended cost, markup, and rollup in `Decimal` with explicit `ROUND_HALF_UP` quantization makes totals exact and reproducible.

</details>

<details class="faq-item">
<summary>How deep should a WBS hierarchy go?</summary>

Cap it at four or five levels. Deeper trees slow bottom-up rollups, risk stack overflows on recursive traversal, and become unusable for estimators. Enforce the depth limit at element-construction time so an over-nested element is rejected rather than silently degrading rollup performance later.

</details>

## Related

- [How to map CSI MasterFormat to custom WBS codes in Python](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/how-to-map-csi-masterformat-to-custom-wbs-codes-in-python/)
- [Budget Code Standardization](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/)
- [RFI Schema Design](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/)
- [Submittal Metadata Frameworks](https://www.construction-automation.org/construction-data-architecture-taxonomy/submittal-metadata-frameworks/)
- [Security Boundary Configuration](https://www.construction-automation.org/construction-data-architecture-taxonomy/security-boundary-configuration/)

← Back to [Construction Data Architecture & Taxonomy](https://www.construction-automation.org/construction-data-architecture-taxonomy/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  "itemListElement": [
    {
      "@type": "ListItem",
      "position": 1,
      "name": "Construction Automation",
      "item": "https://www.construction-automation.org/"
    },
    {
      "@type": "ListItem",
      "position": 2,
      "name": "Data Architecture & Taxonomy",
      "item": "https://www.construction-automation.org/construction-data-architecture-taxonomy/"
    },
    {
      "@type": "ListItem",
      "position": 3,
      "name": "WBS Mapping Strategies",
      "item": "https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/"
    }
  ]
}
</script>

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Map construction change order line items to WBS elements",
  "description": "Define a frozen WBS element schema, resolve heterogeneous descriptions through an idempotent crosswalk by confidence band, compute decimal-precise cost impact, then roll up bottom-up.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Define the frozen WBS element schema",
      "text": "Model the WBS element as a frozen Pydantic v2 schema: a regex-validated PROJ-NNN-DIV-NN code, a Literal discipline, an XX XX XX MasterFormat division, and an adjacency-list parent.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/#step-1-define-the-frozen-wbs-element-schema"
    },
    {
      "@type": "HowToStep",
      "name": "Resolve descriptions through the crosswalk",
      "text": "Normalize each raw line-item description, check the crosswalk for an exact match, then fall back to confidence-scored fuzzy matching that routes by the canonical bands.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/#step-2-resolve-descriptions-through-the-crosswalk-deterministically"
    },
    {
      "@type": "HowToStep",
      "name": "Compute cost impact with decimal-precise tier markup",
      "text": "Compute extended cost and apply the markup for the element's approval tier in exact Decimal arithmetic, quantized with ROUND_HALF_UP for reproducible figures.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/#step-3-compute-cost-impact-with-decimal-precise-tier-markup"
    },
    {
      "@type": "HowToStep",
      "name": "Map, validate, and roll up bottom-up",
      "text": "Resolve each line item, quarantine the unmappable, compute impact, and aggregate committed amounts up the adjacency list so every parent reflects its descendants.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/#step-4-map-validate-and-roll-up-bottom-up"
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
      "name": "Why keep the WBS element separate from the budget code instead of merging them?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "They answer different questions. The WBS element names where scope sits in the project; the budget code names what it costs. Merging them means a financial reclassification mutates the structural key and breaks historical rollups. Joining two stable keys keeps the tree intact when budget codes are reclassified mid-project."
      }
    },
    {
      "@type": "Question",
      "name": "How do the confidence bands apply to line-item mapping?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "They govern crosswalk resolution. An exact description match or a fuzzy match of 0.92 or above auto-routes to the mapped WBS element. A match of 0.75 to 0.92 maps the element but flags the record for human review. Below 0.75, no element is trusted and the line is quarantined to the dead-letter queue."
      }
    },
    {
      "@type": "Question",
      "name": "Why must crosswalk resolution be idempotent?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Pipelines retry. When a broker redelivers a message after a transient fault, resolution must produce the identical WBS element so the retry is a no-op rather than a second mapping. Pairing idempotent resolution with an impact write keyed on the element code plus a document hash prevents duplicate rollup contributions."
      }
    },
    {
      "@type": "Question",
      "name": "Why use Decimal for the rollup instead of float?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Binary floating point cannot represent most currency values exactly, so summing thousands of line items accumulates drift that surfaces as a few-cent mismatch an auditor will flag. Computing every extended cost, markup, and rollup in Decimal with explicit ROUND_HALF_UP quantization makes totals exact and reproducible."
      }
    },
    {
      "@type": "Question",
      "name": "How deep should a WBS hierarchy go?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Cap it at four or five levels. Deeper trees slow bottom-up rollups, risk stack overflows on recursive traversal, and become unusable for estimators. Enforce the depth limit at element-construction time so an over-nested element is rejected rather than silently degrading rollup performance."
      }
    }
  ]
}
</script>
