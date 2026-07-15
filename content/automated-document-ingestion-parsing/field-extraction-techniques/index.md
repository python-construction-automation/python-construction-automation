---
title: "Field Extraction Techniques"
description: "How to extract, normalize, and confidence-route change order fields from scanned forms, PDFs, and Excel takeoffs into a type-safe construction tracking ledger with Python and Pydantic v2."
slug: field-extraction-techniques
type: guide
breadcrumb: "Field Extraction Techniques"
datePublished: 2025-08-19
dateModified: 2026-06-27
---

# Field Extraction Techniques

In construction project tracking, change orders are the highest-risk documentation stream you will automate. They arrive as scanned AIA G701/G702 forms, subcontractor PDFs, Excel takeoff sheets, and fragmented email threads — and every one of them must resolve to a single, type-safe record before it can move a budget total or a schedule date. The specific problem this page solves is the extraction boundary: turning that messy, multi-format input into validated `co_id`, cost, markup, and schedule-impact fields with a confidence score attached, so a record's downstream fate is deterministic rather than guessed. Generic optical character recognition alone cannot do this; it produces text, not contract-aware data. What follows is the domain-aware schema design, deterministic parsing logic, and confidence-driven routing that make field extraction the load-bearing layer of an [Automated Document Ingestion & Parsing](https://www.construction-automation.org/automated-document-ingestion-parsing/) pipeline. Field extraction sits downstream of [OCR preprocessing for construction docs](https://www.construction-automation.org/automated-document-ingestion-parsing/ocr-preprocessing-for-construction-docs/) and upstream of [change order schema validation](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/), so the patterns here are written to hand clean, scored payloads to both.

## Prerequisites

Before building the extraction layer, confirm the following packages, infrastructure, and upstream assumptions are in place. The deterministic core depends on the standard library plus Pydantic; the document readers and OCR stack are shared with the rest of the ingestion pipeline.

