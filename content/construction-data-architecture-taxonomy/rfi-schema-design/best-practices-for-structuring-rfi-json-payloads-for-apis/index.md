---
title: "Best practices for structuring RFI JSON payloads for APIs"
description: "Design forward-compatible RFI JSON payloads for construction APIs: flat typed envelopes, ISO 8601 timestamps, regex-bounded identifiers, Pydantic v2 validation, and confidence-gated routing that prevents silent data loss at the gateway."
slug: best-practices-for-structuring-rfi-json-payloads-for-apis
type: article
breadcrumb: "Structuring RFI JSON Payloads"
datePublished: 2025-09-18
dateModified: 2026-06-27
---

# Best practices for structuring RFI JSON payloads for APIs

This page covers exactly one design decision: how to shape the JSON payload that carries a Request for Information (RFI) across an API boundary so that a construction automation pipeline can parse and route it deterministically. The payload is the wire contract — the literal bytes a subcontractor portal, a field-capture app, or an upstream ERP sends to your ingestion gateway. When that contract is loose, the failure is rarely a loud crash; it is silent data loss: an attachment array that arrives nested two levels deeper than expected, a `status` string nobody anticipated, or a naive timestamp that drifts an SLA window by five hours. A rigid, explicitly typed envelope eliminates that ambiguity at the boundary so downstream cost tracking, approval routing, and field coordination run without manual reconciliation. The payload here is the over-the-wire implementation of the typed model defined in [RFI schema design](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/), and it lives inside the broader [construction data architecture and taxonomy](https://www.construction-automation.org/construction-data-architecture-taxonomy/) that keeps field definitions consistent across platforms.

## Key rules and specification

Treat the payload as a flat, forward-compatible envelope: immutable identity at the root, references to external entities by code rather than embedded objects, and every field explicitly typed. A deeply nested payload that inlines the full project manifest or a user record forces recursive parsing, invites circular-reference errors, and bloats serialization for no downstream benefit. The constraints below are the minimum contract every inbound RFI must satisfy.

| Field | Rule / pattern | Why it matters downstream |
| --- | --- | --- |
| `schema_version` | `^v\d+\.\d+$`, required at root | Lets a consumer reject a payload newer than it understands instead of silently mishandling it |
| `rfi_number` | `^RFI-\d{4}-\d{3,5}$` | Stable identifier; powers idempotent commits and prevents duplicate routing |
| `project_uuid` | `UUID` string | Immutable project identity; never embed the project object |
| `created_at` | ISO 8601, timezone-aware | Drives SLA math; a naive timestamp corrupts breach windows across sites |
| `discipline` | enum `ARCH / STR / MEP / CIV / ELEC / PLMB` | Routes the RFI to the correct discipline lead; a free string fragments reporting |
| `status` | enum `DRAFT / OPEN / PENDING_RESPONSE / ANSWERED / CLOSED / REJECTED` | Bounds the lifecycle state machine; an unknown state stalls workflows |
| `wbs_element` | `^[A-Z]{3,5}-\d{3}-\d{2}-\d{2}$` | Allocates the RFI to a cost node; resolved against the master scope map |
| `budget_code` | `^\d{6}[A-Z]{3}\d{3}$` | Posts cost impact to a real account; ad-hoc labels break rollups |
| `attachments` | array of strings, `maxItems` bounded | A reference list, not embedded blobs; bounding prevents payload bloat |
| *(any other key)* | rejected (`extra = "forbid"`) | Unexpected fields are caught, not silently persisted |

Three rules carry the most weight. Pin a root `schema_version` so a field addition is a backward-compatible bump rather than a silent break. Keep nesting to a single level — metadata arrays such as `attachments`, `tags`, and `assignees` live at the root, and anything richer is referenced by code, not inlined. And forbid unexpected keys, because that single rule is what stops a misbehaving producer from smuggling an unvalidated field into your tracking database.

<svg viewBox="0 0 840 560" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="rfi-title rfi-desc" style="width:100%;max-width:840px;display:block;margin:0 auto;font-family:inherit;">
  <title id="rfi-title">Flat RFI JSON envelope versus a deeply nested alternative</title>
  <desc id="rfi-desc">The recommended design is a single-level RFI envelope whose root holds typed scalar fields — schema_version matching caret v digits, rfi_number, project_uuid as a UUID, created_at as timezone-aware ISO 8601, discipline and status enums, wbs_element and budget_code, and a single-level attachments array of bounded storage URIs. External entities — the project record, the user and assignee directory, and the scope and budget map — are referenced by code or UUID and fetched from their own stores, never embedded in the payload. The alternative below, shown crossed out, inlines the full project manifest, owner record, and an unbounded audit log, which forces recursive parsing, risks circular references, and bloats every message.</desc>
  <defs>
    <marker id="rfi-arr" markerWidth="9" markerHeight="9" refX="6.5" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="currentColor"/>
    </marker>
  </defs>
  <!-- top header -->
  <text x="30" y="26" font-size="14" font-weight="700" fill="currentColor">Flat envelope — reference, don't embed</text>
  <!-- flat envelope box -->
  <rect x="30" y="40" width="360" height="252" rx="10" fill="currentColor" opacity="0.05" stroke="currentColor" stroke-width="1.5"/>
  <rect x="30" y="40" width="360" height="252" rx="10" fill="none" stroke="currentColor" stroke-width="1.5"/>
  <text x="48" y="64" font-size="12.5" font-weight="700" fill="currentColor">RFIEnvelope (root) · extra = forbid</text>
  <g font-size="11" fill="currentColor">
    <text x="48" y="92"><tspan font-weight="600">schema_version</tspan> · ^v\d+\.\d+$</text>
    <text x="48" y="116"><tspan font-weight="600">rfi_number</tspan> · ^RFI-\d{4}-\d{3,5}$</text>
    <text x="48" y="140"><tspan font-weight="600">project_uuid</tspan> · UUID</text>
    <text x="48" y="164"><tspan font-weight="600">created_at</tspan> · ISO 8601, UTC</text>
    <text x="48" y="188"><tspan font-weight="600">discipline · status</tspan> · enum</text>
    <text x="48" y="212"><tspan font-weight="600">wbs_element · budget_code</tspan></text>
  </g>
  <!-- single-level attachments array -->
  <rect x="46" y="228" width="328" height="48" rx="6" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.2"/>
  <text x="60" y="248" font-size="11" font-weight="600" fill="currentColor">attachments[ ] — single level</text>
  <text x="60" y="266" font-size="10" fill="currentColor">["s3://…/sketch.pdf"] · URIs, maxItems 25</text>
  <!-- external entity boxes -->
  <rect x="480" y="70" width="330" height="54" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="496" y="93" font-size="11.5" font-weight="700" fill="currentColor">Project record</text>
  <text x="496" y="111" font-size="10" fill="currentColor">fetched by project_uuid</text>
  <rect x="480" y="140" width="330" height="54" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="496" y="163" font-size="11.5" font-weight="700" fill="currentColor">User / assignee directory</text>
  <text x="496" y="181" font-size="10" fill="currentColor">fetched by code</text>
  <rect x="480" y="212" width="330" height="54" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="496" y="235" font-size="11.5" font-weight="700" fill="currentColor">Scope &amp; budget map</text>
  <text x="496" y="253" font-size="10" fill="currentColor">resolves wbs_element · budget_code</text>
  <!-- reference arrows -->
  <path d="M390,140 C436,140 440,97 476,97" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#rfi-arr)"/>
  <path d="M390,180 L476,167" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#rfi-arr)"/>
  <path d="M390,212 C436,212 440,239 476,239" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#rfi-arr)"/>
  <text x="420" y="306" text-anchor="middle" font-size="10.5" font-style="italic" fill="currentColor">External entities referenced by code / UUID — never embedded in the payload</text>
  <!-- divider -->
  <line x1="30" y1="328" x2="810" y2="328" stroke="currentColor" stroke-width="1" opacity="0.3"/>
  <!-- bottom: nested anti-pattern -->
  <text x="30" y="356" font-size="14" font-weight="700" fill="currentColor">Deeply nested — avoid</text>
  <rect x="30" y="370" width="780" height="158" rx="10" fill="currentColor" opacity="0.04" stroke="currentColor" stroke-width="1.5" stroke-dasharray="6 4"/>
  <g font-size="11" fill="currentColor" opacity="0.85">
    <text x="50" y="396">{ "rfi_number": "RFI-2026-014",</text>
    <text x="70" y="416">"project": {  "id": …, "name": …,   ← full manifest inlined</text>
    <text x="90" y="436">"phases": [ {…}, {…}, {…} ],</text>
    <text x="90" y="456">"owner": { "user": {…}, "roles": [ … ] } },   ← user object inlined</text>
    <text x="70" y="476">"audit_log": [ {…}, {…}, {…}, … ]   ← unbounded history</text>
    <text x="50" y="496">}</text>
  </g>
  <text x="50" y="518" font-size="10.5" font-style="italic" fill="currentColor">recursive parsing · circular-reference risk · serialization bloat</text>
  <!-- cross-out -->
  <line x1="42" y1="378" x2="798" y2="520" stroke="currentColor" stroke-width="2.5" opacity="0.55"/>
  <line x1="798" y1="378" x2="42" y2="520" stroke="currentColor" stroke-width="2.5" opacity="0.55"/>
</svg>

## Production payload contract and validation

Validate the envelope at the gateway with a type-aware model, not with dictionary key lookups. The snippet below defines the canonical Pydantic v2 contract, coerces timestamps to timezone-aware UTC at the boundary, aggregates every field violation for precise debugging, and routes by the site-canonical confidence bands — at or above `0.92` the record auto-routes, `0.75`–`0.92` is held for human review, and anything below `0.75` is quarantined to a dead-letter queue rather than committed against a guessed scope. A structural validation failure overrides confidence entirely: a malformed payload is never safe to auto-route no matter how sure the producer was.

```python
from __future__ import annotations

import json
import logging
import uuid
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

logging.basicConfig(level=logging.INFO, format="%(levelname)s | %(message)s")
logger = logging.getLogger("rfi_payload")

# Controlled vocabularies travel as enums, never free strings.
Discipline = Literal["ARCH", "STR", "MEP", "CIV", "ELEC", "PLMB"]
RFIStatus = Literal["DRAFT", "OPEN", "PENDING_RESPONSE", "ANSWERED", "CLOSED", "REJECTED"]
RoutingState = Literal["AUTO_ROUTE", "HUMAN_REVIEW", "QUARANTINE"]

# Site-canonical routing bands, applied to producer/extraction confidence.
AUTO_ROUTE = 0.92
HUMAN_REVIEW = 0.75


class RFIEnvelope(BaseModel):
    """The flat, forward-compatible RFI wire contract."""

    model_config = ConfigDict(strict=True, extra="forbid")  # reject unexpected keys

    schema_version: str = Field(pattern=r"^v\d+\.\d+$")
    rfi_number: str = Field(pattern=r"^RFI-\d{4}-\d{3,5}$")
    project_uuid: uuid.UUID
    created_at: datetime
    discipline: Discipline
    status: RFIStatus
    description: str = Field(min_length=10, max_length=4000)
    # Canonical WBS element (PROJ-NNN-DIV-NN) and budget code, referenced not inlined.
    wbs_element: str | None = Field(default=None, pattern=r"^[A-Z]{3,5}-\d{3}-\d{2}-\d{2}$")
    budget_code: str | None = Field(default=None, pattern=r"^\d{6}[A-Z]{3}\d{3}$")
    cost_impact: Decimal | None = Field(default=None, ge=0, decimal_places=2)
    # Single-level metadata arrays, bounded to prevent payload bloat.
    attachments: list[str] = Field(default_factory=list, max_length=25)

    @field_validator("created_at", mode="before")
    @classmethod
    def normalize_utc(cls, v: Any) -> Any:
        """Coerce ISO 8601 strings to timezone-aware UTC; reject naive datetimes."""
        if isinstance(v, str):
            dt = datetime.fromisoformat(v.replace("Z", "+00:00"))
            if dt.tzinfo is None:
                raise ValueError("created_at must carry a timezone offset (ISO 8601)")
            return dt.astimezone(timezone.utc)
        if isinstance(v, datetime) and v.tzinfo is None:
            raise ValueError("created_at must be timezone-aware")
        return v

    @field_validator("cost_impact", mode="before")
    @classmethod
    def coerce_decimal(cls, v: Any) -> Any:
        """Coerce to Decimal at the boundary; never let a float drift a cost rollup."""
        if v is None or isinstance(v, Decimal):
            return v
        try:
            return Decimal(str(v))
        except InvalidOperation as exc:
            raise ValueError(f"invalid cost_impact: {v!r}") from exc


def parse_and_route(raw_json: str, producer_confidence: float) -> tuple[dict[str, Any], RoutingState]:
    """Validate an inbound RFI payload, then route by structural validity and confidence.

    Raises ValueError on malformed JSON or a schema violation so the caller can park
    the raw bytes in the dead-letter queue instead of committing a guessed record.
    """
    try:
        payload = json.loads(raw_json)
    except json.JSONDecodeError as exc:
        logger.error("Malformed JSON at pos %s: %s", exc.pos, exc.msg)
        raise ValueError("invalid JSON syntax in RFI payload") from exc

    try:
        record = RFIEnvelope.model_validate(payload)
    except ValidationError as exc:
        # Aggregate every field-level error for one-pass debugging, not just the first.
        logger.error("Schema validation failed: %s", exc.json())
        raise ValueError("payload violates RFI schema contract") from exc

    # Structural validity gates routing: a clean record then routes by confidence.
    if producer_confidence >= AUTO_ROUTE:
        state: RoutingState = "AUTO_ROUTE"
    elif producer_confidence >= HUMAN_REVIEW:
        state = "HUMAN_REVIEW"
    else:
        state = "QUARANTINE"

    logger.info("RFI %s validated -> %s", record.rfi_number, state)
    return record.model_dump(mode="json"), state


if __name__ == "__main__":
    sample = json.dumps(
        {
            "schema_version": "v1.0",
            "rfi_number": "RFI-2026-014",
            "project_uuid": str(uuid.uuid4()),
            "created_at": "2026-06-27T14:30:00-05:00",
            "discipline": "ELEC",
            "status": "OPEN",
            "description": "Confirm conduit routing at Level 3 east core.",
            "wbs_element": "TWR-103-09-02",
            "budget_code": "260000SUB014",
            "cost_impact": "31500.00",
            "attachments": ["s3://rfi-docs/RFI-2026-014/sketch.pdf"],
        }
    )
    clean, routing = parse_and_route(sample, producer_confidence=0.95)
    print(f"{clean['rfi_number']} -> {routing}")
```

The envelope serializes back out with `model_dump(mode="json")`, which renders the `UUID`, `datetime`, and `Decimal` types as JSON-native strings and numbers — so the same contract is both the validator on ingest and the canonical shape on the way to the tracking ledger.

## Common mistakes and gotchas

- **Deeply nested envelopes that inline external entities.** Embedding the full project manifest, the submitting user object, or a historical audit log inside the RFI forces recursive parsing, risks circular-reference errors during serialization, and balloons every message. Reference those entities by `project_uuid` or code and keep metadata arrays at the root; the consumer hydrates what it needs from its own store.
- **Naive timestamps causing cross-site routing failures.** A portal that emits `2026-06-27T14:30:00` with no offset looks valid but silently anchors to whatever zone the parser assumes. Across project sites in different time zones, that drifts SLA windows and can compute a negative time-to-breach. Reject naive datetimes at the boundary and normalize every `created_at` to UTC, as the validator above does, while preserving the original offset in the audit trail.
- **Implicit type coercion on cost fields.** Letting `"$31,500"` or a bare float flow into the cost field either bounces a valid RFI or, worse, a "helpful" `float(x or 0)` fallback turns an unparseable amount into `0` and understates a change-order exposure. Coerce monetary values to `Decimal` in a `field_validator(mode="before")` and let a genuinely empty value become `null`, never zero — this is the same discipline that keeps [budget code standardization](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/) rollups exact.

## Integration pointer

This payload contract is the gateway-side bookend of the ingestion pipeline. The fields validated here are the same ones that the [JSON Schema validation gate](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/validating-extracted-rfi-fields-against-custom-json-schemas/) re-asserts on records lifted from documents — keep the envelope and that schema in lockstep so the API gateway and the [schema validation rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/) layer never disagree about what a valid RFI looks like. Once validated, the `wbs_element` routes the RFI into [WBS mapping strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/) for cost allocation, while quarantined and SLA-breached payloads hand off to [fallback alert routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/) rather than blocking the gateway. When a portal pushes RFIs in bursts during a bid period, the validated envelopes feed the [async batching workflows](https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/) that absorb the spike without dropping records.

## Frequently asked questions

<details class="faq-item">
<summary>Why put <code>schema_version</code> at the payload root?</summary>

Construction projects run for years and the integrations around them change underneath the data. A root `schema_version` lets a consumer detect exactly which contract a payload was written against, so adding an optional field or tightening a pattern is a backward-compatible bump rather than a silent break. Consumers should reject a payload whose major version exceeds the baseline they support instead of guessing at unknown fields.

</details>

<details class="faq-item">
<summary>Should attachments be embedded in the payload or referenced?</summary>

Reference them. Embedding base64 blobs bloats every message, blows past gateway size limits, and makes retries expensive. Carry a bounded array of storage URIs or document IDs at the root and let the consumer fetch the bytes from object storage on demand. Bounding the array with `max_length` also caps memory use during batch processing.

</details>

<details class="faq-item">
<summary>Why forbid unexpected keys instead of ignoring them?</summary>

Silently ignoring extra keys lets a misbehaving producer ship an unvalidated field that a downstream consumer doing a `SELECT *` will eventually trust. Setting `extra="forbid"` (the same intent as `additionalProperties: false` in JSON Schema) turns that into an explicit, debuggable rejection at the boundary, which is far cheaper than tracing a phantom field through the tracking database months later.

</details>

<details class="faq-item">
<summary>What should the gateway do when validation fails?</summary>

Fail fast and quarantine, never auto-correct a structural violation. Log the exact raw bytes received, aggregate the full set of field errors with `ValidationError.json()` so a coordinator sees every problem in one pass, then push the raw payload plus the error metadata to a dead-letter queue and alert the integration team. Reserve auto-correction for known reversible normalizations such as stripping a currency symbol.

</details>

<details class="faq-item">
<summary>How do the confidence bands apply to an API payload?</summary>

A structurally valid envelope still carries a producer or extraction confidence score. At or above `0.92` the record auto-routes; `0.75`–`0.92` resolves but is flagged for human review; below `0.75` it is quarantined. Structural validity is the prior gate — a schema violation quarantines regardless of confidence, because a malformed record is never safe to auto-route.

</details>

## Related

- [RFI Schema Design](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/) — the typed model this wire contract implements
- [Validating extracted RFI fields against custom JSON schemas](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/validating-extracted-rfi-fields-against-custom-json-schemas/) — the document-side gate that mirrors this envelope
- [WBS Mapping Strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/) — where the validated `wbs_element` allocates cost
- [Budget Code Standardization](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/) — the canonical cost vocabulary the `budget_code` references
- [Fallback Alert Routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/) — where quarantined and SLA-breached payloads hand off

← Back to [RFI Schema Design](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  "itemListElement": [
    {
      "@type": "ListItem",
      "position": 1,
      "name": "Construction Data Architecture & Taxonomy",
      "item": "https://www.construction-automation.org/construction-data-architecture-taxonomy/"
    },
    {
      "@type": "ListItem",
      "position": 2,
      "name": "RFI Schema Design",
      "item": "https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/"
    },
    {
      "@type": "ListItem",
      "position": 3,
      "name": "Structuring RFI JSON Payloads",
      "item": "https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/best-practices-for-structuring-rfi-json-payloads-for-apis/"
    }
  ]
}
</script>

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "Article",
  "headline": "Best practices for structuring RFI JSON payloads for APIs",
  "description": "Design forward-compatible RFI JSON payloads for construction APIs: flat typed envelopes, ISO 8601 timestamps, regex-bounded identifiers, Pydantic v2 validation, and confidence-gated routing.",
  "datePublished": "2025-09-18",
  "dateModified": "2026-06-27",
  "mainEntityOfPage": "https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/best-practices-for-structuring-rfi-json-payloads-for-apis/"
}
</script>

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Structure an RFI JSON payload for a construction API",
  "description": "Define a flat, forward-compatible RFI envelope, validate it with a typed Pydantic v2 model, coerce timestamps and cost to safe types, then route by structural validity and confidence.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Design a flat, forward-compatible envelope",
      "text": "Keep identity fields at the root, reference external entities by code or UUID instead of embedding them, pin a root schema_version, and bound metadata arrays to a single nesting level.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/best-practices-for-structuring-rfi-json-payloads-for-apis/#key-rules-and-specification"
    },
    {
      "@type": "HowToStep",
      "name": "Validate the payload at the gateway",
      "text": "Model the envelope as a strict Pydantic v2 contract with regex-bounded identifiers, enum disciplines and statuses, and extra=forbid, then aggregate every field violation rather than failing on the first.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/best-practices-for-structuring-rfi-json-payloads-for-apis/#production-payload-contract-and-validation"
    },
    {
      "@type": "HowToStep",
      "name": "Coerce timestamps and cost to safe types",
      "text": "Normalize created_at to timezone-aware UTC and reject naive datetimes, and coerce cost_impact to Decimal at the boundary so a float never drifts a cost rollup.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/best-practices-for-structuring-rfi-json-payloads-for-apis/#production-payload-contract-and-validation"
    },
    {
      "@type": "HowToStep",
      "name": "Route by structural validity then confidence",
      "text": "Quarantine any schema violation regardless of confidence; for a clean envelope auto-route at 0.92 or above, send 0.75 to 0.92 to human review, and quarantine below 0.75.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/best-practices-for-structuring-rfi-json-payloads-for-apis/#production-payload-contract-and-validation"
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
      "name": "Why put schema_version at the payload root?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Construction projects run for years and integrations change underneath the data. A root schema_version lets a consumer detect which contract a payload was written against, so adding an optional field or tightening a pattern is a backward-compatible bump rather than a silent break. Consumers should reject a payload newer than the baseline they support."
      }
    },
    {
      "@type": "Question",
      "name": "Should attachments be embedded in the payload or referenced?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Reference them. Embedding base64 blobs bloats every message and blows past gateway size limits. Carry a bounded array of storage URIs or document IDs at the root and let the consumer fetch the bytes from object storage. Bounding the array with max_length also caps memory use during batch processing."
      }
    },
    {
      "@type": "Question",
      "name": "Why forbid unexpected keys instead of ignoring them?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Silently ignoring extra keys lets a producer ship an unvalidated field that a downstream consumer will eventually trust. Setting extra=forbid, the same intent as additionalProperties false in JSON Schema, turns that into an explicit rejection at the boundary, far cheaper than tracing a phantom field through the database later."
      }
    },
    {
      "@type": "Question",
      "name": "What should the gateway do when validation fails?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Fail fast and quarantine, never auto-correct a structural violation. Log the raw bytes, aggregate the full set of field errors so a coordinator sees every problem in one pass, then push the raw payload and error metadata to a dead-letter queue and alert the integration team. Reserve auto-correction for known reversible normalizations like stripping a currency symbol."
      }
    },
    {
      "@type": "Question",
      "name": "How do the confidence bands apply to an API payload?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "A structurally valid envelope still carries a producer or extraction confidence score. At or above 0.92 it auto-routes, 0.75 to 0.92 is flagged for human review, and below 0.75 it is quarantined. Structural validity is the prior gate: a schema violation quarantines regardless of confidence."
      }
    }
  ]
}
</script>
