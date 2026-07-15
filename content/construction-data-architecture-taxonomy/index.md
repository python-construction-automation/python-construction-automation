---
title: "Construction Data Architecture & Taxonomy"
description: "The canonical data model behind construction project tracking: MasterFormat/WBS alignment, RFI and submittal schemas, security boundaries, and the Python contracts that keep automated change order pipelines audit-ready."
slug: construction-data-architecture-taxonomy
type: overview
breadcrumb: "Data Architecture & Taxonomy"
datePublished: 2025-08-12
dateModified: 2026-06-27
---

# Construction Data Architecture & Taxonomy

Construction project tracking and change order automation only work when every record agrees on what a cost code means, where a scope of work lives in the schedule, and which version of a directive was in force on a given day. The data architecture is where those agreements are written down and enforced. When it is missing or ad hoc, the automation built on top of it quietly degrades into manual reconciliation: estimators export competing spreadsheets, project managers chase approvals through email, and the project tracking database accumulates floating numbers that nobody can roll up. This guide defines the taxonomy, the schemas, and the Python contracts that turn a pile of heterogeneous construction documents into a deterministic, audit-ready ledger.

A useful way to frame the problem is by the failures a weak architecture produces, because each one motivates a specific design decision later.

- **Cost ledger drift.** A change order is committed against the string `"GL1001"` in one system and `"GL-1001"` in another. The two never aggregate, the cost-at-completion forecast silently understates exposure, and the gap surfaces only when the project is over budget. Without a canonical [budget code standardization](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/) layer, every integration becomes a new opportunity for a code to fork.
- **Floating scope.** An extracted change-order amount that is not bound to a work breakdown element cannot be compared against a budget line, cannot roll up into a forecast, and cannot be defended in an audit. The cure is a strict [WBS mapping](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/) that ties every MasterFormat division to a project-specific element code at the moment of ingestion.
- **Misrouted RFIs.** A request for information about a structural connection is filed under architectural because a human guessed from the filename. The structural engineer never sees it, the contractual response clock expires, and the general contractor has a documented basis for a time extension. Deterministic [RFI schema design](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/) with mandatory discipline attribution removes the guess.
- **Compliance and audit gaps.** A field directive is superseded twice in a week. Without versioned, timestamped records the tracking system retains only the latest copy, and the project loses the ability to prove which instruction governed work performed on a specific date — exactly the evidence that decides a dispute.

Every one of these is a definition problem, not a data-entry typo. Fixing it means treating the taxonomy as a contract the type system enforces, not a convention humans are trusted to follow.

## Architecture Overview

