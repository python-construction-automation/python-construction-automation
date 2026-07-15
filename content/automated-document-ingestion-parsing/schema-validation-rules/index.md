---
title: "Schema Validation Rules"
description: "Deterministic schema validation for construction change-order ingestion: contract-aligned Pydantic v2 models, MasterFormat/WBS field constraints, currency and schedule coercion, and confidence-band routing in Python."
slug: schema-validation-rules
type: guide
breadcrumb: "Schema Validation Rules"
datePublished: 2025-09-02
dateModified: 2026-06-27
---

# Schema Validation Rules

In construction project tracking, the reliability of automated change-order workflows depends entirely on how rigorously extracted document data conforms to predefined structural expectations. The specific sub-problem this page solves is **how to turn noisy extracted fields into a typed, contract-aligned record** — and how to reject everything that does not fit before it can touch a cost ledger or a schedule. When [Automated Document Ingestion & Parsing](https://www.construction-automation.org/automated-document-ingestion-parsing/) pipelines process subcontractor submissions, architect directives, and owner change logs, raw text and tabular data must be normalized into a deterministic contract before it can trigger cost rollups or schedule adjustments. Schema validation is the gatekeeper between unstructured field data and actionable project intelligence. Without it, estimators receive misallocated cost codes, project managers approve unverified schedule deltas, and the audit trail develops gaps that surface months later during a payment dispute.

This page is the schema subsystem of the ingestion pipeline. It assumes documents have already been captured and the raw fields lifted out of them; its job is to define the canonical change-order model, coerce extraction artifacts into it, and hand a clean, typed payload to downstream routing. It is intentionally narrow: extraction lives upstream in [Field Extraction Techniques](https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/), and failure recovery lives downstream in [Error Handling Protocols](https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/). This page owns the contract in between.

## Prerequisites

The validation layer is a thin, dependency-light module by design — the contract has to be importable from every other stage without dragging in parsing libraries. Before implementing the patterns below you need:

- **Python 3.11+** with `pydantic` v2 for typed validation. The `model_config`, `field_validator(..., mode="before")`, and `Literal`/`Annotated` constraint features used here are v2-specific.
- **The standard `decimal`, `enum`, `re`, and `logging` modules.** All financial fields use `Decimal`, never `float`, to avoid floating-point drift in cost aggregations.
- **Extracted, but not yet typed, payloads.** The input to this layer is a `dict` of raw strings produced by [field extraction techniques](https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/) and the [PDF/Excel sync pipelines](https://www.construction-automation.org/automated-document-ingestion-parsing/pdfexcel-sync-pipelines/) that feed them. Values like `"+$14,250.00"` and `"+14 days"` are expected; the schema coerces them.
- **A confidence score per field.** Validation does not invent confidence — it is supplied by the extraction stage and threaded through so routing can use the site-canonical bands: `0.92` and above auto-routes, `0.75`–`0.92` goes to human review, and below `0.75` is quarantined.
- **A taxonomy binding.** Each document should already carry a cost account so the validated record can name where it belongs. Cost codes follow [CSI MasterFormat](https://www.csiresources.org/standards/masterformat) `XX XX XX` divisions and the project [work breakdown structure](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/) element pattern; the schema enforces both as regex-validated fields rather than free strings.

## Contract-Aligned Schema Architecture

Production-grade validation begins with schema design that mirrors contractual and accounting requirements rather than a generic data model. A change-order schema must enforce strict data types, mandatory fields, and enumerated values that reflect actual contract-administration constraints. The canonical record carries the following fields:

| Field | Type | Constraint | Construction rationale |
| --- | --- | --- | --- |
| `change_order_id` | `str` | regex `^CO-\d{4}-\d{3,}$` | Immutable, project-scoped identifier (e.g. `CO-2024-089`); prevents duplicate routing |
| `contract_ref` | `str` | length 3–20 | Foreign key linking to the master agreement |
| `cost_code` | `str` | MasterFormat `^\d{2} \d{2} \d{2}$` | Routes the cost impact to the correct division ledger |
| `wbs_element` | `str` | `^PROJ-\d{3}-(ARCH|STR|MEP|CIV|ELEC|PLMB)-\d{2}$` | Ties the change to a work-breakdown node and discipline |
| `discipline` | `Literal[...]` | `ARCH/STR/MEP/CIV/ELEC/PLMB` | Drives reviewer assignment and trade scoping |
| `cost_impact` | `Decimal` | `ge=0`, 2 decimal places | Audit-safe currency precision; no float drift |
| `schedule_impact_days` | `int` | `ge=0` | Calendar-day delta; negative only under explicit acceleration clauses |
| `approval_state` | `Enum` | controlled vocabulary | Enforces the contract's approval state machine |
| `field_confidence` | `Decimal` | `0`–`1` | Lowest per-field extraction confidence; drives routing band |
| `extracted_raw_*` | `Optional[str]` | — | Preserves original OCR/parse text for audit without polluting the model |

By anchoring the schema to real contract workflows, the pipeline eliminates ambiguous data states before they reach the project-tracking dashboard. Every record carries the minimum context required for downstream processing, so financial models and critical-path schedules consume predictable, type-safe payloads. The discipline and cost-code constraints in particular do double duty: they validate structure *and* assert that the change has been mapped to a real account, which is what makes deterministic [budget code standardization](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/) possible further down the line.

## Integration with Extraction Pipelines

Raw construction documents rarely arrive in a uniform format, which makes the transition from extraction to validation the most fragile stage of the pipeline. Subcontractors submit PDFs with embedded tables, owners circulate Excel change logs with merged cells, and field superintendents capture handwritten directives that require optical recognition. As data moves through the [PDF/Excel sync pipelines](https://www.construction-automation.org/automated-document-ingestion-parsing/pdfexcel-sync-pipelines/), the parsing layer maps heterogeneous cell structures and text blocks toward the canonical schema, and any scanned source first passes through [OCR preprocessing](https://www.construction-automation.org/automated-document-ingestion-parsing/ocr-preprocessing-for-construction-docs/).

The schema's job is to absorb that heterogeneity deterministically. When an extraction engine returns `"+$14,250.00"` or `"+14 days"`, the validation layer coerces these strings into validated `Decimal` and `int` types while preserving an audit trail of the original text. Cross-validation between extracted line items and master contract totals catches silent overruns. Critically, validation failures must never halt the entire batch: compliant records proceed while non-compliant ones route to isolated error queues for manual review, a contract handed off to the [error handling protocols](https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/).

<svg viewBox="0 0 760 600" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="sv-title sv-desc" aria-label="Schema validation data flow" style="width:100%;max-width:760px;display:block;margin:1.5rem auto;font-family:inherit;">
  <title id="sv-title">Schema validation data flow</title>
  <desc id="sv-desc">A raw extracted dict of strings enters the ChangeOrderSchema layer. Stage one runs before-validators that strip currency symbols, separators and day suffixes to produce Decimal and int values. Stage two applies field constraints: MasterFormat and WBS regex patterns, discipline and approval-state enums, an extra=forbid rule, and bounded Decimal fields. Structurally invalid records route to a dead-letter error queue; valid records pass to a confidence-band gate that routes on field_confidence — 0.92 or higher auto-routes to the ledger, 0.75 to 0.92 goes to human review, and below 0.75 is quarantined.</desc>
  <defs>
    <marker id="sv-arr" markerWidth="9" markerHeight="9" refX="6.5" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="currentColor"/>
    </marker>
  </defs>
  <!-- raw input -->
  <rect x="205" y="18" width="350" height="58" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="380" y="42" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor">Raw extracted dict (strings)</text>
  <text x="380" y="61" text-anchor="middle" font-size="11" fill="currentColor">"+$14,250.00"  ·  "+14 days"  ·  "03 30 00"</text>
  <line x1="380" y1="76" x2="380" y2="98" stroke="currentColor" stroke-width="1.5" marker-end="url(#sv-arr)"/>
  <!-- schema layer container -->
  <rect x="120" y="92" width="520" height="240" rx="10" fill="none" stroke="currentColor" stroke-width="1.3" stroke-dasharray="5 4" opacity="0.55"/>
  <text x="135" y="110" font-size="11" font-weight="600" fill="currentColor" opacity="0.85">Schema layer · ChangeOrderSchema</text>
  <!-- stage 1: before-validators -->
  <rect x="175" y="120" width="410" height="56" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="380" y="143" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">1 · Before-validators (mode="before")</text>
  <text x="380" y="162" text-anchor="middle" font-size="11" fill="currentColor">strip  $ , +  and  "days"  →  Decimal / int</text>
  <line x1="380" y1="176" x2="380" y2="194" stroke="currentColor" stroke-width="1.5" marker-end="url(#sv-arr)"/>
  <!-- stage 2: field constraints -->
  <rect x="175" y="196" width="410" height="98" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="380" y="217" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">2 · Field constraints</text>
  <text x="380" y="238" text-anchor="middle" font-size="11" fill="currentColor">cost_code ^\d{2} \d{2} \d{2}$  ·  wbs PROJ-NNN-DIV-NN</text>
  <text x="380" y="257" text-anchor="middle" font-size="11" fill="currentColor">enums: discipline · approval_state  ·  extra="forbid"</text>
  <text x="380" y="276" text-anchor="middle" font-size="11" fill="currentColor">cost_impact Decimal ge=0, 2dp  ·  field_confidence 0–1</text>
  <line x1="380" y1="332" x2="380" y2="354" stroke="currentColor" stroke-width="1.5" marker-end="url(#sv-arr)"/>
  <!-- validity check -->
  <rect x="298" y="356" width="164" height="44" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="380" y="383" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">structurally valid?</text>
  <!-- fail branch to error queue -->
  <line x1="462" y1="378" x2="556" y2="378" stroke="currentColor" stroke-width="1.5" marker-end="url(#sv-arr)"/>
  <text x="509" y="370" text-anchor="middle" font-size="10" fill="currentColor" opacity="0.85">fail</text>
  <rect x="558" y="356" width="184" height="44" rx="8" fill="currentColor" opacity="0.06" stroke="currentColor" stroke-width="1.5"/>
  <text x="650" y="376" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor">Dead-letter queue</text>
  <text x="650" y="391" text-anchor="middle" font-size="10" fill="currentColor">→ error handling</text>
  <!-- pass branch to gate -->
  <line x1="380" y1="400" x2="380" y2="420" stroke="currentColor" stroke-width="1.5" marker-end="url(#sv-arr)"/>
  <text x="394" y="414" text-anchor="start" font-size="10" fill="currentColor" opacity="0.85">pass</text>
  <!-- confidence gate -->
  <rect x="263" y="422" width="234" height="50" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="380" y="443" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Confidence-band gate</text>
  <text x="380" y="461" text-anchor="middle" font-size="11" fill="currentColor">routes on field_confidence</text>
  <!-- fan-out to three dispositions -->
  <line x1="350" y1="472" x2="131" y2="518" stroke="currentColor" stroke-width="1.5" marker-end="url(#sv-arr)"/>
  <line x1="380" y1="472" x2="380" y2="518" stroke="currentColor" stroke-width="1.5" marker-end="url(#sv-arr)"/>
  <line x1="410" y1="472" x2="629" y2="518" stroke="currentColor" stroke-width="1.5" marker-end="url(#sv-arr)"/>
  <rect x="20" y="520" width="222" height="64" rx="8" fill="currentColor" opacity="0.16" stroke="currentColor" stroke-width="1.5"/>
  <text x="131" y="546" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor">AUTO_ROUTE</text>
  <text x="131" y="565" text-anchor="middle" font-size="11" fill="currentColor">≥ 0.92 → post to ledger</text>
  <rect x="269" y="520" width="222" height="64" rx="8" fill="currentColor" opacity="0.11" stroke="currentColor" stroke-width="1.5"/>
  <text x="380" y="546" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor">HUMAN_REVIEW</text>
  <text x="380" y="565" text-anchor="middle" font-size="11" fill="currentColor">0.75–0.92 → estimator</text>
  <rect x="518" y="520" width="222" height="64" rx="8" fill="currentColor" opacity="0.06" stroke="currentColor" stroke-width="1.5"/>
  <text x="629" y="546" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor">QUARANTINE</text>
  <text x="629" y="565" text-anchor="middle" font-size="11" fill="currentColor">&lt; 0.75 → hold</text>
</svg>

## Step-by-Step Implementation

The following builds a production-ready validation layer with Pydantic v2. It enforces type safety, construction-specific business logic, and structured error reporting suitable for high-throughput automation.

### Step 1: Pin the controlled vocabularies as typed enums

Approval states and disciplines are not free strings — they are state machines and routing keys. Encoding them as `Enum` and `Literal` types means an out-of-vocabulary value fails at the schema boundary rather than corrupting a downstream branch.

```python
import logging
import re
from decimal import Decimal, InvalidOperation
from enum import Enum
from typing import Literal, Optional
from pydantic import BaseModel, Field, field_validator, ValidationError

# Structured logging keeps the validation stage observable in production.
logger = logging.getLogger("schema_validation")

class ApprovalState(str, Enum):
    PENDING = "PENDING"
    UNDER_REVIEW = "UNDER_REVIEW"
    APPROVED = "APPROVED"
    REJECTED = "REJECTED"
    EXECUTED = "EXECUTED"

# Discipline codes are site-canonical and drive reviewer routing.
Discipline = Literal["ARCH", "STR", "MEP", "CIV", "ELEC", "PLMB"]
```

### Step 2: Declare the canonical model with strict field constraints

`strict=True` blocks silent type coercion (a string `"5"` will not become an `int`), and `extra="forbid"` rejects any field the contract does not define — a hallucinated OCR column cannot smuggle itself into the ledger.

```python
class ChangeOrderSchema(BaseModel):
    model_config = {"strict": True, "extra": "forbid"}

    change_order_id: str = Field(pattern=r"^CO-\d{4}-\d{3,}$")
    contract_ref: str = Field(min_length=3, max_length=20)
    cost_code: str = Field(pattern=r"^\d{2} \d{2} \d{2}$")          # MasterFormat XX XX XX
    wbs_element: str = Field(
        pattern=r"^PROJ-\d{3}-(ARCH|STR|MEP|CIV|ELEC|PLMB)-\d{2}$"  # WBS PROJ-NNN-DIV-NN
    )
    discipline: Discipline
    cost_impact: Decimal = Field(ge=0, decimal_places=2)
    schedule_impact_days: int = Field(ge=0)
    approval_state: ApprovalState
    field_confidence: Decimal = Field(ge=0, le=1)
    extracted_raw_cost: Optional[str] = None
    extracted_raw_days: Optional[str] = None
```

### Step 3: Coerce extraction artifacts with `mode="before"` validators

Extraction returns human-formatted strings; the contract wants typed values. Before-validators run prior to type enforcement so currency symbols, thousands separators, and `"days"` suffixes are stripped without weakening the declared types. They never default a missing financial value — an unparseable cost raises rather than becoming zero, because a fabricated zero in a cost ledger is far more damaging than a rejected record.

```python
    @field_validator("cost_impact", mode="before")
    @classmethod
    def parse_currency(cls, v: object) -> Decimal:
        if isinstance(v, Decimal):
            return v
        if not isinstance(v, str):
            raise ValueError("Cost impact must be a string or Decimal")
        cleaned = v.replace("$", "").replace(",", "").strip().lstrip("+")
        try:
            val = Decimal(cleaned)
        except InvalidOperation as exc:
            raise ValueError(f"Invalid currency format: {v}") from exc
        if val < 0:
            raise ValueError("Contractually prohibited negative cost impact")
        return val

    @field_validator("schedule_impact_days", mode="before")
    @classmethod
    def parse_schedule_delta(cls, v: object) -> int:
        if isinstance(v, int):
            return v
        if not isinstance(v, str):
            raise ValueError("Schedule impact must be a string or int")
        cleaned = re.sub(r"(days|day|d)", "", v, flags=re.IGNORECASE).strip().lstrip("+")
        try:
            return int(cleaned)
        except ValueError as exc:
            raise ValueError(f"Invalid schedule format: {v}") from exc
```

### Step 4: Validate and route by confidence band

The entry point returns a typed model on success and surfaces structured diagnostics on failure. Routing keys off the confidence band carried on the record — the same `0.92` / `0.75` thresholds used everywhere in the pipeline — so a structurally valid but low-confidence extraction is held for human review rather than auto-posted.

```python
def validate_change_order_record(raw_payload: dict) -> ChangeOrderSchema:
    """Validate one extracted change-order record against the production schema.

    Returns a validated model or raises ValidationError with structured diagnostics.
    """
    validated = ChangeOrderSchema(**raw_payload)  # raises ValidationError on any breach
    logger.info("Record %s validated", validated.change_order_id)
    return validated

def route_validated_record(record: ChangeOrderSchema) -> str:
    """Map a validated record to a pipeline disposition by confidence band."""
    if record.field_confidence >= Decimal("0.92"):
        return "AUTO_ROUTE"          # post straight to the ledger
    if record.field_confidence >= Decimal("0.75"):
        return "HUMAN_REVIEW"        # queue for an estimator
    return "QUARANTINE"              # hold in the dead-letter queue
```

This layer enforces workflow boundaries by rejecting extraneous fields (`extra="forbid"`), normalizing extraction artifacts via before-validators, and surfacing precise error traces that the [error handling protocols](https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/) translate into `SCHEMA_*` codes. The `extracted_raw_*` fields preserve the original OCR/parse output for audit compliance without polluting the canonical model. In high-volume environments — bid-period bursts, end-of-month change-log dumps — validation should execute inside the [async batching workflows](https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/) so latency spikes stay isolated and never block a request thread.

## Schema and Configuration Reference

The validators above depend on a handful of tunable values. Keeping them in one configuration block — rather than scattered as magic numbers — lets contract administrators adjust behavior per project without touching the model.

| Key | Default | Meaning |
| --- | --- | --- |
| `confidence.auto_route` | `0.92` | At/above this band a valid record posts to the ledger unattended |
| `confidence.human_review` | `0.75` | Lower bound for the human-review band; below it the record is quarantined |
| `cost_impact.decimal_places` | `2` | Enforced currency precision; audit-fixed for USD |
| `cost_impact.allow_negative` | `false` | When `true`, acceleration/credit change orders may carry negative deltas |
| `cost_code.pattern` | `\d{2} \d{2} \d{2}` | MasterFormat division mask |
| `wbs_element.pattern` | `PROJ-\d{3}-DIV-\d{2}` | Project work-breakdown element mask |
| `model_config.extra` | `forbid` | Reject any field not declared in the contract |

Validation rules summarized: identifiers and codes are regex-gated; financial fields are non-negative `Decimal` with fixed precision; schedule deltas are non-negative integers; vocabularies are closed enums/literals; and confidence is a bounded `Decimal` used only for routing, never for accept/reject.

## Verification and Testing

Schema code is only trustworthy if its boundaries are tested with both clean and adversarial inputs. The following assertions confirm the contract accepts a well-formed record and rejects each failure class deterministically.

```python
import pytest
from decimal import Decimal

GOOD = {
    "change_order_id": "CO-2024-089",
    "contract_ref": "MA-7781",
    "cost_code": "03 30 00",                 # Cast-in-Place Concrete
    "wbs_element": "PROJ-114-STR-02",
    "discipline": "STR",
    "cost_impact": "+$14,250.00",
    "schedule_impact_days": "+14 days",
    "approval_state": "PENDING",
    "field_confidence": Decimal("0.95"),
}

def test_accepts_and_coerces_clean_record():
    rec = validate_change_order_record(GOOD)
    assert rec.cost_impact == Decimal("14250.00")     # currency string coerced
    assert rec.schedule_impact_days == 14             # "+14 days" coerced
    assert route_validated_record(rec) == "AUTO_ROUTE"

def test_rejects_malformed_cost_code():
    bad = {**GOOD, "cost_code": "033000"}             # missing the XX XX XX spacing
    with pytest.raises(ValidationError):
        validate_change_order_record(bad)

def test_rejects_unknown_extra_field():
    bad = {**GOOD, "ghost_column": "hallucinated"}    # extra="forbid"
    with pytest.raises(ValidationError):
        validate_change_order_record(bad)

def test_low_confidence_record_is_held():
    rec = validate_change_order_record({**GOOD, "field_confidence": Decimal("0.80")})
    assert route_validated_record(rec) == "HUMAN_REVIEW"
```

For a quick manual check, `python -c "from validation import validate_change_order_record; ..."` against a single payload prints either the model's `model_dump_json()` or the `ValidationError` with the exact offending field and constraint — enough to confirm wiring before pointing the stage at a live queue.

## Troubleshooting

1. **European decimal formats fail `parse_currency`.** A value like `"14.250,00"` (period thousands, comma decimal) parses to the wrong number or raises `InvalidOperation`. Root cause: the cleaner assumes the US `,`/`.` convention. Fix by detecting locale at the extraction stage and normalizing to a canonical `.`-decimal string *before* validation, rather than guessing inside the validator.
2. **Stamped-drawing change orders quarantine on confidence, not structure.** A perfectly structured record still routes to `QUARANTINE` because `field_confidence` came in below `0.75` from OCR on a stamped sheet. This is correct behavior, not a schema bug — raise the source quality in [OCR preprocessing](https://www.construction-automation.org/automated-document-ingestion-parsing/ocr-preprocessing-for-construction-docs/); do not lower the threshold to force a post.
3. **`extra="forbid"` rejects records after a real contract change.** When a project legitimately adds a field, every payload fails until the model is updated. Version the schema (`schema_version` in the payload) and gate the model so old and new revisions validate against their matching contract, instead of loosening `forbid`.
4. **Negative `cost_impact` raises on a valid credit change order.** Acceleration and credit COs are real. Root cause: `ge=0` plus the negative guard. Fix by flipping `cost_impact.allow_negative` for the affected contract and relaxing the constraint conditionally — do not strip the sign, which would silently flip a credit into a charge.
5. **`strict=True` rejects a numeric cost that arrives as an `int`.** Strict mode will not coerce `14250` (int) into `Decimal`. Because the before-validator only handles `str`/`Decimal`, send financial values as strings from extraction, or extend `parse_currency` to accept `int` explicitly — never disable strict mode globally to paper over one field.

## Frequently Asked Questions

<details class="faq-item">
<summary>Why use Decimal for cost fields instead of float?</summary>

Binary floating point cannot represent most decimal currency values exactly, so `float` accumulates rounding error across line-item aggregations and breaks audit reconciliation. `Decimal` with a fixed two-place precision keeps every cost-impact value exact, which is why the schema declares `cost_impact: Decimal` and the cleaner returns a `Decimal`, as the [official Python decimal reference](https://docs.python.org/3/library/decimal.html) recommends for financial work.

</details>

<details class="faq-item">
<summary>Why set extra="forbid" instead of ignoring unknown fields?</summary>

Ignoring unknowns lets OCR noise and hallucinated columns pass through silently. `forbid` turns any undeclared field into a hard validation error at the boundary, so the contract stays the single source of truth for what a change-order record may contain. When the contract genuinely changes, you version the schema rather than loosening the rule.

</details>

<details class="faq-item">
<summary>What happens when a cost string cannot be parsed?</summary>

The before-validator raises a `ValueError` that Pydantic surfaces as a `ValidationError`; it never defaults to zero or null. A fabricated zero in a cost ledger is far more damaging than a rejected record, so the payload is held and routed to manual review by the error-handling stage instead of being posted.

</details>

<details class="faq-item">
<summary>How do confidence bands interact with schema validation?</summary>

They are independent gates applied in order. A record must first be structurally valid — types, regex, enums all pass. Only then does `field_confidence` decide disposition: `0.92` and above auto-routes, `0.75`–`0.92` goes to human review, and below `0.75` is quarantined. A valid structure with low confidence is held, never auto-posted.

</details>

<details class="faq-item">
<summary>Why enforce MasterFormat and WBS patterns in the schema?</summary>

Regex-gating `cost_code` and `wbs_element` does double duty: it validates structure and asserts that the change has been mapped to a real cost account and discipline before it reaches the ledger. That guarantee is what makes deterministic cost allocation and [WBS mapping](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/) possible downstream.

</details>

## Related

- [Validating extracted RFI fields against custom JSON schemas](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/validating-extracted-rfi-fields-against-custom-json-schemas/)
- [Field Extraction Techniques](https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/)
- [Error Handling Protocols](https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/)
- [Async Batching Workflows](https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/)
- [WBS Mapping Strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/)

For external interoperability, adherence to the [JSON Schema specification](https://json-schema.org/) keeps these contracts portable to ERP and accounting systems, and the [Pydantic documentation](https://docs.pydantic.dev/latest/) details the v2 validator behavior the implementation relies on.

← Back to [Automated Document Ingestion & Parsing](https://www.construction-automation.org/automated-document-ingestion-parsing/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Implement schema validation rules for construction change-order ingestion",
  "description": "Pin controlled vocabularies as typed enums, declare a strict contract-aligned Pydantic model, coerce extraction artifacts with before-validators, and route validated records by confidence band.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Pin controlled vocabularies",
      "text": "Encode approval states and discipline codes as Enum and Literal types so out-of-vocabulary values fail at the schema boundary.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/#step-1-pin-the-controlled-vocabularies-as-typed-enums"
    },
    {
      "@type": "HowToStep",
      "name": "Declare the canonical model",
      "text": "Use a strict Pydantic v2 model with extra=forbid and regex-gated MasterFormat and WBS fields so unknown columns and malformed codes are rejected.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/#step-2-declare-the-canonical-model-with-strict-field-constraints"
    },
    {
      "@type": "HowToStep",
      "name": "Coerce extraction artifacts",
      "text": "Add mode=before validators to strip currency symbols and day suffixes into Decimal and int, raising rather than defaulting when a value is unparseable.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/#step-3-coerce-extraction-artifacts-with-modebefore-validators"
    },
    {
      "@type": "HowToStep",
      "name": "Route by confidence band",
      "text": "Validate the record, then route by confidence: 0.92 and above auto-routes, 0.75 to 0.92 goes to human review, below 0.75 is quarantined.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/#step-4-validate-and-route-by-confidence-band"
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
      "name": "Why use Decimal for cost fields instead of float?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Binary float cannot represent most decimal currency values exactly, so it accumulates rounding error across aggregations and breaks audit reconciliation. Decimal with fixed two-place precision keeps every cost-impact value exact, which is why the schema declares cost_impact as Decimal."
      }
    },
    {
      "@type": "Question",
      "name": "Why set extra=forbid instead of ignoring unknown fields?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Ignoring unknowns lets OCR noise and hallucinated columns pass through silently. forbid turns any undeclared field into a hard validation error at the boundary, keeping the contract the single source of truth. When the contract changes, version the schema rather than loosening the rule."
      }
    },
    {
      "@type": "Question",
      "name": "What happens when a cost string cannot be parsed?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The before-validator raises a ValueError that Pydantic surfaces as a ValidationError; it never defaults to zero or null. A fabricated zero in a cost ledger is far more damaging than a rejected record, so the payload is held and routed to manual review."
      }
    },
    {
      "@type": "Question",
      "name": "How do confidence bands interact with schema validation?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "They are independent gates applied in order. A record must first be structurally valid. Only then does confidence decide disposition: 0.92 and above auto-routes, 0.75 to 0.92 goes to human review, and below 0.75 is quarantined."
      }
    },
    {
      "@type": "Question",
      "name": "Why enforce MasterFormat and WBS patterns in the schema?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Regex-gating cost_code and wbs_element validates structure and asserts the change has been mapped to a real cost account and discipline before it reaches the ledger, which is what makes deterministic cost allocation and WBS mapping possible downstream."
      }
    }
  ]
}
</script>
