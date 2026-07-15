---
title: "Regex Patterns for Parsing Construction Cost Codes"
description: "Robust Python regex for MasterFormat, WBS, and GL account codes: anchored named-group patterns, deterministic normalization, and confidence routing that avoids catastrophic backtracking and greedy suffix capture."
slug: regex-patterns-for-parsing-construction-cost-codes
type: article
breadcrumb: "Regex for Construction Cost Codes"
datePublished: 2026-07-15
dateModified: 2026-07-15
---

# Regex Patterns for Parsing Construction Cost Codes

A construction cost code is a small string with a large blast radius: get the pattern wrong and a subcontractor's invoice posts against the wrong division, a WBS rollup double-counts, or a general-ledger account silently absorbs cost that should have been quarantined. This page solves one precise problem: **how to write anchored, named-group regular expressions that reliably parse the three code families a project pipeline actually sees — MasterFormat divisions, enterprise WBS elements, and GL account numbers — normalize each to a canonical form, and route ambiguous tokens by confidence, without the catastrophic backtracking or over-greedy suffix capture that turns a parser into a liability.** These patterns are the deterministic core of [field extraction techniques](https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/): identifiers and cost codes must be exact and auditable, so they are matched with compiled expressions rather than inferred by a probabilistic model. Every pattern here uses the standard [Python `re` module](https://docs.python.org/3/library/re.html), and the canonical shapes it emits are the same ones consumed downstream by [WBS mapping strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/) and [budget code standardization](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/). It targets Python builders who need a parser that fails loudly on a malformed code instead of matching it by accident.

