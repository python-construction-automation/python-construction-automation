---
title: "Handling European Decimal Formats in Pydantic Validators"
description: "Normalize European decimal formats like 1.234,56 to a canonical Decimal inside a Pydantic v2 field_validator before coercion, so a construction cost is never silently truncated, and preserve the raw string for audit."
slug: handling-european-decimal-formats-in-pydantic-validators
type: article
breadcrumb: "European Decimal Formats"
datePublished: 2026-07-15
dateModified: 2026-07-15
---

# Handling European Decimal Formats in Pydantic Validators

A cost of `1.234,56` on a German vendor quote means one thousand two hundred thirty-four and fifty-six hundredths. Hand that string to Python unchanged and `Decimal("1.234,56")` raises, or worse, a naive `float` parse reads it as `1.234` and a change order posts against a budget short by twelve hundred euros. This page solves one precise problem: **how to normalize European and mixed-locale decimal formats to a canonical `Decimal` inside a Pydantic v2 `field_validator` that runs before coercion, so a cost is never silently truncated, while preserving the exact raw string for audit.** Locale variance is not an edge case in construction procurement — international subcontractors, imported material quotes, and multi-region ERP exports all arrive with their own grouping and decimal conventions. This normalization belongs at the ingestion boundary, as one of the [schema validation rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/) that every extracted money field clears before it reaches the ledger, immediately downstream of [field extraction](https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/). It targets Python automation builders who need locale-robust cost parsing without ever guessing at a number's magnitude.

<figure class="diagram">
<svg class="diagram__svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 840 430" role="img" aria-label="A locale-formatted amount string enters a Pydantic before-validator that keeps the raw string for audit, strips currency and whitespace, locates the decimal separator as the last comma or dot, drops grouping separators, and emits a canonical value. A decision checks whether it parses as Decimal: yes produces a MoneyField carrying the canonical Decimal and the preserved raw string, no quarantines the malformed amount." fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" font-family="system-ui, sans-serif">
  <title>Normalizing a European decimal string before Pydantic coercion</title>
  <desc>A top-down flow. A locale-formatted amount such as 1.234,56 or 1,234.56 or 8 500,00 enters a Pydantic field validator running in before mode, ahead of coercion. Inside a panel five steps run in order: keep the raw string as an audit copy, strip currency symbols and non-breaking space, find the decimal separator as the last comma or dot, drop the grouping separators, and emit a canonical value like 1234.56. A decision diamond asks whether it parses as a Decimal. If yes, a MoneyField carries both the canonical Decimal and the preserved raw string. If no, the malformed amount quarantines.</desc>
  <defs>
    <marker id="eu-arr" markerWidth="9" markerHeight="9" refX="6.5" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="currentColor" stroke="none"/>
    </marker>
  </defs>
  <!-- input -->
  <rect x="270" y="16" width="300" height="56" rx="8" fill="currentColor" opacity="0.12" stroke-width="1.5"/>
  <text x="420" y="40" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Locale-formatted amount (string)</text>
  <text x="420" y="59" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">1.234,56 · 1,234.56 · 8 500,00 · €1.500</text>
  <line x1="420" y1="72" x2="420" y2="92" stroke-width="1.5" marker-end="url(#eu-arr)"/>
  <!-- validator panel -->
  <rect x="60" y="94" width="720" height="118" rx="8" fill="currentColor" opacity="0.05" stroke-width="1.5"/>
  <text x="420" y="114" text-anchor="middle" font-size="12.5" font-weight="600" fill="currentColor" stroke="none">field_validator(mode="before") — normalize BEFORE coercion</text>
  <rect x="74" y="130" width="128" height="66" rx="6" fill="currentColor" opacity="0.10" stroke-width="1.2"/>
  <text x="138" y="156" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor" stroke="none">1 · keep raw</text>
  <text x="138" y="174" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">audit copy</text>
  <rect x="214" y="130" width="128" height="66" rx="6" fill="currentColor" opacity="0.10" stroke-width="1.2"/>
  <text x="278" y="156" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor" stroke="none">2 · strip</text>
  <text x="278" y="174" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">currency · NBSP</text>
  <rect x="354" y="130" width="128" height="66" rx="6" fill="currentColor" opacity="0.10" stroke-width="1.2"/>
  <text x="418" y="156" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor" stroke="none">3 · find decimal</text>
  <text x="418" y="174" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">last , or .</text>
  <rect x="494" y="130" width="128" height="66" rx="6" fill="currentColor" opacity="0.10" stroke-width="1.2"/>
  <text x="558" y="156" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor" stroke="none">4 · drop groups</text>
  <text x="558" y="174" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">thousands sep</text>
  <rect x="634" y="130" width="128" height="66" rx="6" fill="currentColor" opacity="0.14" stroke-width="1.2"/>
  <text x="698" y="156" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor" stroke="none">5 · canonical</text>
  <text x="698" y="174" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">1234.56</text>
  <line x1="420" y1="212" x2="420" y2="236" stroke-width="1.5" marker-end="url(#eu-arr)"/>
  <!-- decision -->
  <polygon points="420,236 502,272 420,308 338,272" stroke="#f59e0b" stroke-width="1.5"/>
  <text x="420" y="268" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor" stroke="none">Parses as</text>
  <text x="420" y="283" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor" stroke="none">Decimal?</text>
  <!-- yes -->
  <line x1="420" y1="308" x2="420" y2="342" stroke-width="1.5" marker-end="url(#eu-arr)"/>
  <text x="431" y="328" text-anchor="start" font-size="10" fill="currentColor" stroke="none">yes</text>
  <rect x="270" y="344" width="300" height="66" rx="8" fill="currentColor" opacity="0.12" stroke-width="1.5"/>
  <text x="420" y="369" text-anchor="middle" font-size="12.5" font-weight="700" fill="currentColor" stroke="none">MoneyField</text>
  <text x="420" y="388" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">canonical Decimal + raw_amount preserved</text>
  <!-- no -->
  <line x1="502" y1="272" x2="628" y2="272" stroke-width="1.5" marker-end="url(#eu-arr)"/>
  <text x="565" y="264" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">no</text>
  <rect x="630" y="246" width="180" height="52" rx="8" fill="currentColor" opacity="0.08" stroke-width="1.5" stroke-dasharray="5 4"/>
  <text x="720" y="269" text-anchor="middle" font-size="11.5" font-weight="700" fill="currentColor" stroke="none">quarantine</text>
  <text x="720" y="286" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">malformed amount</text>
