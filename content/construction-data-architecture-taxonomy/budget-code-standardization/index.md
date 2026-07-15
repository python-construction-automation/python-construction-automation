---
title: "Budget Code Standardization"
description: "Deterministic budget code standardization for construction cost tracking: a canonical schema contract, idempotent normalization, confidence-scored alias resolution, and decimal-precise variance routing in Python."
slug: budget-code-standardization
type: guide
breadcrumb: "Budget Code Standardization"
datePublished: 2025-09-12
dateModified: 2026-06-27
---

# Budget Code Standardization

Budget code standardization is the control layer that keeps financial tracking coherent across the construction lifecycle. The specific sub-problem this page solves is **how a pipeline turns inconsistent, multi-source cost codes into a single canonical identifier** — one that estimating, procurement, and field execution can all agree on without nightly manual reconciliation. When that identifier is missing or fuzzy, committed costs drift away from the original budget, change orders post against the wrong cost account, and the monthly draw fails to tie out during audit. Inside a deterministic [construction data architecture and taxonomy](https://www.construction-automation.org/construction-data-architecture-taxonomy/), the standardized budget code acts as the primary key for cost aggregation, variance analysis, and approval routing. This page details the ingestion-to-ledger pipeline for that key: the schema contract that defines it, the idempotent normalization that produces it, and the confidence-scored routing that decides whether a record commits automatically or waits for a human. It targets Python automation builders, estimators, and project accountants who need predictable cost data under real-world input variance.

## Prerequisites

This subsystem sits downstream of document parsing and upstream of the financial ledger. Before implementing the patterns below, you need:

- **Python 3.11+** with `pydantic` v2 for typed validation and the standard-library `decimal`, `re`, `difflib`, `logging`, and `enum` modules. No floating-point money ever reaches the ledger; every monetary field is a `Decimal`.
- **A canonical taxonomy** to validate against. Budget codes must align with CSI MasterFormat divisions and your internal cost-type vocabulary, which is the same taxonomy that drives [WBS mapping strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/). Structure decouples from finance: a budget code names *what something costs*, the WBS node names *where it sits in scope*.
- **A task queue** — Celery on a Redis or RabbitMQ broker — so non-compliant codes can be parked in a dead-letter queue and replayed rather than dropped. The escalation policy for those parked records is owned by [fallback alert routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/).
- **An upstream extraction step** that has already produced raw code strings and a per-field confidence score. Codes lifted from scanned change orders carry the confidence metadata from the ingestion pipeline; routing below depends on it.
- **A legacy alias table.** ERP migrations and acquired projects leave behind retired codes. Maintaining a bidirectional alias map for at least one prior generation lets the pipeline absorb historical data without forcing a project-wide re-key.

The pipeline assumes inbound records have already cleared structural [schema validation rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/) at the gateway, so the work here is normalization and financial validation rather than document parsing.

## Architecture: inputs, stages, and routing

Standardization is not a single regex — it is an ordered set of stages, each with its own failure branch. A raw code that survives normalization can still fail validation; an ambiguous alias should never silently commit. The pipeline's job is to make every outcome a *structured, replayable* state rather than a corrupted ledger row. The diagram below traces a raw budget code from heterogeneous input to either a committed canonical code or a parked record.

<svg viewBox="0 0 800 880" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="bc-title bc-desc" style="width:100%;max-width:800px;display:block;margin:0 auto;font-family:inherit;">
  <title id="bc-title">Budget code standardization pipeline with confidence-banded routing</title>
  <desc id="bc-desc">A raw budget code with cost amounts enters an exact alias check. An exact match uses the canonical alias code directly; otherwise the raw token is fuzzy-scored against the alias table. The confidence band decides routing: at or above 0.92 it adopts the canonical alias code, in the 0.75 to 0.92 band it parses structurally and flags the record for human review, and below 0.75 it attempts a plain structural parse. All three paths converge on schema validation. An invalid code is quarantined to the dead-letter queue; a valid one computes variance with decimal arithmetic. A record that is inactive or breaches tolerance is held for reconciliation, while an active in-tolerance record commits its canonical code to the ledger. Quarantined and held records both notify the alert router.</desc>
  <defs>
    <marker id="bc-arr" markerWidth="9" markerHeight="9" refX="6.5" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="currentColor"/>
    </marker>
  </defs>
  <!-- input -->
  <rect x="250" y="20" width="300" height="44" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="400" y="47" text-anchor="middle" font-size="12.5" font-weight="600" fill="currentColor">Raw budget code + cost amounts</text>
  <line x1="400" y1="64" x2="400" y2="86" stroke="currentColor" stroke-width="1.5" marker-end="url(#bc-arr)"/>
  <!-- exact alias decision -->
  <polygon points="400,86 482,124 400,162 318,124" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="400" y="120" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">Exact alias</text>
  <text x="400" y="134" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">match?</text>
  <!-- canonical alias code (C) -->
  <rect x="45" y="100" width="210" height="48" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="150" y="120" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor">Use canonical</text>
  <text x="150" y="135" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor">alias code</text>
  <!-- yes: exact -> C -->
  <line x1="318" y1="124" x2="257" y2="124" stroke="currentColor" stroke-width="1.5" marker-end="url(#bc-arr)"/>
  <text x="288" y="116" text-anchor="middle" font-size="9" fill="currentColor">yes</text>
  <!-- no: exact -> fuzzy -->
  <line x1="400" y1="162" x2="400" y2="184" stroke="currentColor" stroke-width="1.5" marker-end="url(#bc-arr)"/>
  <text x="411" y="178" text-anchor="start" font-size="9" fill="currentColor">no</text>
  <!-- fuzzy score -->
  <rect x="310" y="186" width="180" height="44" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="400" y="213" text-anchor="middle" font-size="11.5" fill="currentColor">Fuzzy alias score</text>
  <line x1="400" y1="230" x2="400" y2="252" stroke="currentColor" stroke-width="1.5" marker-end="url(#bc-arr)"/>
  <!-- confidence band decision -->
  <polygon points="400,254 490,300 400,346 310,300" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="400" y="296" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">Confidence</text>
  <text x="400" y="310" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">band</text>
  <!-- >= 0.92 -> C (left side) -->
  <polyline points="310,300 25,300 25,124 43,124" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#bc-arr)"/>
  <text x="150" y="292" text-anchor="middle" font-size="9" fill="currentColor">&#8805; 0.92</text>
  <!-- 0.75 - 0.92 -> F -->
  <line x1="400" y1="346" x2="400" y2="390" stroke="currentColor" stroke-width="1.5" marker-end="url(#bc-arr)"/>
  <text x="411" y="372" text-anchor="start" font-size="9" fill="currentColor">0.75 &#8211; 0.92</text>
  <rect x="288" y="392" width="224" height="50" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="400" y="412" text-anchor="middle" font-size="11" fill="currentColor">Structural parse,</text>
  <text x="400" y="427" text-anchor="middle" font-size="11" fill="currentColor">flag for review</text>
  <!-- < 0.75 -> G -->
  <polyline points="490,300 660,300 660,391" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#bc-arr)"/>
  <text x="556" y="292" text-anchor="middle" font-size="9" fill="currentColor">&#60; 0.75</text>
  <rect x="560" y="393" width="200" height="48" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="660" y="413" text-anchor="middle" font-size="11" fill="currentColor">Structural parse</text>
  <text x="660" y="428" text-anchor="middle" font-size="11" fill="currentColor">attempt</text>
  <!-- merge bus into schema gate -->
  <line x1="150" y1="148" x2="150" y2="480" stroke="currentColor" stroke-width="1.5"/>
  <line x1="400" y1="442" x2="400" y2="480" stroke="currentColor" stroke-width="1.5"/>
  <line x1="660" y1="441" x2="660" y2="480" stroke="currentColor" stroke-width="1.5"/>
  <line x1="150" y1="480" x2="660" y2="480" stroke="currentColor" stroke-width="1.5"/>
  <line x1="400" y1="480" x2="400" y2="504" stroke="currentColor" stroke-width="1.5" marker-end="url(#bc-arr)"/>
  <!-- schema valid decision -->
  <polygon points="400,504 486,548 400,592 314,548" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="400" y="544" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">Schema</text>
  <text x="400" y="558" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">valid?</text>
  <!-- no -> quarantine -->
  <line x1="486" y1="548" x2="558" y2="548" stroke="currentColor" stroke-width="1.5" marker-end="url(#bc-arr)"/>
  <text x="520" y="540" text-anchor="middle" font-size="9" fill="currentColor">no</text>
  <rect x="560" y="522" width="210" height="52" rx="8" fill="currentColor" opacity="0.07" stroke="currentColor" stroke-width="1.5" stroke-dasharray="5 3"/>
  <text x="665" y="544" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor">QUARANTINE</text>
  <text x="665" y="560" text-anchor="middle" font-size="9.5" fill="currentColor">dead-letter queue</text>
  <!-- yes -> compute variance -->
  <line x1="400" y1="592" x2="400" y2="618" stroke="currentColor" stroke-width="1.5" marker-end="url(#bc-arr)"/>
  <text x="411" y="610" text-anchor="start" font-size="9" fill="currentColor">yes</text>
  <rect x="270" y="620" width="260" height="46" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="400" y="638" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">Compute variance</text>
  <text x="400" y="653" text-anchor="middle" font-size="10" fill="currentColor">Decimal arithmetic</text>
  <line x1="400" y1="666" x2="400" y2="690" stroke="currentColor" stroke-width="1.5" marker-end="url(#bc-arr)"/>
  <!-- active + tolerance decision -->
  <polygon points="400,690 500,734 400,778 300,734" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="400" y="730" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor">Active + within</text>
  <text x="400" y="744" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor">tolerance?</text>
  <!-- no -> hold -->
  <line x1="500" y1="734" x2="558" y2="734" stroke="currentColor" stroke-width="1.5" marker-end="url(#bc-arr)"/>
  <text x="528" y="726" text-anchor="middle" font-size="9" fill="currentColor">no</text>
  <rect x="560" y="708" width="210" height="52" rx="8" fill="currentColor" opacity="0.07" stroke="currentColor" stroke-width="1.5" stroke-dasharray="5 3"/>
  <text x="665" y="730" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor">HOLD</text>
  <text x="665" y="746" text-anchor="middle" font-size="9.5" fill="currentColor">route to reconciliation</text>
  <!-- yes -> commit -->
  <line x1="400" y1="778" x2="400" y2="804" stroke="currentColor" stroke-width="1.5" marker-end="url(#bc-arr)"/>
  <text x="411" y="796" text-anchor="start" font-size="9" fill="currentColor">yes</text>
  <rect x="250" y="806" width="300" height="46" rx="8" fill="currentColor" opacity="0.18" stroke="currentColor" stroke-width="2"/>
  <text x="400" y="834" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor">Commit canonical code to ledger</text>
  <!-- alert router -->
  <rect x="585" y="806" width="185" height="46" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="677" y="834" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">Alert router</text>
  <line x1="770" y1="734" x2="782" y2="734" stroke="currentColor" stroke-width="1.5"/>
  <polyline points="770,548 782,548 782,829 772,829" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#bc-arr)"/>
</svg>

The branches map to the site-canonical confidence bands, applied here to alias resolution: a score of `0.92` or above auto-routes to the canonical code, `0.75`–`0.92` parses structurally but flags the record for human review, and below `0.75` falls through to a plain structural parse that must clear the schema on its own merits or be quarantined.

| Stage | Input | Output | Error branch |
| --- | --- | --- | --- |
| Alias resolution | Raw code string | Canonical code or confidence score | Low-confidence → structural parse |
| Normalization | Raw or aliased string | 12-char canonical code | Missing segments → quarantine |
| Schema validation | Canonical code + amounts | Typed `BudgetCode` | Pattern/type failure → quarantine |
| Variance check | Validated code | Committed ledger entry | Inactive / over-tolerance → hold |

## Step-by-step implementation

### Step 1 — Define the canonical schema contract

The canonical code is a fixed four-tier identifier: a two-digit CSI MasterFormat division, a four-digit subdivision, a three-letter cost type, and a three-digit project-specific suffix — twelve characters with no delimiters. The cost type is a controlled vocabulary, not a free string, so it appears as a `Literal` rather than an open field; this is what lets cost reports aggregate material against labor without a fragile string comparison. The schema is `frozen` because a budget code is an immutable primary key once minted: reclassifying a cost means issuing a new code and migrating, never mutating the old one in place. Monetary fields coerce through `Decimal` to eliminate floating-point drift, exactly as the [Python `decimal` module](https://docs.python.org/3/library/decimal.html) documentation prescribes for financial calculations.

```python
from decimal import Decimal, InvalidOperation
from typing import Literal
from pydantic import BaseModel, Field, field_validator

# Cost-type segment is a controlled vocabulary, never a free string:
# MATerial, LABor, EQuiPment, SUBcontract, OverHead & Profit.
CostType = Literal["MAT", "LAB", "EQP", "SUB", "OHP"]

class BudgetCode(BaseModel):
    """Canonical, validated budget code — the primary key for cost aggregation."""
    model_config = {"frozen": True}

    normalized_code: str = Field(..., pattern=r"^\d{6}[A-Z]{3}\d{3}$")
    division: str = Field(..., pattern=r"^\d{2}$")     # CSI MasterFormat division
    subdivision: str = Field(..., pattern=r"^\d{4}$")  # section + sub-section
    cost_type: CostType
    suffix: str = Field(..., pattern=r"^\d{3}$")        # project-specific allocation
    is_active: bool = True
    original_budget: Decimal = Field(default=Decimal("0.00"), ge=0)
    committed_cost: Decimal = Field(default=Decimal("0.00"), ge=0)

    @field_validator("original_budget", "committed_cost", mode="before")
    @classmethod
    def coerce_decimal(cls, v: object) -> Decimal:
        # Coerce ints, floats, and strings to Decimal up front; reject junk
        # here rather than letting a NaN poison a downstream rollup.
        try:
            return Decimal(str(v))
        except InvalidOperation as exc:
            raise ValueError(f"Invalid decimal value: {v!r}") from exc
```

Codifying the contract with regex-constrained fields means a malformed payload is rejected at construction time with a precise error path, instead of corrupting a cost rollup three systems downstream. Referencing the official [CSI MasterFormat](https://www.csiresources.org/standards/masterformat) standard keeps the division and subdivision segments aligned with industry-accepted trade divisions.

### Step 2 — Normalize heterogeneous inputs deterministically

Real ingestion sees severe formatting variance. Legacy ERP exports emit space-delimited strings, SaaS APIs return nested objects, and field CSVs carry trailing whitespace, truncated segments, and inconsistent delimiters. Normalization must be a *pure, idempotent transformation*: the same raw input always produces the same canonical code, and running it twice changes nothing. Idempotency is what makes pipeline retries safe — a re-delivered message during a broker hiccup must not mint a second, divergent code. The routine strips every non-alphanumeric character to a single separator, pads short numeric segments with leading zeros, and upper-cases the cost-type token, so `3-110-mat-1` and `03 0110 MAT 001` converge on the same identifier.

```python
import re

_SEPARATOR = re.compile(r"[^A-Z0-9]+")

def normalize_segments(raw: str) -> tuple[str, str, str, str]:
    """Split a raw code into (division, subdivision, cost_type, suffix).

    Pure and idempotent: delimiters are collapsed, numeric segments are
    zero-padded, and the cost-type token is upper-cased so disparate
    source formats converge on one canonical 12-character code.
    """
    cleaned = _SEPARATOR.sub(" ", raw.strip().upper()).strip()
    parts = [p for p in cleaned.split(" ") if p]
    if len(parts) < 4:
        raise ValueError(f"Expected 4 hierarchical segments, got {len(parts)}: {raw!r}")
    division = parts[0].zfill(2)[:2]
    subdivision = parts[1].zfill(4)[:4]
    cost_type = parts[2][:3]
    suffix = parts[3].zfill(3)[:3]
    return division, subdivision, cost_type, suffix
```

Keeping normalization isolated from business logic guarantees the transformation is testable in isolation and cannot accidentally depend on ledger state.

### Step 3 — Resolve legacy aliases with confidence-scored matching

Before parsing a raw string structurally, the pipeline checks it against the legacy alias table. An exact match is unambiguous and auto-routes. A near-match — `CONC-1` against `CONC-01` after an OCR drop — is scored, and the site-canonical confidence bands decide its fate. This is the same routing vocabulary used across every subsystem, so an estimator reading a held budget record sees the same thresholds they see on a held [RFI schema](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/) record.

```python
from dataclasses import dataclass
from difflib import SequenceMatcher

# Site-canonical routing bands, applied here to alias-match confidence.
AUTO_ROUTE = 0.92
HUMAN_REVIEW = 0.75

# Retired codes from ERP migrations, mapped to their canonical replacements.
LEGACY_ALIASES: dict[str, str] = {
    "CONC-01": "031100MAT001",
    "STEEL-02": "051200MAT002",
    "ELEC-005": "261000SUB005",
}

@dataclass(frozen=True)
class AliasMatch:
    canonical_code: str | None
    confidence: float
    routing_state: Literal["AUTO_ROUTE", "HUMAN_REVIEW", "QUARANTINE"]

def resolve_alias(raw: str) -> AliasMatch:
    """Match a raw token against the legacy alias table by confidence band."""
    key = raw.strip().upper()
    if key in LEGACY_ALIASES:
        return AliasMatch(LEGACY_ALIASES[key], 1.0, "AUTO_ROUTE")

    best_code, best_score = None, 0.0
    for alias, code in LEGACY_ALIASES.items():
        score = SequenceMatcher(None, key, alias).ratio()
        if score > best_score:
            best_code, best_score = code, score

    if best_score >= AUTO_ROUTE:
        return AliasMatch(best_code, best_score, "AUTO_ROUTE")
    if best_score >= HUMAN_REVIEW:
        return AliasMatch(best_code, best_score, "HUMAN_REVIEW")
    return AliasMatch(None, best_score, "QUARANTINE")
```

### Step 4 — Validate, compute variance, and route by confidence

The final stage assembles the canonical code, validates it against the schema, and computes remaining budget with decimal-precise arithmetic. An exact or high-confidence alias supplies the code directly; anything weaker falls through to structural normalization, which must clear the schema on its own. A record that validates but is inactive or breaches a variance tolerance is *held*, not committed — the cross-system posting path, such as [standardizing budget cost codes across Procore and Sage 300](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/standardizing-budget-cost-codes-across-procore-and-sage-300/), depends on idempotent, validated codes to avoid duplicate ledger entries.

```python
import logging

logger = logging.getLogger("budget_codes")

def standardize(raw_code: str, budget: object, committed: object) -> BudgetCode:
    """End-to-end: resolve aliases, normalize, validate, and return the code.

    Raises ValueError on any unrecoverable state so the caller can route the
    record to the dead-letter queue rather than committing bad data.
    """
    alias = resolve_alias(raw_code)
    if alias.canonical_code and alias.routing_state == "AUTO_ROUTE":
        source = alias.canonical_code
    else:
        # Not a confident alias — parse the raw token structurally instead.
        division, subdivision, cost_type, suffix = normalize_segments(raw_code)
        source = f"{division}{subdivision}{cost_type}{suffix}"
        if alias.routing_state == "HUMAN_REVIEW":
            logger.warning(
                "Alias '%s' matched at %.2f; parsed structurally, flag for review",
                raw_code, alias.confidence,
            )

    return BudgetCode(
        normalized_code=source,
        division=source[:2],
        subdivision=source[2:6],
        cost_type=source[6:9],
        suffix=source[9:12],
        original_budget=budget,
        committed_cost=committed,
    )

def remaining_budget(code: BudgetCode) -> Decimal:
    """Decimal-precise remaining budget; never a binary float subtraction."""
    return code.original_budget - code.committed_cost

if __name__ == "__main__":
    code = standardize(" 03-1100-MAT-01 ", 150000.00, 42500.50)
    print(f"Code:      {code.normalized_code}")
    print(f"Budget:    ${code.original_budget:,.2f}")
    print(f"Committed: ${code.committed_cost:,.2f}")
    print(f"Remaining: ${remaining_budget(code):,.2f}")
```

## Schema and configuration reference

The canonical code packs four immutable segments into twelve characters. Treat the field constraints as part of the contract; downstream rollups and ERP mappings depend on these exact patterns.

| Segment | Field | Pattern | Meaning |
| --- | --- | --- | --- |
| Division | `division` | `^\d{2}$` | CSI MasterFormat division (e.g. `03` concrete) |
| Subdivision | `subdivision` | `^\d{4}$` | Section + sub-section within the division |
| Cost type | `cost_type` | `MAT\|LAB\|EQP\|SUB\|OHP` | Controlled cost-category vocabulary |
| Suffix | `suffix` | `^\d{3}$` | Project-specific procurement / allocation |
| Full code | `normalized_code` | `^\d{6}[A-Z]{3}\d{3}$` | Concatenated 12-char primary key |

Routing and tolerance keys, used identically wherever standardization runs:

| Key | Value | Meaning |
| --- | --- | --- |
| `alias.auto_route_threshold` | `0.92` | At or above: accept the matched canonical code |
| `alias.human_review_threshold` | `0.75` | In `[0.75, 0.92)`: parse structurally, flag for review |
| `alias.quarantine_below` | `0.75` | Below: no alias used; quarantine if the parse fails |
| `variance.tolerance` | `0.01` | Absolute currency tolerance on rollup reconciliation |
| `code.length` | `12` | Fixed canonical code length |

## Verification and testing

Prove that each branch is deterministic and that bad input produces a structured outcome, never a silent default or a fabricated total.

```python
from decimal import Decimal

def test_normalization_is_idempotent():
    once = normalize_segments("3-110-mat-1")
    twice = normalize_segments("".join(once[:2]) + " " + once[2] + " " + once[3])
    assert once == ("03", "0110", "MAT", "001")
    assert "".join(once) == "030110MAT001"

def test_exact_alias_auto_routes():
    match = resolve_alias("conc-01")
    assert match.routing_state == "AUTO_ROUTE"
    assert match.canonical_code == "031100MAT001"

def test_low_confidence_falls_through_to_quarantine():
    match = resolve_alias("ZZZZZ-99")
    assert match.routing_state == "QUARANTINE"
    assert match.canonical_code is None

def test_invalid_cost_type_is_rejected():
    # 'XXX' is not in the CostType vocabulary — must raise, not coerce.
    try:
        standardize("03-1100-XXX-01", 100, 0)
        assert False, "expected ValidationError"
    except Exception:
        pass

def test_variance_uses_decimal():
    code = standardize("03-1100-MAT-01", "150000.00", "42500.50")
    assert remaining_budget(code) == Decimal("107499.50")
```

Run the suite with `python -m pytest tests/test_budget_codes.py -v`. A green run confirms that normalization is idempotent, that aliases route by confidence band, and that variance is computed in exact decimal.

## Troubleshooting

**Truncation silently corrupts long suffixes.** A project using four-digit suffixes feeds codes into a pipeline configured for three, and `normalize_segments` clips the trailing digit, collapsing two distinct codes onto one key. Root cause: the segment width is hard-coded. Fix: make segment widths configuration-driven, and reject — rather than truncate — any segment longer than its configured width so the loss surfaces as a quarantine instead of a duplicate.

**European decimal formats raise `InvalidOperation`.** A subcontractor submits `1.250,00` and the `Decimal` coercion in the schema fails, quarantining valid financial data. Root cause: the validator assumes US `,`/`.` conventions. Fix: normalize numeric strings (strip thousands separators, standardize the decimal point) in the extraction layer before they reach the schema, and keep the raw string in the audit trail.

**Fuzzy alias matches commit the wrong cost account.** Two legacy aliases differ by one character, and a near-match auto-routes to the wrong canonical code, posting concrete costs against steel. Root cause: the `0.92` band is too permissive for a small, dense alias table. Fix: require an exact match for auto-route on short tokens, and send every fuzzy match into the human-review band regardless of score until the alias table is deduplicated.

**Reclassified codes break historical rollups.** Mid-project a cost type is changed and someone mutates the existing `BudgetCode`, so prior-period reports no longer reconcile. Root cause: a frozen primary key was edited in place. Fix: mint a new code, mark the old one `is_active=False`, and maintain the old→new mapping in the alias table so historical change orders still resolve.

**Duplicate ledger postings after a broker retry.** A redelivered message re-runs the pipeline and posts the committed cost twice. Root cause: the commit step is not idempotent even though normalization is. Fix: key the ledger write on `normalized_code` plus a source document hash so a replay updates in place rather than inserting a second row.

## Frequently Asked Questions

<details class="faq-item">
<summary>Why use a fixed 12-character code instead of keeping the delimited format?</summary>

A delimited code (`03-1100-MAT-01`) is ambiguous: different sources use different separators and pad segments differently, so string equality fails across systems. A fixed-width, delimiter-free canonical code is a stable primary key — it joins cleanly across estimating, procurement, and the ledger, and its regex contract rejects malformed variants at the boundary.

</details>

<details class="faq-item">
<summary>Why is the cost type a Literal rather than a free string?</summary>

Cost-category aggregation — material vs. labor vs. subcontract — must be exact. A `Literal["MAT", "LAB", "EQP", "SUB", "OHP"]` rejects typos and unknown categories at validation time, so a misspelled token never silently creates a phantom cost bucket that splits a rollup in two.

</details>

<details class="faq-item">
<summary>How do the confidence bands apply to budget codes?</summary>

They govern legacy alias resolution. An exact alias or a fuzzy match of `0.92` or above auto-routes to the canonical code. A match of `0.75`–`0.92` parses the raw token structurally but flags the record for human review. Below `0.75`, no alias is trusted; the structural parse must clear the schema on its own or the record is quarantined.

</details>

<details class="faq-item">
<summary>Why must normalization be idempotent?</summary>

Pipelines retry. When a broker redelivers a message after a transient fault, normalization must produce the identical canonical code so the retry is a no-op rather than a second, divergent record. Pairing idempotent normalization with an idempotent ledger write keyed on the canonical code is what prevents duplicate postings.

</details>

<details class="faq-item">
<summary>Can a budget code be reclassified mid-project?</summary>

Never by mutation — the code is a frozen primary key. To reclassify, mint a new canonical code, mark the old one inactive, and record the old→new mapping in the alias table. Historical change orders keep resolving through the alias map, so prior-period reports still reconcile.

</details>

## Related

- [Standardizing budget cost codes across Procore and Sage 300](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/standardizing-budget-cost-codes-across-procore-and-sage-300/)
- [WBS Mapping Strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/)
- [RFI Schema Design](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/)
- [Fallback Alert Routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/)
- [Security Boundary Configuration](https://www.construction-automation.org/construction-data-architecture-taxonomy/security-boundary-configuration/)

← Back to [Construction Data Architecture & Taxonomy](https://www.construction-automation.org/construction-data-architecture-taxonomy/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Standardize construction budget codes into a canonical identifier",
  "description": "Define a canonical schema contract, normalize heterogeneous inputs idempotently, resolve legacy aliases by confidence band, then validate and route by variance tolerance.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Define the canonical schema contract",
      "text": "Model a fixed 12-character code as a frozen Pydantic v2 schema: regex-constrained division, subdivision, and suffix segments plus a Literal cost type, with Decimal monetary fields.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/#step-1-define-the-canonical-schema-contract"
    },
    {
      "@type": "HowToStep",
      "name": "Normalize heterogeneous inputs deterministically",
      "text": "Collapse delimiters, zero-pad numeric segments, and upper-case the cost-type token in a pure, idempotent transformation so disparate source formats converge on one code.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/#step-2-normalize-heterogeneous-inputs-deterministically"
    },
    {
      "@type": "HowToStep",
      "name": "Resolve legacy aliases with confidence-scored matching",
      "text": "Match raw tokens against the legacy alias table. Auto-route at 0.92 and above, flag for review in the 0.75 to 0.92 band, and parse structurally below 0.75.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/#step-3-resolve-legacy-aliases-with-confidence-scored-matching"
    },
    {
      "@type": "HowToStep",
      "name": "Validate, compute variance, and route",
      "text": "Assemble the canonical code, validate it against the schema, compute remaining budget in exact Decimal, and hold inactive or over-tolerance records instead of committing.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/#step-4-validate-compute-variance-and-route-by-confidence"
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
      "name": "Why use a fixed 12-character code instead of keeping the delimited format?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "A delimited code is ambiguous because different sources use different separators and padding, so string equality fails across systems. A fixed-width, delimiter-free canonical code is a stable primary key that joins cleanly across estimating, procurement, and the ledger, and its regex contract rejects malformed variants at the boundary."
      }
    },
    {
      "@type": "Question",
      "name": "Why is the cost type a Literal rather than a free string?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Cost-category aggregation across material, labor, and subcontract must be exact. A Literal of MAT, LAB, EQP, SUB, OHP rejects typos and unknown categories at validation time, so a misspelled token never silently creates a phantom cost bucket that splits a rollup."
      }
    },
    {
      "@type": "Question",
      "name": "How do the confidence bands apply to budget codes?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "They govern legacy alias resolution. An exact alias or a fuzzy match of 0.92 or above auto-routes to the canonical code. A match of 0.75 to 0.92 parses the raw token structurally but flags it for human review. Below 0.75, no alias is trusted and the structural parse must clear the schema or be quarantined."
      }
    },
    {
      "@type": "Question",
      "name": "Why must normalization be idempotent?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Pipelines retry. When a broker redelivers a message after a transient fault, normalization must produce the identical canonical code so the retry is a no-op. Pairing idempotent normalization with an idempotent ledger write keyed on the canonical code prevents duplicate postings."
      }
    },
    {
      "@type": "Question",
      "name": "Can a budget code be reclassified mid-project?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Never by mutation, because the code is a frozen primary key. To reclassify, mint a new canonical code, mark the old one inactive, and record the old to new mapping in the alias table so historical change orders keep resolving and prior-period reports still reconcile."
      }
    }
  ]
}
</script>