<figure class="diagram">
<svg class="diagram__svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 540" role="img" aria-label="Cost-code parsing pipeline: a raw code token enters a pattern dispatcher that tries three anchored compiled patterns in priority order — MasterFormat, WBS element, and GL account — each capturing named groups. A match is normalized and tagged with its code type, then a confidence gate routes it: a canonical match auto-routes at or above 0.92, a padded or ambiguous match goes to human review between 0.75 and 0.92, and an unmatched token quarantines below 0.75." fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" font-family="system-ui, sans-serif">
  <title>Cost-code regex dispatcher and confidence routing</title>
  <desc>A top-down diagram. A raw code token enters a pattern dispatcher that tries three anchored compiled patterns in priority order. The first lane matches MasterFormat with the pattern for two-digit division, broadscope, and narrowscope. The second lane matches a WBS element with a project number, a discipline drawn from a closed set, and a sequence. The third lane matches a GL account of four digits with an optional subledger. The matching lane feeds a normalize-and-tag stage that produces a canonical code and a code type. A confidence gate then routes the result three ways: below 0.75 quarantines an unmatched token, 0.75 to 0.92 sends a padded or ambiguous match to human review, and 0.92 or above auto-routes a canonical match to the standardized code store.</desc>
  <defs>
    <marker id="rx-arr" markerWidth="9" markerHeight="9" refX="6.5" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="currentColor"/>
    </marker>
  </defs>
  <!-- input -->
  <rect x="280" y="16" width="200" height="50" rx="8" fill="currentColor" opacity="0.12" stroke-width="1.5"/>
  <text x="380" y="38" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Raw code token</text>
  <text x="380" y="56" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">033000 &#183; PROJ-014-STR-02 &#183; 5000-100</text>
  <line x1="380" y1="66" x2="380" y2="90" stroke-width="1.5" marker-end="url(#rx-arr)"/>
  <!-- dispatcher -->
  <rect x="240" y="92" width="280" height="52" rx="8" fill="currentColor" opacity="0.08" stroke-width="1.5"/>
  <text x="380" y="114" text-anchor="middle" font-size="12.5" font-weight="600" fill="currentColor" stroke="none">Pattern dispatcher</text>
  <text x="380" y="132" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">try compiled patterns &#183; first match wins</text>
  <!-- fan to lanes -->
  <line x1="380" y1="144" x2="135" y2="172" stroke-width="1.5" marker-end="url(#rx-arr)"/>
  <line x1="380" y1="144" x2="380" y2="172" stroke-width="1.5" marker-end="url(#rx-arr)"/>
  <line x1="380" y1="144" x2="625" y2="172" stroke-width="1.5" marker-end="url(#rx-arr)"/>
  <!-- lanes -->
  <g text-anchor="middle">
    <rect x="20" y="174" width="230" height="96" rx="8" fill="currentColor" opacity="0.10" stroke-width="1.5"/>
    <text x="135" y="196" font-size="12" font-weight="700" fill="currentColor" stroke="none">MasterFormat</text>
    <text x="135" y="220" font-size="10" fill="currentColor" stroke="none">^\d{2} \d{2} \d{2}$</text>
    <text x="135" y="240" font-size="9.5" fill="currentColor" stroke="none">div &#183; broad &#183; narrow</text>
    <text x="135" y="258" font-size="9.5" fill="currentColor" stroke="none">e.g. 03 30 00</text>
    <rect x="265" y="174" width="230" height="96" rx="8" fill="currentColor" opacity="0.10" stroke-width="1.5"/>
    <text x="380" y="196" font-size="12" font-weight="700" fill="currentColor" stroke="none">WBS element</text>
    <text x="380" y="220" font-size="10" fill="currentColor" stroke="none">^PROJ-\d{3}-(ARCH|STR|...)-\d{2}$</text>
    <text x="380" y="240" font-size="9.5" fill="currentColor" stroke="none">project &#183; discipline &#183; seq</text>
    <text x="380" y="258" font-size="9.5" fill="currentColor" stroke="none">e.g. PROJ-014-STR-02</text>
    <rect x="510" y="174" width="230" height="96" rx="8" fill="currentColor" opacity="0.10" stroke-width="1.5"/>
    <text x="625" y="196" font-size="12" font-weight="700" fill="currentColor" stroke="none">GL account</text>
    <text x="625" y="220" font-size="10" fill="currentColor" stroke="none">^\d{4}(?:-\d{3})?$</text>
    <text x="625" y="240" font-size="9.5" fill="currentColor" stroke="none">account &#183; optional subledger</text>
    <text x="625" y="258" font-size="9.5" fill="currentColor" stroke="none">e.g. 5000-100</text>
  </g>
  <!-- converge to normalize -->
  <line x1="135" y1="270" x2="360" y2="300" stroke-width="1.5" marker-end="url(#rx-arr)"/>
  <line x1="380" y1="270" x2="380" y2="300" stroke-width="1.5" marker-end="url(#rx-arr)"/>
  <line x1="625" y1="270" x2="400" y2="300" stroke-width="1.5" marker-end="url(#rx-arr)"/>
  <rect x="250" y="302" width="260" height="50" rx="8" fill="currentColor" opacity="0.06" stroke-width="1.5"/>
  <text x="380" y="324" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Normalize + tag code_type</text>
  <text x="380" y="342" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">canonical string &#183; named parts</text>
  <!-- fan to outputs -->
  <line x1="380" y1="352" x2="132" y2="392" stroke-width="1.5" marker-end="url(#rx-arr)"/>
  <line x1="380" y1="352" x2="380" y2="392" stroke-width="1.5" marker-end="url(#rx-arr)"/>
  <line x1="380" y1="352" x2="628" y2="392" stroke-width="1.5" marker-end="url(#rx-arr)"/>
  <!-- outputs -->
  <g text-anchor="middle">
    <rect x="20" y="394" width="224" height="70" rx="8" fill="currentColor" opacity="0.08" stroke-width="1.5" stroke-dasharray="5 4"/>
    <text x="132" y="418" font-size="12" font-weight="700" fill="currentColor" stroke="none">quarantine</text>
    <text x="132" y="436" font-size="10.5" fill="currentColor" stroke="none">no pattern matched</text>
    <text x="132" y="453" font-size="10.5" fill="currentColor" stroke="none">confidence &lt; 0.75</text>
    <rect x="268" y="394" width="224" height="70" rx="8" fill="currentColor" opacity="0.10" stroke-width="1.5"/>
    <text x="380" y="418" font-size="12" font-weight="700" fill="currentColor" stroke="none">human review</text>
    <text x="380" y="436" font-size="10.5" fill="currentColor" stroke="none">padded / ambiguous</text>
    <text x="380" y="453" font-size="10.5" fill="currentColor" stroke="none">0.75 &#8211; 0.92</text>
    <rect x="516" y="394" width="224" height="70" rx="8" fill="currentColor" opacity="0.14" stroke-width="1.5"/>
    <text x="628" y="418" font-size="12" font-weight="700" fill="currentColor" stroke="none">auto-route</text>
    <text x="628" y="436" font-size="10.5" fill="currentColor" stroke="none">canonical match</text>
    <text x="628" y="453" font-size="10.5" fill="currentColor" stroke="none">confidence &#8805; 0.92</text>
  </g>