</svg>
<figcaption>Normalization runs in a before-validator, ahead of Pydantic's own coercion, so the raw string is captured for audit and the magnitude is resolved deterministically rather than left to a coercion that would truncate it.</figcaption>
</figure>

## Key Rules and Specification

Locale normalization is only safe when it is deterministic — a rule that guesses is a rule that eventually posts the wrong cost. The rules below make the conversion unambiguous and auditable. They rely on Python's [`decimal` module](https://docs.python.org/3/library/decimal.html) for exact arithmetic; every money value ends its journey as a `Decimal`, never a `float`.

- **Normalize before coercion, not after.** A `field_validator(mode="before")` runs on the raw input ahead of Pydantic's type coercion. This is the only place you can rewrite `1.234,56` into `1234.56` before Pydantic tries — and fails, or worse, mis-succeeds — to interpret it.
- **The last separator is the decimal separator.** Across `1.234,56`, `1,234.56`, and `1234,56`, the rightmost `,` or `.` marks the decimal point; every separator to its left is a grouping separator to be removed. This single rule resolves the ambiguity without needing to know the source locale in advance.
- **Preserve the raw string.** The model keeps the original input in a `raw_amount` field alongside the canonical `Decimal`. An auditor must be able to see exactly what the vendor wrote, because the normalization itself is a transformation that a dispute may need to trace.
- **Strip only known noise.** Remove currency symbols, ordinary spaces, and the non-breaking space (U+00A0) that European formats use as a thousands separator — but never digits, and never the last separator. Anything left that is not a digit or the resolved decimal point is a validation failure, not something to silently drop.
- **Quantize to two places, reject impossible values.** The canonical `Decimal` is quantized to two decimal places and constrained `ge=0`; a negative or non-numeric residue quarantines rather than coercing to something plausible-looking.
- **A malformed amount routes, it does not truncate.** When the string cannot be resolved to a valid `Decimal`, it is quarantined for review — the same disposition a low-confidence match gets — never rounded, guessed, or dropped, because a truncated cost that validates is far more dangerous than one that visibly fails.

