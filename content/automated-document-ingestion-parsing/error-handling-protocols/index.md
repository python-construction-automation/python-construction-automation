---
title: "Error Handling Protocols"
description: "Deterministic error handling for construction change-order ingestion: schema gatekeeping, tiered parsing fallbacks, calculation tolerance checks, and role-aware exception routing in Python."
slug: error-handling-protocols
type: guide
breadcrumb: "Error Handling Protocols"
datePublished: 2025-09-05
dateModified: 2026-06-27
---

# Error Handling Protocols

Construction change-order automation sits at the intersection of financial liability, schedule compression, and regulatory compliance. When automated document ingestion meets a malformed PDF, a corrupted Excel takeoff, or a misaligned extracted field, the damage does not stay local: it cascades into incorrect cost tracking, stalled approvals, and audit exposure that surfaces months later during a payment dispute. The specific sub-problem this page solves is **how a parsing pipeline should fail** — how it detects bad data at the boundary, recovers from partial extraction without inventing numbers, and escalates the residue to a human without losing the document. A resilient protocol enforces strict schema boundaries before parsing, runs deterministic fallbacks during extraction, validates arithmetic against contractual tolerances, and routes every exception through role-aware channels with bounded retries. This page is the error-handling subsystem of the [Automated Document Ingestion & Parsing](https://www.construction-automation.org/automated-document-ingestion-parsing/) pipeline, and it assumes the upstream gateway has already classified each document and bound it to a project taxonomy.

## Prerequisites

This subsystem builds on the rest of the ingestion stack. Before implementing the patterns below, you need:

- **Python 3.11+** with `pydantic` v2 for typed validation, `tenacity` for declarative retry control, and the standard `decimal`, `logging`, and `enum` modules.
- **A task queue** — Celery with a Redis or RabbitMQ broker — so that failed work can be retried out of band and parked in a dead-letter queue rather than blocking a request thread. This is the same broker described in [async batching workflows](https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/).
- **Parsing dependencies** already wired up: `pdfplumber` / PyMuPDF for native PDF text, `pytesseract` for the [OCR preprocessing](https://www.construction-automation.org/automated-document-ingestion-parsing/ocr-preprocessing-for-construction-docs/) fallback, and the coordinate-mapping logic from [field extraction techniques](https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/).
- **An established schema contract.** Error handling is only as good as the contract it enforces; the canonical change-order model lives in [schema validation rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/) and is imported here rather than redefined.
- **A confidence score on every extracted field.** Routing depends on it. The pipeline uses three site-canonical bands everywhere: `0.92` and above auto-routes, `0.75`–`0.92` goes to human review, and below `0.75` is quarantined.

The protocol also assumes documents have already been mapped to a [work breakdown structure](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/) code at the gateway, so an exception payload can name the cost account it would have touched.

## Architecture: inputs, stages, and error branches

Error handling is not a single try/except — it is four ordered stages, each with its own failure branch. A document that clears one stage can still fail the next, and the protocol's job is to make sure every failure mode produces a *structured, replayable* exception rather than a silent default. The diagram below traces a change-order payload from raw bytes to either a committed ledger entry or a parked exception.

<svg viewBox="0 0 760 540" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="eh1-title eh1-desc" style="width:100%;max-width:760px;display:block;margin:0 auto;font-family:inherit;">
  <title id="eh1-title">Four-stage error-handling pipeline for a change-order payload</title>
  <desc id="eh1-desc">A raw change-order payload passes four ordered gates. A failed schema check is REJECTED with a SCHEMA_* code; extraction confidence below 0.75 is QUARANTINE with EXTRACTION_LOW_CONFIDENCE; a total outside tolerance is HOLD with CALCULATION_MISMATCH. A payload clearing all three is routed by confidence band: 0.92 or higher auto-routes to the ledger, 0.75 to 0.92 goes to human review. All three error branches converge on the exception router.</desc>
  <defs>
    <marker id="eh1-arr" markerWidth="9" markerHeight="9" refX="6.5" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="currentColor"/>
    </marker>
  </defs>
  <!-- A: raw payload -->
  <rect x="130" y="22" width="240" height="46" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="250" y="50" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor">Raw change-order payload</text>
  <line x1="250" y1="68" x2="250" y2="84" stroke="currentColor" stroke-width="1.5" marker-end="url(#eh1-arr)"/>
  <!-- B: schema diamond -->
  <polygon points="250,86 342,120 250,154 158,120" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="250" y="124" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Schema valid?</text>
  <line x1="342" y1="120" x2="456" y2="120" stroke="currentColor" stroke-width="1.5" marker-end="url(#eh1-arr)"/>
  <text x="400" y="112" text-anchor="middle" font-size="11" fill="currentColor">No</text>
  <text x="264" y="170" text-anchor="start" font-size="11" fill="currentColor">Yes</text>
  <line x1="250" y1="154" x2="250" y2="174" stroke="currentColor" stroke-width="1.5" marker-end="url(#eh1-arr)"/>
  <!-- R1 -->
  <rect x="460" y="96" width="250" height="48" rx="8" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="585" y="115" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">REJECTED</text>
  <text x="585" y="131" text-anchor="middle" font-size="11" fill="currentColor">SCHEMA_* error code</text>
  <!-- C: extraction diamond -->
  <polygon points="250,176 342,210 250,244 158,210" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="250" y="206" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Fields extracted</text>
  <text x="250" y="221" text-anchor="middle" font-size="11" fill="currentColor">conf &#8805; 0.75?</text>
  <line x1="342" y1="210" x2="456" y2="210" stroke="currentColor" stroke-width="1.5" marker-end="url(#eh1-arr)"/>
  <text x="400" y="202" text-anchor="middle" font-size="11" fill="currentColor">No</text>
  <text x="264" y="260" text-anchor="start" font-size="11" fill="currentColor">Yes</text>
  <line x1="250" y1="244" x2="250" y2="264" stroke="currentColor" stroke-width="1.5" marker-end="url(#eh1-arr)"/>
  <!-- R2 -->
  <rect x="460" y="186" width="250" height="48" rx="8" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="585" y="205" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">QUARANTINE</text>
  <text x="585" y="221" text-anchor="middle" font-size="10.5" fill="currentColor">EXTRACTION_LOW_CONFIDENCE</text>
  <!-- D: calculation diamond -->
  <polygon points="250,266 342,300 250,334 158,300" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="250" y="296" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Totals within</text>
  <text x="250" y="311" text-anchor="middle" font-size="11" fill="currentColor">tolerance?</text>
  <line x1="342" y1="300" x2="456" y2="300" stroke="currentColor" stroke-width="1.5" marker-end="url(#eh1-arr)"/>
  <text x="400" y="292" text-anchor="middle" font-size="11" fill="currentColor">No</text>
  <text x="264" y="350" text-anchor="start" font-size="11" fill="currentColor">Yes</text>
  <line x1="250" y1="334" x2="250" y2="354" stroke="currentColor" stroke-width="1.5" marker-end="url(#eh1-arr)"/>
  <!-- R3 -->
  <rect x="460" y="276" width="250" height="48" rx="8" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="585" y="295" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">HOLD</text>
  <text x="585" y="311" text-anchor="middle" font-size="11" fill="currentColor">CALCULATION_MISMATCH</text>
  <!-- E: confidence band diamond -->
  <polygon points="250,356 350,392 250,428 150,392" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="250" y="389" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Confidence</text>
  <text x="250" y="404" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">band</text>
  <!-- E auto-route branch -->
  <path d="M150,392 H110 V468" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#eh1-arr)"/>
  <text x="128" y="384" text-anchor="middle" font-size="11" fill="currentColor">&#8805; 0.92</text>
  <rect x="20" y="470" width="200" height="52" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="120" y="501" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">Auto-route to ledger</text>
  <!-- E human-review branch -->
  <path d="M250,428 V450 H360 V468" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#eh1-arr)"/>
  <text x="300" y="444" text-anchor="middle" font-size="11" fill="currentColor">0.75&#8211;0.92</text>
  <rect x="260" y="470" width="200" height="52" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="360" y="501" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">Human review queue</text>
  <!-- error convergence rail to router -->
  <line x1="710" y1="120" x2="730" y2="120" stroke="currentColor" stroke-width="1.5"/>
  <line x1="710" y1="210" x2="730" y2="210" stroke="currentColor" stroke-width="1.5"/>
  <line x1="710" y1="300" x2="730" y2="300" stroke="currentColor" stroke-width="1.5"/>
  <line x1="730" y1="120" x2="730" y2="409" stroke="currentColor" stroke-width="1.5"/>
  <line x1="730" y1="409" x2="714" y2="409" stroke="currentColor" stroke-width="1.5" marker-end="url(#eh1-arr)"/>
  <!-- router -->
  <rect x="460" y="382" width="250" height="54" rx="8" fill="currentColor" opacity="0.14" stroke="currentColor" stroke-width="1.5"/>
  <text x="585" y="404" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Exception router</text>
  <text x="585" y="421" text-anchor="middle" font-size="10.5" fill="currentColor">routes &amp; retries (below)</text>
</svg>

The four error branches map to four error-code families, summarized here:

| Stage | Trigger | Error code family | Disposition |
| --- | --- | --- | --- |
| Schema gatekeeping | Missing/typed-wrong field | `SCHEMA_*` | Reject, log payload hash |
| Extraction fallback | Confidence `< 0.75` | `EXTRACTION_*`, `OCR_*` | Quarantine to DLQ |
| Calculation validation | Total outside tolerance | `CALCULATION_*` | Hold approval routing |
| Transport / dispatch | API timeout, rate limit | `TRANSPORT_*` | Retry with backoff |

<svg viewBox="0 0 760 460" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="eh2-title eh2-desc" style="width:100%;max-width:760px;display:block;margin:0 auto;font-family:inherit;">
  <title id="eh2-title">Exception router: error-code prefix routing and bounded-retry dispatch</title>
  <desc id="eh2-desc">An exception payload is routed by its error_code prefix: CALCULATION_* goes to the lead estimator on Slack, SCHEMA_*, OCR_* and EXTRACTION_* go to document control by email, and TRANSPORT_* or any other prefix goes to platform engineering by webhook. The selected channel is dispatched; if delivery succeeds the channel is notified, and if it fails the dispatch retries after exponential backoff with jitter while attempts remain. When retries are exhausted the circuit breaker trips and the full payload is parked in a replayable dead-letter queue.</desc>
  <defs>
    <marker id="eh2-arr" markerWidth="9" markerHeight="9" refX="6.5" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="currentColor"/>
    </marker>
  </defs>
  <!-- main flow row -->
  <rect x="20" y="30" width="170" height="50" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="105" y="51" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Exception</text>
  <text x="105" y="67" text-anchor="middle" font-size="11" fill="currentColor">payload</text>
  <line x1="190" y1="55" x2="208" y2="55" stroke="currentColor" stroke-width="1.5" marker-end="url(#eh2-arr)"/>
  <rect x="210" y="30" width="170" height="50" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="295" y="51" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Route by</text>
  <text x="295" y="67" text-anchor="middle" font-size="11" fill="currentColor">error_code prefix</text>
  <line x1="380" y1="55" x2="408" y2="55" stroke="currentColor" stroke-width="1.5" marker-end="url(#eh2-arr)"/>
  <rect x="410" y="30" width="150" height="50" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="485" y="60" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Channel selected</text>
  <line x1="560" y1="55" x2="578" y2="55" stroke="currentColor" stroke-width="1.5" marker-end="url(#eh2-arr)"/>
  <rect x="580" y="30" width="160" height="50" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="660" y="60" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Dispatch attempt</text>
  <!-- legend: prefix to channel map -->
  <line x1="295" y1="80" x2="220" y2="106" stroke="currentColor" stroke-width="1.5" stroke-dasharray="4 3" marker-end="url(#eh2-arr)"/>
  <rect x="20" y="110" width="360" height="150" rx="8" fill="currentColor" opacity="0.05" stroke="currentColor" stroke-width="1.5"/>
  <text x="36" y="134" text-anchor="start" font-size="11.5" font-weight="600" fill="currentColor">error_code prefix &#8594; alert channel</text>
  <text x="36" y="164" text-anchor="start" font-size="11" fill="currentColor">CALCULATION_*  &#8594;  estimator &#183; Slack</text>
  <text x="36" y="196" text-anchor="start" font-size="11" fill="currentColor">SCHEMA_* &#183; OCR_* &#183; EXTRACTION_*  &#8594;  doc control &#183; email</text>
  <text x="36" y="228" text-anchor="start" font-size="11" fill="currentColor">TRANSPORT_* &#183; other  &#8594;  platform eng &#183; webhook</text>
  <!-- delivered? diamond -->
  <line x1="660" y1="80" x2="660" y2="122" stroke="currentColor" stroke-width="1.5" marker-end="url(#eh2-arr)"/>
  <polygon points="660,124 740,160 660,196 580,160" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="660" y="164" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Delivered?</text>
  <!-- yes -> notified -->
  <line x1="660" y1="196" x2="660" y2="226" stroke="currentColor" stroke-width="1.5" marker-end="url(#eh2-arr)"/>
  <text x="676" y="216" text-anchor="start" font-size="11" fill="currentColor">yes</text>
  <rect x="575" y="228" width="170" height="46" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="660" y="256" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">Channel notified</text>
  <!-- no -> backoff -->
  <line x1="580" y1="160" x2="562" y2="160" stroke="currentColor" stroke-width="1.5" marker-end="url(#eh2-arr)"/>
  <text x="571" y="151" text-anchor="middle" font-size="11" fill="currentColor">no</text>
  <rect x="410" y="137" width="150" height="46" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="485" y="159" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">Backoff + jitter</text>
  <text x="485" y="174" text-anchor="middle" font-size="10.5" fill="currentColor">2&#8319; &#183; base + rand</text>
  <!-- backoff -> retries diamond -->
  <line x1="485" y1="183" x2="485" y2="212" stroke="currentColor" stroke-width="1.5" marker-end="url(#eh2-arr)"/>
  <polygon points="485,214 565,250 485,286 405,250" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="485" y="247" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Retries</text>
  <text x="485" y="262" text-anchor="middle" font-size="11" fill="currentColor">left?</text>
  <!-- yes -> loop back to dispatch -->
  <path d="M405,250 H385 V20 H660 V28" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#eh2-arr)"/>
  <text x="512" y="14" text-anchor="middle" font-size="11" fill="currentColor">yes &#8212; attempt n+1</text>
  <!-- no -> circuit breaker -> dlq -->
  <line x1="485" y1="286" x2="485" y2="316" stroke="currentColor" stroke-width="1.5" marker-end="url(#eh2-arr)"/>
  <text x="501" y="306" text-anchor="start" font-size="11" fill="currentColor">no</text>
  <rect x="410" y="318" width="150" height="44" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="485" y="345" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">Circuit breaker trips</text>
  <line x1="485" y1="362" x2="485" y2="390" stroke="currentColor" stroke-width="1.5" marker-end="url(#eh2-arr)"/>
  <rect x="410" y="392" width="150" height="50" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="485" y="413" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">Dead-letter queue</text>
  <text x="485" y="429" text-anchor="middle" font-size="10.5" fill="currentColor">replayable</text>
</svg>

## Step-by-step implementation

### Step 1 — Gatekeep at ingestion with a strict schema

The first checkpoint rejects structurally unsound documents before they reach the calculation engine. Change orders arrive as scanned PDFs with overlapping wet signatures, stamped revision blocks, and non-standard headers; rather than letting a malformed payload propagate, the ingestion layer enforces a Pydantic contract. Mandatory fields such as `change_order_number`, `original_contract_value`, `revised_total`, `approval_status`, and `line_items` get explicit type coercion and nullability rules. When validation fails, the system captures the exact violation path, logs the raw payload hash for auditability, and halts. The middleware returns *structured error codes* — `SCHEMA_MISSING_REQUIRED_FIELD`, `SCHEMA_TYPE_MISMATCH` — instead of generic exceptions, so downstream routing can distinguish a recoverable formatting issue from fatal corruption. Following [Python's exception handling guidelines](https://docs.python.org/3/library/exceptions.html) keeps the custom error hierarchy interoperable with standard logging and enterprise SIEM integrations.

```python
import hashlib
import logging
from decimal import Decimal, InvalidOperation
from typing import Any, Literal
from pydantic import BaseModel, Field, ValidationError, field_validator

logger = logging.getLogger("error_handling")

# Discipline codes are site-canonical and constrained, never free strings.
Discipline = Literal["ARCH", "STR", "MEP", "CIV", "ELEC", "PLMB"]

class LineItem(BaseModel):
    description: str = Field(..., min_length=1)
    discipline: Discipline
    quantity: Decimal = Field(..., ge=0)
    unit_price: Decimal = Field(..., ge=0)
    total: Decimal = Field(..., ge=0)

class ChangeOrderSchema(BaseModel):
    change_order_number: str = Field(..., min_length=3, max_length=20)
    # WBS element pattern: PROJ-NNN-DIV-NN (project, sequence, MasterFormat division)
    wbs_code: str = Field(..., pattern=r"^[A-Z]{2,5}-\d{3}-\d{2}-\d{2}$")
    original_contract_value: Decimal = Field(..., ge=0)
    revised_total: Decimal = Field(..., ge=0)
    approval_status: Literal["PENDING", "UNDER_REVIEW", "APPROVED", "REJECTED", "EXECUTED"]
    line_items: list[LineItem]

    @field_validator("revised_total")
    @classmethod
    def validate_calculation(cls, v: Decimal, info: Any) -> Decimal:
        # Cross-field check: revised total must equal the line-item sum
        # within a contractual tolerance (see Step 3).
        if "line_items" in info.data:
            calculated_total = sum(item.total for item in info.data["line_items"])
            tolerance = Decimal("0.05")
            if abs(v - calculated_total) > tolerance:
                raise ValueError(
                    f"Revised total {v} deviates from calculated sum {calculated_total} "
                    f"beyond ±{tolerance} tolerance."
                )
        return v

def validate_ingestion_payload(raw_payload: dict[str, Any]) -> dict[str, Any]:
    """Validate a raw change-order payload against strict schema boundaries.

    Returns a structured status dict for downstream routing rather than
    raising, so the exception router can branch on the error code.
    """
    # Hash is computed BEFORE the try block so it is available on every path.
    payload_hash = hashlib.sha256(str(raw_payload).encode("utf-8")).hexdigest()[:12]
    try:
        validated_co = ChangeOrderSchema(**raw_payload)
        return {
            "status": "VALIDATED",
            "co_number": validated_co.change_order_number,
            "payload_hash": payload_hash,
            "next_stage": "PERSISTENCE",
        }
    except ValidationError as exc:
        error_loc = exc.errors()[0]["loc"]
        error_msg = exc.errors()[0]["msg"]
        logger.error("Schema violation at %s: %s | hash=%s", error_loc, error_msg, payload_hash)
        return {
            "status": "REJECTED",
            "error_code": "SCHEMA_VALIDATION_FAILURE",
            "violation_path": error_loc,
            "payload_hash": payload_hash,
            "details": error_msg,
        }
    except InvalidOperation:
        logger.error("Non-numeric financial data during Decimal coercion | hash=%s", payload_hash)
        return {
            "status": "REJECTED",
            "error_code": "SCHEMA_TYPE_MISMATCH",
            "payload_hash": payload_hash,
            "details": "Invalid numeric format in financial fields.",
        }
```

Note that `payload_hash` is computed before the `try` block so it is available on both the success and the error return paths — an exception you cannot trace back to a specific document is useless during an audit.

### Step 2 — Recover from extraction failures without inventing data

Once a document is structurally sound, the parsing layer has to survive *field-level* failures without collapsing the workflow. Construction documents rarely conform to rigid templates: subcontractors submit Excel files with merged cells, hidden rows, and macro-driven formulas that break standard tabular readers. The extraction engine therefore uses a tiered fallback. Primary extraction relies on coordinate-based bounding boxes trained on historical change-order layouts. If the confidence score drops below `0.75` for a critical financial field, the system triggers an [OCR preprocessing](https://www.construction-automation.org/automated-document-ingestion-parsing/ocr-preprocessing-for-construction-docs/) pass with layout-aware segmentation. When OCR still cannot resolve a field, the parser **must not default to zero or null** — the cardinal sin of construction automation. Instead it flags the specific cell, preserves the raw image crop, and routes the payload to the human-review queue.

This is where the protocol couples to the rest of the pipeline. Integration with [PDF/Excel sync pipelines](https://www.construction-automation.org/automated-document-ingestion-parsing/pdfexcel-sync-pipelines/) ensures a fallback state does not desynchronize version control across the two document formats, and the confidence metadata produced by [field extraction techniques](https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/) rides directly on the exception payload so a document-control specialist can triage in seconds.

```python
from dataclasses import dataclass, field

@dataclass
class FieldExtraction:
    name: str
    value: Decimal | str | None
    confidence: float
    raw_crop_ref: str | None = None  # storage pointer to the image region

# Site-canonical routing bands — used identically across every subsystem.
AUTO_ROUTE = 0.92
HUMAN_REVIEW = 0.75

def classify_extraction(fields: list[FieldExtraction]) -> dict[str, Any]:
    """Decide a routing state from the weakest field's confidence."""
    weakest = min(fields, key=lambda f: f.confidence)
    if weakest.confidence >= AUTO_ROUTE:
        return {"state": "AUTO_ROUTE", "next_stage": "CALCULATION_CHECK"}
    if weakest.confidence >= HUMAN_REVIEW:
        return {
            "state": "HUMAN_REVIEW",
            "error_code": "EXTRACTION_LOW_CONFIDENCE",
            "field": weakest.name,
            "confidence": weakest.confidence,
        }
    # Below 0.75: never guess. Preserve the crop and quarantine.
    return {
        "state": "QUARANTINE",
        "error_code": "OCR_UNRESOLVED_FIELD",
        "field": weakest.name,
        "raw_crop_ref": weakest.raw_crop_ref,
    }
```

### Step 3 — Validate arithmetic against contractual tolerances

With fields extracted, the system verifies arithmetic integrity against contractual baselines. Change orders often contain nested formulas, tax multipliers, or retention percentages that deviate from simple addition, so a deterministic routine cross-references the extracted line items against `revised_total` and applies a configurable tolerance (`±0.05` of the document currency, or a percentage for large contracts). A discrepancy beyond tolerance raises a `CALCULATION_MISMATCH`, which halts approval routing until an estimator reconciles the variance. This is the step that stops silent data corruption from reaching cost-forecasting dashboards — a transposed decimal that survives to the ledger is far more expensive than one caught at ingestion. The cross-field validator embedded in Step 1's schema is the first line of this check; a standalone routine handles tax and retention math that Pydantic field validators are not the right place for.

### Step 4 — Route exceptions deterministically with bounded retries

Exception routing must be deterministic and role-aware. Financial discrepancies route to lead estimators; schema and OCR failures route to document-control specialists; everything else goes to platform engineering. The alerting layer batches through the async queue to prevent notification storms during high-volume submission windows. For transient infrastructure faults — API timeouts, storage rate limits, webhook delivery failures — the system applies exponential backoff with jitter, and persistent failures trip a circuit breaker to keep the queue from saturating. The broader policy for who-gets-paged and when lives in [fallback alert routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/); the network-level retry mechanics for upstream pulls are detailed in [implementing retry logic for failed API document pulls](https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/implementing-retry-logic-for-failed-api-document-pulls/). Leveraging [Pydantic's validation engine](https://docs.pydantic.dev/latest/) alongside structured alerting keeps exception payloads strongly typed and machine-readable across microservice boundaries.

```python
import time
import random
from enum import Enum
from typing import Any, Callable

class AlertChannel(Enum):
    ESTIMATOR = "estimator_team_slack"
    DOC_CONTROL = "doc_control_email"
    DEV_OPS = "platform_engineering_webhook"

@dataclass
class ExceptionRoutingPayload:
    error_code: str
    severity: Literal["INFO", "WARNING", "CRITICAL"]
    document_id: str
    wbs_code: str
    context_metadata: dict[str, Any] = field(default_factory=dict)

def exponential_backoff_with_jitter(max_retries: int = 3, base_delay: float = 1.0) -> Callable:
    """Decorator: exponential backoff + uniform jitter for alert dispatch."""
    def decorator(func: Callable) -> Callable:
        def wrapper(*args: Any, **kwargs: Any) -> Any:
            for attempt in range(max_retries):
                try:
                    return func(*args, **kwargs)
                except Exception as exc:  # transport-level fault, retryable
                    delay = (base_delay * (2 ** attempt)) + random.uniform(0, 0.5)
                    logger.warning(
                        "Alert dispatch %d/%d failed: %s. Retrying in %.2fs",
                        attempt + 1, max_retries, exc, delay,
                    )
                    time.sleep(delay)
            # Retries exhausted: caller trips the circuit breaker + DLQ.
            raise RuntimeError("Max retries exceeded for alert routing pipeline")
        return wrapper
    return decorator

def determine_routing_channel(error_code: str) -> AlertChannel:
    """Map a structured error code to a role-aware notification channel."""
    if error_code.startswith("CALCULATION"):
        return AlertChannel.ESTIMATOR
    if error_code.startswith(("SCHEMA", "OCR", "EXTRACTION")):
        return AlertChannel.DOC_CONTROL
    return AlertChannel.DEV_OPS

@exponential_backoff_with_jitter(max_retries=3, base_delay=1.5)
def dispatch_exception_alert(payload: ExceptionRoutingPayload) -> bool:
    """Route an exception payload to its channel with retry resilience.

    In production, replace the simulated call with a webhook/email SDK.
    """
    target = determine_routing_channel(payload.error_code)
    logger.info("Routing %s [%s] to %s", payload.error_code, payload.document_id, target.value)
    if payload.severity == "CRITICAL":
        raise ConnectionError("Temporary notification gateway timeout")
    return True
```

## Error-code reference

Routing logic keys entirely off the error-code prefix, so the vocabulary is part of the contract. Keep it stable; downstream channel mappings and SIEM rules depend on these exact prefixes.

| Error code | Stage | Severity | Routes to | Recoverable |
| --- | --- | --- | --- | --- |
| `SCHEMA_MISSING_REQUIRED_FIELD` | Gatekeeping | WARNING | Document control | Yes — resubmit |
| `SCHEMA_TYPE_MISMATCH` | Gatekeeping | WARNING | Document control | Yes — reformat |
| `EXTRACTION_LOW_CONFIDENCE` | Fallback | INFO | Document control | Yes — human review |
| `OCR_UNRESOLVED_FIELD` | Fallback | WARNING | Document control | Yes — re-capture |
| `CALCULATION_MISMATCH` | Validation | CRITICAL | Estimator | Yes — reconcile |
| `TRANSPORT_GATEWAY_TIMEOUT` | Dispatch | CRITICAL | Platform engineering | Yes — auto-retry |

Confidence-band configuration keys, used identically across every subsystem:

| Key | Value | Meaning |
| --- | --- | --- |
| `routing.auto_route_threshold` | `0.92` | At or above: commit to ledger |
| `routing.human_review_threshold` | `0.75` | In `[0.75, 0.92)`: hold for review |
| `routing.quarantine_below` | `0.75` | Below: dead-letter queue |
| `calculation.tolerance` | `0.05` | Absolute currency tolerance |
| `retry.max_attempts` | `3` | Dispatch retries before circuit break |

## Verification and testing

Confirm each branch behaves deterministically with focused assertions. The point is to prove that bad input produces a *structured* outcome, never an uncaught exception or a silent zero.

```python
def test_schema_rejection_returns_structured_code():
    bad = {"change_order_number": "X"}  # too short, missing fields
    result = validate_ingestion_payload(bad)
    assert result["status"] == "REJECTED"
    assert result["error_code"].startswith("SCHEMA")
    assert "payload_hash" in result  # always traceable

def test_calculation_tolerance_boundary():
    items = [LineItem(description="Rebar", discipline="STR",
                      quantity=Decimal("10"), unit_price=Decimal("100"),
                      total=Decimal("1000"))]
    # 0.04 drift is within tolerance; 0.06 is not.
    ChangeOrderSchema(change_order_number="CO-2024-089", wbs_code="PROJ-014-03-20",
                      original_contract_value=Decimal("0"), revised_total=Decimal("1000.04"),
                      approval_status="PENDING", line_items=items)
    try:
        ChangeOrderSchema(change_order_number="CO-2024-090", wbs_code="PROJ-014-03-20",
                          original_contract_value=Decimal("0"), revised_total=Decimal("1000.06"),
                          approval_status="PENDING", line_items=items)
        assert False, "expected ValueError"
    except ValidationError:
        pass

def test_low_confidence_quarantines_without_guessing():
    fields = [FieldExtraction("revised_total", None, 0.40, raw_crop_ref="s3://crops/co90.png")]
    out = classify_extraction(fields)
    assert out["state"] == "QUARANTINE"
    assert out["error_code"] == "OCR_UNRESOLVED_FIELD"
    assert out["raw_crop_ref"]  # crop preserved for re-capture

def test_routing_channel_by_prefix():
    assert determine_routing_channel("CALCULATION_MISMATCH") == AlertChannel.ESTIMATOR
    assert determine_routing_channel("OCR_UNRESOLVED_FIELD") == AlertChannel.DOC_CONTROL
    assert determine_routing_channel("TRANSPORT_GATEWAY_TIMEOUT") == AlertChannel.DEV_OPS
```

Run the suite with `python -m pytest tests/test_error_handling.py -v`. A green run proves the four error branches each emit a typed payload with a traceable hash and never fabricate a financial value.

## Troubleshooting

**OCR confidence collapses on stamped drawings.** A revision stamp or wet signature overlapping a total cell drags the bounding-box confidence below `0.75`, sending good documents to quarantine en masse. Root cause: the segmentation step treats stamp ink as field content. Fix: add a stamp/signature mask in OCR preprocessing before extraction so the overlay is removed rather than read, then re-score.

**Pydantic regex mismatch on European decimal formats.** A subcontractor submits `1.250,00` and `Decimal` coercion raises `InvalidOperation`, returning `SCHEMA_TYPE_MISMATCH` for what is actually valid data. Root cause: the schema assumes US `,`/`.` conventions. Fix: normalize numeric strings in the extraction layer (strip thousands separators, standardize the decimal point) before they reach the schema, and keep the raw string in the audit trail.

**Calculation mismatch on every retention-bearing change order.** Totals fail the tolerance check because retention or tax lines are excluded from the line-item sum. Root cause: the cross-field validator sums only base line items. Fix: model retention and tax as explicit line items or extend the validator to apply the contractual multiplier before comparing to `revised_total`.

**Alert storm during the monthly pay cycle.** A burst of change orders trips dozens of `CALCULATION_MISMATCH` alerts and pages the estimator continuously. Root cause: dispatch is per-document with no batching. Fix: route alerts through the async queue with windowed aggregation, and rate-limit per channel so a group of related failures collapses into one digest.

**Documents vanish after repeated transport failures.** A webhook outage exhausts retries and the payload is lost. Root cause: the circuit-breaker path drops messages instead of parking them. Fix: on exhausted retries, push the full exception payload (original file, extraction output, context) to the dead-letter queue so it is replayable once the gateway recovers — a transport fault should cause a delay, not permanent data loss.

## Frequently Asked Questions

<details class="faq-item">
<summary>Why return structured error codes instead of raising exceptions?</summary>

Routing keys off the error-code prefix. A `CALCULATION_*` code goes to the estimator, a `SCHEMA_*` or `OCR_*` code goes to document control, and everything else goes to platform engineering. Generic exceptions force the router to parse stack traces; typed codes let it branch deterministically and stay machine-readable across microservice boundaries.

</details>

<details class="faq-item">
<summary>What happens when OCR cannot resolve a financial field?</summary>

The parser never defaults to zero or null. It flags the specific cell, preserves the raw image crop, and quarantines the payload to the dead-letter queue with an `OCR_UNRESOLVED_FIELD` code. A document-control specialist re-captures the value from the preserved crop, and the message is replayed — a fabricated zero in a cost ledger is far more damaging than a held document.

</details>

<details class="faq-item">
<summary>How is the calculation tolerance chosen?</summary>

The default is an absolute `±0.05` of the document currency, configurable per contract via `calculation.tolerance`. Large contracts often switch to a percentage band. Retention and tax must be modeled as explicit line items or folded into the validator, or every retention-bearing change order will fail the check.

</details>

<details class="faq-item">
<summary>Why compute the payload hash before the try block?</summary>

Every exception must be traceable to the exact document that produced it. Computing the SHA-256 hash before parsing means it is available on both the success and error return paths, so an audit can always tie a logged failure back to its source bytes — even when the parse itself blew up.

</details>

<details class="faq-item">
<summary>How does retry behavior avoid making outages worse?</summary>

Dispatch uses exponential backoff with uniform jitter to prevent a thundering herd against a recovering backend, caps attempts via `retry.max_attempts`, and trips a circuit breaker once retries are exhausted. The exhausted payload lands in the dead-letter queue for replay rather than being dropped. Upstream pull retries follow the same discipline, detailed in the retry-logic page.

</details>

## Related

- [Implementing retry logic for failed API document pulls](https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/implementing-retry-logic-for-failed-api-document-pulls/)
- [Schema Validation Rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/)
- [Field Extraction Techniques](https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/)
- [OCR Preprocessing for Construction Docs](https://www.construction-automation.org/automated-document-ingestion-parsing/ocr-preprocessing-for-construction-docs/)
- [Fallback Alert Routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/)

← Back to [Automated Document Ingestion & Parsing](https://www.construction-automation.org/automated-document-ingestion-parsing/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Implement error handling protocols for construction document ingestion",
  "description": "Gatekeep with a strict schema, recover from extraction failures without inventing data, validate calculations against tolerances, and route exceptions with bounded retries.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Gatekeep at ingestion",
      "text": "Enforce a strict Pydantic schema before parsing. Reject malformed payloads with structured SCHEMA_* codes and log the payload hash for auditability.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/#step-1-gatekeep-at-ingestion-with-a-strict-schema"
    },
    {
      "@type": "HowToStep",
      "name": "Recover from extraction failures",
      "text": "Use tiered fallbacks. Below 0.75 confidence, preserve the raw crop and quarantine rather than defaulting to zero or null.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/#step-2-recover-from-extraction-failures-without-inventing-data"
    },
    {
      "@type": "HowToStep",
      "name": "Validate calculations",
      "text": "Cross-reference line items against the revised total within a configurable contractual tolerance and raise CALCULATION_MISMATCH on deviation.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/#step-3-validate-arithmetic-against-contractual-tolerances"
    },
    {
      "@type": "HowToStep",
      "name": "Route exceptions with retries",
      "text": "Route by error-code prefix to role-aware channels, retry transport faults with exponential backoff and jitter, and trip a circuit breaker into a dead-letter queue.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/#step-4-route-exceptions-deterministically-with-bounded-retries"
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
      "name": "Why return structured error codes instead of raising exceptions?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Routing keys off the error-code prefix: CALCULATION_* goes to the estimator, SCHEMA_* and OCR_* go to document control, everything else to platform engineering. Typed codes let the router branch deterministically and stay machine-readable across microservice boundaries."
      }
    },
    {
      "@type": "Question",
      "name": "What happens when OCR cannot resolve a financial field?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The parser never defaults to zero or null. It flags the cell, preserves the raw image crop, and quarantines the payload with an OCR_UNRESOLVED_FIELD code for human re-capture and replay. A fabricated zero in a cost ledger is far more damaging than a held document."
      }
    },
    {
      "@type": "Question",
      "name": "How is the calculation tolerance chosen?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The default is an absolute plus or minus 0.05 of the document currency, configurable per contract. Large contracts often use a percentage band. Retention and tax must be modeled as explicit line items or folded into the validator, or retention-bearing change orders will fail the check."
      }
    },
    {
      "@type": "Question",
      "name": "Why compute the payload hash before the try block?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Every exception must be traceable to the document that produced it. Computing the SHA-256 hash before parsing makes it available on both success and error paths, so an audit can tie a logged failure back to its source bytes even when the parse itself failed."
      }
    },
    {
      "@type": "Question",
      "name": "How does retry behavior avoid making outages worse?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Dispatch uses exponential backoff with jitter to avoid a thundering herd, caps attempts, and trips a circuit breaker once retries are exhausted. The exhausted payload lands in the dead-letter queue for replay rather than being dropped."
      }
    }
  ]
}
</script>