The data architecture sits downstream of capture and upstream of every report. Documents arrive already extracted from the [automated document ingestion](https://www.construction-automation.org/automated-document-ingestion-parsing/) pipeline as candidate payloads; the taxonomy layer is what decides whether those candidates are trustworthy, where they belong, and who is allowed to see them before they are committed to the project tracking database. The flow below traces a record from a parsed candidate through classification, taxonomy binding, validation, and security enforcement, with explicit branches for every way it can fail.

<figure class="diagram">
<svg class="diagram__svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 840 795" role="img" aria-label="The construction data architecture pipeline, tracing a parsed candidate record through taxonomy binding, cost-code resolution, schema validation, confidence-band routing, and the security boundary into the project tracking database, with every rejected path funnelled to fallback alert routing." fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" font-family="system-ui, sans-serif">
  <title>Construction data architecture and taxonomy pipeline</title>
  <desc>A top-down flowchart. A parsed candidate payload is bound to a MasterFormat division and WBS element. If the cost code does not resolve it is quarantined; if it resolves it passes to schema validation. A validation failure goes to a dead-letter queue. A pass is scored by confidence: at or above 0.92 it proceeds to the security boundary check, between 0.75 and 0.92 it is held for human review then proceeds, and below 0.75 it is quarantined. The security boundary admits authorized records to the project tracking database, which feeds cost roll-up and earned value; denied records, quarantined records, and dead-lettered records all funnel into fallback alert routing.</desc>
  <!-- A: parsed candidate -->
  <rect x="230" y="14" width="280" height="50" rx="8" stroke-width="1.5"/>
  <text x="370" y="35" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Parsed candidate payload</text>
  <text x="370" y="52" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">from ingestion pipeline</text>
  <line x1="370" y1="64" x2="370" y2="82" stroke-width="1.5"/>
  <polygon points="365,82 375,82 370,90" fill="currentColor" stroke="none"/>
  <!-- B: taxonomy binding -->
  <rect x="230" y="90" width="280" height="50" rx="8" stroke-width="1.5"/>
  <text x="370" y="111" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Taxonomy binding</text>
  <text x="370" y="128" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">MasterFormat division + WBS element</text>
  <line x1="370" y1="140" x2="370" y2="160" stroke-width="1.5"/>
  <polygon points="365,160 375,160 370,168" fill="currentColor" stroke="none"/>
  <!-- C: decision cost code resolves -->
  <polygon points="370,168 492,212 370,256 248,212" stroke="#f59e0b" stroke-width="1.5"/>
  <text x="370" y="216" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Cost code resolves?</text>
  <!-- C Yes down -->
  <text x="388" y="278" text-anchor="start" font-size="11" fill="currentColor" stroke="none">Yes</text>
  <line x1="370" y1="256" x2="370" y2="280" stroke-width="1.5"/>
  <polygon points="365,280 375,280 370,288" fill="currentColor" stroke="none"/>
  <!-- C No left to quarantine bus -->
  <text x="158" y="205" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">No</text>
  <line x1="248" y1="212" x2="80" y2="212" stroke-width="1.5"/>
  <!-- D: schema validation -->
  <rect x="230" y="288" width="280" height="54" rx="8" stroke-width="1.5"/>
  <text x="370" y="311" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Schema validation</text>
  <text x="370" y="328" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">RFI · Submittal · Change order</text>
  <!-- D Pass down -->
  <text x="388" y="362" text-anchor="start" font-size="11" fill="currentColor" stroke="none">Pass</text>
  <line x1="370" y1="342" x2="370" y2="364" stroke-width="1.5"/>
  <polygon points="365,364 375,364 370,372" fill="currentColor" stroke="none"/>
  <!-- D Fail right to dead-letter -->
  <text x="535" y="308" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">Fail</text>
  <line x1="510" y1="315" x2="557" y2="315" stroke-width="1.5"/>
  <polygon points="557,310 557,320 565,315" fill="currentColor" stroke="none"/>
  <!-- E: decision confidence score -->
  <polygon points="370,372 492,418 370,464 248,418" stroke="#f59e0b" stroke-width="1.5"/>
  <text x="370" y="422" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Confidence score</text>
  <!-- E >=0.92 down -->
  <text x="388" y="486" text-anchor="start" font-size="11" fill="currentColor" stroke="none">≥ 0.92</text>
  <line x1="370" y1="464" x2="370" y2="492" stroke-width="1.5"/>
  <polygon points="365,492 375,492 370,500" fill="currentColor" stroke="none"/>
  <!-- E 0.75-0.92 right to human review -->
  <text x="528" y="410" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">0.75 – 0.92</text>
  <line x1="492" y1="418" x2="557" y2="418" stroke-width="1.5"/>
  <polygon points="557,413 557,423 565,418" fill="currentColor" stroke="none"/>
  <!-- E <0.75 left to quarantine bus -->
  <text x="160" y="410" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">&lt; 0.75</text>
  <line x1="248" y1="418" x2="80" y2="418" stroke-width="1.5"/>
  <!-- F: security boundary -->
  <rect x="230" y="500" width="280" height="54" rx="8" stroke-width="1.5"/>
  <text x="370" y="523" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Security boundary check</text>
  <text x="370" y="540" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">RBAC · row-level · masking</text>
  <!-- F Authorized down to DB -->
  <text x="380" y="569" text-anchor="start" font-size="11" fill="currentColor" stroke="none">Authorized</text>
  <line x1="370" y1="554" x2="370" y2="569" stroke-width="1.5"/>
  <polygon points="365,569 375,569 370,577" fill="currentColor" stroke="none"/>
  <!-- F Denied right then down to K -->
  <text x="555" y="520" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">Denied</text>
  <line x1="510" y1="527" x2="600" y2="527" stroke-width="1.5"/>
  <line x1="600" y1="527" x2="600" y2="682" stroke-width="1.5"/>
  <polygon points="595,682 605,682 600,690" fill="currentColor" stroke="none"/>
  <!-- G: project tracking DB (cylinder) -->
  <ellipse cx="370" cy="590" rx="95" ry="13" stroke-width="1.5"/>
  <path d="M275 590 v65 a95 13 0 0 0 190 0 v-65" stroke-width="1.5"/>
  <text x="370" y="630" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Project tracking DB</text>
  <line x1="370" y1="668" x2="370" y2="692" stroke-width="1.5"/>
  <polygon points="365,692 375,692 370,700" fill="currentColor" stroke="none"/>
  <!-- L: cost roll-up -->
  <rect x="230" y="700" width="280" height="54" rx="8" stroke-width="1.5"/>
  <text x="370" y="723" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Cost roll-up + earned value</text>
  <text x="370" y="740" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">forecast · schedule-impact</text>
  <!-- Q: quarantine (left, fed by C-No and E-<0.75 bus) -->
  <line x1="80" y1="212" x2="80" y2="486" stroke="#f59e0b" stroke-width="1.5"/>
  <polygon points="75,486 85,486 80,494" fill="#f59e0b" stroke="none"/>
  <rect x="10" y="494" width="140" height="52" rx="8" stroke="#f59e0b" stroke-width="1.5"/>
  <text x="80" y="516" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Quarantine</text>
  <text x="80" y="532" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">unmapped code</text>
  <!-- Q to K -->
  <line x1="80" y1="546" x2="80" y2="775" stroke-width="1.5"/>
  <line x1="80" y1="775" x2="620" y2="775" stroke-width="1.5"/>
  <line x1="620" y1="775" x2="620" y2="752" stroke-width="1.5"/>
  <polygon points="615,752 625,752 620,744" fill="currentColor" stroke="none"/>
  <!-- J: dead-letter queue (right) -->
  <rect x="565" y="289" width="200" height="52" rx="8" stroke="#f59e0b" stroke-width="1.5"/>
  <text x="665" y="311" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Dead-letter queue</text>
  <text x="665" y="327" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">retains payload + context</text>
  <!-- J to K -->
  <line x1="765" y1="315" x2="790" y2="315" stroke-width="1.5"/>
  <line x1="790" y1="315" x2="790" y2="682" stroke-width="1.5"/>
  <polygon points="785,682 795,682 790,690" fill="currentColor" stroke="none"/>
  <!-- R: human-review queue (right, rejoins spine) -->
  <rect x="565" y="392" width="200" height="52" rx="8" stroke-width="1.5"/>
  <text x="665" y="414" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Human-review queue</text>
  <text x="665" y="430" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">a person adds value</text>
  <!-- R rejoin into E->F spine -->
  <line x1="665" y1="444" x2="665" y2="482" stroke-width="1.5"/>
  <line x1="665" y1="482" x2="378" y2="482" stroke-width="1.5"/>
  <polygon points="378,477 378,487 370,482" fill="currentColor" stroke="none"/>
  <!-- K: fallback alert routing (sink) -->
  <rect x="540" y="690" width="280" height="54" rx="8" stroke-width="1.5"/>
  <text x="680" y="713" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Fallback alert routing</text>
  <text x="680" y="730" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">every rejected record lands here</text>
</svg>
<figcaption>Each boundary is a narrowing contract: taxonomy binding decides where a record belongs, schema validation decides whether its shape is legal, the confidence bands decide how far it is trusted, and the security boundary decides who may commit and read it — and every rejected record is handed to a deterministic alert path rather than dropped.</figcaption>
</figure>

Read top to bottom, the architecture is a sequence of narrowing contracts. Taxonomy binding decides *where a record belongs*; schema validation decides *whether its shape is legal*; the confidence bands decide *how much we trust the extraction*; and the security boundary decides *who is allowed to commit and read it*. Each boundary is a place where a bad record is stopped cheaply instead of corrupting the ledger expensively, and every rejected record is handed to a deterministic alert path rather than dropped.

## Taxonomy and Classification Layer

The backbone of the model is a normalized hierarchy that maps physical scope to financial tracking. Two anchors govern it. The Work Breakdown Structure (WBS) decomposes deliverables into work packages and gives each one a project-specific element code in the `PROJ-NNN-DIV-NN` pattern (for example `PROJ-014-STR-02`). [CSI MasterFormat](https://www.csiresources.org/standards/masterformat) supplies the industry-standard classification for specifications, materials, and trades, with every scope carrying a stable code in the `XX XX XX` pattern (for example `03 30 00` for cast-in-place concrete). When these two systems are decoupled, cost codes drift from field progress and change orders cannot be priced against a baseline budget. The crosswalk between them is the single most important artifact in the architecture, and building it correctly is the subject of [how to map CSI MasterFormat to custom WBS codes in Python](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/how-to-map-csi-masterformat-to-custom-wbs-codes-in-python/).

Binding the taxonomy must happen at ingestion, not later. An amount backfilled with a cost code after the fact is how drift starts; an amount that cannot be instantiated without a valid division and WBS element is how drift is prevented. The same discipline applies to the controlled vocabularies the model depends on: discipline codes (`ARCH`, `STR`, `MEP`, `CIV`, `ELEC`, `PLMB`) and document-status enums belong in the type system as enumerated values, so a record with a nonsense discipline or an impossible status transition simply cannot exist. The example below shows the canonical cost-code contract enforced with Pydantic v2 before any record reaches the data warehouse.

```python
from __future__ import annotations

import re
from typing import Literal

from pydantic import BaseModel, ValidationError, field_validator

Discipline = Literal["ARCH", "STR", "MEP", "CIV", "ELEC", "PLMB"]


class ConstructionCostCode(BaseModel):
    """Canonical cost-code contract binding physical scope to financial tracking."""

    wbs_code: str                  # PROJ-NNN-DIV-NN, e.g. PROJ-014-STR-02
    masterformat_division: str     # XX XX XX, e.g. 03 30 00
    discipline: Discipline
    cost_account: str              # XX-NNNN, e.g. GL-1001
    description: str

    @field_validator("wbs_code")
    @classmethod
    def validate_wbs(cls, v: str) -> str:
        if not re.fullmatch(r"PROJ-\d{3}-(ARCH|STR|MEP|CIV|ELEC|PLMB)-\d{2}", v):
            raise ValueError("WBS code must follow 'PROJ-NNN-DIV-NN' (e.g. PROJ-014-STR-02)")
        return v

    @field_validator("masterformat_division")
    @classmethod
    def validate_division(cls, v: str) -> str:
        if not re.fullmatch(r"\d{2} \d{2} \d{2}", v):
            raise ValueError("MasterFormat must follow 'XX XX XX' (e.g. 03 30 00)")
        return v

    @field_validator("cost_account")
    @classmethod
    def validate_account(cls, v: str) -> str:
        if not re.fullmatch(r"[A-Z]{2}-\d{4}", v):
            raise ValueError("Cost account must follow 'XX-NNNN' (e.g. GL-1001)")
        return v


def validate_cost_code_entry(raw: dict) -> ConstructionCostCode:
    """Validate a raw record against the canonical cost-code schema."""
    try:
        return ConstructionCostCode(**raw)
    except ValidationError as exc:
        raise RuntimeError(f"Cost-code validation failed: {exc.errors()}") from exc
```

Because the discipline is a `Literal` and the codes are regex-validated, the parser that builds these records cannot emit a malformed cost center even under bad input — the failure is raised at construction time and routed deterministically, rather than written and discovered during an audit.

## Subsystem Survey

The architecture is built from focused subsystems, each owning one part of turning a raw record into a trusted, governed entry in the ledger. The paragraphs below survey each one and link to its detailed implementation guide.

**WBS mapping and cost alignment.** The crosswalk that ties MasterFormat divisions to project element codes is the foundation everything else rests on. [WBS Mapping Strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/) cover bidirectional traceability between schedule activities, cost accounts, and physical locations — the property that makes automated earned-value calculation possible and stops scope from leaking during subcontractor billing.

**Budget code standardization.** The same physical scope is named differently in Procore, Sage, and a dozen spreadsheets. [Budget Code Standardization](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/) reconciles those aliases into one canonical identity, so a figure aggregates correctly no matter which system originated it. The reconciliation problem across two specific platforms is worked end to end in [standardizing budget cost codes across Procore and Sage 300](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/standardizing-budget-cost-codes-across-procore-and-sage-300/).

**RFI schema design.** Requests for information are high-velocity and contractually time-bound, so their schema must mandate canonical status enums, response SLAs, and strict linkage to the originating WBS node. [RFI Schema Design](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/) defines that contract; the API-payload shape that keeps it lossless across the gateway is detailed in [best practices for structuring RFI JSON payloads for APIs](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/best-practices-for-structuring-rfi-json-payloads-for-apis/).

**Submittal metadata frameworks.** Submittals carry version control, trade attribution, and multi-party approval chains that have to survive revisions and resubmittals. [Submittal Metadata Frameworks](https://www.construction-automation.org/construction-data-architecture-taxonomy/submittal-metadata-frameworks/) model that metadata so a superseded revision is never mistaken for the governing one and approval routing stays deterministic.

**Security boundary configuration.** Construction data access maps directly to contractual boundaries: a subcontractor sees its own scope, not the general contractor's margins. [Security Boundary Configuration](https://www.construction-automation.org/construction-data-architecture-taxonomy/security-boundary-configuration/) enforces row-level security, trade-specific data masking, and role-based access control at the database and API-gateway layers, with the subcontractor-portal case covered in [setting up role-based access control for subcontractor portals](https://www.construction-automation.org/construction-data-architecture-taxonomy/security-boundary-configuration/setting-up-role-based-access-control-for-subcontractor-portals/).

**Fallback alert routing.** When primary routing channels fail — an approver is unavailable, a field device drops connectivity, a schema version drifts — cost and schedule anomalies must still reach someone. [Fallback Alert Routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/) defines the escalation paths that survive network fragmentation, including the offline-queueing behavior in [designing fallback routing for disconnected field devices](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/designing-fallback-routing-for-disconnected-field-devices/).

## Transactional Document Routing

Field-generated documents introduce high-velocity, semi-structured data into the model. Without deterministic routing they create reconciliation bottlenecks and delay critical-path activities. Routing decisions are driven by an explicit confidence score rather than a binary pass/fail, and the data architecture honors the same three canonical bands used everywhere else on the site: a score of `0.92` or higher is auto-routed straight to the tracking database, `0.75` to `0.92` is held for human review, and anything below `0.75` is quarantined to the dead-letter queue for re-capture. Those bands keep the system honest — a clean, deskewed change order flows through, a degraded scan lands in review where a person adds value, and an unreadable file quarantines instead of injecting garbage into the cost ledger.

Automation builders must implement idempotent ingestion handlers that deduplicate payloads and enforce only the legal status transitions for a document. The router below honors an explicit transition map and emits structured telemetry, so audit reviews and integration tests reference the same source of truth.

```python
from __future__ import annotations

import logging
from enum import Enum

logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)-8s | %(message)s")
logger = logging.getLogger("doc_router")


class DocumentStatus(str, Enum):
    DRAFT = "draft"
    UNDER_REVIEW = "under_review"
    APPROVED = "approved"
    REJECTED = "rejected"


# Only these transitions are legal; anything else is a state-machine violation.
ALLOWED_TRANSITIONS: dict[DocumentStatus, set[DocumentStatus]] = {
    DocumentStatus.DRAFT: {DocumentStatus.UNDER_REVIEW},
    DocumentStatus.UNDER_REVIEW: {DocumentStatus.APPROVED, DocumentStatus.REJECTED},
    DocumentStatus.REJECTED: {DocumentStatus.DRAFT},
    DocumentStatus.APPROVED: set(),
}


class DocumentRouter:
    """Deterministic, idempotent router for transactional construction documents."""

    def __init__(self) -> None:
        self.routing_log: list[dict[str, str]] = []
        self._seen: set[str] = set()

    def transition(self, doc_id: str, current: str, target: str) -> bool:
        # Idempotency: replaying a transition already recorded is a no-op success.
        key = f"{doc_id}:{current}->{target}"
        if key in self._seen:
            logger.info("Duplicate transition ignored for %s", doc_id)
            return True

        try:
            current_state = DocumentStatus(current)
            target_state = DocumentStatus(target)
        except ValueError as exc:
            raise ValueError(f"Unknown status for {doc_id}: {exc}") from exc

        if target_state not in ALLOWED_TRANSITIONS[current_state]:
            logger.error(
                "State-machine violation for %s: %s cannot move to %s",
                doc_id, current, target,
            )
            return False

        self._seen.add(key)
        self.routing_log.append({"doc_id": doc_id, "from": current, "to": target})
        logger.info("Routed %s: %s -> %s", doc_id, current, target)
        return True


if __name__ == "__main__":
    router = DocumentRouter()
    router.transition("RFI-2026-089", "draft", "under_review")
    router.transition("RFI-2026-089", "under_review", "approved")
    # Illegal jump is refused, not raised — the caller routes it to fallback.
    router.transition("RFI-2026-089", "draft", "approved")
```

The router never invents a transition: replays are absorbed idempotently so a retried message produces the same ledger state as the first attempt, and an illegal jump returns `False` so the caller can hand the document to [fallback alert routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/) rather than corrupting the approval history.

## Integration With Document Ingestion

This data-architecture layer is the authority; [automated document ingestion and parsing](https://www.construction-automation.org/automated-document-ingestion-parsing/) is its producer and primary consumer. Ingestion emits validated candidate payloads, but the *definitions* those payloads conform to — the canonical RFI schema, the WBS element catalog, the budget-code crosswalk, the approved discipline codes — live here. In practice it is a contract relationship: the data-architecture layer owns the schema versions, and the ingestion pipeline imports them, so a change to the approved discipline codes propagates automatically into the ingestion-side validators. This is why [change order schema validation](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/) at the ingestion boundary and the cost-code contract shown above must reference one shared definition rather than two copies that can drift.

The flow runs both directions. Ingestion feeds the architecture a steady stream of typed events; the architecture feeds ingestion the taxonomies and security boundaries that make those events trustworthy. A committed change order then becomes an input to cost roll-up, earned-value reporting, and schedule-impact analysis downstream — which is exactly why the WBS code and MasterFormat division are mandatory at the boundary rather than backfilled later.

## Schema Evolution and Pipeline Resilience

Construction data models evolve across project phases, so the architecture must support backward-compatible migration. A breaking change should never take the pipeline down: version the schema contract, stand up a parallel ingestion endpoint, and run a side-by-side adapter that transforms legacy payloads until every consumer has migrated. Each record carries the schema version it was written under, so a reader can always interpret an old payload correctly and an audit can reconstruct the rules that applied when it was committed.

Resilience is governed by three properties that recur across every subsystem:

- **Dead-letter behavior.** Any record that fails validation, resolves to an unmapped cost code, or falls into the quarantine band is routed to a dead-letter queue rather than dropped. The DLQ retains the original payload, the validation output, and the full exception context, so a reviewer sees not just *that* a record failed but *why* — and the message is replayable after a fix, so a schema bug causes delay, not permanent data loss.
- **Alert routing thresholds.** Alerts are role-aware and rate-limited. A single quarantined daily log pages no one; a burst of failed change orders during a pay cycle escalates to document control and the responsible estimator. Tuning these thresholds is the line between an actionable signal and alert fatigue.
- **Audit trail requirements.** Every record carries an immutable history — when it was received, how it was classified, which taxonomy codes it bound, what confidence it scored, which security boundary admitted it, and who reviewed it. Structured single-line logs make that history queryable, so the system can always answer "which instruction governed work on this date?" — the question that decides disputes.

By anchoring every transaction to a validated taxonomy, enforcing security at commit time, and treating failure as a first-class, replayable path, construction technology teams eliminate reconciliation overhead and keep audit-ready financial records.

## Frequently Asked Questions

<details class="faq-item">
<summary>Why bind the WBS and MasterFormat codes at ingestion instead of backfilling them?</summary>

An amount that is committed without a valid division and WBS element is a floating number — it cannot roll up into a forecast, be compared against a budget line, or be defended in an audit. Backfilling a code later is the exact mechanism by which cost ledger drift starts. Making the codes mandatory fields that a record cannot be instantiated without prevents the floating state from ever existing.

</details>

<details class="faq-item">
<summary>How do the confidence bands decide where a record goes?</summary>

Every routed record carries a confidence score between 0 and 1. A score of `0.92` or higher is auto-routed to the tracking database, `0.75` to `0.92` is held in a human-review queue, and anything below `0.75` is quarantined to the dead-letter queue for re-capture. The same three bands are used by every subsystem so routing behavior stays consistent across the architecture.

</details>

<details class="faq-item">
<summary>What stops the same cost code from forking across Procore and Sage?</summary>

A canonical budget code standardization layer reconciles platform-specific aliases into one identity before any record is aggregated, so `"GL1001"` and `"GL-1001"` resolve to the same cost center. The cost-code contract is regex-validated at construction time, which means an out-of-format code is rejected at the boundary rather than silently written and discovered when the forecast no longer reconciles.

</details>

<details class="faq-item">
<summary>How does the architecture handle a schema change without downtime?</summary>

Schema contracts are versioned and every record stores the version it was written under. A breaking change stands up a parallel endpoint and runs a side-by-side adapter that transforms legacy payloads until all consumers migrate, so ingestion never halts during an upgrade and historical records remain interpretable for audits.

</details>

<details class="faq-item">
<summary>How is access controlled so a subcontractor never sees another trade's data?</summary>

The security boundary layer enforces row-level security, trade-specific data masking, and role-based access control at both the database and the API gateway. Authorization runs at commit and at read time, and a denied access attempt is sent to fallback alert routing rather than silently failing, keeping access aligned with the project's contractual boundaries.

</details>

## Related

- [WBS Mapping Strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/)
- [Budget Code Standardization](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/)
- [RFI Schema Design](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/)
- [Submittal Metadata Frameworks](https://www.construction-automation.org/construction-data-architecture-taxonomy/submittal-metadata-frameworks/)
- [Security Boundary Configuration](https://www.construction-automation.org/construction-data-architecture-taxonomy/security-boundary-configuration/)
- [Fallback Alert Routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/)

← Back to [all construction automation topics](https://www.construction-automation.org/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Build a construction data architecture and taxonomy layer",
  "description": "Define the canonical taxonomy, schemas, and security boundaries that keep automated construction project tracking audit-ready.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Bind the taxonomy",
      "text": "Map every record to a MasterFormat division and a WBS element code at ingestion, enforced with regex-validated Pydantic fields so floating, unmapped amounts cannot exist.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/"
    },
    {
      "@type": "HowToStep",
      "name": "Standardize cost codes",
      "text": "Reconcile platform-specific aliases such as Procore and Sage into one canonical cost-code identity before any aggregation runs.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/"
    },
    {
      "@type": "HowToStep",
      "name": "Validate and route by confidence",
      "text": "Validate each record against its document schema, then route by confidence: auto-route at 0.92+, human-review 0.75-0.92, quarantine below 0.75.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/"
    },
    {
      "@type": "HowToStep",
      "name": "Enforce the security boundary",
      "text": "Apply row-level security, trade-specific masking, and role-based access control at the database and API gateway before commit and at read time.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/security-boundary-configuration/"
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
      "name": "Why bind the WBS and MasterFormat codes at ingestion instead of backfilling them?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "An amount committed without a valid division and WBS element is a floating number that cannot roll up into a forecast, be compared against a budget line, or be defended in an audit. Backfilling a code later is how cost ledger drift starts, so the codes are mandatory fields a record cannot be instantiated without."
      }
    },
    {
      "@type": "Question",
      "name": "How do the confidence bands decide where a record goes?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Every routed record carries a confidence score. 0.92 or higher is auto-routed to the tracking database, 0.75 to 0.92 is held for human review, and below 0.75 is quarantined to the dead-letter queue for re-capture. The same three bands are used by every subsystem."
      }
    },
    {
      "@type": "Question",
      "name": "What stops the same cost code from forking across Procore and Sage?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "A canonical budget code standardization layer reconciles platform-specific aliases into one identity before aggregation, and the cost-code contract is regex-validated at construction time, so an out-of-format code is rejected at the boundary rather than silently written."
      }
    },
    {
      "@type": "Question",
      "name": "How does the architecture handle a schema change without downtime?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Schema contracts are versioned and every record stores the version it was written under. A breaking change stands up a parallel endpoint and runs a side-by-side adapter that transforms legacy payloads until all consumers migrate, so ingestion never halts and historical records remain interpretable."
      }
    },
    {
      "@type": "Question",
      "name": "How is access controlled so a subcontractor never sees another trade's data?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The security boundary layer enforces row-level security, trade-specific data masking, and role-based access control at the database and API gateway, running authorization at commit and read time. A denied attempt is sent to fallback alert routing rather than silently failing."
      }
    }
  ]
}
</script>
