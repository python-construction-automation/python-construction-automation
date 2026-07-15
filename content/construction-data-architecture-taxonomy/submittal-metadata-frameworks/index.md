---
title: "Submittal Metadata Frameworks"
description: "A production submittal metadata framework for construction change order automation: a typed Pydantic v2 contract, revision-lineage tracking, confidence-scored substitution matching, and Decimal-precise cost-impact routing in Python."
slug: submittal-metadata-frameworks
type: guide
breadcrumb: "Submittal Metadata Frameworks"
datePublished: 2025-08-26
dateModified: 2026-06-27
---

# Submittal Metadata Frameworks

A submittal is the contractual proof that what gets installed matches what was specified — the shop drawing, the product data sheet, the material sample, the manufacturer certification. The specific sub-problem this page solves is **how a pipeline turns a submittal package arriving as a scanned PDF, a vendor spec sheet, or a portal export into a typed, machine-readable object whose cost and revision metadata can trigger change order automation deterministically.** When that metadata stays trapped inside unstructured documents, estimators lose visibility into cost deltas, project managers cannot enforce approval deadlines, and a substitution slips through against the wrong specification section. Inside a deterministic [construction data architecture and taxonomy](https://www.construction-automation.org/construction-data-architecture-taxonomy/), the submittal framework is the contract that makes a submittal routable: it pins down identity, classification, revision lineage, and quantified cost impact so an approved substitution can generate a draft change order without a human re-keying the package. This page details the ingestion-to-routing pipeline for that contract — the schema itself, the idempotent normalization that resolves a submittal to canonical scope, and the confidence-scored matching that decides whether a record auto-routes, waits for review, or is quarantined. It targets Python automation builders, project engineers, and estimators who need predictable submittal data under real-world input variance.

## Prerequisites

This subsystem sits downstream of document extraction and upstream of the change order ledger and the approval router. Before implementing the patterns below, you need:

- **Python 3.11+** with `pydantic` v2 for typed validation, plus the standard-library `decimal`, `re`, `difflib`, `enum`, `uuid`, `datetime`, and `logging` modules. No floating-point money touches a cost field; every monetary value is a `Decimal`.
- **A canonical scope taxonomy** to resolve against. Each submittal must bind to the same Work Breakdown Structure that drives [WBS mapping strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/); the submittal carries *what was proposed and which spec section governs it*, the WBS node carries *where that scope sits in the project and budget*.
- **A standardized cost vocabulary** so quantified deltas post against real accounts. Cost fields reference the canonical keys defined by [budget code standardization](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/) rather than ad-hoc cost labels copied off a vendor quote.
- **A task queue** — Celery on a Redis or RabbitMQ broker — so malformed or low-confidence submittals can be parked in a dead-letter queue and replayed instead of dropped. The escalation policy for parked and SLA-breached records is owned by [fallback alert routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/).
- **An upstream extraction step** that has produced raw field strings and a per-field confidence score. Submittals lifted from scanned stamped drawings carry confidence metadata from the [OCR preprocessing](https://www.construction-automation.org/automated-document-ingestion-parsing/ocr-preprocessing-for-construction-docs/) stage; the routing logic below depends on it.

The pipeline assumes inbound payloads have already cleared structural [schema validation rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/) at the API gateway, so the work here is submittal-specific normalization, cost-impact validation, and routing — not raw document parsing.

## Architecture: lifecycle, inputs, and routing

A submittal is not a static document; it is a record that moves through a finite set of review states, and every transition is a place where automation either advances the record or parks it. The schema has to support two orthogonal concerns at once: a **review lifecycle state machine** and an **ingestion pipeline** that normalizes and routes each inbound revision. Keeping these separate is what lets a high-cost substitution escalate without breaking the package's revision invariants. Unlike a one-shot document, a submittal commonly loops — *Revise and Resubmit* sends the package back through the same states under a new revision id — so the lifecycle must model that cycle explicitly rather than assuming linear progress. The state machine below governs the legal transitions a single submittal package may take.

<figure class="diagram">
<svg class="diagram__svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 840 540" role="img" aria-label="Review lifecycle state machine for a single submittal package: from Draft to Submitted to Under Review, then branching to Approved, Approved as Noted, Revise and Resubmit, or Rejected. Approved and Approved as Noted archive to For Record and reach a terminal state; Rejected reaches its own terminal; Revise and Resubmit loops back to Submitted under a new revision id." fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" font-family="system-ui, sans-serif">
  <title>Submittal review lifecycle state machine</title>
  <desc>A state diagram. A start node enters Draft. Draft transitions to Submitted on submit, and Submitted to Under Review on assign reviewer. Under Review branches four ways: accept goes to Approved, accept with comments goes to Approved as Noted, minor changes goes to Revise and Resubmit, and non-conforming goes to Rejected. Approved and Approved as Noted both archive to For Record, which reaches a terminal final state. Rejected reaches its own terminal final state. Revise and Resubmit loops back to Submitted as a new revision, modelling the iterative resubmission cycle.</desc>
  <!-- start -->
  <circle cx="410" cy="26" r="8" fill="currentColor" stroke="none"/>
  <line x1="410" y1="34" x2="410" y2="46" stroke-width="1.5"/>
  <polygon points="405,46 415,46 410,54" fill="currentColor" stroke="none"/>
  <!-- Draft -->
  <rect x="345" y="46" width="130" height="38" rx="8" stroke-width="1.5"/>
  <text x="410" y="70" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Draft</text>
  <line x1="410" y1="84" x2="410" y2="124" stroke-width="1.5"/>
  <polygon points="405,124 415,124 410,132" fill="currentColor" stroke="none"/>
  <text x="418" y="108" text-anchor="start" font-size="10" fill="currentColor" stroke="none">submit</text>
  <!-- Submitted -->
  <rect x="335" y="124" width="150" height="38" rx="8" stroke-width="1.5"/>
  <text x="410" y="148" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Submitted</text>
  <line x1="410" y1="162" x2="410" y2="202" stroke-width="1.5"/>
  <polygon points="405,202 415,202 410,210" fill="currentColor" stroke="none"/>
  <text x="418" y="186" text-anchor="start" font-size="10" fill="currentColor" stroke="none">assign reviewer</text>
  <!-- Under Review -->
  <rect x="325" y="202" width="170" height="40" rx="8" stroke-width="1.5"/>
  <text x="410" y="227" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Under Review</text>
  <!-- fan-out from Under Review (410,242) -->
  <line x1="410" y1="242" x2="100" y2="300" stroke-width="1.5"/>
  <polygon points="96,294 105,299 95,304" fill="currentColor" stroke="none"/>
  <text x="150" y="262" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">non-conforming</text>
  <line x1="410" y1="242" x2="280" y2="300" stroke-width="1.5"/>
  <polygon points="277,293 286,296 279,303" fill="currentColor" stroke="none"/>
  <text x="305" y="265" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">accept</text>
  <line x1="410" y1="242" x2="490" y2="300" stroke-width="1.5"/>
  <polygon points="486,292 493,298 483,300" fill="currentColor" stroke="none"/>
  <text x="565" y="266" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">accept w/ comments</text>
  <line x1="410" y1="242" x2="700" y2="300" stroke-width="1.5"/>
  <polygon points="694,294 704,298 698,304" fill="currentColor" stroke="none"/>
  <text x="660" y="262" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">minor changes</text>
  <!-- Rejected -->
  <rect x="40" y="300" width="120" height="46" rx="8" stroke-width="1.5"/>
  <text x="100" y="328" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Rejected</text>
  <!-- Approved -->
  <rect x="210" y="300" width="140" height="46" rx="8" stroke-width="1.5"/>
  <text x="280" y="328" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Approved</text>
  <line x1="280" y1="346" x2="358" y2="402" stroke-width="1.5"/>
  <polygon points="350,398 359,401 354,408" fill="currentColor" stroke="none"/>
  <text x="290" y="378" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">archive</text>
  <!-- Approved as Noted -->
  <rect x="395" y="300" width="190" height="46" rx="8" stroke-width="1.5"/>
  <text x="490" y="323" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Approved as Noted</text>
  <line x1="490" y1="346" x2="432" y2="402" stroke-width="1.5"/>
  <polygon points="431,395 438,401 428,404" fill="currentColor" stroke="none"/>
  <text x="500" y="378" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">archive</text>
  <!-- Revise & Resubmit -->
  <rect x="635" y="300" width="170" height="46" rx="8" stroke-width="1.5"/>
  <text x="720" y="328" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Revise &amp; Resubmit</text>
  <!-- For Record -->
  <rect x="315" y="402" width="160" height="42" rx="8" stroke-width="1.5"/>
  <text x="395" y="428" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">For Record</text>
  <line x1="395" y1="444" x2="395" y2="484" stroke-width="1.5"/>
  <!-- loop: Revise & Resubmit -> Submitted (new revision) -->
  <line x1="805" y1="323" x2="822" y2="323" stroke-width="1.5"/>
  <line x1="822" y1="323" x2="822" y2="143" stroke-width="1.5"/>
  <line x1="822" y1="143" x2="485" y2="143" stroke-width="1.5"/>
  <polygon points="493,138 485,143 493,148" fill="currentColor" stroke="none"/>
  <text x="700" y="135" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">new revision</text>
  <!-- terminal states -->
  <circle cx="395" cy="498" r="10" stroke-width="1.5"/>
  <circle cx="395" cy="498" r="5" fill="currentColor" stroke="none"/>
  <circle cx="100" cy="498" r="10" stroke-width="1.5"/>
  <circle cx="100" cy="498" r="5" fill="currentColor" stroke="none"/>
  <line x1="100" y1="346" x2="100" y2="488" stroke-width="1.5"/>
</svg>
<figcaption>The review lifecycle is two-terminal and cyclic: Approved and Approved as Noted archive to For Record, Rejected ends on its own, and Revise and Resubmit loops back to Submitted under a fresh revision id rather than assuming linear progress.</figcaption>
</figure>

The ingestion pipeline runs orthogonally to the lifecycle: a raw payload flows through classification normalization, WBS resolution, substitution matching, cost-impact validation, and routing. Each stage has its own failure branch, and the routing decision uses the site-canonical confidence bands — a match score of `0.92` or above auto-routes, `0.75`–`0.92` parses but flags the record for human review, and below `0.75` the record is quarantined to the dead-letter queue rather than committed against a guessed scope or specification section.

<figure class="diagram">
<svg class="diagram__svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 900" role="img" aria-label="Ingestion pipeline for an inbound submittal revision: classification normalize, WBS resolution, and substitution matching, gated by a match-confidence decision into auto-route at or above 0.92, route-and-flag for human review between 0.75 and 0.92, or quarantine below 0.75. The cleared record passes cost-impact validation, then a routing decision drafts a change order when an approved revision crosses the 5,000 dollar threshold, otherwise files for record or sends to the approval queue. Classification, confidence, and cost failures all feed a dead-letter queue that hands escalation to the fallback alert router." fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" font-family="system-ui, sans-serif">
  <title>Submittal ingestion-to-routing pipeline</title>
  <desc>A top-down data-flow diagram. An inbound submittal revision carrying raw fields and OCR confidence enters classification normalize, then WBS resolution, then substitution and spec match. A match-confidence decision branches three ways: at or above 0.92 auto-routes downward, between 0.75 and 0.92 routes to a flag-for-human-review box on the right that rejoins the flow, and below 0.75 quarantines to the left into the dead-letter queue. The continuing record runs cost-impact validation, computing a Decimal total of unit cost times quantity plus freight. A routing decision then asks whether the revision is approved and the impact is at or above 5,000 dollars: yes drafts a change order published to the broker, no files for record or routes to the approval queue. The classification, confidence, and cost-validation failure branches all feed a dead-letter queue, which hands escalation to the fallback alert router.</desc>
  <!-- A: inbound -->
  <rect x="210" y="24" width="240" height="50" rx="8" stroke-width="1.5"/>
  <text x="330" y="46" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Inbound submittal revision</text>
  <text x="330" y="63" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">raw fields + OCR confidence</text>
  <line x1="330" y1="74" x2="330" y2="112" stroke-width="1.5"/>
  <polygon points="325,112 335,112 330,120" fill="currentColor" stroke="none"/>
  <!-- B: classification normalize -->
  <rect x="210" y="120" width="240" height="52" rx="8" stroke-width="1.5"/>
  <text x="330" y="143" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Classification normalize</text>
  <text x="330" y="160" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">discipline + CSI XX XX XX</text>
  <line x1="330" y1="172" x2="330" y2="210" stroke-width="1.5"/>
  <polygon points="325,210 335,210 330,218" fill="currentColor" stroke="none"/>
  <!-- B failure -->
  <line x1="210" y1="146" x2="95" y2="146" stroke-width="1.5"/>
  <text x="165" y="138" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">unknown discipline</text>
  <!-- C: WBS resolution -->
  <rect x="210" y="218" width="240" height="52" rx="8" stroke-width="1.5"/>
  <text x="330" y="241" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">WBS resolution</text>
  <text x="330" y="258" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">spec → canonical node</text>
  <line x1="330" y1="270" x2="330" y2="308" stroke-width="1.5"/>
  <polygon points="325,308 335,308 330,316" fill="currentColor" stroke="none"/>
  <!-- D: substitution match -->
  <rect x="210" y="316" width="240" height="52" rx="8" stroke-width="1.5"/>
  <text x="330" y="339" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Substitution / spec match</text>
  <text x="330" y="356" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">proposed vs specified basis</text>
  <line x1="330" y1="368" x2="330" y2="388" stroke-width="1.5"/>
  <polygon points="325,388 335,388 330,396" fill="currentColor" stroke="none"/>
  <!-- E: confidence diamond -->
  <polygon points="330,396 425,448 330,500 235,448" stroke="#f59e0b" stroke-width="1.5"/>
  <text x="330" y="452" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Match confidence?</text>
  <!-- E down: >= 0.92 -->
  <line x1="330" y1="500" x2="330" y2="560" stroke-width="1.5"/>
  <polygon points="325,560 335,560 330,568" fill="currentColor" stroke="none"/>
  <text x="340" y="528" text-anchor="start" font-size="10" fill="currentColor" stroke="none">≥ 0.92 auto-route</text>
  <!-- E right: 0.75-0.92 -->
  <line x1="425" y1="448" x2="510" y2="448" stroke-width="1.5"/>
  <polygon points="510,443 510,453 518,448" fill="currentColor" stroke="none"/>
  <text x="467" y="440" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">0.75 – 0.92</text>
  <!-- E left: < 0.75 -->
  <line x1="235" y1="448" x2="95" y2="448" stroke-width="1.5"/>
  <text x="170" y="440" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">&lt; 0.75 quarantine</text>
  <!-- F: route + flag (human review) -->
  <rect x="518" y="422" width="180" height="52" rx="8" stroke-width="1.5"/>
  <text x="608" y="445" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Route + flag</text>
  <text x="608" y="462" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">human review</text>
  <line x1="608" y1="474" x2="608" y2="534" stroke-width="1.5"/>
  <line x1="608" y1="534" x2="330" y2="534" stroke-width="1.5"/>
  <!-- G: cost-impact validation -->
  <rect x="210" y="568" width="240" height="54" rx="8" stroke-width="1.5"/>
  <text x="330" y="592" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Cost-impact validation</text>
  <text x="330" y="609" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">Decimal: unit×qty + freight</text>
  <line x1="330" y1="622" x2="330" y2="654" stroke-width="1.5"/>
  <polygon points="325,654 335,654 330,662" fill="currentColor" stroke="none"/>
  <!-- G failure -->
  <line x1="210" y1="595" x2="95" y2="595" stroke-width="1.5"/>
  <text x="165" y="587" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">precision / negative</text>
  <!-- H: routing diamond -->
  <polygon points="330,662 445,718 330,774 215,718" stroke="#f59e0b" stroke-width="1.5"/>
  <text x="330" y="714" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">Approved &amp;</text>
  <text x="330" y="730" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">impact ≥ $5,000?</text>
  <!-- H yes -->
  <line x1="330" y1="774" x2="330" y2="812" stroke-width="1.5"/>
  <polygon points="325,812 335,812 330,820" fill="currentColor" stroke="none"/>
  <text x="340" y="796" text-anchor="start" font-size="10" fill="currentColor" stroke="none">Yes</text>
  <!-- H no -->
  <line x1="445" y1="718" x2="508" y2="718" stroke-width="1.5"/>
  <polygon points="508,713 508,723 516,718" fill="currentColor" stroke="none"/>
  <text x="475" y="710" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">No</text>
  <!-- I: draft change order -->
  <rect x="215" y="820" width="230" height="54" rx="8" stroke-width="1.5"/>
  <text x="330" y="844" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Draft change order</text>
  <text x="330" y="861" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">publish to broker</text>
  <!-- J: file / approval queue -->
  <rect x="516" y="691" width="184" height="54" rx="8" stroke-width="1.5"/>
  <text x="608" y="715" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">File for record /</text>
  <text x="608" y="732" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">approval queue</text>
  <!-- left failure bus into DLQ -->
  <line x1="95" y1="146" x2="95" y2="620" stroke-width="1.5"/>
  <polygon points="90,612 100,612 95,620" fill="currentColor" stroke="none"/>
  <circle cx="95" cy="146" r="2.5" fill="currentColor" stroke="none"/>
  <circle cx="95" cy="448" r="2.5" fill="currentColor" stroke="none"/>
  <circle cx="95" cy="595" r="2.5" fill="currentColor" stroke="none"/>
  <!-- DLQ -->
  <rect x="20" y="620" width="150" height="52" rx="8" stroke-width="1.5"/>
  <text x="95" y="643" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Dead-letter</text>
  <text x="95" y="660" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">queue</text>
  <line x1="95" y1="672" x2="95" y2="712" stroke-width="1.5"/>
  <polygon points="90,712 100,712 95,720" fill="currentColor" stroke="none"/>
  <!-- fallback router -->
  <rect x="20" y="720" width="150" height="52" rx="8" stroke-width="1.5"/>
  <text x="95" y="743" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Fallback alert</text>
  <text x="95" y="760" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">router</text>
</svg>
<figcaption>The ingestion path is gated twice: the match-confidence bands decide auto-route, human-review, or quarantine, and the routing decision drafts a change order only when an approved revision crosses the cost threshold. Every failure — unknown discipline, sub-0.75 confidence, or a bad cost value — feeds the dead-letter queue, which owns escalation through the fallback alert router.</figcaption>
</figure>

| Stage | Input | Output | Error branch |
| --- | --- | --- | --- |
| Classification normalize | Raw discipline/trade/spec strings | Enumerated discipline + spaced CSI section | Unknown discipline → quarantine |
| WBS resolution | Cleaned spec/location string | Canonical WBS node + confidence | `< 0.75` → quarantine; `0.75–0.92` → review |
| Substitution match | Proposed product vs specified basis | Match verdict + confidence | `< 0.75` → quarantine for engineer |
| Cost-impact validation | Unit cost / quantity deltas | Typed `Decimal` impact total | Precision / negative value → quarantine |
| Routing | Validated `SubmittalRevision` | Auto-file / approval queue / change order | SLA breach → fallback alert router |

## Step-by-step implementation

### Step 1 — Define the submittal schema contract

The schema is a versioned, typed contract. Every payload declares a `schema_version` at the root so a field addition never silently breaks a downstream consumer, and identity fields (`project_uuid`, `submittal_number`, `created_at`) are immutable once minted. Discipline and review status are controlled vocabularies expressed as `Literal` types, not free strings, so cross-discipline reporting and routing can aggregate without a fragile string comparison. The CSI MasterFormat section is regex-constrained to the `XX XX XX` pattern and the WBS element to `PROJ-NNN-DIV-NN`, so a malformed code is rejected at the boundary. Timestamps are timezone-aware per the [ISO 8601 date and time standard](https://www.iso.org/iso-8601-date-and-time-format.html); a naive timestamp is rejected because it would corrupt approval-SLA math across project sites in different zones. Crucially, descriptive metadata (what the product *is*) is kept separate from financial metadata (what the deviation *costs*), so a re-classification never disturbs a committed cost record.

```python
from __future__ import annotations

import logging
from datetime import datetime, timezone
from decimal import Decimal
from typing import Literal, Optional
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator

logger = logging.getLogger("submittal.ingest")

Discipline = Literal["ARCH", "STR", "MEP", "CIV", "ELEC", "PLMB"]
ReviewStatus = Literal[
    "submitted",
    "under_review",
    "approved",
    "approved_as_noted",
    "revise_and_resubmit",
    "rejected",
    "for_record",
]
SubmittalKind = Literal["shop_drawing", "product_data", "sample", "certification", "mockup"]

CSI_PATTERN = r"^\d{2}\s\d{2}\s\d{2}$"          # MasterFormat: XX XX XX
WBS_PATTERN = r"^PROJ-\d{3}-[A-Z]{3,4}-\d{2}$"  # e.g. PROJ-014-STR-03


class SubmittalDescriptive(BaseModel):
    """What the submittal *is* — never mixed with money."""
    kind: SubmittalKind
    manufacturer: str = Field(min_length=2, max_length=120)
    model_number: Optional[str] = Field(default=None, max_length=120)
    specified_basis: str = Field(min_length=2, max_length=240)  # product named in the spec
    proposed_product: str = Field(min_length=2, max_length=240)
    certifications: list[str] = Field(default_factory=list)


class SubmittalFinancial(BaseModel):
    """What the deviation *costs* — Decimal only, bound to a budget code."""
    budget_code: str = Field(pattern=r"^[A-Z]{2}\d{4}$")  # canonical, e.g. GL1001
    unit_cost: Decimal = Field(ge=0, decimal_places=2)
    quantity: Decimal = Field(gt=0)
    freight: Decimal = Field(default=Decimal("0.00"), ge=0, decimal_places=2)
    schedule_impact_days: int = Field(default=0, ge=0)


class SubmittalRevision(BaseModel):
    schema_version: Literal["1.0"] = "1.0"
    project_uuid: UUID
    submittal_number: str = Field(pattern=r"^\d{2}\s\d{2}\s\d{2}-\d{3}$")  # CSI-seq
    revision_id: str = Field(pattern=r"^R\d{2}$")                          # R00, R01...
    csi_section: str = Field(pattern=CSI_PATTERN)
    wbs_node: str = Field(pattern=WBS_PATTERN)
    discipline: Discipline
    status: ReviewStatus
    created_at: datetime
    descriptive: SubmittalDescriptive
    financial: SubmittalFinancial
    extraction_confidence: float = Field(ge=0.0, le=1.0)

    @field_validator("created_at")
    @classmethod
    def require_tz_aware(cls, v: datetime) -> datetime:
        if v.tzinfo is None:
            raise ValueError("created_at must be timezone-aware (ISO 8601)")
        return v.astimezone(timezone.utc)

    @model_validator(mode="after")
    def section_matches_number(self) -> "SubmittalRevision":
        # The submittal number is prefixed with its CSI section; they must agree.
        if not self.submittal_number.startswith(self.csi_section):
            raise ValueError("submittal_number CSI prefix does not match csi_section")
        return self

    @property
    def total_cost_impact(self) -> Decimal:
        f = self.financial
        return (f.unit_cost * f.quantity) + f.freight
```

### Step 2 — Normalize classification deterministically

Field staff write the same discipline a dozen ways: `"Electrical"`, `"elec"`, `"E"`. The CSI section arrives as `"260500"`, `"26.05.00"`, or `"26 05 00"`. Normalization is a **pure, idempotent transformation** — given the same messy input it always yields the same canonical output — because the pipeline retries on broker redelivery and a non-deterministic clean would let one submittal commit under two different scopes. Map variants onto the controlled vocabulary first, then collapse the CSI section into the mandated `XX XX XX` spacing.

```python
_DISCIPLINE_ALIASES = {
    "architectural": "ARCH", "arch": "ARCH", "a": "ARCH",
    "structural": "STR", "struct": "STR", "s": "STR",
    "mechanical": "MEP", "mech": "MEP", "hvac": "MEP", "m": "MEP",
    "civil": "CIV", "c": "CIV",
    "electrical": "ELEC", "elec": "ELEC", "e": "ELEC",
    "plumbing": "PLMB", "plumb": "PLMB", "p": "PLMB",
}


def normalize_discipline(raw: str) -> Discipline:
    key = raw.strip().lower()
    if key in _DISCIPLINE_ALIASES:
        return _DISCIPLINE_ALIASES[key]  # type: ignore[return-value]
    raise ValueError(f"unknown discipline: {raw!r}")


def normalize_csi(raw: str) -> str:
    digits = re.sub(r"\D", "", raw)
    if len(digits) != 6:
        raise ValueError(f"CSI section needs exactly 6 digits, got {raw!r}")
    return f"{digits[0:2]} {digits[2:4]} {digits[4:6]}"  # XX XX XX
```

`import re` belongs at the top of the module; it is shown here beside its use for clarity.

### Step 3 — Match the substitution and resolve scope by confidence

A submittal that proposes the *exact* product named in the specification is a clean approval. A submittal that proposes a substitute has to be matched against the specified basis and routed by how confident that match is. This is where the site-canonical confidence bands govern behavior: an exact or near-exact match (`0.92` and above) auto-routes, a `0.75`–`0.92` score files the record but flags it for an engineer's review, and below `0.75` the record is quarantined so no substitution is ever accepted against a guessed specification. The same band logic resolves the cleaned spec string to a canonical WBS node, mirroring the approach in [RFI schema design](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/).

```python
from difflib import SequenceMatcher

AUTO_ROUTE = 0.92        # >= 0.92  -> auto-route
REVIEW_FLOOR = 0.75      # 0.75-0.92 -> human review; < 0.75 -> quarantine

RoutingState = Literal["auto_route", "human_review", "quarantine"]


def match_confidence(specified: str, proposed: str) -> float:
    a, b = specified.strip().lower(), proposed.strip().lower()
    return round(SequenceMatcher(None, a, b).ratio(), 4)


def classify_confidence(score: float) -> RoutingState:
    if score >= AUTO_ROUTE:
        return "auto_route"
    if score >= REVIEW_FLOOR:
        return "human_review"
    return "quarantine"


def resolve_substitution(rev: SubmittalRevision) -> tuple[float, RoutingState]:
    # Combine extraction confidence with product-match confidence; the weakest
    # signal dominates so a crisp OCR read of the wrong product still gets caught.
    match = match_confidence(rev.descriptive.specified_basis, rev.descriptive.proposed_product)
    combined = round(min(match, rev.extraction_confidence), 4)
    return combined, classify_confidence(combined)
```

### Step 4 — Validate cost impact, then route and trigger change orders

The final stage assembles the routing decision. A `revise_and_resubmit` or `rejected` status never generates a change order regardless of cost. Only an `approved` or `approved_as_noted` revision whose `total_cost_impact` crosses the project's `change_order_trigger_threshold` produces a draft change order — and even then only when the substitution cleared the auto-route or human-review band. SLA breaches on the review clock are not handled here; they are handed to the fallback alert router so escalation policy lives in one place.

```python
CHANGE_ORDER_THRESHOLD = Decimal("5000.00")  # per-project configurable

RouteAction = Literal["file_for_record", "approval_queue", "draft_change_order", "quarantine"]


def route_submittal(rev: SubmittalRevision) -> RouteAction:
    score, state = resolve_substitution(rev)

    if state == "quarantine":
        logger.warning(
            "submittal.quarantine",
            extra={"submittal": rev.submittal_number, "rev": rev.revision_id, "score": score},
        )
        return "quarantine"

    if rev.status in ("revise_and_resubmit", "rejected"):
        return "approval_queue"  # back to the reviewer; never a change order

    if rev.status in ("approved", "approved_as_noted"):
        if rev.total_cost_impact >= CHANGE_ORDER_THRESHOLD:
            logger.info(
                "submittal.change_order",
                extra={
                    "submittal": rev.submittal_number,
                    "impact": str(rev.total_cost_impact),
                    "state": state,
                },
            )
            # Publish to the broker; never mutate the ledger inline.
            return "draft_change_order"
        return "file_for_record"

    return "approval_queue"  # submitted / under_review still awaiting a verdict
```

Routing returns an action rather than performing side effects so the function stays testable and idempotent; the broker publish and ledger write happen in a thin outer task that the queue can safely retry.

## Schema and configuration reference

| Field | Type / pattern | Rule | Why it matters |
| --- | --- | --- | --- |
| `submittal_number` | `XX XX XX-NNN` | CSI prefix must equal `csi_section` | Stops a package filing under the wrong spec division |
| `csi_section` | `^\d{2}\s\d{2}\s\d{2}$` | Normalized to `XX XX XX` | MasterFormat-canonical for downstream cost allocation |
| `wbs_node` | `PROJ-NNN-DIV-NN` | Must resolve in the master WBS map | Binds the submittal to a budgeted scope element |
| `revision_id` | `R\d{2}` | Increments on resubmit | Tracks lineage across the Revise/Resubmit loop |
| `discipline` | `Literal[ARCH,STR,MEP,CIV,ELEC,PLMB]` | Closed vocabulary | Rejects typos that create phantom buckets |
| `status` | `ReviewStatus` Literal | Drives change-order eligibility | Only approved states can trigger a change order |
| `unit_cost`/`freight` | `Decimal`, 2 dp, `ge=0` | No floats | Prevents penny drift in cost-at-completion |
| `quantity` | `Decimal`, `gt=0` | Positive only | A zero-quantity delta is a data error |
| `budget_code` | `^[A-Z]{2}\d{4}$` | Canonical key | Posts against a real account, not a vendor label |
| `extraction_confidence` | `float` 0.0–1.0 | From OCR stage | Feeds the routing band decision |

Routing constants are site-canonical and should appear identically wherever submittal logic runs: `AUTO_ROUTE = 0.92`, `REVIEW_FLOOR = 0.75`, and a per-project `CHANGE_ORDER_THRESHOLD` (default `Decimal("5000.00")`).

## Verification and testing

Treat normalization and routing as pure functions and assert against known inputs. The serialized contract is checked with `model_dump_json` so the wire format is part of the test surface, not an afterthought.

```python
from datetime import datetime, timezone
from decimal import Decimal
from uuid import uuid4


def _revision(**overrides) -> SubmittalRevision:
    base = dict(
        project_uuid=uuid4(),
        submittal_number="03 30 00-014",
        revision_id="R01",
        csi_section="03 30 00",
        wbs_node="PROJ-014-STR-03",
        discipline="STR",
        status="approved",
        created_at=datetime(2026, 6, 27, 14, 30, tzinfo=timezone.utc),
        descriptive=SubmittalDescriptive(
            kind="product_data",
            manufacturer="Acme Concrete",
            specified_basis="4000 psi ready-mix, Type II cement",
            proposed_product="4000 psi ready-mix, Type II cement",
        ),
        financial=SubmittalFinancial(
            budget_code="GL1001", unit_cost=Decimal("120.00"), quantity=Decimal("80"),
        ),
        extraction_confidence=0.97,
    )
    base.update(overrides)
    return SubmittalRevision(**base)


def test_csi_normalization_is_idempotent():
    assert normalize_csi("26.05.00") == "26 05 00"
    assert normalize_csi("260500") == normalize_csi("26 05 00")


def test_exact_product_auto_routes_change_order():
    rev = _revision()  # impact 120 * 80 = 9600 >= 5000
    assert rev.total_cost_impact == Decimal("9600.00")
    assert route_submittal(rev) == "draft_change_order"


def test_low_confidence_substitution_quarantines():
    rev = _revision(extraction_confidence=0.61)
    assert route_submittal(rev) == "quarantine"


def test_rejected_never_drafts_change_order():
    rev = _revision(status="rejected")
    assert route_submittal(rev) == "approval_queue"


def test_serialized_contract_round_trips():
    rev = _revision()
    restored = SubmittalRevision.model_validate_json(rev.model_dump_json())
    assert restored.total_cost_impact == rev.total_cost_impact
```

Run the suite with `pytest -q`. For a quick manual smoke test, pipe a sample payload through `python -c "import json,sys; from submittal import SubmittalRevision; print(SubmittalRevision.model_validate_json(sys.stdin.read()).model_dump_json(indent=2))"` and confirm the CSI section and WBS node echo back in canonical form.

## Troubleshooting

- **`ValidationError` on `submittal_number` for a valid-looking package.** The number's CSI prefix does not match `csi_section` — often because the section was hand-typed with periods (`03.30.00`) while the number used spaces. Normalize the CSI string *before* constructing the model so both fields agree, then re-validate.
- **European decimal formats corrupt `unit_cost`.** A vendor quote of `1.234,56` parses as `1.234` once Python's `Decimal` ignores the trailing group. Detect the locale at the extraction boundary and convert `1.234,56 → 1234.56` before it reaches the schema; never let implicit coercion silently truncate a cost.
- **Substitution confidence collapses on stamped drawings.** OCR over an engineer's wet stamp drags `extraction_confidence` below `0.75`, so every revision quarantines. Raise the upstream OCR quality with the [OCR preprocessing](https://www.construction-automation.org/automated-document-ingestion-parsing/ocr-preprocessing-for-construction-docs/) deskew and threshold step rather than lowering `REVIEW_FLOOR`, which would let real mismatches through.
- **Duplicate change orders from one submittal.** A redelivered broker message re-ran `route_submittal` and published twice. Make the outer task idempotent: commit keyed on `submittal_number` plus `revision_id`, so a replay is a no-op even though the pure routing function happily returns the same verdict.
- **Bid-period submittal bursts overflow the worker pool.** When dozens of packages land in an hour the synchronous validator times out. Move ingestion behind the [async batching workflows](https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/) queue so revisions are processed in bounded batches instead of contending for one connection.

## Frequently Asked Questions

<details class="faq-item">
<summary>Why split descriptive and financial metadata into separate models?</summary>

A submittal gets re-classified often — a reviewer corrects the discipline or the spec section after the fact — but its committed cost record must never move underneath the ledger. Keeping `SubmittalDescriptive` and `SubmittalFinancial` as distinct models means a classification fix touches only descriptive fields, preserving the audit trail on every `Decimal` that has already posted against a budget code.

</details>

<details class="faq-item">
<summary>How do the confidence bands apply to a submittal?</summary>

They govern substitution matching and scope resolution. An exact or near-exact match of `0.92` or above auto-routes the revision. A combined score of `0.75`–`0.92` files the record but flags it for an engineer's review. Below `0.75`, no substitution is trusted and the record is quarantined to the dead-letter queue rather than accepted against a guessed specification basis.

</details>

<details class="faq-item">
<summary>Why is <code>status</code> a <code>Literal</code> rather than a free string?</summary>

Change-order eligibility is decided directly from status, so an unrecognized value would be a routing hazard. A `Literal` of the seven canonical review states rejects typos at validation time, guaranteeing that only `approved` and `approved_as_noted` revisions can ever reach the change-order branch and that a `revise_and_resubmit` loops back to the reviewer instead.

</details>

<details class="faq-item">
<summary>Why model the Revise and Resubmit loop explicitly?</summary>

Submittals are iterative by nature; a package commonly cycles two or three times before approval. Modeling the loop with an incrementing `revision_id` (R00, R01, R02) preserves the full lineage as a directed acyclic chain, so an auditor can trace which revision was in force on a given date and the cost engine never double-counts a superseded delta.

</details>

<details class="faq-item">
<summary>Why must submittal ingestion be idempotent?</summary>

Brokers retry. When a message is redelivered after a transient fault, normalization, substitution matching, and routing must produce the identical verdict so the retry is a no-op. Pairing pure functions with a commit keyed on `submittal_number` plus `revision_id` is what prevents one approved package from generating two change order events.

</details>

## Related

- [WBS Mapping Strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/)
- [Budget Code Standardization](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/)
- [RFI Schema Design](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/)
- [Schema Validation Rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/)
- [OCR Preprocessing for Construction Docs](https://www.construction-automation.org/automated-document-ingestion-parsing/ocr-preprocessing-for-construction-docs/)
- [Fallback Alert Routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/)

← Back to [Construction Data Architecture & Taxonomy](https://www.construction-automation.org/construction-data-architecture-taxonomy/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Build a production submittal metadata framework for construction change order automation",
  "description": "Define a versioned, typed submittal schema contract, normalize classification deterministically, match substitutions by confidence band, then validate cost impact and route approved revisions into change order automation.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Define the submittal schema contract",
      "text": "Model a versioned submittal revision as a strict Pydantic v2 schema with separate descriptive and financial sub-models: immutable identity fields, Literal discipline and status vocabularies, regex-constrained CSI and WBS codes, timezone-aware timestamps, and Decimal cost fields.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/submittal-metadata-frameworks/#step-1-define-the-submittal-schema-contract"
    },
    {
      "@type": "HowToStep",
      "name": "Normalize classification deterministically",
      "text": "Map free-form discipline variants onto canonical codes and collapse CSI section strings into the XX XX XX pattern in a pure, idempotent transformation so disparate field formats converge.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/submittal-metadata-frameworks/#step-2-normalize-classification-deterministically"
    },
    {
      "@type": "HowToStep",
      "name": "Match the substitution and resolve scope by confidence",
      "text": "Score the proposed product against the specified basis and resolve the WBS node. Auto-route at 0.92 and above, flag for review in the 0.75 to 0.92 band, and quarantine below 0.75.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/submittal-metadata-frameworks/#step-3-match-the-substitution-and-resolve-scope-by-confidence"
    },
    {
      "@type": "HowToStep",
      "name": "Validate cost impact and route",
      "text": "Compute the Decimal cost impact, then route by status and magnitude so only approved revisions crossing the change-order threshold draft a change order, with SLA breaches handed to the fallback alert router.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/submittal-metadata-frameworks/#step-4-validate-cost-impact-then-route-and-trigger-change-orders"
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
      "name": "Why split descriptive and financial metadata into separate models?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "A submittal is re-classified often, but its committed cost record must never move underneath the ledger. Keeping descriptive and financial fields as distinct models means a classification fix touches only descriptive data, preserving the audit trail on every Decimal that has already posted against a budget code."
      }
    },
    {
      "@type": "Question",
      "name": "How do the confidence bands apply to a submittal?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "They govern substitution matching and scope resolution. A near-exact match of 0.92 or above auto-routes the revision. A combined score of 0.75 to 0.92 files the record but flags it for an engineer's review. Below 0.75 no substitution is trusted and the record is quarantined rather than accepted against a guessed specification basis."
      }
    },
    {
      "@type": "Question",
      "name": "Why is status a Literal rather than a free string?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Change-order eligibility is decided directly from status, so an unrecognized value would be a routing hazard. A Literal of the seven canonical review states rejects typos at validation time, guaranteeing only approved and approved_as_noted revisions reach the change-order branch while revise_and_resubmit loops back to the reviewer."
      }
    },
    {
      "@type": "Question",
      "name": "Why model the Revise and Resubmit loop explicitly?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Submittals are iterative; a package commonly cycles several times before approval. Modeling the loop with an incrementing revision_id preserves the full lineage as a directed acyclic chain, so an auditor can trace which revision governed work on a given date and the cost engine never double-counts a superseded delta."
      }
    },
    {
      "@type": "Question",
      "name": "Why must submittal ingestion be idempotent?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Brokers retry. When a message is redelivered after a transient fault, normalization, matching, and routing must produce the identical verdict so the retry is a no-op. Pairing pure functions with a commit keyed on submittal_number plus revision_id prevents one approved package from generating two change order events."
      }
    }
  ]
}
</script>