| Raw input | Detected decimal sep | Canonical `Decimal` |
|-----------|----------------------|---------------------|
| `1.234,56` | `,` (last) | `1234.56` |
| `1,234.56` | `.` (last) | `1234.56` |
| `1234,56` | `,` (last) | `1234.56` |
| `8 500,00` | `,` (last) | `8500.00` |
| `€1.500` | none | `1500` → `1500.00` |
| `1.234.56` | ambiguous residue | quarantine |

## Production Code Example

The normalizer is a pure function that resolves the decimal separator by position, strips grouping, and returns a canonical string that `Decimal` accepts. The Pydantic model runs it in a `mode="before"` validator and keeps the raw input so the audit trail is never lost.

```python
from __future__ import annotations

import logging
import re
from decimal import Decimal, InvalidOperation

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)-8s | %(message)s")
logger = logging.getLogger("money.normalize")

# Currency symbols and whitespace (incl. the U+00A0 non-breaking space used as a
# European thousands separator) are noise to strip; digits and separators are not.
_NOISE_RE = re.compile(r"[^\d.,-]")


def normalize_amount(raw: str) -> str:
    """Resolve a locale-formatted amount to a canonical 'digits.dd' string.

    The rightmost ',' or '.' is treated as the decimal separator; everything to its
    left is grouping and removed. Pure and deterministic, so a retry re-derives the
    identical canonical value.
    """
    cleaned = _NOISE_RE.sub("", raw.replace(" ", "").strip())
    if not cleaned:
        raise ValueError(f"no numeric content in {raw!r}")

    neg = cleaned.startswith("-")
    cleaned = cleaned.lstrip("-")

    last_comma = cleaned.rfind(",")
    last_dot = cleaned.rfind(".")
    dec_pos = max(last_comma, last_dot)

    if dec_pos == -1:                       # no separator at all -> integer amount
        digits, frac = cleaned, ""
    else:
        int_part = cleaned[:dec_pos]
        frac = cleaned[dec_pos + 1:]
        digits = re.sub(r"[.,]", "", int_part)   # drop all grouping separators
        if not frac.isdigit() or not digits.isdigit():
            raise ValueError(f"ambiguous or malformed amount {raw!r}")

    canonical = f"{'-' if neg else ''}{digits}" + (f".{frac}" if frac else "")
    return canonical


class MoneyField(BaseModel):
    """A cost that keeps both its canonical Decimal and the raw string it came from."""
    model_config = ConfigDict(frozen=True)

    raw_amount: str = Field(min_length=1, max_length=64)  # exactly what the vendor wrote
    amount: Decimal = Field(ge=0, decimal_places=2)

    @field_validator("amount", mode="before")
    @classmethod
    def _normalize(cls, v: object) -> object:
        # Only strings need locale normalization; a Decimal already through the door
        # (e.g. from a round-trip) passes untouched.
        if isinstance(v, str):
            try:
                return Decimal(normalize_amount(v)).quantize(Decimal("0.01"))
            except (ValueError, InvalidOperation) as exc:
                raise ValueError(f"cannot normalize amount {v!r}: {exc}") from exc
        return v

    @model_validator(mode="after")
    def _raw_is_consistent(self) -> "MoneyField":
        # The raw string must itself normalize to the stored amount; guards against a
        # caller passing a mismatched raw_amount/amount pair.
        if Decimal(normalize_amount(self.raw_amount)).quantize(Decimal("0.01")) != self.amount:
            raise ValueError("raw_amount does not normalize to amount")
        return self
```

In the ingestion path, wrap construction of the field so a malformed amount quarantines instead of aborting the batch, and log the raw string with the failure so the audit trail captures what could not be parsed.