- **Python 3.11+** for `Literal`, `decimal`, and modern typing support.
- **`pydantic>=2.5`** — all schema enforcement uses Pydantic v2 (`field_validator` with `@classmethod`, `model_dump_json`).
- **`pdfplumber>=0.11`** or `PyMuPDF` for coordinate-aware table and text extraction from native PDFs.
- **`pytesseract>=0.3` + Tesseract 5** for scanned forms; the engineering-font and stamp-overlay tuning belongs in [OCR preprocessing for construction docs](https://www.construction-automation.org/automated-document-ingestion-parsing/ocr-preprocessing-for-construction-docs/), which this layer assumes has already run.
- **`openpyxl>=3.1`** for `.xlsx` takeoff sheets with merged cells and hidden calculation tabs.
- **Upstream assumption:** documents have already been classified by type and digitized to text. Field extraction does not detect document type; it maps a known change-order document to the canonical schema. Multi-format normalization is orchestrated by [PDF/Excel Sync Pipelines](https://www.construction-automation.org/automated-document-ingestion-parsing/pdfexcel-sync-pipelines/) before records reach this stage.

## Architecture Detail

The extraction subsystem is a funnel: heterogeneous inputs in, one validated and scored record out, with explicit branches for every way a document can fail to resolve. Layout-aware parsing handles structured forms, semantic extraction handles narrative scope text, and a deterministic rule layer locks down the fields that must never be probabilistic — identifiers, cost codes, and currency.

<svg viewBox="0 0 760 560" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="funnel-title funnel-desc" aria-label="Field extraction funnel data flow" style="width:100%;max-width:760px;display:block;margin:0 auto;font-family:inherit;">
  <title id="funnel-title">Field extraction funnel data flow</title>
  <desc id="funnel-desc">Four input types — scanned AIA G701/G702 forms, native PDFs, Excel takeoffs, and email bodies — feed an OCR and layout-parse stage that emits raw text and bounding boxes. A deterministic regex-anchor and coercion stage produces a candidate record with typed values and an extraction_confidence score. A Pydantic schema gate diverts validation failures to a dead-letter queue and audit log, while valid records pass to a confidence router: a score of 0.92 or higher auto-routes, 0.75 to 0.92 goes to human review, and below 0.75 is quarantined.</desc>
  <defs>
    <marker id="fe-arr" markerWidth="9" markerHeight="9" refX="6.5" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="currentColor"/>
    </marker>
  </defs>
  <!-- inputs -->
  <rect x="15" y="20" width="170" height="50" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="100" y="42" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Scanned form</text>
  <text x="100" y="58" text-anchor="middle" font-size="11" fill="currentColor">AIA G701 / G702</text>
  <rect x="200" y="20" width="170" height="50" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="285" y="42" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Native PDF</text>
  <text x="285" y="58" text-anchor="middle" font-size="11" fill="currentColor">subcontractor CO</text>
  <rect x="385" y="20" width="170" height="50" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="470" y="42" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Excel takeoff</text>
  <text x="470" y="58" text-anchor="middle" font-size="11" fill="currentColor">.xlsx line items</text>
  <rect x="570" y="20" width="170" height="50" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="655" y="42" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Email body</text>
  <text x="655" y="58" text-anchor="middle" font-size="11" fill="currentColor">narrative scope</text>
  <!-- converging arrows to OCR stage -->
  <line x1="100" y1="70" x2="220" y2="108" stroke="currentColor" stroke-width="1.5" marker-end="url(#fe-arr)"/>
  <line x1="285" y1="70" x2="330" y2="108" stroke="currentColor" stroke-width="1.5" marker-end="url(#fe-arr)"/>
  <line x1="470" y1="70" x2="430" y2="108" stroke="currentColor" stroke-width="1.5" marker-end="url(#fe-arr)"/>
  <line x1="655" y1="70" x2="540" y2="108" stroke="currentColor" stroke-width="1.5" marker-end="url(#fe-arr)"/>
  <!-- OCR / layout parse -->
  <rect x="120" y="110" width="520" height="50" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="380" y="132" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor">OCR / layout parse</text>
  <text x="380" y="149" text-anchor="middle" font-size="11" fill="currentColor">raw text + bounding boxes</text>
  <line x1="380" y1="160" x2="380" y2="188" stroke="currentColor" stroke-width="1.5" marker-end="url(#fe-arr)"/>
  <!-- regex + coercion -->
  <rect x="120" y="190" width="520" height="50" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="380" y="212" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor">Regex anchors + coercion</text>
  <text x="380" y="229" text-anchor="middle" font-size="11" fill="currentColor">candidate record · typed values · extraction_confidence</text>
  <line x1="380" y1="240" x2="380" y2="262" stroke="currentColor" stroke-width="1.5" marker-end="url(#fe-arr)"/>
  <!-- schema gate diamond -->
  <polygon points="380,262 482,312 380,362 278,312" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="380" y="309" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Pydantic</text>
  <text x="380" y="325" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">schema gate</text>
  <!-- validation-failure branch (left) -->
  <line x1="278" y1="312" x2="222" y2="312" stroke="currentColor" stroke-width="1.5" marker-end="url(#fe-arr)"/>
  <text x="250" y="302" text-anchor="middle" font-size="10" fill="currentColor">ValidationError</text>
  <rect x="20" y="288" width="200" height="48" rx="8" fill="currentColor" opacity="0.07" stroke="currentColor" stroke-width="1.5" stroke-dasharray="5 3"/>
  <text x="120" y="317" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Dead-letter queue</text>
  <line x1="120" y1="336" x2="120" y2="356" stroke="currentColor" stroke-width="1.5" marker-end="url(#fe-arr)"/>
  <rect x="20" y="358" width="200" height="48" rx="8" fill="currentColor" opacity="0.06" stroke="currentColor" stroke-width="1.5"/>
  <text x="120" y="379" text-anchor="middle" font-size="11" fill="currentColor">Audit log +</text>
  <text x="120" y="395" text-anchor="middle" font-size="11" fill="currentColor">structured errors</text>
  <!-- valid branch (down) -->
  <line x1="380" y1="362" x2="380" y2="398" stroke="currentColor" stroke-width="1.5" marker-end="url(#fe-arr)"/>
  <text x="398" y="385" text-anchor="middle" font-size="10" fill="currentColor">valid</text>
  <!-- confidence router -->
  <rect x="285" y="400" width="190" height="48" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="380" y="421" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Confidence router</text>
  <text x="380" y="437" text-anchor="middle" font-size="11" fill="currentColor">extraction_confidence</text>
  <!-- router fan-out -->
  <line x1="380" y1="448" x2="135" y2="488" stroke="currentColor" stroke-width="1.5" marker-end="url(#fe-arr)"/>
  <line x1="380" y1="448" x2="380" y2="488" stroke="currentColor" stroke-width="1.5" marker-end="url(#fe-arr)"/>
  <line x1="380" y1="448" x2="625" y2="488" stroke="currentColor" stroke-width="1.5" marker-end="url(#fe-arr)"/>
  <rect x="20" y="490" width="230" height="56" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="135" y="513" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">auto_route</text>
  <text x="135" y="531" text-anchor="middle" font-size="11" fill="currentColor">score &#8805; 0.92</text>
  <rect x="265" y="490" width="230" height="56" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="380" y="513" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">human_review</text>
  <text x="380" y="531" text-anchor="middle" font-size="11" fill="currentColor">0.75 &#8211; 0.92</text>
  <rect x="510" y="490" width="230" height="56" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="625" y="513" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">quarantine</text>
  <text x="625" y="531" text-anchor="middle" font-size="11" fill="currentColor">score &#60; 0.75</text>
</svg>

| Stage | Input | Processing | Output | Error branch |
| --- | --- | --- | --- | --- |
| Read | Scanned form, PDF, XLSX, email | OCR / layout parse / cell map | Raw text + bounding boxes | Unreadable file → dead-letter |
| Locate | Raw text + boxes | Regex anchors, header mapping | Field candidates (strings) | Anchor not found → low confidence |
| Coerce | Field candidates | Currency, percent, date normalization | Typed values + confidence | Coercion failure → quarantine |
| Validate | Typed values | Pydantic schema gate | Validated `ChangeOrder` | `ValidationError` → dead-letter |
| Route | Validated record | Confidence threshold check | Auto / review / quarantine | n/a |

The confidence score is the contract between this subsystem and everything downstream. A record scoring **0.92 or higher auto-routes** to financial modeling and approvers; **0.75 to 0.92 diverts** to a human-in-the-loop verification queue; **below 0.75 is quarantined** with structured error metadata. These thresholds are canonical across the ingestion pipeline, so a record's fate is predictable no matter which subsystem scored it.

## Step-by-Step Implementation

The following steps build a production-grade extraction boundary. Each step is runnable in isolation; together they form the funnel described above.

### 1. Define the canonical change order schema

The schema must anticipate the structural variability of construction documentation while enforcing strict type boundaries. Construction domain constants — MasterFormat division codes, WBS element patterns, and discipline codes — are modeled as `Literal` types or regex-validated fields so free-text drift cannot enter the ledger.

```python
import re
import logging
from decimal import Decimal, InvalidOperation
from typing import Optional, Literal
from pydantic import BaseModel, Field, field_validator, ValidationError

logging.basicConfig(level=logging.INFO, format="%(levelname)s | %(message)s")
logger = logging.getLogger("field_extraction")

OriginatingDocType = Literal["RFI", "Submittal", "Site Directive", "Owner Directive"]
StatusType = Literal["Draft", "Pending Review", "Approved", "Rejected", "Executed"]
Discipline = Literal["ARCH", "STR", "MEP", "CIV", "ELEC", "PLMB"]

# MasterFormat division code: "XX XX XX" (e.g. 03 30 00 = cast-in-place concrete)
COST_CODE_RE = r"^\d{2} \d{2} \d{2}$"
# WBS element: PROJ-NNN-DIV-NN ties the change to a work-breakdown node
WBS_RE = r"^PROJ-\d{3}-[A-Z]{3,4}-\d{2}$"
# Change order id: 2-4 letter prefix, year, sequence
CO_ID_RE = r"^[A-Z]{2,4}-\d{4}-\d{3,5}$"


class ChangeOrder(BaseModel):
    model_config = {"strict": False, "extra": "forbid"}

    co_id: str = Field(pattern=CO_ID_RE)
    originating_doc_type: OriginatingDocType
    scope_description: str = Field(min_length=50)
    cost_code: str = Field(pattern=COST_CODE_RE)
    wbs_element: str = Field(pattern=WBS_RE)
    discipline: Discipline
    direct_cost: Decimal = Field(ge=0, decimal_places=2)
    indirect_cost: Decimal = Field(default=Decimal("0.00"), ge=0, decimal_places=2)
    markup_pct: float = Field(ge=0.0, le=0.25)
    schedule_impact_days: Optional[int] = Field(default=None, ge=0)
    responsible_party: str = Field(min_length=2)
    status: StatusType
    extraction_confidence: float = Field(ge=0.0, le=1.0)

    @property
    def total_cost(self) -> Decimal:
        return (self.direct_cost + self.indirect_cost) * (Decimal(1) + Decimal(str(self.markup_pct)))
```

Modeling `cost_code` against the MasterFormat `XX XX XX` pattern and `wbs_element` against `PROJ-NNN-DIV-NN` means a misread division (a common OCR failure on stamped forms) fails at the boundary instead of silently landing in the wrong budget bucket. The `total_cost` property keeps markup arithmetic in `Decimal` so cumulative budget rollups never inherit floating-point drift.

### 2. Locate fields with deterministic anchors

Construction documents rarely conform to a single template, but the fields that must be exact are also the most regular. Change order IDs follow conventions like `CO-2024-089` or `PRJ-031-CO-12`; cost codes follow MasterFormat. Extract these with compiled regular expressions rather than asking a probabilistic model to guess on every transaction. For tabular line items, coordinate-based bounding-box extraction combined with column-header mapping reliably captures the grid; anchor regexes then pull the deterministic fields out of the surrounding text.

```python
def locate_fields(raw_text: str) -> dict[str, str]:
    """Pull deterministic anchors out of OCR/parsed text. Misses are left absent
    so the coercion step can lower confidence rather than fabricate a value."""
    patterns = {
        "co_id": CO_ID_RE,
        "cost_code": COST_CODE_RE,
        "wbs_element": WBS_RE,
    }
    found: dict[str, str] = {}
    for name, pat in patterns.items():
        # search ignores surrounding stamp/signature noise; anchored ^...$ does not
        m = re.search(pat.strip("^$"), raw_text)
        if m:
            found[name] = m.group(0)
    return found
```

### 3. Coerce values and score the extraction

Field-level constraints must account for regional formatting: comma-separated decimals in European subcontractor submissions, mixed currency symbols on joint-venture projects, and `15%`-style markup strings. Coercion normalizes these into typed values, and every coercion that has to fall back or guess lowers the confidence score. That score, not a boolean, is what drives routing.

```python
def coerce_currency(raw: object) -> Decimal:
    """Normalize '€14.250,00', '$14,250.00', '14500.50' -> Decimal."""
    s = str(raw).strip().lstrip("$€£").replace(" ", "")
    # European format: thousands '.', decimal ',' -> swap to canonical
    if "," in s and s.rfind(",") > s.rfind("."):
        s = s.replace(".", "").replace(",", ".")
    else:
        s = s.replace(",", "")
    return Decimal(s)


def coerce_markup(raw: object) -> float:
    s = str(raw).strip()
    if s.endswith("%"):
        return float(s.rstrip("%")) / 100.0
    return float(s)


def build_candidate(raw_data: dict, anchors: dict[str, str]) -> dict:
    """Merge anchor hits with parsed cells; track how many fields were guessed
    so extraction_confidence reflects real uncertainty."""
    misses = 0
    confidence = float(raw_data.get("ocr_confidence", 0.99))

    def take(key: str) -> object:
        nonlocal misses
        val = anchors.get(key) or raw_data.get(key)
        if val is None:
            misses += 1
        return val

    candidate = {
        "co_id": take("co_id"),
        "originating_doc_type": raw_data.get("originating_doc_type"),
        "scope_description": raw_data.get("scope_description", ""),
        "cost_code": take("cost_code"),
        "wbs_element": take("wbs_element"),
        "discipline": raw_data.get("discipline"),
        "direct_cost": coerce_currency(raw_data.get("direct_cost", "0")),
        "indirect_cost": coerce_currency(raw_data.get("indirect_cost", "0")),
        "markup_pct": coerce_markup(raw_data.get("markup_pct", "0")),
        "schedule_impact_days": raw_data.get("schedule_impact_days"),
        "responsible_party": raw_data.get("responsible_party", ""),
        "status": raw_data.get("status"),
    }
    # each missing deterministic anchor costs 0.08 confidence
    candidate["extraction_confidence"] = round(confidence - 0.08 * misses, 4)
    return candidate
```

### 4. Validate at the boundary and route by confidence

Validation executes synchronously at the extraction boundary so malformed payloads fail fast instead of corrupting downstream financial models. The router then applies the canonical thresholds. Cross-field checks — for example, flagging `markup_pct` that exceeds the prime contract's overhead-and-profit cap — run here, before the record is allowed to influence the cost ledger.

```python
AUTO_ROUTE_THRESHOLD = 0.92
QUARANTINE_THRESHOLD = 0.75

RoutingState = Literal["auto_route", "human_review", "quarantine", "dead_letter"]


def extract_and_route(raw_data: dict) -> tuple[RoutingState, object]:
    """Returns (state, payload). On schema failure the payload is a structured
    error dict suitable for the dead-letter queue and audit log."""
    anchors = locate_fields(raw_data.get("raw_text", ""))
    candidate = build_candidate(raw_data, anchors)
    try:
        record = ChangeOrder(**candidate)
    except ValidationError as exc:
        logger.error("Validation failed for %s", candidate.get("co_id"))
        return "dead_letter", {
            "co_id": candidate.get("co_id"),
            "errors": exc.errors(include_url=False),
            "raw": candidate,
        }

    score = record.extraction_confidence
    if score >= AUTO_ROUTE_THRESHOLD:
        state: RoutingState = "auto_route"
    elif score >= QUARANTINE_THRESHOLD:
        state = "human_review"
    else:
        state = "quarantine"

    logger.info("CO %s scored %.3f -> %s (total %s)", record.co_id, score, state, record.total_cost)
    return state, record


if __name__ == "__main__":
    sample = {
        "raw_text": "Change Order PRJ-2024-089 ... 03 30 00 ... PROJ-031-STR-04",
        "co_id": "PRJ-2024-089",
        "originating_doc_type": "Site Directive",
        "scope_description": (
            "Foundation underpinning required due to unexpected soil "
            "liquefaction identified during geotechnical review."
        ),
        "cost_code": "03 30 00",
        "wbs_element": "PROJ-031-STR-04",
        "discipline": "STR",
        "direct_cost": "$14,500.50",
        "indirect_cost": "1.200,00",  # European format
        "markup_pct": "12%",
        "schedule_impact_days": 3,
        "responsible_party": "Acme Excavation LLC",
        "status": "Pending Review",
        "ocr_confidence": 0.97,
    }
    state, payload = extract_and_route(sample)
    if state != "dead_letter":
        print(payload.model_dump_json(indent=2))
```

Using `Literal` types for `originating_doc_type`, `status`, and `discipline` gives the same closed-enum guarantee as a custom validator, but without a fragile class-context lookup that breaks when validators run outside the model. `model_dump_json` produces the canonical serialized record handed to the next stage.

## Schema and Configuration Reference

| Field / key | Type | Rule | Construction rationale |
| --- | --- | --- | --- |
| `co_id` | `str` | `^[A-Z]{2,4}-\d{4}-\d{3,5}$` | Stable key for idempotent retries |
| `originating_doc_type` | `Literal` | RFI / Submittal / Site Directive / Owner Directive | Closed enum prevents free-text drift |
| `scope_description` | `str` | min length 50 | Forces a usable narrative, not a stub |
| `cost_code` | `str` | `^\d{2} \d{2} \d{2}$` | MasterFormat division (e.g. `03 30 00`) |
| `wbs_element` | `str` | `PROJ-NNN-DIV-NN` | Ties cost to a work-breakdown node |
| `discipline` | `Literal` | ARCH/STR/MEP/CIV/ELEC/PLMB | Routes to the right reviewer |
| `direct_cost` | `Decimal` | `>= 0`, 2 dp | No float drift in budget totals |
| `indirect_cost` | `Decimal` | `>= 0`, 2 dp | Separated for audit transparency |
| `markup_pct` | `float` | `0.0`–`0.25` | Caps at contractual O&P limit |
| `schedule_impact_days` | `int?` | `>= 0`, nullable | Null when no schedule effect |
| `status` | `Literal` | Draft…Executed | Idempotent contract-admin state |
| `extraction_confidence` | `float` | `0.0`–`1.0` | Drives the routing decision |
| `AUTO_ROUTE_THRESHOLD` | config | `0.92` | At or above, auto-route |
| `QUARANTINE_THRESHOLD` | config | `0.75` | Below this, quarantine |

The MasterFormat and WBS patterns here are deliberately the same ones used by [WBS mapping strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/) and [budget code standardization](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/), so a code that validates at extraction also resolves cleanly when the record reaches the data architecture layer.

## Verification and Testing

Confirm correct behavior with assertions that exercise each routing branch and the regional-format coercion paths. Treat the confidence math as a tested contract, not an implementation detail.

```python
def test_european_currency_coerces():
    assert coerce_currency("1.200,00") == Decimal("1200.00")
    assert coerce_currency("$14,500.50") == Decimal("14500.50")

def test_markup_percent_string():
    assert coerce_markup("12%") == 0.12

def test_missing_anchor_lowers_confidence():
    raw = {"raw_text": "", "ocr_confidence": 0.99,
           "direct_cost": "100.00", "markup_pct": "0"}
    cand = build_candidate(raw, anchors={})
    # three missing anchors (co_id, cost_code, wbs) => 0.99 - 0.24
    assert cand["extraction_confidence"] == 0.75

def test_invalid_cost_code_dead_letters():
    state, _ = extract_and_route({
        "co_id": "CO-2024-001", "cost_code": "3-30-0",  # wrong format
        "raw_text": "", "originating_doc_type": "RFI",
        "scope_description": "x" * 60, "wbs_element": "PROJ-001-STR-01",
        "discipline": "STR", "direct_cost": "1.00", "markup_pct": "0",
        "responsible_party": "Sub", "status": "Draft", "ocr_confidence": 0.99,
    })
    assert state == "dead_letter"
```

Run the module directly (`python field_extraction.py`) to see a fully populated record serialize via `model_dump_json`, and run the tests with `pytest -q`. A clean run proves currency normalization, confidence scoring, and the dead-letter branch all behave as specified.

## Troubleshooting

- **OCR confidence drops below 0.75 on stamped drawings.** Root cause: approval stamps and signatures overlay the cost block, corrupting the digits. Fix: route these through the deskew-and-stamp-removal step in [OCR preprocessing for construction docs](https://www.construction-automation.org/automated-document-ingestion-parsing/ocr-preprocessing-for-construction-docs/) before extraction; never raise the threshold to force them through.
- **Pydantic `ValidationError` on European decimal formats.** Root cause: `14.250,00` reaches the schema as a raw string and Pydantic reads the dot as the decimal separator. Fix: ensure `coerce_currency` runs before instantiation — the error means a code path bypassed coercion.
- **Cost code validates but lands in the wrong budget bucket.** Root cause: OCR read `03 30 00` as `08 30 00` (a glazing division), and the pattern still matched. Fix: cross-check the extracted `cost_code` against the project's active division list and lower confidence on any code not in scope; pattern validity is not the same as project validity.
- **`markup_pct` rejected at the boundary.** Root cause: a subcontractor submitted 30% markup, exceeding the `le=0.25` contractual cap. This is a correct rejection — route it to [error handling protocols](https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/) for an estimator decision rather than widening the bound.
- **Records silently double-counted after a resubmission.** Root cause: extraction is idempotent only if `co_id` is the dedupe key. Fix: fingerprint on `co_id` plus a content hash before routing, consistent with the [async queue architecture](https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/) that batches these records.

## Frequently Asked Questions

### Why use deterministic regex instead of an LLM for every field?

Identifiers, cost codes, and currency must be exact, auditable, and cheap to run at high volume. Compiled regexes give precision without per-transaction model cost or nondeterminism. Reserve semantic extraction for genuinely unstructured fields like `scope_description`, where there is no fixed pattern to anchor on.

### How is the extraction confidence score actually computed?

Start from the OCR/parse confidence and subtract a fixed penalty for each deterministic anchor the locator could not find. The result drives routing: 0.92 or higher auto-routes, 0.75 to 0.92 goes to human review, and below 0.75 is quarantined. Tune the per-miss penalty against your own false-route rate rather than treating it as a constant.

### What happens to a record that fails schema validation?

It never reaches the cost ledger. The router returns a `dead_letter` state with a structured error payload — offending field, expected pattern, raw value — which feeds the audit log and the manual-review queue handled by error handling protocols. Compliant records in the same batch proceed unaffected.

### How does this stage stay consistent with the data architecture layer?

The MasterFormat `XX XX XX` and WBS `PROJ-NNN-DIV-NN` patterns enforced here are the same ones the taxonomy layer expects, so a code that passes extraction also resolves against WBS mapping and budget code standardization without re-coercion.

## Related

- [Schema Validation Rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/)
- [OCR Preprocessing for Construction Docs](https://www.construction-automation.org/automated-document-ingestion-parsing/ocr-preprocessing-for-construction-docs/)
- [PDF/Excel Sync Pipelines](https://www.construction-automation.org/automated-document-ingestion-parsing/pdfexcel-sync-pipelines/)
- [Async Batching Workflows](https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/)
- [Error Handling Protocols](https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/)
- [WBS Mapping Strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/)

← Back to [Automated Document Ingestion & Parsing](https://www.construction-automation.org/automated-document-ingestion-parsing/)

For precision handling in financial contexts, see the official [Python Decimal Module](https://docs.python.org/3/library/decimal.html) documentation.

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Extract and confidence-route change order fields from construction documents",
  "description": "Define a Pydantic v2 schema, locate fields with deterministic anchors, coerce regional formats, validate, and route by extraction confidence.",
  "step": [
    { "@type": "HowToStep", "name": "Define the canonical schema", "text": "Model co_id, MasterFormat cost_code, WBS element, discipline, costs, and markup as Literal and regex-validated Pydantic fields." },
    { "@type": "HowToStep", "name": "Locate deterministic fields", "text": "Pull identifiers, cost codes, and WBS elements out of parsed text with compiled regular expressions." },
    { "@type": "HowToStep", "name": "Coerce and score", "text": "Normalize currency, percent, and date formats and lower extraction_confidence for each missing anchor." },
    { "@type": "HowToStep", "name": "Validate at the boundary", "text": "Instantiate the Pydantic model so malformed payloads fail fast; route validation failures to the dead-letter queue." },
    { "@type": "HowToStep", "name": "Route by confidence", "text": "Auto-route at 0.92 or higher, send 0.75 to 0.92 to human review, and quarantine below 0.75." }
  ]
}
</script>
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "FAQPage",
  "mainEntity": [
    { "@type": "Question", "name": "Why use deterministic regex instead of an LLM for every field?", "acceptedAnswer": { "@type": "Answer", "text": "Identifiers, cost codes, and currency must be exact, auditable, and cheap at high volume. Compiled regexes give precision without per-transaction model cost or nondeterminism. Reserve semantic extraction for unstructured fields like scope_description." } },
    { "@type": "Question", "name": "How is the extraction confidence score computed?", "acceptedAnswer": { "@type": "Answer", "text": "Start from the OCR or parse confidence and subtract a fixed penalty for each deterministic anchor the locator could not find. The result drives routing: 0.92 or higher auto-routes, 0.75 to 0.92 goes to human review, and below 0.75 is quarantined." } },
    { "@type": "Question", "name": "What happens to a record that fails schema validation?", "acceptedAnswer": { "@type": "Answer", "text": "It never reaches the cost ledger. The router returns a dead_letter state with a structured error payload containing the offending field, expected pattern, and raw value, which feeds the audit log and manual-review queue. Compliant records in the same batch proceed." } },
    { "@type": "Question", "name": "How does extraction stay consistent with the data architecture layer?", "acceptedAnswer": { "@type": "Answer", "text": "The MasterFormat XX XX XX and WBS PROJ-NNN-DIV-NN patterns enforced at extraction are the same ones the taxonomy layer expects, so a validated code resolves against WBS mapping and budget code standardization without re-coercion." } }
  ]
}
</script>