</svg>
<figcaption>The dispatcher tries three anchored patterns in priority order; the matching lane normalizes and tags the code, and the site-canonical confidence bands decide whether it auto-routes, waits for review, or is quarantined.</figcaption>
</figure>

## Key Rules and Specification

A cost-code regex is a contract at the ingestion boundary, and every rule below exists to keep a malformed code from matching by accident:

- **Anchor everything.** Every pattern begins with `^` and ends with `$`. An unanchored pattern matches a code buried in surrounding text — the digits inside `INV-033000-REV2` — and hands you a fragment that looks valid. Anchoring forces the *whole* token to conform.
- **Use fixed-width classes, never open quantifiers.** A division field is exactly `\d{2}`, not `\d+`. An open quantifier is where greedy suffix capture creeps in: `\d+` will happily swallow the sequence digits of a longer code and leave you a plausible but wrong division.
- **Name every capture group.** Groups are `(?P<div>\d{2})`, not positional `(\d{2})`. Named groups make normalization self-documenting and let a downstream consumer read `match["disc"]` instead of counting parentheses, which is exactly where off-by-one extraction bugs hide.
- **Constrain the discipline to a closed set inside the pattern.** The WBS discipline segment is `(?P<disc>ARCH|STR|MEP|CIV|ELEC|PLMB)`, so an unknown discipline fails the match rather than parsing into a phantom code the pattern would otherwise accept.
- **Avoid nested quantifiers entirely.** Patterns like `(\d{2}[ ]?)+` allow the engine to split the same input many ways and are the classic source of catastrophic backtracking; a single flat alternation of fixed classes cannot backtrack pathologically.
- **Confidence bands drive routing.** A token already in canonical form scores highest and auto-routes; a match that required delimiter reformatting stays high; a legacy five-digit code padded to six lands in the `0.75`–`0.92` review band; a token that matches nothing quarantines below `0.75`. The thresholds are site-canonical: **0.92 and above auto-routes**, **0.75 to 0.92 reviews**, **below 0.75 quarantines**.

| Code family | Anchored pattern | Named groups | Canonical form |
|-------------|------------------|--------------|----------------|
| MasterFormat | `^\d{2}[ .-]?\d{2}[ .-]?\d{2}$` | `div`, `broad`, `narrow` | `DD SS NN` |
| WBS element | `^PROJ-\d{3}-(ARCH\|STR\|MEP\|CIV\|ELEC\|PLMB)-\d{2}$` | `proj`, `disc`, `seq` | `PROJ-NNN-DISC-NN` |
| GL account | `^\d{4}(?:-\d{3})?$` | `acct`, `sub` | `NNNN` or `NNNN-NNN` |

## Production Code Example

The patterns below are compiled once at import time. Each uses named groups and fixed-width character classes, and each is anchored end to end, so a partial or over-long token fails the match instead of yielding a misleading fragment. The tolerant separator class `[ .-]?` on the MasterFormat pattern absorbs the delimiter variance between systems without ever admitting a second interpretation of the digits.