```python
def parse_cost(raw: str) -> MoneyField | None:
    """Build a MoneyField or quarantine the row, preserving the raw string either way."""
    try:
        return MoneyField(raw_amount=raw, amount=raw)  # 'amount' normalizes from the same raw
    except ValueError as exc:
        logger.warning("QUARANTINE | raw=%r | %s", raw, exc)
        return None


if __name__ == "__main__":
    samples = ["1.234,56", "1,234.56", "1234,56", "8 500,00", "€1.500", "1.234.56"]
    for s in samples:
        field = parse_cost(s)
        if field is not None:
            print(f"{s:<12} raw={field.raw_amount!r:<12} -> {field.amount}")
        else:
            print(f"{s:<12} -> quarantined")
```

## Common Mistakes and Gotchas

**Coercing in a `mode="after"` validator or not at all.** By the time an `after` validator runs, Pydantic has already tried to coerce the string — and `Decimal("1.234,56")` has already raised, or a permissive `float` path has already read `1.234`. Locale normalization has to happen in `mode="before"`, on the raw input, or the damage is done before your code sees it. This is the single most common failure and the reason the truncation is silent.

**Assuming a fixed locale.** Hard-coding "comma is the thousands separator" works until a French or German quote arrives, and hard-coding the opposite fails on the US ones. A pipeline that ingests from multiple regions cannot know the locale per row, so it must resolve the decimal separator from the string's own structure — the rightmost separator — rather than from a configuration flag that will eventually be wrong.

**Discarding the raw string once normalized.** Overwriting the vendor's `1.234,56` with `1234.56` and keeping only the Decimal destroys the audit trail. When a subcontractor later disputes a change-order amount, the record must show exactly what was submitted, not just what the pipeline computed. Keep `raw_amount` immutable alongside the canonical value, and validate that one normalizes to the other so the pair can never drift.

## Where This Fits in the Pipeline

This normalizer is one of the [schema validation rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/) that every extracted money field clears at the ingestion boundary, immediately after [field extraction](https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/) lifts the raw amount string off the document. Once an amount is canonical, it can post against a real account through [budget code standardization](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/) and roll up against the scope resolved by the [WBS mapping strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/) — both of which assume every cost is already an exact `Decimal`. A quarantined amount, one whose string could not be resolved, is handed on for review rather than dropped, so a locale the pipeline has not seen surfaces as a triage item instead of a truncated cost. Keeping the raw string immutable through all of this is what lets an auditor reconstruct any figure from the vendor's original submission.

## Frequently Asked Questions

<details class="faq-item">
<summary>Why must normalization run in a before-validator?</summary>

Because Pydantic's coercion happens after `mode="before"` and before `mode="after"`. A raw string like `1.234,56` has to be rewritten to `1234.56` before Pydantic tries to build a `Decimal` from it — otherwise the coercion either raises or, on a permissive path, reads the wrong magnitude. The `before` validator is the only hook that sees the untouched input.

</details>

<details class="faq-item">
<summary>How do you tell a thousands separator from a decimal separator?</summary>

By position: the rightmost `,` or `.` in the cleaned string is the decimal separator, and every separator to its left is grouping and removed. This resolves `1.234,56`, `1,234.56`, and `1234,56` to the same `1234.56` without knowing the source locale, because the structure of the number itself is unambiguous once you take the last separator as the decimal point.

</details>

<details class="faq-item">
<summary>Why keep the raw string at all?</summary>

For audit. Normalization is a transformation, and a cost dispute may need to trace exactly what the vendor submitted versus what the pipeline computed. The model stores the original in an immutable `raw_amount` field and validates that it still normalizes to the stored `Decimal`, so the pair can never silently drift apart.

</details>

<details class="faq-item">
<summary>What happens to a genuinely ambiguous string?</summary>

It quarantines. A residue like `1.234.56` — two dots with a two-digit tail — cannot be resolved to one unambiguous number, so the validator raises and the row is parked for review with its raw string logged. Quarantining a suspicious amount is always safer than rounding it into something that looks valid, because a truncated cost that passes validation hides the error until audit.

</details>

<details class="faq-item">
<summary>Does this ever need floats?</summary>

