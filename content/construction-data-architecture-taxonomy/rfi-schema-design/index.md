---
title: "RFI Schema Design"
description: "A production RFI schema for construction change order automation: a typed Pydantic v2 contract, idempotent WBS normalization, confidence-scored classification routing, and decimal-precise impact validation in Python."
slug: rfi-schema-design
type: guide
breadcrumb: "RFI Schema Design"
datePublished: 2025-08-22
dateModified: 2026-06-27
---

# RFI Schema Design

Request for Information (RFI) workflows are the upstream trigger for most downstream change management: a single field question can cascade into a schedule adjustment, a budget reallocation, and a contractually binding change order. The specific sub-problem this page solves is **how a pipeline turns a free-form RFI — submitted as a PDF, an email thread, or a portal form — into a typed, machine-readable event that automation can route deterministically.** When that event is missing or loosely structured, RFIs sit in inboxes past their response deadline, cost exposure stays invisible until the monthly draw, and the same inquiry gets logged twice under two different location strings. Inside a deterministic [construction data architecture and taxonomy](https://www.construction-automation.org/construction-data-architecture-taxonomy/), the RFI schema is the contract that makes an inquiry routable: it pins down identity, classification, and quantified impact so the record can drive escalation and change order generation without a human re-keying it. This page details the ingestion-to-routing pipeline for that contract — the schema itself, the idempotent normalization that resolves field references to canonical scope, and the confidence-scored routing that decides whether an RFI auto-routes, waits for review, or is quarantined. It targets Python automation builders, project engineers, and estimators who need predictable RFI data under real-world input variance.

## Prerequisites

This subsystem sits downstream of document extraction and upstream of the change order ledger and the approval router. Before implementing the patterns below, you need:

- **Python 3.11+** with `pydantic` v2 for typed validation, plus the standard-library `decimal`, `re`, `difflib`, `enum`, `uuid`, and `logging` modules. No floating-point money touches an impact field; every monetary value is a `Decimal`.
- **A canonical scope taxonomy** to resolve against. RFI locations and disciplines must align with the same Work Breakdown Structure that drives [WBS mapping strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/); the RFI carries *what was asked and where*, the WBS node carries *where that scope sits in the project*.
- **A standardized cost vocabulary** so quantified impacts post against real accounts. Impact fields reference the canonical keys defined by [budget code standardization](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/) rather than ad-hoc cost labels.
- **A task queue** — Celery on a Redis or RabbitMQ broker — so malformed or low-confidence RFIs can be parked in a dead-letter queue and replayed instead of dropped. The escalation policy for parked and SLA-breached records is owned by [fallback alert routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/).
- **An upstream extraction step** that has produced raw field strings and a per-field confidence score. RFIs lifted from scanned drawings carry confidence metadata from the ingestion pipeline; the routing logic below depends on it.

The pipeline assumes inbound payloads have already cleared structural [schema validation rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/) at the API gateway, so the work here is RFI-specific normalization, impact validation, and routing — not document parsing.

## Architecture: states, inputs, and routing

An RFI is not a static document; it is a record that moves through a finite set of states, and every transition is a place where automation either advances the record or parks it. The schema has to support two orthogonal concerns at once: a **lifecycle state machine** (Draft → Submitted → In Review → Answered → Closed, with an Escalated branch) and an **ingestion pipeline** that normalizes and routes each inbound payload. Keeping these separate is what lets a high-impact RFI escalate without breaking its lifecycle invariants. The state machine below governs the legal transitions a single RFI may take.

<svg viewBox="0 0 600 470" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="rfi-sm-title rfi-sm-desc" aria-label="RFI lifecycle state machine" style="width:100%;max-width:600px;display:block;margin:0 auto;font-family:inherit;">
  <title id="rfi-sm-title">RFI lifecycle state machine</title>
  <desc id="rfi-sm-desc">An RFI moves from a start node into Draft, then Submitted on submit, then In Review on assigning a reviewer. From In Review it transitions to Answered when the response is complete, or branches to Escalated on an SLA breach or high impact; an executive response moves an Escalated RFI to Answered. Answered transitions to Closed on verification, which reaches the terminal end node.</desc>
  <defs>
    <marker id="rfi-sm-arr" markerWidth="9" markerHeight="9" refX="6.5" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="currentColor"/>
    </marker>
  </defs>
  <!-- start node -->
  <circle cx="170" cy="8" r="6" fill="currentColor"/>
  <line x1="170" y1="14" x2="170" y2="24" stroke="currentColor" stroke-width="1.5" marker-end="url(#rfi-sm-arr)"/>
  <!-- main column states -->
  <rect x="90" y="24" width="160" height="44" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="170" y="51" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor">Draft</text>
  <rect x="90" y="104" width="160" height="44" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="170" y="131" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor">Submitted</text>
  <rect x="90" y="184" width="160" height="44" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="170" y="211" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor">In Review</text>
  <rect x="90" y="300" width="160" height="44" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="170" y="327" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor">Answered</text>
  <rect x="90" y="380" width="160" height="44" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="170" y="407" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor">Closed</text>
  <!-- escalated branch state -->
  <rect x="380" y="184" width="160" height="44" rx="8" fill="currentColor" opacity="0.07" stroke="currentColor" stroke-width="1.5" stroke-dasharray="5 3"/>
  <text x="460" y="211" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor">Escalated</text>
  <!-- main transitions -->
  <line x1="170" y1="68" x2="170" y2="104" stroke="currentColor" stroke-width="1.5" marker-end="url(#rfi-sm-arr)"/>
  <text x="180" y="90" font-size="10" fill="currentColor">submit</text>
  <line x1="170" y1="148" x2="170" y2="184" stroke="currentColor" stroke-width="1.5" marker-end="url(#rfi-sm-arr)"/>
  <text x="180" y="170" font-size="10" fill="currentColor">assign reviewer</text>
  <line x1="170" y1="228" x2="170" y2="300" stroke="currentColor" stroke-width="1.5" marker-end="url(#rfi-sm-arr)"/>
  <text x="180" y="267" font-size="10" fill="currentColor">response complete</text>
  <line x1="170" y1="344" x2="170" y2="380" stroke="currentColor" stroke-width="1.5" marker-end="url(#rfi-sm-arr)"/>
  <text x="180" y="366" font-size="10" fill="currentColor">verify</text>
  <!-- escalation branch -->
  <line x1="250" y1="206" x2="380" y2="206" stroke="currentColor" stroke-width="1.5" marker-end="url(#rfi-sm-arr)"/>
  <text x="315" y="198" text-anchor="middle" font-size="10" fill="currentColor">SLA breach / high impact</text>
  <path d="M460,228 L460,322 L252,322" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#rfi-sm-arr)"/>
  <text x="470" y="278" font-size="10" fill="currentColor">exec response</text>
  <!-- end node -->
  <line x1="170" y1="424" x2="170" y2="442" stroke="currentColor" stroke-width="1.5" marker-end="url(#rfi-sm-arr)"/>
  <circle cx="170" cy="452" r="8" fill="none" stroke="currentColor" stroke-width="1.5"/>
  <circle cx="170" cy="452" r="4" fill="currentColor"/>
</svg>

The ingestion pipeline runs orthogonally to the lifecycle: a raw payload flows through classification normalization, WBS resolution, impact validation, and routing. Each stage has its own failure branch, and the routing decision uses the site-canonical confidence bands — a classification match of `0.92` or above auto-routes, `0.75`–`0.92` parses but flags the record for human review, and below `0.75` the record is quarantined to the dead-letter queue rather than committed against a guessed scope.

<svg viewBox="0 0 760 580" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="rfi-pipe-title rfi-pipe-desc" aria-label="RFI ingestion pipeline with confidence-band routing" style="width:100%;max-width:760px;display:block;margin:0 auto;font-family:inherit;">
  <title id="rfi-pipe-title">RFI ingestion pipeline with confidence-band routing</title>
  <desc id="rfi-pipe-desc">A raw RFI payload from a PDF, email thread, or portal form flows into classification normalization, which sends unknown disciplines to the dead-letter queue. It then reaches the WBS resolution confidence gate: a match of 0.92 or above auto-routes and a 0.75 to 0.92 match proceeds with a review flag, while a match below 0.75 is quarantined to the dead-letter queue. Resolved records pass to impact validation, which quarantines negative or imprecise Decimal values, then to routing, which decides between auto-approve, the approval and escalation queue, and a fallback alert router on SLA breach.</desc>
  <defs>
    <marker id="rfi-pipe-arr" markerWidth="9" markerHeight="9" refX="6.5" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="currentColor"/>
    </marker>
  </defs>
  <!-- main column stages -->
  <rect x="190" y="15" width="220" height="48" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="300" y="36" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor">Raw RFI payload</text>
  <text x="300" y="52" text-anchor="middle" font-size="11" fill="currentColor">PDF · email thread · portal form</text>
  <rect x="190" y="95" width="220" height="48" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="300" y="116" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor">Classification normalize</text>
  <text x="300" y="132" text-anchor="middle" font-size="11" fill="currentColor">discipline alias map · clean location</text>
  <rect x="190" y="175" width="220" height="48" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="300" y="196" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor">WBS resolve · confidence gate</text>
  <text x="300" y="212" text-anchor="middle" font-size="11" fill="currentColor">exact then fuzzy match</text>
  <rect x="190" y="300" width="220" height="48" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="300" y="321" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor">Impact validation</text>
  <text x="300" y="337" text-anchor="middle" font-size="11" fill="currentColor">Decimal ≥ 0 · 2 dp · budget code</text>
  <rect x="190" y="380" width="220" height="48" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="300" y="401" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor">Routing · route_rfi</text>
  <text x="300" y="417" text-anchor="middle" font-size="11" fill="currentColor">impact magnitude + SLA</text>
  <!-- main-column arrows -->
  <line x1="300" y1="63" x2="300" y2="95" stroke="currentColor" stroke-width="1.5" marker-end="url(#rfi-pipe-arr)"/>
  <line x1="300" y1="143" x2="300" y2="175" stroke="currentColor" stroke-width="1.5" marker-end="url(#rfi-pipe-arr)"/>
  <line x1="300" y1="223" x2="300" y2="300" stroke="currentColor" stroke-width="1.5" marker-end="url(#rfi-pipe-arr)"/>
  <text x="310" y="252" font-size="10" font-weight="600" fill="currentColor">≥ 0.92 auto-route</text>
  <text x="310" y="266" font-size="10" fill="currentColor">0.75–0.92 → proceed + review flag</text>
  <line x1="300" y1="348" x2="300" y2="380" stroke="currentColor" stroke-width="1.5" marker-end="url(#rfi-pipe-arr)"/>
  <!-- dead-letter queue (right) collecting failure branches -->
  <rect x="550" y="150" width="180" height="130" rx="8" fill="currentColor" opacity="0.07" stroke="currentColor" stroke-width="1.5" stroke-dasharray="5 3"/>
  <text x="640" y="208" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Dead-letter</text>
  <text x="640" y="224" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">queue</text>
  <text x="640" y="242" text-anchor="middle" font-size="10" fill="currentColor">replayable · raw token kept</text>
  <!-- classification error branch -->
  <path d="M410,119 L480,119 L480,175 L550,175" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#rfi-pipe-arr)"/>
  <text x="486" y="112" font-size="10" fill="currentColor">unknown discipline</text>
  <!-- confidence < 0.75 branch -->
  <line x1="410" y1="199" x2="550" y2="215" stroke="currentColor" stroke-width="1.5" marker-end="url(#rfi-pipe-arr)"/>
  <text x="430" y="190" font-size="10" fill="currentColor">&lt; 0.75 quarantine</text>
  <!-- impact validation error branch -->
  <path d="M410,324 L500,324 L500,258 L550,258" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#rfi-pipe-arr)"/>
  <text x="430" y="318" font-size="10" fill="currentColor">negative / precision</text>
  <!-- fallback alert router (right) -->
  <rect x="550" y="380" width="180" height="48" rx="8" fill="currentColor" opacity="0.07" stroke="currentColor" stroke-width="1.5"/>
  <text x="640" y="401" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Fallback alert router</text>
  <text x="640" y="417" text-anchor="middle" font-size="10" fill="currentColor">escalation policy</text>
  <line x1="410" y1="404" x2="550" y2="404" stroke="currentColor" stroke-width="1.5" marker-end="url(#rfi-pipe-arr)"/>
  <text x="465" y="396" text-anchor="middle" font-size="10" fill="currentColor">SLA breach</text>
  <!-- routing fan-out to outcomes -->
  <rect x="40" y="500" width="200" height="48" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="140" y="521" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Auto-approve</text>
  <text x="140" y="537" text-anchor="middle" font-size="10" fill="currentColor">low-impact clarification</text>
  <rect x="300" y="500" width="220" height="48" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="410" y="521" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Approval / escalation queue</text>
  <text x="410" y="537" text-anchor="middle" font-size="10" fill="currentColor">high-impact · human review</text>
  <line x1="300" y1="428" x2="150" y2="500" stroke="currentColor" stroke-width="1.5" marker-end="url(#rfi-pipe-arr)"/>
  <text x="185" y="466" text-anchor="middle" font-size="10" fill="currentColor">auto</text>
  <line x1="300" y1="428" x2="400" y2="500" stroke="currentColor" stroke-width="1.5" marker-end="url(#rfi-pipe-arr)"/>
  <text x="395" y="466" text-anchor="middle" font-size="10" fill="currentColor">escalate</text>
</svg>

| Stage | Input | Output | Error branch |
| --- | --- | --- | --- |
| Classification normalize | Raw discipline/trade/location strings | Enumerated discipline + cleaned tokens | Unknown discipline → quarantine |
| WBS resolution | Cleaned location string | Canonical WBS node + confidence | `< 0.75` → quarantine; `0.75–0.92` → review |
| Impact validation | Cost / schedule deltas | Typed `Decimal` impact arrays | Precision / negative value → quarantine |
| Routing | Validated `RFIPayload` | Auto-approve / approval queue / escalate | SLA breach → fallback alert router |

## Step-by-step implementation

### Step 1 — Define the RFI schema contract

The schema is a versioned, typed contract. Every payload declares a `schema_version` at the root so a field addition never silently breaks a downstream consumer, and identity fields (`project_uuid`, `rfi_number`, `created_at`) are immutable once minted. The discipline is a controlled vocabulary expressed as a `Literal`, not a free string, so cross-discipline reporting can aggregate without a fragile string comparison. Timestamps are timezone-aware per the [ISO 8601 date and time standard](https://www.iso.org/iso-8601-date-and-time-format.html); a naive timestamp is rejected at the boundary because it would corrupt SLA math across project sites in different zones.

```python
import uuid
from datetime import datetime
from decimal import Decimal, InvalidOperation
from enum import Enum
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

# Discipline is a controlled vocabulary, never a free string:
# ARCHitectural, STRuctural, MEP, CIVil, ELECtrical, PLuMBing.
Discipline = Literal["ARCH", "STR", "MEP", "CIV", "ELEC", "PLMB"]


class RFIStatus(str, Enum):
    DRAFT = "Draft"
    SUBMITTED = "Submitted"
    IN_REVIEW = "In Review"
    ANSWERED = "Answered"
    CLOSED = "Closed"
    ESCALATED = "Escalated"


class CostImpact(BaseModel):
    model_config = ConfigDict(strict=True)
    currency: Literal["USD", "CAD", "EUR"]
    amount: Decimal = Field(ge=0, decimal_places=2)
    # Canonical budget code from the standardized cost vocabulary.
    budget_code: str = Field(pattern=r"^\d{6}[A-Z]{3}\d{3}$")

    @field_validator("amount", mode="before")
    @classmethod
    def coerce_amount(cls, v: object) -> Decimal:
        # Coerce ints/strings to Decimal at the boundary; never let a float
        # subtraction drift a cost rollup three systems downstream.
        try:
            return Decimal(str(v))
        except InvalidOperation as exc:
            raise ValueError(f"Invalid cost amount: {v!r}") from exc


class ScheduleImpact(BaseModel):
    model_config = ConfigDict(strict=True)
    days_delta: int
    affected_activity_ids: list[str] = Field(min_length=1)


class ClassificationBlock(BaseModel):
    model_config = ConfigDict(strict=True)
    discipline: Discipline
    trade: str = Field(pattern=r"^[A-Z0-9_-]+$")
    location_raw: str
    # Canonical WBS element: PROJ-NNN-DIV-NN, resolved during ingestion.
    wbs_resolved: Optional[str] = Field(default=None, pattern=r"^[A-Z]{3,5}-\d{3}-\d{2}-\d{2}$")


class RFIPayload(BaseModel):
    model_config = ConfigDict(strict=True)
    schema_version: str = Field(pattern=r"^v\d+\.\d+$")
    project_uuid: uuid.UUID
    rfi_number: str = Field(pattern=r"^RFI-\d{4}-\d{3}$")
    created_at: datetime
    status: RFIStatus
    classification: ClassificationBlock
    cost_impact: Optional[CostImpact] = None
    schedule_impact: Optional[ScheduleImpact] = None
    impact_confidence: Literal["Preliminary", "Verified", "Contractually_Bound"] = "Preliminary"

    @field_validator("created_at")
    @classmethod
    def require_timezone(cls, v: datetime) -> datetime:
        # A naive timestamp would break SLA windows across project time zones.
        if v.tzinfo is None:
            raise ValueError("created_at must be timezone-aware (ISO 8601)")
        return v
```

Constraining each field with a regex or `Literal` means a malformed payload is rejected at construction time with a precise error path, rather than corrupting an escalation decision later. Keeping `cost_impact` and `schedule_impact` optional lets a field engineer submit a preliminary inquiry quickly, while the routing layer (Step 4) enforces that impacts are present before the record may advance to `Answered`.

### Step 2 — Normalize classification deterministically

Field-generated RFIs arrive with wild terminology variance: `"Elec."`, `"electrical"`, and `"E"` all mean the same discipline, and location strings carry trailing whitespace, inconsistent casing, and ad-hoc delimiters. Normalization must be a *pure, idempotent transformation* — the same raw input always yields the same cleaned tokens, and running it twice changes nothing. Idempotency is what makes pipeline retries safe: a redelivered message during a broker hiccup must not produce a divergent classification.

```python
import re

_DELIM = re.compile(r"[^A-Z0-9]+")

# Map common field variants onto the canonical discipline vocabulary.
_DISCIPLINE_ALIASES: dict[str, str] = {
    "ARCHITECTURAL": "ARCH", "ARCH": "ARCH", "A": "ARCH",
    "STRUCTURAL": "STR", "STRUCT": "STR", "S": "STR",
    "MECHANICAL": "MEP", "ELECTRICAL_MECH": "MEP", "MEP": "MEP",
    "CIVIL": "CIV", "CIV": "CIV", "C": "CIV",
    "ELECTRICAL": "ELEC", "ELEC": "ELEC", "E": "ELEC",
    "PLUMBING": "PLMB", "PLUMB": "PLMB", "P": "PLMB",
}


def normalize_discipline(raw: str) -> str:
    """Resolve a free-form discipline string to the canonical code.

    Pure and idempotent: the canonical codes map to themselves, so a
    second pass is a no-op. Unknown disciplines raise rather than guess.
    """
    key = _DELIM.sub("_", raw.strip().upper()).strip("_")
    if key in _DISCIPLINE_ALIASES:
        return _DISCIPLINE_ALIASES[key]
    raise ValueError(f"Unknown discipline: {raw!r}")


def clean_location(raw: str) -> str:
    """Collapse delimiters and casing so location lookups are stable."""
    return _DELIM.sub("_", raw.strip().upper()).strip("_")
```

Isolating normalization from business logic keeps it testable on its own and guarantees it can never accidentally depend on ledger or queue state.

### Step 3 — Resolve location to a canonical WBS node by confidence

A cleaned location string still has to resolve to a real scope node before any financial workflow can run. The pipeline first attempts an exact match against the master WBS map, then falls back to fuzzy matching, and the site-canonical confidence bands decide the record's fate. This is the same routing vocabulary used across every subsystem, so an engineer reading a held RFI sees the same thresholds they see on a held budget record. Resolving scope correctly here is what keeps earned-value rollups and [field extraction techniques](https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/) downstream from inheriting a misfiled location.

```python
from dataclasses import dataclass
from difflib import SequenceMatcher

# Site-canonical routing bands, applied here to WBS-match confidence.
AUTO_ROUTE = 0.92
HUMAN_REVIEW = 0.75

RoutingState = Literal["AUTO_ROUTE", "HUMAN_REVIEW", "QUARANTINE"]


@dataclass(frozen=True)
class WBSResolution:
    wbs_node: Optional[str]
    confidence: float
    routing_state: RoutingState


def resolve_wbs(location: str, master_wbs_map: dict[str, str]) -> WBSResolution:
    """Resolve a cleaned location string to a canonical WBS node by band."""
    if location in master_wbs_map:
        return WBSResolution(master_wbs_map[location], 1.0, "AUTO_ROUTE")

    best_node, best_score = None, 0.0
    for candidate, node in master_wbs_map.items():
        score = SequenceMatcher(None, location, candidate).ratio()
        if score > best_score:
            best_node, best_score = node, score

    if best_score >= AUTO_ROUTE:
        return WBSResolution(best_node, best_score, "AUTO_ROUTE")
    if best_score >= HUMAN_REVIEW:
        return WBSResolution(best_node, best_score, "HUMAN_REVIEW")
    return WBSResolution(None, best_score, "QUARANTINE")
```

### Step 4 — Validate, then route by impact and SLA

The final stage assembles the validated `RFIPayload`, then makes the routing decision. Two gates matter: impacts must be present and quantified before an RFI may advance to `Answered`, and the magnitude of those impacts determines whether the record auto-approves, enters the approval queue, or escalates. Threshold breaches and SLA overruns hand off to the fallback alert router rather than blocking in the pipeline.

```python
import logging

logger = logging.getLogger("rfi_schema")

# Auto-approve clarifications under these thresholds; escalate above them.
COST_ESCALATION = Decimal("25000.00")
SCHEDULE_ESCALATION_DAYS = 5


def ingest_rfi(payload: dict, master_wbs_map: dict[str, str]) -> tuple[RFIPayload, RoutingState]:
    """Normalize, resolve scope, validate, and return the record + routing.

    Raises ValueError on any unrecoverable state so the caller can park the
    record in the dead-letter queue instead of committing a guessed scope.
    """
    cls = payload["classification"]
    cls["discipline"] = normalize_discipline(cls["discipline"])
    resolution = resolve_wbs(clean_location(cls["location_raw"]), master_wbs_map)

    if resolution.routing_state == "QUARANTINE":
        raise ValueError(f"Unresolvable location: {cls['location_raw']!r}")
    cls["wbs_resolved"] = resolution.wbs_node

    record = RFIPayload.model_validate(payload)  # raises ValidationError on bad data

    # Accountability gate: no transition to Answered without quantified impact.
    if record.status is RFIStatus.ANSWERED and record.cost_impact is None:
        raise ValueError("Answered RFI must carry a quantified cost impact")

    routing = route_rfi(record)
    if resolution.routing_state == "HUMAN_REVIEW":
        routing = "HUMAN_REVIEW"
        logger.warning(
            "RFI %s WBS matched at %.2f; flag for review", record.rfi_number, resolution.confidence
        )
    return record, routing


def route_rfi(record: RFIPayload) -> RoutingState:
    """Decide routing from quantified impact magnitude."""
    cost = record.cost_impact.amount if record.cost_impact else Decimal("0")
    days = record.schedule_impact.days_delta if record.schedule_impact else 0
    if cost >= COST_ESCALATION or days >= SCHEDULE_ESCALATION_DAYS:
        return "HUMAN_REVIEW"  # high impact: route to approval / escalation queue
    return "AUTO_ROUTE"        # low-impact clarification: auto-approve


if __name__ == "__main__":
    wbs_map = {"LEVEL_3_EAST_CORE": "TWR-103-09-02"}
    sample = {
        "schema_version": "v1.0",
        "project_uuid": str(uuid.uuid4()),
        "rfi_number": "RFI-2026-014",
        "created_at": "2026-06-27T14:30:00-05:00",
        "status": "Submitted",
        "classification": {
            "discipline": "electrical",
            "trade": "EC-DIV26",
            "location_raw": " Level 3 East Core ",
        },
        "cost_impact": {"currency": "USD", "amount": "31500.00", "budget_code": "260000SUB014"},
        "impact_confidence": "Verified",
    }
    rfi, state = ingest_rfi(sample, wbs_map)
    print(f"{rfi.rfi_number} -> {rfi.classification.wbs_resolved} :: {state}")
```

## Schema and configuration reference

Treat these field constraints as part of the contract; downstream routing, cost rollups, and ERP mappings depend on the exact patterns.

| Field | Type / pattern | Meaning |
| --- | --- | --- |
| `schema_version` | `^v\d+\.\d+$` | Contract version; gates backward-compatible field changes |
| `project_uuid` | `UUID` | Immutable project identity |
| `rfi_number` | `^RFI-\d{4}-\d{3}$` | Sequential RFI number scoped to the project |
| `created_at` | timezone-aware `datetime` | ISO 8601 submission timestamp; drives SLA math |
| `status` | `RFIStatus` enum | Lifecycle state; legal transitions only |
| `classification.discipline` | `Literal[ARCH,STR,MEP,CIV,ELEC,PLMB]` | Controlled discipline vocabulary |
| `classification.wbs_resolved` | `^[A-Z]{3,5}-\d{3}-\d{2}-\d{2}$` | Canonical WBS element (`PROJ-NNN-DIV-NN`) |
| `cost_impact.amount` | `Decimal`, `ge=0`, 2 dp | Cost exposure in exact decimal |
| `cost_impact.budget_code` | `^\d{6}[A-Z]{3}\d{3}$` | Canonical standardized budget code |
| `schedule_impact.days_delta` | `int` | Net schedule impact in days |
| `impact_confidence` | `Literal[Preliminary,Verified,Contractually_Bound]` | Drives contingency drawdown logic |

Routing and threshold keys, used identically wherever RFI routing runs:

| Key | Value | Meaning |
| --- | --- | --- |
| `wbs.auto_route_threshold` | `0.92` | At or above: accept the matched WBS node |
| `wbs.human_review_threshold` | `0.75` | In `[0.75, 0.92)`: resolve but flag for review |
| `wbs.quarantine_below` | `0.75` | Below: no node trusted; quarantine the record |
| `cost.escalation` | `25000.00` | Cost impact at or above routes to approval queue |
| `schedule.escalation_days` | `5` | Schedule impact at or above escalates |

## Verification and testing

Prove that each branch is deterministic and that bad input produces a structured outcome, never a silent default.

```python
import pytest

WBS_MAP = {"LEVEL_3_EAST_CORE": "TWR-103-09-02"}


def base_payload(**overrides) -> dict:
    payload = {
        "schema_version": "v1.0",
        "project_uuid": str(uuid.uuid4()),
        "rfi_number": "RFI-2026-014",
        "created_at": "2026-06-27T14:30:00-05:00",
        "status": "Submitted",
        "classification": {"discipline": "ELEC", "trade": "EC-DIV26", "location_raw": "Level 3 East Core"},
    }
    payload.update(overrides)
    return payload


def test_discipline_normalization_is_idempotent():
    assert normalize_discipline("electrical") == "ELEC"
    assert normalize_discipline(normalize_discipline("electrical")) == "ELEC"


def test_unresolvable_location_quarantines():
    bad = base_payload(classification={"discipline": "ELEC", "trade": "EC", "location_raw": "ZZZ Nowhere"})
    with pytest.raises(ValueError):
        ingest_rfi(bad, WBS_MAP)


def test_high_cost_routes_to_review():
    p = base_payload(cost_impact={"currency": "USD", "amount": "31500.00", "budget_code": "260000SUB014"})
    _, state = ingest_rfi(p, WBS_MAP)
    assert state == "HUMAN_REVIEW"


def test_naive_timestamp_rejected():
    p = base_payload(created_at="2026-06-27T14:30:00")  # no offset
    with pytest.raises(Exception):
        ingest_rfi(p, WBS_MAP)


def test_answered_requires_cost_impact():
    p = base_payload(status="Answered")
    with pytest.raises(ValueError):
        ingest_rfi(p, WBS_MAP)
```

Run the suite with `python -m pytest tests/test_rfi_schema.py -v`. A green run confirms that classification is idempotent, that WBS resolution routes by confidence band, that naive timestamps are rejected, and that the accountability gate holds.

## Troubleshooting

**Naive timestamps break SLA escalation.** An RFI submitted from a portal that emits local time without an offset validates everywhere except the `require_timezone` check, or worse, slips through a looser schema and computes a negative time-to-breach. Root cause: the timestamp has no zone. Fix: reject naive datetimes at the boundary, and normalize all `created_at` values to UTC in the extraction layer while preserving the original offset in the audit trail.

**Fuzzy WBS matches file the RFI against the wrong scope.** Two adjacent locations — `Level 3 East Core` and `Level 3 East Corridor` — score above `0.92`, and an RFI auto-routes to the wrong WBS node, dragging its cost impact into the wrong rollup. Root cause: the auto-route band is too permissive for a dense location map. Fix: require an exact match for auto-route on short, similar tokens, and push every fuzzy match into the human-review band until the location map is disambiguated.

**European decimal formats quarantine valid impacts.** A subcontractor submits a cost impact of `1.250,00` and the `Decimal` coercion fails, parking a legitimate RFI. Root cause: the validator assumes US `,`/`.` conventions. Fix: normalize numeric strings — strip thousands separators and standardize the decimal point — in extraction before they reach the schema, and keep the raw string in the audit trail.

**Unknown discipline strings drop RFIs silently.** A new trade abbreviation appears in the field and `normalize_discipline` raises, but the caller swallows the exception, so the RFI never lands anywhere. Root cause: an unmapped alias plus a silent except. Fix: route unknown disciplines to the dead-letter queue with the raw token attached so the alias map can be extended, and never bare-except around normalization.

**Duplicate RFIs after a broker retry.** A redelivered message re-ingests the same RFI and creates a second ledger event. Root cause: ingestion is idempotent but the commit is not. Fix: key the commit on `rfi_number` plus `project_uuid` so a replay updates the existing record in place rather than inserting a duplicate.

## Frequently Asked Questions

<details class="faq-item">
<summary>Why version the schema with a root <code>schema_version</code> field?</summary>

Construction projects run for years and the integrations around them change underneath the data. A root `schema_version` lets a consumer detect exactly which contract a payload was written against, so adding an optional field or tightening a pattern is a backward-compatible bump rather than a silent break that corrupts an escalation decision months later.

</details>

<details class="faq-item">
<summary>Why is discipline a <code>Literal</code> instead of a free string?</summary>

Cross-discipline reporting and routing must be exact. A `Literal["ARCH","STR","MEP","CIV","ELEC","PLMB"]` rejects typos and unknown values at validation time, so a misspelled `"Electical"` never silently creates a phantom discipline bucket. Field variants are mapped onto the canonical codes in the normalization step, keeping the contract strict while staying tolerant of messy input.

</details>

<details class="faq-item">
<summary>How do the confidence bands apply to RFIs?</summary>

They govern location-to-WBS resolution. An exact match or a fuzzy score of `0.92` or above auto-routes to the canonical WBS node. A score of `0.75`–`0.92` resolves the node but flags the RFI for human review. Below `0.75`, no node is trusted and the record is quarantined to the dead-letter queue rather than filed against a guessed scope.

</details>

<details class="faq-item">
<summary>Why keep impact fields optional at submission?</summary>

A field engineer often needs to raise a question before the cost and schedule consequences are known. Making `cost_impact` and `schedule_impact` optional at submission keeps that fast path open, while the routing layer enforces that quantified impact is present before the RFI may transition to `Answered` — so accountability is preserved without blocking the initial inquiry.

</details>

<details class="faq-item">
<summary>Why must RFI ingestion be idempotent?</summary>

Brokers retry. When a message is redelivered after a transient fault, normalization and WBS resolution must produce the identical result so the retry is a no-op. Pairing that with a commit keyed on `rfi_number` plus `project_uuid` is what prevents a single inquiry from generating two change order events.

</details>

## Related

- [Best practices for structuring RFI JSON payloads for APIs](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/best-practices-for-structuring-rfi-json-payloads-for-apis/)
- [WBS Mapping Strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/)
- [Budget Code Standardization](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/)
- [Schema Validation Rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/)
- [Fallback Alert Routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/)

← Back to [Construction Data Architecture & Taxonomy](https://www.construction-automation.org/construction-data-architecture-taxonomy/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Design a production RFI schema for construction change order automation",
  "description": "Define a versioned, typed RFI schema contract, normalize classification deterministically, resolve location to a canonical WBS node by confidence band, then validate impacts and route by magnitude and SLA.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Define the RFI schema contract",
      "text": "Model a versioned RFI as a strict Pydantic v2 schema: immutable identity fields, a Literal discipline vocabulary, regex-constrained WBS and budget codes, timezone-aware timestamps, and Decimal impact fields.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/#step-1-define-the-rfi-schema-contract"
    },
    {
      "@type": "HowToStep",
      "name": "Normalize classification deterministically",
      "text": "Map free-form discipline variants onto canonical codes and collapse location strings in a pure, idempotent transformation so disparate field formats converge.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/#step-2-normalize-classification-deterministically"
    },
    {
      "@type": "HowToStep",
      "name": "Resolve location to a canonical WBS node by confidence",
      "text": "Match the cleaned location against the master WBS map. Auto-route at 0.92 and above, flag for review in the 0.75 to 0.92 band, and quarantine below 0.75.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/#step-3-resolve-location-to-a-canonical-wbs-node-by-confidence"
    },
    {
      "@type": "HowToStep",
      "name": "Validate and route by impact and SLA",
      "text": "Assemble the validated payload, enforce quantified impact before the Answered transition, and route by cost and schedule magnitude with SLA breaches handed to the fallback alert router.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/#step-4-validate-then-route-by-impact-and-sla"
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
      "name": "Why version the schema with a root schema_version field?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Construction projects run for years and the integrations around them change. A root schema_version lets a consumer detect which contract a payload was written against, so adding an optional field or tightening a pattern is a backward-compatible bump rather than a silent break that corrupts an escalation decision later."
      }
    },
    {
      "@type": "Question",
      "name": "Why is discipline a Literal instead of a free string?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Cross-discipline reporting and routing must be exact. A Literal of ARCH, STR, MEP, CIV, ELEC, PLMB rejects typos and unknown values at validation time, so a misspelled discipline never silently creates a phantom bucket. Field variants are mapped onto the canonical codes during normalization."
      }
    },
    {
      "@type": "Question",
      "name": "How do the confidence bands apply to RFIs?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "They govern location-to-WBS resolution. An exact match or a fuzzy score of 0.92 or above auto-routes to the canonical WBS node. A score of 0.75 to 0.92 resolves the node but flags the RFI for human review. Below 0.75 no node is trusted and the record is quarantined."
      }
    },
    {
      "@type": "Question",
      "name": "Why keep impact fields optional at submission?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "A field engineer often needs to raise a question before cost and schedule consequences are known. Making cost_impact and schedule_impact optional at submission keeps that fast path open, while the routing layer enforces quantified impact before the RFI may transition to Answered, preserving accountability without blocking the inquiry."
      }
    },
    {
      "@type": "Question",
      "name": "Why must RFI ingestion be idempotent?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Brokers retry. When a message is redelivered after a transient fault, normalization and WBS resolution must produce the identical result so the retry is a no-op. Pairing that with a commit keyed on rfi_number plus project_uuid prevents a single inquiry from generating two change order events."
      }
    }
  ]
}
</script>