```python
from __future__ import annotations

import logging
import re
from decimal import Decimal
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)-8s | %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
logger = logging.getLogger("cost_code_regex")

# Anchored, named-group, fixed-width patterns. Compiled once, reused per token.
MASTERFORMAT_RE = re.compile(
    r"^(?P<div>\d{2})[ .\-]?(?P<broad>\d{2})[ .\-]?(?P<narrow>\d{2})$"
)
WBS_RE = re.compile(
    r"^PROJ-(?P<proj>\d{3})-(?P<disc>ARCH|STR|MEP|CIV|ELEC|PLMB)-(?P<seq>\d{2})$"
)
GL_ACCOUNT_RE = re.compile(
    r"^(?P<acct>\d{4})(?:-(?P<sub>\d{3}))?$"
)

CodeType = Literal["masterformat", "wbs", "gl_account", "unknown"]
RouteState = Literal["auto_route", "human_review", "quarantine"]

AUTO_ROUTE = Decimal("0.92")    # site-canonical: >= 0.92 auto-routes
HUMAN_REVIEW = Decimal("0.75")  # 0.75-0.92 holds for review; < 0.75 quarantines


class ParsedCode(BaseModel):
    """A parsed cost code with its canonical form and routing confidence."""

    model_config = ConfigDict(frozen=True)

    raw: str
    code_type: CodeType
    canonical: str
    parts: dict[str, str] = Field(default_factory=dict)
    confidence: Decimal = Field(ge=0, le=1)

    @property
    def route_state(self) -> RouteState:
        if self.confidence >= AUTO_ROUTE:
            return "auto_route"
        if self.confidence >= HUMAN_REVIEW:
            return "human_review"
        return "quarantine"
```

Normalization is driven entirely by named groups: because each pattern labels its own segments, the canonical string is rebuilt without any positional indexing. The dispatcher tries patterns in priority order and stops at the first match; the legacy five-digit MasterFormat check runs last, and because it pads a missing NarrowScope digit it is scored into the review band rather than trusted outright.

```python
def parse_cost_code(raw: str) -> ParsedCode:
    """Resolve a raw token to a canonical cost code by trying anchored patterns
    in priority order. Confidence reflects how much normalization was needed."""
    token = raw.strip().upper()

    m = MASTERFORMAT_RE.match(token)
    if m:
        canonical = f"{m['div']} {m['broad']} {m['narrow']}"
        # Already spaced canonical -> highest; reformatted from '.'/'-'/'' -> high.
        conf = Decimal("0.99") if token == canonical else Decimal("0.94")
        return ParsedCode(raw=raw, code_type="masterformat", canonical=canonical,
                          parts=m.groupdict(), confidence=conf)

    m = WBS_RE.match(token)
    if m:
        canonical = f"PROJ-{m['proj']}-{m['disc']}-{m['seq']}"
        return ParsedCode(raw=raw, code_type="wbs", canonical=canonical,
                          parts=m.groupdict(), confidence=Decimal("0.97"))

    m = GL_ACCOUNT_RE.match(token)
    if m:
        parts = {k: v for k, v in m.groupdict().items() if v is not None}
        canonical = m["acct"] if m["sub"] is None else f"{m['acct']}-{m['sub']}"
        return ParsedCode(raw=raw, code_type="gl_account", canonical=canonical,
                          parts=parts, confidence=Decimal("0.96"))

    # Legacy 2004 five-digit MasterFormat: pad the NarrowScope, then flag for review.
    digits = re.sub(r"\D", "", token)
    if len(digits) == 5:
        canonical = f"{digits[0:2]} {digits[2:4]} {digits[4]}0"
        logger.info("legacy 5-digit code padded: %s -> %s", raw, canonical)
        return ParsedCode(
            raw=raw, code_type="masterformat", canonical=canonical,
            parts={"div": digits[0:2], "broad": digits[2:4], "narrow": f"{digits[4]}0"},
            confidence=Decimal("0.88"),
        )

    logger.warning("unrecognized cost code, quarantining: %r", raw)
    return ParsedCode(raw=raw, code_type="unknown", canonical="",
                      confidence=Decimal("0.0"))


def parse_batch(tokens: list[str]) -> list[ParsedCode]:
    """Parse a batch with per-token isolation and audit logging of non-auto rows."""
    results: list[ParsedCode] = []
    for tok in tokens:
        parsed = parse_cost_code(tok)
        results.append(parsed)
        if parsed.route_state != "auto_route":
            logger.info("AUDIT | %s", parsed.model_dump_json())
    return results


if __name__ == "__main__":
    samples = ["03 30 00", "033000", "26-05-19", "PROJ-014-STR-02",
               "5000-100", "5000", "03300", "GARBAGE-1"]
    for p in parse_batch(samples):
        print(f"{p.raw:<16} -> {p.canonical:<18} {p.code_type:<12} {p.route_state}")
```

