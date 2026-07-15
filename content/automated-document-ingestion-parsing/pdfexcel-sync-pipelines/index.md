---
title: "PDF/Excel Sync Pipelines"
description: "Reconcile PDF change orders against Excel budget trackers in Python: deterministic schema mapping, fuzzy cost-code matching, idempotent ledger writes, and confidence-based routing for construction cost tracking."
slug: pdfexcel-sync-pipelines
type: guide
breadcrumb: "PDF/Excel Sync Pipelines"
datePublished: 2025-09-12
dateModified: 2026-06-27
---

# PDF/Excel Sync Pipelines

Construction cost tracking lives in two formats that refuse to agree. The contractual truth — a change order, a directive, an executed amendment — arrives as a PDF, often scanned, signed, and stamped. The financial model — the running budget, committed costs, and contingency draw-down — lives in an Excel workbook that an estimator edits daily. The specific sub-problem this page solves is **keeping those two artifacts in sync without a human re-keying numbers between them**: extracting line-item adjustments from a PDF change order, matching each one to the correct row in the budget workbook, and committing a reconciled delta to the cost ledger exactly once. When that reconciliation is manual it drifts — a transposed decimal, a change order applied to the wrong cost code, a duplicate entry from a re-sent email — and the drift surfaces months later as a budget variance nobody can explain. This page is the reconciliation subsystem of the [Automated Document Ingestion & Parsing](https://www.construction-automation.org/automated-document-ingestion-parsing/) pipeline; it assumes the upstream gateway has already classified each document and that field values arrive with a confidence score attached.

## Prerequisites

This subsystem sits downstream of extraction and upstream of the ledger, so it depends on the rest of the stack rather than reinventing it:

- **Python 3.11+** with `pydantic` v2 for typed validation, `openpyxl` for native `.xlsx` reading, `pypdf` for native PDF text streams, and the standard `decimal` module — financial values are never `float`.
- **A canonical change-order contract.** The reconciliation engine imports the schema rather than defining its own; the authoritative model and its validation rules live in [schema validation rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/).
- **Confidence-scored fields.** Every extracted value carries a score so the pipeline can route it. The three site-canonical bands apply identically here: `0.92` and above auto-routes to the ledger, `0.75`–`0.92` holds for human review, and below `0.75` is quarantined. Those scores are produced by [field extraction techniques](https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/), and scanned PDFs are first run through [OCR preprocessing](https://www.construction-automation.org/automated-document-ingestion-parsing/ocr-preprocessing-for-construction-docs/) before they reach this stage.
- **A task queue** — Celery with a Redis or RabbitMQ broker — so high-volume reconciliation runs out of band. During bid periods and monthly pay cycles a job site can submit hundreds of change orders in a burst; the queue mechanics are detailed in [async batching workflows](https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/).
- **A cost-code taxonomy.** Every adjustment must land on a real budget line. Documents are bound to a [work breakdown structure](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/) code at the gateway, and the budget workbook's codes are normalized per [budget code standardization](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/) so a PDF reference and an Excel row can actually be matched.

## Architecture: inputs, stages, and error branches

Reconciliation is not a single function call — it is an ordered pipeline where each stage can fail independently, and the job is to make every failure produce a structured, replayable outcome rather than a silent default. The diagram below traces a change-order payload from a raw PDF and a baseline workbook to either a committed ledger delta or a parked exception.

<svg viewBox="0 0 820 672" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="recon-title recon-desc" style="width:100%;max-width:820px;display:block;margin:0 auto;font-family:inherit;">
  <title id="recon-title">PDF/Excel change-order reconciliation pipeline</title>
  <desc id="recon-desc">A PDF change order is checked for a native text layer; if absent it is routed through OCR preprocessing, otherwise straight to line-item extraction. In parallel an Excel budget workbook is mapped to a cost-code to baseline lookup. Extracted records pass a schema-validity gate — failures are rejected with a SCHEMA_ error code. Valid records are matched against the budget baseline: an exact or fuzzy match at or above 0.92 computes a delta, while no match is quarantined as an orphan adjustment. The delta is then checked against an idempotency key — if already seen the commit is skipped, otherwise the reconciled delta is committed to the ledger.</desc>
  <defs>
    <marker id="px-arr" markerWidth="9" markerHeight="9" refX="6.5" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="currentColor"/>
    </marker>
  </defs>
  <!-- inputs -->
  <rect x="150" y="16" width="200" height="40" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="250" y="41" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">PDF change order</text>
  <rect x="600" y="16" width="200" height="40" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="700" y="41" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Excel budget workbook</text>
  <!-- native text decision -->
  <line x1="250" y1="56" x2="250" y2="74" stroke="currentColor" stroke-width="1.5" marker-end="url(#px-arr)"/>
  <polygon points="250,74 320,104 250,134 180,104" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="250" y="101" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">Native text</text>
  <text x="250" y="114" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">layer?</text>
  <!-- OCR branch -->
  <line x1="320" y1="104" x2="358" y2="104" stroke="currentColor" stroke-width="1.5" marker-end="url(#px-arr)"/>
  <text x="338" y="97" text-anchor="middle" font-size="9" fill="currentColor">no</text>
  <rect x="360" y="82" width="150" height="44" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="435" y="108" text-anchor="middle" font-size="11.5" fill="currentColor">OCR preprocessing</text>
  <line x1="435" y1="126" x2="435" y2="158" stroke="currentColor" stroke-width="1.5" marker-end="url(#px-arr)"/>
  <!-- yes branch to extract -->
  <line x1="250" y1="134" x2="250" y2="158" stroke="currentColor" stroke-width="1.5" marker-end="url(#px-arr)"/>
  <text x="262" y="150" text-anchor="start" font-size="9" fill="currentColor">yes</text>
  <!-- extract line items -->
  <rect x="150" y="160" width="360" height="44" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="330" y="187" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Extract line items</text>
  <!-- budget map -->
  <line x1="700" y1="56" x2="700" y2="158" stroke="currentColor" stroke-width="1.5" marker-end="url(#px-arr)"/>
  <rect x="600" y="160" width="200" height="44" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="700" y="180" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor">Map cost code</text>
  <text x="700" y="195" text-anchor="middle" font-size="10.5" fill="currentColor">cost_code &#8594; baseline</text>
  <!-- schema gate -->
  <line x1="250" y1="204" x2="250" y2="230" stroke="currentColor" stroke-width="1.5" marker-end="url(#px-arr)"/>
  <polygon points="250,230 322,262 250,294 178,262" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="250" y="259" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">Schema</text>
  <text x="250" y="273" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">valid?</text>
  <!-- reject branch -->
  <line x1="322" y1="262" x2="598" y2="262" stroke="currentColor" stroke-width="1.5" marker-end="url(#px-arr)"/>
  <text x="448" y="255" text-anchor="middle" font-size="9" fill="currentColor">invalid</text>
  <rect x="600" y="238" width="200" height="48" rx="8" fill="currentColor" opacity="0.07" stroke="currentColor" stroke-width="1.5" stroke-dasharray="5 3"/>
  <text x="700" y="259" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor">REJECT</text>
  <text x="700" y="274" text-anchor="middle" font-size="10" fill="currentColor">SCHEMA_* code</text>
  <!-- cost-code match decision -->
  <line x1="250" y1="294" x2="250" y2="328" stroke="currentColor" stroke-width="1.5" marker-end="url(#px-arr)"/>
  <text x="262" y="316" text-anchor="start" font-size="9" fill="currentColor">valid</text>
  <polygon points="250,328 332,366 250,404 168,366" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="250" y="362" text-anchor="middle" font-size="10" font-weight="600" fill="currentColor">Cost code in</text>
  <text x="250" y="376" text-anchor="middle" font-size="10" font-weight="600" fill="currentColor">baseline?</text>
  <!-- budget map feed into match -->
  <polyline points="600,182 552,182 552,366 334,366" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="4 3" marker-end="url(#px-arr)"/>
  <text x="560" y="300" text-anchor="start" font-size="9" fill="currentColor">baseline</text>
  <!-- orphan quarantine branch -->
  <line x1="168" y1="366" x2="152" y2="366" stroke="currentColor" stroke-width="1.5" marker-end="url(#px-arr)"/>
  <rect x="15" y="342" width="135" height="48" rx="8" fill="currentColor" opacity="0.07" stroke="currentColor" stroke-width="1.5" stroke-dasharray="5 3"/>
  <text x="82" y="362" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">QUARANTINE</text>
  <text x="82" y="377" text-anchor="middle" font-size="9.5" fill="currentColor">ORPHAN</text>
  <text x="110" y="332" text-anchor="middle" font-size="9" fill="currentColor">no match</text>
  <!-- compute delta -->
  <line x1="250" y1="404" x2="250" y2="430" stroke="currentColor" stroke-width="1.5" marker-end="url(#px-arr)"/>
  <text x="262" y="416" text-anchor="start" font-size="9" fill="currentColor">exact /</text>
  <text x="262" y="427" text-anchor="start" font-size="9" fill="currentColor">fuzzy &#8805; 0.92</text>
  <rect x="160" y="432" width="180" height="44" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="250" y="459" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Compute delta</text>
  <!-- idempotency decision -->
  <line x1="250" y1="476" x2="250" y2="520" stroke="currentColor" stroke-width="1.5" marker-end="url(#px-arr)"/>
  <polygon points="250,520 332,556 250,592 168,556" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="250" y="552" text-anchor="middle" font-size="10" font-weight="600" fill="currentColor">Idempotency</text>
  <text x="250" y="566" text-anchor="middle" font-size="10" font-weight="600" fill="currentColor">key seen?</text>
  <!-- skip branch -->
  <line x1="332" y1="556" x2="598" y2="556" stroke="currentColor" stroke-width="1.5" marker-end="url(#px-arr)"/>
  <text x="448" y="549" text-anchor="middle" font-size="9" fill="currentColor">yes</text>
  <rect x="600" y="532" width="200" height="48" rx="8" fill="currentColor" opacity="0.07" stroke="currentColor" stroke-width="1.5"/>
  <text x="700" y="553" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor">SKIP</text>
  <text x="700" y="568" text-anchor="middle" font-size="10" fill="currentColor">already committed</text>
  <!-- commit -->
  <line x1="250" y1="592" x2="250" y2="618" stroke="currentColor" stroke-width="1.5" marker-end="url(#px-arr)"/>
  <text x="262" y="610" text-anchor="start" font-size="9" fill="currentColor">no</text>
  <rect x="150" y="620" width="200" height="44" rx="8" fill="currentColor" opacity="0.16" stroke="currentColor" stroke-width="2"/>
  <text x="250" y="647" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Commit reconciled delta</text>
</svg>

The error branches map to distinct dispositions: a structurally unsound payload is rejected at the schema boundary, an adjustment that cannot be tied to a budget line is quarantined as an orphan rather than guessed at, and a delta whose idempotency key has already been seen is skipped so a re-sent document cannot double-count.

| Stage | Input | Output | Error branch |
| --- | --- | --- | --- |
| PDF extraction | Raw PDF bytes | Line items + confidence | No text layer → OCR; OCR fail → quarantine |
| Budget mapping | `.xlsx` workbook | `{cost_code: baseline}` | Missing sheet/columns → reject |
| Schema validation | Extracted record | Typed `ChangeOrderRecord` | Type/constraint fail → `SCHEMA_*` reject |
| Cost-code match | Record + baseline map | Matched cost code | No match → `ORPHAN_ADJUSTMENT` quarantine |
| Delta commit | Matched record | Ledger row | Duplicate key → skip (idempotent) |

## Step-by-step implementation

The module below is deterministic, strictly typed, and structured so each stage's failure is observable. Build it up in four steps.

### Step 1 — Define the canonical reconciled record

The record is the contract between the PDF and the ledger. Financial fields use `Decimal`, never `float`, because binary floating point silently corrupts cost aggregations — summing a few hundred `float` adjustments will leave you cents off, and on a nine-figure project that becomes a real variance. Construction-domain constants are constrained rather than free strings: the cost code follows the MasterFormat `XX XX XX` division pattern, the WBS element follows the site `PROJ-NNN-DIV-NN` convention, and the approval status is a `Literal`. An `idempotency_key` rides on every record so the same change order arriving twice (a re-sent email, a queue retry) commits exactly once.

```python
import logging
from decimal import Decimal
from typing import Literal
from pydantic import BaseModel, Field, field_validator, model_validator

logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
logger = logging.getLogger("pdf_excel_sync")

ApprovalStatus = Literal["PENDING", "UNDER_REVIEW", "APPROVED", "REJECTED", "EXECUTED"]

class ChangeOrderRecord(BaseModel):
    """Canonical schema for a reconciled change-order adjustment."""
    change_order_id: str = Field(pattern=r"^CO-\d{4}-\d{3}$")
    # MasterFormat division code, XX XX XX pattern (e.g. "03 30 00")
    cost_code: str = Field(pattern=r"^\d{2} \d{2} \d{2}$")
    # WBS element pattern: project-sequence-division-subdivision
    wbs_code: str = Field(pattern=r"^[A-Z]{2,5}-\d{3}-\d{2}-\d{2}$")
    original_contract_value: Decimal = Field(ge=0)
    proposed_adjustment: Decimal
    impact_days: int
    approval_status: ApprovalStatus
    # Confidence rides on the record so reconciliation can route it.
    confidence: float = Field(ge=0.0, le=1.0)

    @property
    def idempotency_key(self) -> str:
        # Stable across re-sends: same CO + cost code + adjustment = one commit.
        return f"{self.change_order_id}:{self.cost_code}:{self.proposed_adjustment}"

    @field_validator("proposed_adjustment")
    @classmethod
    def within_contingency(cls, v: Decimal) -> Decimal:
        # Adjustments above the contingency threshold require secondary review;
        # they are valid data but must not auto-route to the ledger.
        if abs(v) > Decimal("500000"):
            raise ValueError("Adjustment exceeds contingency threshold; secondary review required.")
        return v

    @model_validator(mode="after")
    def revised_value_non_negative(self) -> "ChangeOrderRecord":
        if self.original_contract_value + self.proposed_adjustment < 0:
            raise ValueError("Adjustment would drive the contract value below zero.")
        return self
```

### Step 2 — Extract the PDF and map the budget workbook

Each source format has its own failure mode. A scanned change order has no text layer, so the extractor must detect that and route to OCR rather than returning an empty string that later parses to zero. The Excel side is fragile in a different way: estimators insert and delete columns mid-project, so the reader resolves columns by header name, never by fixed index — relying on `row[3]` is how a budget map silently shifts onto the wrong column after someone adds a "notes" field.

```python
from pathlib import Path
import openpyxl
import pypdf

# Site-canonical routing bands — identical across every subsystem.
AUTO_ROUTE = 0.92
HUMAN_REVIEW = 0.75

def extract_pdf_text(pdf_path: Path) -> str:
    """Return the native text layer, or signal that OCR is required."""
    reader = pypdf.PdfReader(str(pdf_path))
    pages = [p.extract_text() or "" for p in reader.pages]
    text = "\n".join(pages).strip()
    if not text:
        # Never return "" downstream — that parses to zero. Route to OCR.
        raise RuntimeError("PDF has no extractable text layer; route to OCR preprocessing.")
    return text

def map_budget_by_header(xlsx_path: Path) -> dict[str, Decimal]:
    """Map cost code -> baseline value, resolving columns by HEADER not index."""
    wb = openpyxl.load_workbook(str(xlsx_path), data_only=True)
    ws = wb.active
    if ws is None:
        raise ValueError("No active worksheet in budget workbook.")

    header = {str(c.value).strip().lower(): i for i, c in enumerate(ws[1]) if c.value}
    try:
        code_col = header["cost code"]
        value_col = header["baseline value"]
    except KeyError as exc:
        raise ValueError(f"Budget workbook missing required column: {exc}") from exc

    budget: dict[str, Decimal] = {}
    for row in ws.iter_rows(min_row=2, values_only=True):
        code, value = row[code_col], row[value_col]
        if code and isinstance(value, (int, float)):
            # Cast through str so Decimal does not inherit float error.
            budget[str(code).strip()] = Decimal(str(value))
    return budget
```

### Step 3 — Match cost codes, including the renamed-row case

The hard part of reconciliation is that a PDF change order references a cost code that may not match the workbook verbatim. A row gets renamed, a division code is written `03-30-00` in the PDF and `03 30 00` in the sheet, or a subcontractor uses a legacy code. Exact matching alone produces a flood of false orphans. The matcher therefore tries an exact lookup first, then a normalized fuzzy match against [CSI MasterFormat](https://www.csiresources.org/standards/masterformat) divisions — but a fuzzy match only auto-applies when its similarity clears the `0.92` band. Anything weaker is held for human review rather than guessed, because a confidently-wrong match silently moves money to the wrong account.

```python
from difflib import SequenceMatcher

def normalize_code(code: str) -> str:
    """Collapse separators so '03-30-00' and '03 30 00' compare equal."""
    return code.replace("-", " ").replace(".", " ").split("#")[0].strip()

def match_cost_code(record_code: str, budget: dict[str, Decimal]) -> tuple[str | None, float]:
    """Return (matched_code, score). Exact = 1.0; fuzzy must clear 0.92 to apply."""
    if record_code in budget:
        return record_code, 1.0

    target = normalize_code(record_code)
    best_code, best_score = None, 0.0
    for candidate in budget:
        score = SequenceMatcher(None, target, normalize_code(candidate)).ratio()
        if score > best_score:
            best_code, best_score = candidate, score

    return (best_code, best_score) if best_score >= AUTO_ROUTE else (None, best_score)
```

### Step 4 — Reconcile idempotently and route by confidence

The final stage computes the delta and commits it — exactly once. Idempotency is not optional in a construction pipeline: change orders are re-sent, queues retry, and a network blip during a monthly close can replay an entire batch. Keying the commit on the record's `idempotency_key` means a duplicate is a no-op, not a double charge. Routing keys off the field confidence and the match score together: both must clear `0.92` to auto-commit, the `0.75`–`0.92` band goes to review, and anything weaker — or any unmatched code — is quarantined for a document-control specialist. The detailed exception-routing and dead-letter behavior is owned by [error handling protocols](https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/); this engine just emits typed outcomes for it to act on.

```python
from typing import Any

class ReconciliationEngine:
    """Deterministic, idempotent reconciliation of change orders against a budget."""

    def __init__(self, budget: dict[str, Decimal]) -> None:
        self.budget = budget
        self._committed: set[str] = set()  # idempotency ledger (DB-backed in prod)

    def reconcile(self, record: ChangeOrderRecord) -> dict[str, Any]:
        if record.idempotency_key in self._committed:
            logger.info("Skip duplicate %s", record.idempotency_key)
            return {"status": "SKIPPED_DUPLICATE", "key": record.idempotency_key}

        matched_code, match_score = match_cost_code(record.cost_code, self.budget)
        if matched_code is None:
            logger.warning("Orphan adjustment %s (best score %.2f)", record.cost_code, match_score)
            return {"status": "QUARANTINE", "error_code": "ORPHAN_ADJUSTMENT",
                    "cost_code": record.cost_code, "match_score": match_score}

        routing_score = min(record.confidence, match_score)
        baseline = self.budget[matched_code]
        delta = {
            "cost_code": matched_code,
            "baseline": baseline,
            "adjustment": record.proposed_adjustment,
            "reconciled_total": baseline + record.proposed_adjustment,
            "impact_days": record.impact_days,
        }

        if routing_score >= AUTO_ROUTE:
            self._committed.add(record.idempotency_key)
            logger.info("Committed %s -> %s", record.change_order_id, matched_code)
            return {"status": "COMMITTED", "delta": delta}
        if routing_score >= HUMAN_REVIEW:
            return {"status": "HUMAN_REVIEW", "error_code": "LOW_CONFIDENCE_MATCH", "delta": delta}
        return {"status": "QUARANTINE", "error_code": "EXTRACTION_LOW_CONFIDENCE", "delta": delta}
```

For a ground-up walkthrough of turning the raw PDF text stream from Step 2 into typed `ChangeOrderRecord` instances — coordinate mapping, line-item isolation, and rasterized-page fallback — see [parsing unstructured PDF change orders with Python and pypdf](https://www.construction-automation.org/automated-document-ingestion-parsing/pdfexcel-sync-pipelines/parsing-unstructured-pdf-change-orders-with-python-and-pypdf2/).

## Schema and configuration reference

The reconciled record's field contract:

| Field | Type | Constraint | Notes |
| --- | --- | --- | --- |
| `change_order_id` | `str` | `^CO-\d{4}-\d{3}$` | e.g. `CO-2024-042` |
| `cost_code` | `str` | `^\d{2} \d{2} \d{2}$` | MasterFormat division |
| `wbs_code` | `str` | `^[A-Z]{2,5}-\d{3}-\d{2}-\d{2}$` | WBS element |
| `original_contract_value` | `Decimal` | `>= 0` | Never `float` |
| `proposed_adjustment` | `Decimal` | `abs <= 500000` | Above → secondary review |
| `impact_days` | `int` | — | Negative = recovered float |
| `approval_status` | `Literal` | 5 enum values | `PENDING`…`EXECUTED` |
| `confidence` | `float` | `0.0`–`1.0` | Drives routing |

Routing and reconciliation configuration keys, used identically across the pipeline:

| Key | Value | Meaning |
| --- | --- | --- |
| `routing.auto_route_threshold` | `0.92` | At or above: commit to ledger |
| `routing.human_review_threshold` | `0.75` | In `[0.75, 0.92)`: hold for review |
| `routing.quarantine_below` | `0.75` | Below: dead-letter queue |
| `match.fuzzy_min_ratio` | `0.92` | Min similarity to apply a fuzzy code match |
| `reconcile.contingency_cap` | `500000` | Absolute adjustment cap before secondary review |

## Verification and testing

The point of the test suite is to prove the pipeline never fabricates a number and never double-counts. Each branch gets a focused assertion.

```python
from decimal import Decimal

def _record(**kw) -> ChangeOrderRecord:
    base = dict(change_order_id="CO-2024-042", cost_code="03 30 00",
                wbs_code="PROJ-014-03-20", original_contract_value=Decimal("150000"),
                proposed_adjustment=Decimal("12500"), impact_days=5,
                approval_status="APPROVED", confidence=0.99)
    return ChangeOrderRecord(**{**base, **kw})

def test_exact_match_commits_once():
    engine = ReconciliationEngine({"03 30 00": Decimal("150000")})
    rec = _record()
    first = engine.reconcile(rec)
    second = engine.reconcile(rec)  # re-sent document
    assert first["status"] == "COMMITTED"
    assert first["delta"]["reconciled_total"] == Decimal("162500")
    assert second["status"] == "SKIPPED_DUPLICATE"  # idempotent

def test_fuzzy_match_below_threshold_quarantines():
    engine = ReconciliationEngine({"26 05 00": Decimal("90000")})
    out = engine.reconcile(_record(cost_code="03 30 00"))
    assert out["status"] == "QUARANTINE"
    assert out["error_code"] == "ORPHAN_ADJUSTMENT"

def test_low_field_confidence_routes_to_review():
    engine = ReconciliationEngine({"03 30 00": Decimal("150000")})
    out = engine.reconcile(_record(confidence=0.80))
    assert out["status"] == "HUMAN_REVIEW"

def test_contingency_cap_rejected_at_schema():
    import pytest
    from pydantic import ValidationError
    with pytest.raises(ValidationError):
        _record(proposed_adjustment=Decimal("750000"))
```

Run with `python -m pytest tests/test_pdf_excel_sync.py -v`. A green run proves an exact match commits, a duplicate is skipped, a weak code match quarantines instead of guessing, low confidence routes to review, and an over-cap adjustment is stopped at the schema boundary.

## Troubleshooting

**Every change order quarantines as an orphan adjustment.** The PDF writes cost codes as `03-30-00` while the workbook stores `03 30 00`, so exact lookup always misses and the fuzzy score never clears `0.92`. Root cause: separator mismatch and an un-normalized budget map. Fix: normalize both sides through `normalize_code` before comparing, and standardize codes at ingestion per the budget-code-standardization rules so the two sources share one representation.

**Reconciled totals are a few cents off after a large batch.** The original code read Excel values straight into `float` and summed them, accumulating binary rounding error. Root cause: `float` for money. Fix: cast every value through `Decimal(str(value))` on read and keep `Decimal` end to end — the schema already enforces this, so the leak is almost always in a custom reader that bypasses the model.

**The same change order is committed twice during a monthly close.** A queue retry or a re-sent email replays the record and the ledger double-counts the adjustment. Root cause: commits are not idempotent. Fix: key the commit on `idempotency_key` and persist the seen-key set in the database (not in process memory, which a worker restart clears), so a replay is a guaranteed no-op.

**The budget map silently shifts onto the wrong column.** An estimator inserted a "notes" column and a reader using `row[3]` now pulls the wrong field, so every baseline is wrong but nothing errors. Root cause: positional column access. Fix: resolve columns by header name as `map_budget_by_header` does, and fail loudly with a clear message when a required header is absent.

**A scanned change order reconciles to zero.** `pypdf` returns an empty string for an image-only PDF, which a naive parser treats as a zero adjustment. Root cause: no text-layer detection. Fix: detect the empty extraction and route to OCR preprocessing instead of passing an empty string downstream — a held document is recoverable, a fabricated zero in the ledger is not.

## Frequently Asked Questions

<details class="faq-item">
<summary>Why use Decimal instead of float for cost values?</summary>

Binary floating point cannot represent most decimal currency values exactly, so summing many `float` adjustments accumulates rounding error. On a large contract that drift becomes a real, unexplainable budget variance. Every financial field uses `Decimal`, and values are cast through `Decimal(str(value))` on read so they never inherit `float` error from the source library.

</details>

<details class="faq-item">
<summary>How does the pipeline avoid double-counting a re-sent change order?</summary>

Each record exposes a stable `idempotency_key` derived from the change-order id, cost code, and adjustment. The reconciliation engine checks a persisted set of committed keys before writing, so a replay — from a queue retry or a re-sent email — is a no-op. The key set must live in the database, not process memory, or a worker restart will let a duplicate through.

</details>

<details class="faq-item">
<summary>What happens when a PDF cost code does not match any budget row?</summary>

The matcher tries an exact lookup, then a normalized fuzzy match against MasterFormat divisions. A fuzzy match only applies when its similarity clears the `0.92` band; anything weaker, or no candidate at all, is quarantined as an `ORPHAN_ADJUSTMENT` for a document-control specialist. The pipeline never applies a low-confidence match, because moving money to the wrong account silently is worse than holding the document.

</details>

<details class="faq-item">
<summary>Why resolve Excel columns by header instead of index?</summary>

Estimators insert and delete columns throughout a project. A reader using a fixed index like `row[3]` will silently read the wrong column the moment someone adds a field, corrupting every baseline without raising an error. Resolving by header name keeps the map correct and fails loudly when a required column is genuinely missing.

</details>

<details class="faq-item">
<summary>How do confidence scores decide where a record goes?</summary>

Routing uses the lower of the field-extraction confidence and the cost-code match score. Both must reach `0.92` to auto-commit to the ledger. A combined score in `[0.75, 0.92)` holds for human review, and anything below `0.75` is quarantined to the dead-letter queue. These three bands are used identically across every subsystem in the pipeline.

</details>

## Related

- [Parsing unstructured PDF change orders with Python and pypdf](https://www.construction-automation.org/automated-document-ingestion-parsing/pdfexcel-sync-pipelines/parsing-unstructured-pdf-change-orders-with-python-and-pypdf2/)
- [Schema Validation Rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/)
- [Field Extraction Techniques](https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/)
- [Async Batching Workflows](https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/)
- [Error Handling Protocols](https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/)
- [Budget Code Standardization](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/)

← Back to [Automated Document Ingestion & Parsing](https://www.construction-automation.org/automated-document-ingestion-parsing/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "Article",
  "headline": "PDF/Excel Sync Pipelines",
  "description": "Reconcile PDF change orders against Excel budget trackers in Python: deterministic schema mapping, fuzzy cost-code matching, idempotent ledger writes, and confidence-based routing for construction cost tracking.",
  "datePublished": "2025-09-12",
  "dateModified": "2026-06-27",
  "articleSection": "Automated Document Ingestion & Parsing",
  "about": "Construction change-order reconciliation between PDF and Excel sources"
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
      "name": "Document Ingestion & Parsing",
      "item": "https://www.construction-automation.org/automated-document-ingestion-parsing/"
    },
    {
      "@type": "ListItem",
      "position": 2,
      "name": "PDF/Excel Sync Pipelines",
      "item": "https://www.construction-automation.org/automated-document-ingestion-parsing/pdfexcel-sync-pipelines/"
    }
  ]
}
</script>

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Build a PDF/Excel sync pipeline for construction change orders",
  "description": "Reconcile PDF change orders against an Excel budget tracker with a canonical schema, header-resolved budget mapping, fuzzy cost-code matching, and idempotent confidence-based commits.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Define the canonical reconciled record",
      "text": "Model the change order with Pydantic v2 using Decimal financial fields, MasterFormat and WBS regex constraints, a Literal status, and a stable idempotency key.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/pdfexcel-sync-pipelines/#step-1-define-the-canonical-reconciled-record"
    },
    {
      "@type": "HowToStep",
      "name": "Extract the PDF and map the budget workbook",
      "text": "Detect missing PDF text layers and route to OCR, and resolve Excel columns by header name rather than fixed index to survive inserted columns.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/pdfexcel-sync-pipelines/#step-2-extract-the-pdf-and-map-the-budget-workbook"
    },
    {
      "@type": "HowToStep",
      "name": "Match cost codes including renamed rows",
      "text": "Try an exact lookup, then a normalized fuzzy match against MasterFormat divisions that only applies when similarity clears the 0.92 band.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/pdfexcel-sync-pipelines/#step-3-match-cost-codes-including-the-renamed-row-case"
    },
    {
      "@type": "HowToStep",
      "name": "Reconcile idempotently and route by confidence",
      "text": "Compute the delta, skip duplicates via the idempotency key, and route by the lower of field confidence and match score across the auto-route, review, and quarantine bands.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/pdfexcel-sync-pipelines/#step-4-reconcile-idempotently-and-route-by-confidence"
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
      "name": "Why use Decimal instead of float for cost values?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Binary floating point cannot represent most decimal currency values exactly, so summing many float adjustments accumulates rounding error that becomes a real budget variance on large contracts. Every financial field uses Decimal, cast through Decimal(str(value)) on read so it never inherits float error."
      }
    },
    {
      "@type": "Question",
      "name": "How does the pipeline avoid double-counting a re-sent change order?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Each record exposes a stable idempotency key from the change-order id, cost code, and adjustment. The engine checks a persisted set of committed keys before writing, so a replay from a queue retry or re-sent email is a no-op. The key set must live in the database, not process memory."
      }
    },
    {
      "@type": "Question",
      "name": "What happens when a PDF cost code does not match any budget row?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The matcher tries an exact lookup, then a normalized fuzzy match against MasterFormat divisions that only applies above 0.92 similarity. Anything weaker, or no candidate, is quarantined as an ORPHAN_ADJUSTMENT for human review. The pipeline never applies a low-confidence match."
      }
    },
    {
      "@type": "Question",
      "name": "Why resolve Excel columns by header instead of index?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Estimators insert and delete columns throughout a project. A fixed index like row[3] silently reads the wrong column the moment a field is added, corrupting every baseline without error. Resolving by header name keeps the map correct and fails loudly when a required column is missing."
      }
    },
    {
      "@type": "Question",
      "name": "How do confidence scores decide where a record goes?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Routing uses the lower of the field-extraction confidence and the cost-code match score. Both must reach 0.92 to auto-commit. A combined score in [0.75, 0.92) holds for human review, and below 0.75 is quarantined to the dead-letter queue. These bands are used identically across every subsystem."
      }
    }
  ]
}
</script>
</content>
</invoke>