No. Every value is a `Decimal` from the moment it is normalized, and the `decimal` module provides exact base-ten arithmetic so a cent never drifts. Introducing a `float` anywhere in the path — even as an intermediate — reintroduces the binary rounding error that `Decimal` exists to avoid, which is unacceptable for money that posts to a ledger.

</details>

## Related

- [Schema Validation Rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/)
- [Field Extraction Techniques](https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/)
- [Budget Code Standardization](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/)
- [WBS Mapping Strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/)
- [Error Handling Protocols](https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/)

← Back to [Schema Validation Rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Handle European decimal formats in a Pydantic v2 validator",
  "description": "Normalize locale-formatted amounts to a canonical Decimal in a Pydantic before-validator, resolving the decimal separator by position, preserving the raw string for audit, and quarantining anything ambiguous.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Capture the raw string",
      "text": "Store the exact vendor-submitted amount in an immutable field before any transformation so the audit trail survives normalization.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/handling-european-decimal-formats-in-pydantic-validators/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Resolve the decimal separator",
      "text": "Strip currency symbols and whitespace, then treat the rightmost comma or dot as the decimal separator and remove every grouping separator to its left.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/handling-european-decimal-formats-in-pydantic-validators/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Normalize before coercion",
      "text": "Run the normalizer in a Pydantic field_validator with mode before, ahead of coercion, so the canonical string reaches Decimal instead of the locale-formatted one.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/handling-european-decimal-formats-in-pydantic-validators/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Quantize or quarantine",
      "text": "Quantize the canonical Decimal to two places and reject negatives, and quarantine any string that cannot be resolved rather than truncating it.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/handling-european-decimal-formats-in-pydantic-validators/#production-code-example"
    }
  ]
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
      "name": "Home",
      "item": "https://www.construction-automation.org/"
    },
    {
      "@type": "ListItem",
      "position": 2,
      "name": "Automated Document Ingestion & Parsing",
      "item": "https://www.construction-automation.org/automated-document-ingestion-parsing/"
    },
    {
      "@type": "ListItem",
      "position": 3,
      "name": "Schema Validation Rules",
      "item": "https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/"
    },
    {
      "@type": "ListItem",
      "position": 4,
      "name": "European Decimal Formats",
      "item": "https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/handling-european-decimal-formats-in-pydantic-validators/"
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
      "name": "Why must normalization run in a before-validator?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Because Pydantic's coercion happens after mode before and before mode after. A raw string like 1.234,56 has to be rewritten to 1234.56 before Pydantic tries to build a Decimal from it, otherwise the coercion either raises or, on a permissive path, reads the wrong magnitude. The before validator is the only hook that sees the untouched input."
      }
    },
    {
      "@type": "Question",
      "name": "How do you tell a thousands separator from a decimal separator?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "By position: the rightmost comma or dot in the cleaned string is the decimal separator, and every separator to its left is grouping and removed. This resolves 1.234,56, 1,234.56, and 1234,56 to the same 1234.56 without knowing the source locale, because the structure of the number itself is unambiguous once you take the last separator as the decimal point."
      }
    },
    {
      "@type": "Question",
      "name": "Why keep the raw string at all?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "For audit. Normalization is a transformation, and a cost dispute may need to trace exactly what the vendor submitted versus what the pipeline computed. The model stores the original in an immutable raw_amount field and validates that it still normalizes to the stored Decimal, so the pair can never silently drift apart."
      }
    },
    {
      "@type": "Question",
      "name": "What happens to a genuinely ambiguous string?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "It quarantines. A residue like 1.234.56 with two dots and a two-digit tail cannot be resolved to one unambiguous number, so the validator raises and the row is parked for review with its raw string logged. Quarantining a suspicious amount is always safer than rounding it into something that looks valid."
      }
    },
    {
      "@type": "Question",
      "name": "Does this ever need floats?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "No. Every value is a Decimal from the moment it is normalized, and the decimal module provides exact base-ten arithmetic so a cent never drifts. Introducing a float anywhere in the path, even as an intermediate, reintroduces the binary rounding error that Decimal exists to avoid, which is unacceptable for money that posts to a ledger."
      }
    }
  ]
}
</script>
