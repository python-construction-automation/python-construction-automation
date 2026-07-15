---
title: "Validating extracted RFI fields against custom JSON schemas"
description: "Validate OCR-extracted RFI fields against a custom JSON Schema in Python — RFI number patterns, MasterFormat sections, status enums, currency normalization, and confidence-based routing."
slug: validating-extracted-rfi-fields-against-custom-json-schemas
type: article
breadcrumb: "Validating Extracted RFI Fields"
datePublished: 2025-09-23
dateModified: 2026-06-27
---

# Validating extracted RFI fields against custom JSON schemas

Automated ingestion pulls Request for Information (RFI) data out of PDFs, scanned submittals, and field-captured forms, but the extracted payload almost never arrives clean. Raw OCR routinely emits type mismatches, truncated strings, malformed dates, currency strings where a number belongs, and outright hallucinated fields that no template produced. This page covers exactly one slice of the pipeline: how to validate that extracted RFI dictionary against a *custom JSON Schema* — a language-agnostic contract that encodes construction-specific rules — so a structurally broken record is caught and quarantined before it can drift a cost ledger or misroute an approval. A generic "is this a string?" check is not enough here; the validation layer has to know that `RFI-2026-00123` is a legal identifier and `RFI #123` is not, that `03 30 00` is a real [CSI MasterFormat](https://www.csiresources.org/standards/masterformat) section and `concrete` is not. This is the gate every record must clear before it enters the broader [schema validation rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/) layer and, beyond it, the [automated document ingestion and parsing](https://www.construction-automation.org/automated-document-ingestion-parsing/) pipeline.

## Key rules and specification

Author the contract so each construction constraint is an explicit, testable rule rather than a loose `string` type. The table below is the minimum viable RFI contract; treat `additionalProperties: false` as non-negotiable, because that single rule is what rejects hallucinated OCR artifacts.

| Field | Rule | Why it matters downstream |
| --- | --- | --- |
| `rfi_number` | `^RFI-\d{4}-\d{3,5}$` | Project-standard identifier; prevents duplicate routing and broken joins |
| `issue_date` / `due_date` | JSON Schema `format: date` (ISO 8601) | Rejects impossible calendar values (e.g. `2026-02-30`) before they reach the schedule |
| `masterformat_section` | `^\d{2} \d{2} \d{2}$` | Aligns the RFI with cost-code routing; free text breaks subcontractor assignment |
| `discipline` | enum `ARCH / STR / MEP / CIV / ELEC / PLMB` | Drives which discipline lead receives the RFI |
| `status` | enum `OPEN / PENDING_RESPONSE / ANSWERED / CLOSED / WITHDRAWN` | Bounds the lifecycle state machine; an unknown state stalls workflows |
| `cost_impact` | number, `-1,000,000 … 10,000,000`, nulls allowed | Currency strings must be normalized to a float first or rollups silently corrupt |
| `schedule_impact_days` | integer, `0 … 365` | Out-of-band values flag a likely extraction error |
| *(any other key)* | `additionalProperties: false` | Hallucinated OCR fields are rejected, not silently persisted |

Two of these rules carry more weight than the rest. The `cost_impact` rule is where extraction noise does the most damage: OCR hands you `"$12,500"`, a JSON number field expects `12500.0`, and a naive pipeline either rejects a perfectly good RFI or — worse — coerces the string to `0` and quietly understates a change-order exposure. And `additionalProperties: false` is the only rule that defends against the model inventing a `confidence_note` or `page_2_text` field that no downstream consumer expects.

## Production validation and routing

The snippet below keeps one canonical JSON Schema as the cross-service contract, validates the extracted dict against it with the `jsonschema` library (aggregating *every* violation, not just the first), and mirrors the same contract in a Pydantic v2 model that normalizes currency noise before re-asserting it. Routing follows the pipeline's canonical confidence bands: at or above `0.92` an extraction auto-routes, `0.75–0.92` goes to human review, and anything below `0.75` is quarantined — but a schema violation overrides confidence entirely, because a structurally broken record is never safe to auto-route no matter how confident the OCR was.

```python
from __future__ import annotations

import logging
from datetime import date
from typing import Any, Callable, Literal

from jsonschema import Draft202012Validator, FormatChecker
from pydantic import BaseModel, Field, field_validator

logger = logging.getLogger("construction.rfi_validation")

# --- 1. The canonical custom JSON Schema: the language-agnostic contract ---
RFI_JSON_SCHEMA: dict[str, Any] = {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "type": "object",
    "additionalProperties": False,  # reject hallucinated OCR fields outright
    "required": [
        "rfi_number", "issue_date", "masterformat_section",
        "discipline", "description", "status",
    ],
    "properties": {
        "rfi_number": {"type": "string", "pattern": r"^RFI-\d{4}-\d{3,5}$"},
        "issue_date": {"type": "string", "format": "date"},
        "due_date": {"type": "string", "format": "date"},
        # MasterFormat section number, XX XX XX (e.g. "03 30 00" cast-in-place concrete)
        "masterformat_section": {"type": "string", "pattern": r"^\d{2} \d{2} \d{2}$"},
        "discipline": {"enum": ["ARCH", "STR", "MEP", "CIV", "ELEC", "PLMB"]},
        "description": {"type": "string", "minLength": 10, "maxLength": 4000},
        "status": {"enum": ["OPEN", "PENDING_RESPONSE", "ANSWERED", "CLOSED", "WITHDRAWN"]},
        "cost_impact": {"type": ["number", "null"], "minimum": -1_000_000, "maximum": 10_000_000},
        "schedule_impact_days": {"type": ["integer", "null"], "minimum": 0, "maximum": 365},
        "attachments": {"type": "array", "items": {"type": "string", "format": "uri"}, "maxItems": 25},
    },
}

# format_checker activates "format": "date" so 2026-02-30 is rejected, not waved through.
_VALIDATOR = Draft202012Validator(RFI_JSON_SCHEMA, format_checker=FormatChecker())


def validate_against_schema(payload: dict[str, Any]) -> list[dict[str, str]]:
    """Aggregate every schema violation as a structured, routable record."""
    errors: list[dict[str, str]] = []
    for err in sorted(_VALIDATOR.iter_errors(payload), key=lambda e: list(e.absolute_path)):
        field = ".".join(str(p) for p in err.absolute_path) or "$"
        errors.append({"field": field, "rule": err.validator, "detail": err.message})
    return errors


# --- 2. Typed gateway model: normalize OCR noise, then re-assert the contract ---
class ExtractedRFI(BaseModel):
    """Pydantic v2 mirror of RFI_JSON_SCHEMA for type-safe downstream consumption."""

    model_config = {"extra": "forbid"}  # same intent as additionalProperties: false

    rfi_number: str = Field(pattern=r"^RFI-\d{4}-\d{3,5}$")
    issue_date: date
    due_date: date | None = None
    masterformat_section: str = Field(pattern=r"^\d{2} \d{2} \d{2}$")
    discipline: Literal["ARCH", "STR", "MEP", "CIV", "ELEC", "PLMB"]
    description: str = Field(min_length=10, max_length=4000)
    status: Literal["OPEN", "PENDING_RESPONSE", "ANSWERED", "CLOSED", "WITHDRAWN"]
    cost_impact: float | None = Field(default=None, ge=-1_000_000, le=10_000_000)
    schedule_impact_days: int | None = Field(default=None, ge=0, le=365)

    @field_validator("cost_impact", mode="before")
    @classmethod
    def strip_currency(cls, v: Any) -> Any:
        """OCR emits '$12,500'; coerce to float so cost rollups stay numeric, not string-zeroed."""
        if isinstance(v, str):
            cleaned = v.strip().replace(",", "").replace("$", "")
            return None if cleaned == "" else float(cleaned)
        return v


def route_extracted_rfi(
    payload: dict[str, Any],
    ocr_confidence: float,
    publish: Callable[[str], None],
) -> str:
    """Validate an extracted RFI, then route by schema result and OCR confidence."""
    # Structural validity gates everything: a broken record never auto-routes.
    schema_errors = validate_against_schema(payload)
    if schema_errors:
        logger.warning("RFI %s failed schema: %s", payload.get("rfi_number"), schema_errors)
        return "quarantine"

    if ocr_confidence >= 0.92:
        clean = ExtractedRFI.model_validate(payload)
        publish(clean.model_dump_json())  # only type-safe records reach the ledger
        logger.info("Auto-routed %s", clean.rfi_number)
        return "auto_route"
    if ocr_confidence >= 0.75:
        return "human_review"
    return "quarantine"
```

<svg viewBox="0 0 760 560" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="rfi1-title rfi1-desc" style="width:100%;max-width:760px;display:block;margin:0 auto;font-family:inherit;">
  <title id="rfi1-title">Schema-then-confidence routing for an extracted RFI record</title>
  <desc id="rfi1-desc">An extracted RFI dictionary first passes validate_against_schema. If any schema violation is found the record is quarantined as a structural failure, and this gate overrides OCR confidence entirely. A schema-clean record is then routed by its OCR confidence band: 0.92 or higher is type-checked by the Pydantic model and published to the tracking ledger as an auto-route; 0.75 to 0.92 goes to the human review queue; below 0.75 is quarantined for low confidence.</desc>
  <defs>
    <marker id="rfi1-arr" markerWidth="9" markerHeight="9" refX="6.5" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="currentColor"/>
    </marker>
  </defs>
  <!-- input -->
  <rect x="260" y="20" width="240" height="46" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="380" y="42" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor">Extracted RFI dict</text>
  <text x="380" y="58" text-anchor="middle" font-size="10.5" fill="currentColor">from field extraction</text>
  <line x1="380" y1="66" x2="380" y2="84" stroke="currentColor" stroke-width="1.5" marker-end="url(#rfi1-arr)"/>
  <!-- schema diamond -->
  <polygon points="380,86 480,120 380,154 280,120" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="380" y="116" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">validate_against_schema</text>
  <text x="380" y="131" text-anchor="middle" font-size="11" fill="currentColor">schema valid?</text>
  <!-- No -> structural quarantine -->
  <line x1="480" y1="120" x2="556" y2="120" stroke="currentColor" stroke-width="1.5" marker-end="url(#rfi1-arr)"/>
  <text x="518" y="112" text-anchor="middle" font-size="11" fill="currentColor">No</text>
  <rect x="560" y="93" width="190" height="54" rx="8" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="655" y="115" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">QUARANTINE</text>
  <text x="655" y="131" text-anchor="middle" font-size="10.5" fill="currentColor">structural violation</text>
  <text x="655" y="166" text-anchor="middle" font-size="10" fill="currentColor" opacity="0.85">overrides confidence</text>
  <!-- Yes -> confidence diamond -->
  <line x1="380" y1="154" x2="380" y2="198" stroke="currentColor" stroke-width="1.5" marker-end="url(#rfi1-arr)"/>
  <text x="392" y="176" text-anchor="start" font-size="11" fill="currentColor">Yes</text>
  <polygon points="380,200 480,240 380,280 280,240" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="380" y="237" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">OCR confidence</text>
  <text x="380" y="252" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">band</text>
  <!-- branch >=0.92 (left) -->
  <path d="M280,240 H120 V398" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#rfi1-arr)"/>
  <text x="196" y="232" text-anchor="middle" font-size="11" fill="currentColor">&#8805; 0.92</text>
  <rect x="30" y="400" width="180" height="44" rx="8" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="120" y="420" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">Pydantic</text>
  <text x="120" y="435" text-anchor="middle" font-size="11" fill="currentColor">model_validate</text>
  <line x1="120" y1="444" x2="120" y2="478" stroke="currentColor" stroke-width="1.5" marker-end="url(#rfi1-arr)"/>
  <rect x="30" y="480" width="180" height="52" rx="8" fill="currentColor" opacity="0.14" stroke="currentColor" stroke-width="1.5"/>
  <text x="120" y="501" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">Publish to ledger</text>
  <text x="120" y="517" text-anchor="middle" font-size="10.5" fill="currentColor">auto_route</text>
  <!-- branch 0.75-0.92 (middle) -->
  <path d="M380,280 V478" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#rfi1-arr)"/>
  <text x="392" y="360" text-anchor="start" font-size="11" fill="currentColor">0.75&#8211;0.92</text>
  <rect x="290" y="480" width="180" height="52" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="380" y="501" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">Human review queue</text>
  <text x="380" y="517" text-anchor="middle" font-size="10.5" fill="currentColor">human_review</text>
  <!-- branch <0.75 (right) -->
  <path d="M480,240 H660 V478" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#rfi1-arr)"/>
  <text x="576" y="232" text-anchor="middle" font-size="11" fill="currentColor">&#60; 0.75</text>
  <rect x="550" y="480" width="180" height="52" rx="8" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="640" y="501" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">Quarantine</text>
  <text x="640" y="517" text-anchor="middle" font-size="10.5" fill="currentColor">low confidence</text>
</svg>

## Common mistakes and gotchas

- **Validating string currency against a `number` field.** Leaving `"$12,500"` to hit a `number` rule throws a type error and bounces a valid RFI, while a "helpful" `float(x or 0)` fallback turns an unparseable amount into `0` and *understates* the change-order exposure that estimators are tracking. Normalize the currency string to a float in a `field_validator(mode="before")` *before* any bounds check runs, and let a genuinely empty value become `null`, not zero.
- **Stopping at the first error.** Calling `.validate()` raises on the first violation, so a coordinator fixes the `rfi_number`, resubmits, and only then discovers the bad `status` — three round trips for one document. Use `iter_errors()` to aggregate the full violation set into one structured payload the [error handling protocols](https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/) layer can act on in a single pass.
- **Forgetting `additionalProperties: false`.** Without it, a hallucinated OCR key such as `page_2_footer` passes validation and persists into the tracking database, where it confuses every consumer that did a `SELECT *`. Closing the schema is the cheapest defense against extraction noise, and it pairs with `format: date` to reject the impossible calendar dates OCR loves to invent from smudged stamps.

## Integration pointer

This validation gate sits immediately after extraction and before routing. Upstream, the bytes it inspects come from the [field extraction techniques](https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/) stage running on documents that already survived [OCR preprocessing for construction docs](https://www.construction-automation.org/automated-document-ingestion-parsing/ocr-preprocessing-for-construction-docs/); the `ocr_confidence` score that drives routing is produced there. Downstream, only schema-clean records get published, and the `masterformat_section` validated here is the key that [WBS mapping strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/) uses to allocate the RFI to a cost code. The RFI contract itself is the implementation of the field conventions defined in [RFI schema design](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/) — keep the JSON Schema and the [API payload structure](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/best-practices-for-structuring-rfi-json-payloads-for-apis/) in lockstep so the gateway and the ingestion layer never disagree about what a valid RFI looks like.

## Frequently asked questions

<details class="faq-item">
<summary>Should I write the JSON Schema by hand or generate it from the Pydantic model?</summary>

Either works, but pick one source of truth. If multiple non-Python services consume RFIs, hand-author the JSON Schema as the canonical contract and mirror it in Pydantic for the Python gateway. If Python owns the contract end to end, generate the schema with `ExtractedRFI.model_json_schema()` and publish that artifact so other services validate against exactly what your model enforces. Keeping two definitions drift-free by hand is the failure mode to avoid.
</details>

<details class="faq-item">
<summary>Why route schema failures to quarantine instead of attempting auto-correction?</summary>

A structural violation means the extraction does not match the contract, so any "fix" is a guess that can silently change contractual data — exactly the kind of cost-ledger drift the pipeline exists to prevent. Quarantine preserves the raw payload and the full aggregated error set for a document control specialist to triage. Reserve auto-correction for known, reversible normalizations (stripping a currency symbol), never for inventing missing required fields.
</details>

<details class="faq-item">
<summary>How does OCR confidence interact with schema validity?</summary>

They are independent gates and schema validity wins. A record can be high-confidence and still structurally invalid (the OCR was sure it read a bad RFI number), so validation runs first and a failure quarantines regardless of confidence. Only after a record is schema-clean does confidence decide attention: at or above 0.92 it auto-routes, 0.75 to 0.92 goes to human review, and below 0.75 it is quarantined.
</details>

<details class="faq-item">
<summary>Which JSON Schema draft should the contract target?</summary>

Use draft 2020-12 (`Draft202012Validator`) for new contracts — it is the current standard and supports the `format` assertions this gate relies on. Pin the draft explicitly via `$schema` and the matching validator class so a library upgrade cannot silently change how `format: date` or `additionalProperties` behaves. See the [python-jsonschema documentation](https://python-jsonschema.readthedocs.io/en/stable/) for enabling format checking and registering custom keywords.
</details>

## Related

- [Schema Validation Rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/) — the validation layer this gate belongs to
- [Best practices for structuring RFI JSON payloads for APIs](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/best-practices-for-structuring-rfi-json-payloads-for-apis/) — the payload contract this schema mirrors
- [Field Extraction Techniques](https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/) — the upstream stage that produces the dict validated here
- [How to map CSI MasterFormat to custom WBS codes in Python](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/how-to-map-csi-masterformat-to-custom-wbs-codes-in-python/) — what the validated MasterFormat section feeds into
- [Implementing retry logic for failed API document pulls](https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/implementing-retry-logic-for-failed-api-document-pulls/) — the network gate records pass before they reach this schema gate

← Back to [Schema Validation Rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Validating extracted RFI fields against custom JSON schemas",
  "description": "Validate OCR-extracted RFI fields against a custom JSON Schema in Python: author the contract, aggregate violations, normalize currency, and route by confidence.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Author the custom RFI JSON Schema",
      "text": "Encode construction-specific rules as a closed JSON Schema: RFI number pattern, ISO date formats, MasterFormat section pattern, discipline and status enums, bounded cost and schedule impacts, and additionalProperties false.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/validating-extracted-rfi-fields-against-custom-json-schemas/#key-rules-and-specification"
    },
    {
      "@type": "HowToStep",
      "name": "Aggregate every schema violation",
      "text": "Validate the extracted dict with Draft202012Validator.iter_errors and collect each violation as a structured field/rule/detail record instead of failing on the first error.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/validating-extracted-rfi-fields-against-custom-json-schemas/#production-validation-and-routing"
    },
    {
      "@type": "HowToStep",
      "name": "Normalize OCR noise in a typed model",
      "text": "Mirror the schema in a Pydantic v2 model that strips currency strings to floats in a field_validator before bounds checks, so cost rollups stay numeric.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/validating-extracted-rfi-fields-against-custom-json-schemas/#production-validation-and-routing"
    },
    {
      "@type": "HowToStep",
      "name": "Route by schema validity then confidence",
      "text": "Quarantine any schema violation regardless of confidence; for schema-clean records auto-route at 0.92 or higher, send 0.75 to 0.92 to human review, and quarantine below 0.75.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/validating-extracted-rfi-fields-against-custom-json-schemas/#production-validation-and-routing"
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
      "name": "Should I write the JSON Schema by hand or generate it from the Pydantic model?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Pick one source of truth. If non-Python services consume RFIs, hand-author the JSON Schema as the canonical contract and mirror it in Pydantic. If Python owns the contract end to end, generate it with model_json_schema() and publish that artifact. Avoid maintaining two definitions by hand, which drift apart."
      }
    },
    {
      "@type": "Question",
      "name": "Why route schema failures to quarantine instead of attempting auto-correction?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "A structural violation means the extraction does not match the contract, so any fix is a guess that can silently change contractual data. Quarantine preserves the raw payload and aggregated errors for triage. Reserve auto-correction for known, reversible normalizations like stripping a currency symbol, never for inventing missing required fields."
      }
    },
    {
      "@type": "Question",
      "name": "How does OCR confidence interact with schema validity?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "They are independent gates and schema validity wins. Validation runs first, so a structurally invalid record quarantines regardless of confidence. Only after a record is schema-clean does confidence decide attention: auto-route at 0.92 or higher, human review from 0.75 to 0.92, and quarantine below 0.75."
      }
    },
    {
      "@type": "Question",
      "name": "Which JSON Schema draft should the contract target?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Use draft 2020-12 with Draft202012Validator for new contracts; it is the current standard and supports the format assertions this gate relies on. Pin the draft explicitly via $schema and the matching validator class so a library upgrade cannot silently change how format or additionalProperties behaves."
      }
    }
  ]
}
</script>