## Common Mistakes and Gotchas

**Unanchored patterns that match a substring.** A pattern like `\d{2} \d{2} \d{2}` without `^`/`$` will find a MasterFormat number *inside* a longer string — `PO 03 30 00 dated` — and return it as if the whole token were a cost code. Worse, on a document reference it can extract a coincidental digit run that was never a code at all. Always anchor, and validate that the entire token conformed, not just that a match exists somewhere in it.

**Open quantifiers that swallow adjacent digits.** Writing the division as `(?P<div>\d+)` instead of `\d{2}` is the greedy-suffix trap: on `033000` the group eats all six digits and the following fixed groups fail or, worse, backtrack into a plausible-but-wrong split. Fixed-width classes make each segment claim exactly its share, which is both correct and immune to the backtracking that open quantifiers invite.

**Nested quantifiers that trigger catastrophic backtracking.** A "flexible" pattern such as `^(\d{2}[ .-]*)+$` looks convenient but lets the engine partition the input exponentially many ways when it ultimately fails to match, freezing the parser on a hostile or malformed token. Replace repetition-of-a-group with a flat sequence of fixed-width classes and a single optional separator, as the patterns here do; a linear pattern cannot backtrack pathologically. When a token genuinely matches nothing, let it fall through to quarantine and on to [change order schema validation](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/), rather than adding looser alternations that admit garbage.

## Where This Fits in the Pipeline

These patterns are the deterministic anchors inside [field extraction techniques](https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/), the load-bearing layer of the document ingestion pipeline. A code is parsed here immediately after OCR and layout parsing produce raw text, and the canonical string this stage emits is what lets a record clear [change order schema validation](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/) at the boundary. Once canonicalized, a MasterFormat number is resolved to a work-breakdown node by [WBS mapping strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/), and a GL account is reconciled against the enterprise chart of accounts through [budget code standardization](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/) — both of which depend on receiving exactly the canonical shapes these regexes produce. The confidence bands used here are the same `0.92` and `0.75` thresholds applied across every routing decision on the site, so a padded legacy code is treated with the same caution whether it surfaces at parsing or three stages later.

## Frequently Asked Questions

<details class="faq-item">
<summary>Why anchor every pattern with caret and dollar?</summary>

Anchoring forces the entire token to conform rather than allowing a match on a substring. Without `^` and `$`, a pattern will happily extract a cost-code-shaped fragment from inside a longer string like an invoice or PO number, handing downstream stages a value that was never a standalone code. Anchoring turns "contains a match" into "is a valid code," which is the property you actually need at the ingestion boundary.

</details>

<details class="faq-item">
<summary>What causes catastrophic backtracking and how do these patterns avoid it?</summary>

It comes from nested or ambiguous quantifiers — a repeated group like `(\d{2}[ .-]*)+` — that let the regex engine partition the input exponentially many ways before failing. The patterns here use a flat sequence of fixed-width classes with a single optional separator, so there is only one way to match and the engine runs in linear time. Fixed widths also prevent one segment from greedily consuming a neighbor's digits.

</details>

<details class="faq-item">
<summary>Why use named groups instead of positional captures?</summary>

Named groups make normalization self-documenting and eliminate off-by-one extraction bugs. Rebuilding the canonical string from `match["div"]`, `match["broad"]`, and `match["narrow"]` reads exactly as intended and does not break when the pattern gains an optional group, whereas positional indexing silently shifts. It also lets the parser return the parsed parts as a labeled dictionary for the audit record.

</details>

<details class="faq-item">
<summary>How are legacy five-digit MasterFormat codes handled?</summary>

They do not match the six-digit pattern, so they fall through to a final check that pads the NarrowScope with a trailing zero — `03300` becomes `03 30 00`. Because that pad is an inference rather than a clean read, the result is scored into the `0.75`–`0.92` review band so an estimator can confirm it, rather than being auto-routed as if it were canonical.

</details>

<details class="faq-item">
<summary>What happens when a token matches none of the three families?</summary>

It is tagged `unknown` with a confidence of zero and quarantined, never coerced into a plausible code. Loosening the alternations to force a match is the wrong fix because it admits genuine garbage; the correct path is to let the token quarantine and surface for manual triage, keeping the parser's precision intact.

</details>

## Related

- [Field Extraction Techniques](https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/)
- [WBS Mapping Strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/)
- [Budget Code Standardization](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/)
- [Schema Validation Rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/)

← Back to [Field Extraction Techniques](https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Parse construction cost codes with Python regex",
  "description": "Write anchored named-group patterns for MasterFormat, WBS, and GL account codes, normalize each match to a canonical form, and route ambiguous tokens by confidence while avoiding catastrophic backtracking.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Compile anchored named-group patterns",
      "text": "Define one anchored, fixed-width, named-group pattern per code family so the whole token must conform and each segment claims exactly its digits.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/regex-patterns-for-parsing-construction-cost-codes/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Dispatch in priority order",
      "text": "Try MasterFormat, then WBS, then GL account, stopping at the first match, and rebuild the canonical string from the named groups.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/regex-patterns-for-parsing-construction-cost-codes/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Handle legacy and ambiguous forms",
      "text": "Pad a legacy five-digit MasterFormat code as a last resort and score it into the review band rather than trusting the inference.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/regex-patterns-for-parsing-construction-cost-codes/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Route by confidence",
      "text": "Auto-route a canonical or cleanly reformatted match at 0.92 and above, send a padded or ambiguous match to review between 0.75 and 0.92, and quarantine an unmatched token below 0.75.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/regex-patterns-for-parsing-construction-cost-codes/#production-code-example"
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
      "name": "Why anchor every pattern with caret and dollar?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Anchoring forces the entire token to conform rather than allowing a match on a substring. Without caret and dollar, a pattern extracts a cost-code-shaped fragment from inside a longer string like an invoice number, handing downstream stages a value that was never a standalone code. Anchoring turns contains-a-match into is-a-valid-code."
      }
    },
    {
      "@type": "Question",
      "name": "What causes catastrophic backtracking and how do these patterns avoid it?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "It comes from nested or ambiguous quantifiers such as a repeated group, which let the engine partition the input exponentially many ways before failing. The patterns here use a flat sequence of fixed-width classes with a single optional separator, so there is one way to match and the engine runs in linear time."
      }
    },
    {
      "@type": "Question",
      "name": "Why use named groups instead of positional captures?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Named groups make normalization self-documenting and eliminate off-by-one extraction bugs. Rebuilding the canonical string from the div, broad, and narrow groups reads as intended and does not break when the pattern gains an optional group, whereas positional indexing silently shifts."
      }
    },
    {
      "@type": "Question",
      "name": "How are legacy five-digit MasterFormat codes handled?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "They do not match the six-digit pattern, so they fall through to a final check that pads the NarrowScope with a trailing zero, turning 03300 into 03 30 00. Because that pad is an inference, the result is scored into the 0.75 to 0.92 review band for an estimator to confirm rather than auto-routed."
      }
    },
    {
      "@type": "Question",
      "name": "What happens when a token matches none of the three families?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "It is tagged unknown with a confidence of zero and quarantined, never coerced into a plausible code. Loosening the alternations to force a match admits genuine garbage; the correct path is to let the token quarantine and surface for manual triage, keeping the parser's precision intact."
      }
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
      "name": "Field Extraction Techniques",
      "item": "https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/"
    },
    {
      "@type": "ListItem",
      "position": 4,
      "name": "Regex for Construction Cost Codes",
      "item": "https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/regex-patterns-for-parsing-construction-cost-codes/"
    }
  ]
}
</script>
