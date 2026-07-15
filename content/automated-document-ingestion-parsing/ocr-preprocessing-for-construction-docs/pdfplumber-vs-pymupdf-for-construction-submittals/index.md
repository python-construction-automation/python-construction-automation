---
title: "pdfplumber vs PyMuPDF for Construction Submittals"
description: "pdfplumber vs PyMuPDF (fitz) for extracting text, tables, and coordinates from construction submittals and change orders: table fidelity, speed, scanned handling, licensing, and a routed decision."
slug: pdfplumber-vs-pymupdf-for-construction-submittals
type: article
breadcrumb: "pdfplumber vs PyMuPDF"
datePublished: 2026-07-15
dateModified: 2026-07-15
---

# pdfplumber vs PyMuPDF for Construction Submittals

Every construction document pipeline eventually has to choose an extraction engine, and the two that dominate Python stacks pull in opposite directions. This page answers one precise question: **when should a submittal-and-change-order pipeline reach for pdfplumber and when for PyMuPDF (fitz), given that the same drawing set contains native vendor spec sheets, scanned stamped shop drawings, and dense priced change-order tables?** The wrong default quietly costs money — a table read with the wrong engine drops a line item, and a mis-parsed unit price posts against the wrong account before anyone notices. Both libraries live at the same stage of [automated document ingestion](https://www.construction-automation.org/automated-document-ingestion-parsing/), immediately after [OCR preprocessing](https://www.construction-automation.org/automated-document-ingestion-parsing/ocr-preprocessing-for-construction-docs/) has deskewed and thresholded the page image, and immediately before [field extraction](https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/) lifts typed values out of the raw layout. The answer is not "pick one" but "route by document character," and the routing decision itself is scored against the site-canonical confidence bands. This page targets Python automation builders who need predictable text, table, and coordinate extraction under real-world submittal variance.

<figure class="diagram">
<svg class="diagram__svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 840 648" role="img" aria-label="An extraction router that inspects a construction PDF for a text layer, sends native pages through pdfplumber for table fidelity and scanned pages through PyMuPDF for fast render and OCR, then merges into a typed ExtractionResult whose confidence score is gated into quarantine, human review, or auto-route." fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" font-family="system-ui, sans-serif">
  <title>pdfplumber versus PyMuPDF extraction router</title>
  <desc>A top-down flow. A submittal or change-order PDF enters a decision diamond that asks whether a text layer is present. When yes, native pages route left into pdfplumber, which uses the MIT pdfminer.six core for character-level boxes and lattice tables but runs slower on large drawing sets. When no, scanned pages route right into PyMuPDF, which uses the AGPL MuPDF core for fast text and pixmap rendering that feeds OCR. Both lanes merge into a typed ExtractionResult carrying text, tables, bounding boxes, and a confidence score. That score crosses a site-canonical confidence gate: below 0.75 quarantines to the dead-letter queue, 0.75 to 0.92 routes to estimator review, and 0.92 or above auto-routes to the cost ledger.</desc>
  <defs>
    <marker id="pp-arr" markerWidth="9" markerHeight="9" refX="6.5" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="currentColor" stroke="none"/>
    </marker>
  </defs>
  <!-- input -->
  <rect x="300" y="16" width="240" height="50" rx="8" fill="currentColor" opacity="0.10" stroke-width="1.5"/>
  <text x="420" y="38" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Submittal / change-order PDF</text>
  <text x="420" y="56" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">native · scanned · mixed pages</text>
  <line x1="420" y1="66" x2="420" y2="90" stroke-width="1.5" marker-end="url(#pp-arr)"/>
  <!-- decision diamond -->
  <polygon points="420,92 496,126 420,160 344,126" stroke="#f59e0b" stroke-width="1.5"/>
  <text x="420" y="122" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">Text layer</text>
  <text x="420" y="137" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">present?</text>
  <!-- left branch -->
  <line x1="344" y1="126" x2="170" y2="126" stroke-width="1.5"/>
  <line x1="170" y1="126" x2="170" y2="206" stroke-width="1.5" marker-end="url(#pp-arr)"/>
  <text x="250" y="118" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">yes · native</text>
  <!-- right branch -->
  <line x1="496" y1="126" x2="670" y2="126" stroke-width="1.5"/>
  <line x1="670" y1="126" x2="670" y2="206" stroke-width="1.5" marker-end="url(#pp-arr)"/>
  <text x="590" y="118" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">no · scanned</text>
  <!-- pdfplumber lane -->
  <rect x="40" y="208" width="260" height="98" rx="8" fill="currentColor" opacity="0.08" stroke-width="1.5"/>
  <text x="170" y="232" text-anchor="middle" font-size="13" font-weight="700" fill="currentColor" stroke="none">pdfplumber</text>
  <text x="170" y="252" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">MIT · pdfminer.six core</text>
  <text x="170" y="270" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">char boxes + lattice tables</text>
  <text x="170" y="288" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">slower on large drawing sets</text>
  <!-- PyMuPDF lane -->
  <rect x="540" y="208" width="260" height="98" rx="8" fill="currentColor" opacity="0.08" stroke-width="1.5"/>
  <text x="670" y="232" text-anchor="middle" font-size="13" font-weight="700" fill="currentColor" stroke="none">PyMuPDF (fitz)</text>
  <text x="670" y="252" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">AGPL · MuPDF core</text>
  <text x="670" y="270" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">fast text + pixmap render</text>
  <text x="670" y="288" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">feeds OCR for scanned pages</text>
  <!-- merge -->
  <line x1="170" y1="306" x2="170" y2="336" stroke-width="1.5"/>
  <line x1="170" y1="336" x2="420" y2="336" stroke-width="1.5"/>
  <line x1="670" y1="306" x2="670" y2="336" stroke-width="1.5"/>
  <line x1="670" y1="336" x2="420" y2="336" stroke-width="1.5"/>
  <line x1="420" y1="336" x2="420" y2="358" stroke-width="1.5" marker-end="url(#pp-arr)"/>
  <!-- ExtractionResult -->
  <rect x="288" y="360" width="264" height="60" rx="8" fill="currentColor" opacity="0.12" stroke-width="1.5"/>
  <text x="420" y="384" text-anchor="middle" font-size="13" font-weight="700" fill="currentColor" stroke="none">ExtractionResult</text>
  <text x="420" y="403" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">text · tables · bbox · confidence</text>
  <!-- fan to gate -->
  <line x1="420" y1="420" x2="160" y2="452" stroke-width="1.5" marker-end="url(#pp-arr)"/>
  <line x1="420" y1="420" x2="420" y2="452" stroke-width="1.5" marker-end="url(#pp-arr)"/>
  <line x1="420" y1="420" x2="680" y2="452" stroke-width="1.5" marker-end="url(#pp-arr)"/>
  <!-- gate boxes -->
  <rect x="40" y="454" width="240" height="54" rx="8" fill="currentColor" opacity="0.06" stroke-width="1.5" stroke-dasharray="5 4"/>
  <text x="160" y="477" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">confidence &lt; 0.75</text>
  <text x="160" y="495" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">→ quarantine</text>
  <rect x="300" y="454" width="240" height="54" rx="8" fill="currentColor" opacity="0.10" stroke-width="1.5"/>
  <text x="420" y="477" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">0.75 – 0.92</text>
  <text x="420" y="495" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">→ human review</text>
  <rect x="560" y="454" width="240" height="54" rx="8" fill="currentColor" opacity="0.14" stroke-width="1.5"/>
  <text x="680" y="477" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">confidence ≥ 0.92</text>
  <text x="680" y="495" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">→ auto-route</text>
  <text x="290" y="527" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor" stroke="none" opacity="0.85">confidence gate — site-canonical bands</text>
  <!-- gate to routes -->
  <line x1="160" y1="508" x2="160" y2="562" stroke-width="1.5" marker-end="url(#pp-arr)"/>
  <line x1="420" y1="508" x2="420" y2="562" stroke-width="1.5" marker-end="url(#pp-arr)"/>
  <line x1="680" y1="508" x2="680" y2="562" stroke-width="1.5" marker-end="url(#pp-arr)"/>
  <!-- route boxes -->
  <rect x="40" y="564" width="240" height="64" rx="8" fill="currentColor" opacity="0.08" stroke-width="1.5" stroke-dasharray="5 4"/>
  <text x="160" y="588" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor" stroke="none">quarantine</text>
  <text x="160" y="608" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">→ dead-letter queue</text>
  <rect x="300" y="564" width="240" height="64" rx="8" fill="currentColor" opacity="0.10" stroke-width="1.5"/>
  <text x="420" y="588" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor" stroke="none">human_review</text>
  <text x="420" y="608" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">estimator confirms table</text>
  <rect x="560" y="564" width="240" height="64" rx="8" fill="currentColor" opacity="0.14" stroke-width="1.5"/>
  <text x="680" y="588" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor" stroke="none">auto_route</text>
  <text x="680" y="608" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">→ cost ledger</text>
</svg>
<figcaption>The engine choice is a routing decision, not a global default: native pages take pdfplumber for table fidelity, scanned pages take PyMuPDF for speed and render, and the merged result is gated by the same confidence bands used everywhere on the site.</figcaption>
</figure>

## Key Rules and Specification

The two engines are not interchangeable, and the differences that matter are the ones that touch a priced line item. The rules below govern how a submittal pipeline should split work between them.

- **Table fidelity favors pdfplumber on ruled tables.** pdfplumber exposes character-level bounding boxes and a lattice strategy that reconstructs a priced change-order grid from its ruling lines, which is exactly how a schedule-of-values table is drawn. PyMuPDF returns text blocks and spans but leaves cell reconstruction to you.
- **Speed and rendering favor PyMuPDF.** On a large drawing set — hundreds of sheets pulled per bid package — PyMuPDF's C core extracts native text several times faster and renders a page to a pixmap for OCR in one call. pdfplumber, layered on pdfminer.six in pure Python, is the slower path.
- **Scanned versus native is the deciding axis.** A page with a text layer is a native extraction; a scanned stamped drawing has no text layer and must be rendered and handed to OCR. PyMuPDF renders; pdfplumber does not, so a scanned-heavy queue routes to PyMuPDF by construction.
- **Licensing is a real constraint, stated factually.** pdfplumber is MIT-licensed (its pdfminer.six core is also MIT). PyMuPDF is distributed under AGPL-3.0, with a separate commercial license available from its vendor. AGPL's network-copyleft terms are a legal decision for your organization, not a technical one — record which engine touches which code path so the obligation is auditable.
- **Coordinates must survive extraction.** Both engines report positions in PDF points with the origin at the page's lower-left; downstream [field extraction](https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/) relies on stable bounding boxes to anchor a unit price to its row, so the typed result carries the bbox regardless of engine.
- **Money is Decimal, routing is banded.** Every extracted amount is parsed to `Decimal`, never `float`, and the extraction's confidence is scored against the canonical bands: `0.92` and above auto-routes, `0.75`–`0.92` flags for human review, below `0.75` quarantines.

| Dimension | pdfplumber | PyMuPDF (fitz) | Routing implication |
|-----------|------------|----------------|---------------------|
| Ruled table extraction | Strong (lattice from ruling lines) | Manual (blocks/spans only) | Priced grids → pdfplumber |
| Speed on large sets | Slower (pure-Python) | Fast (C core) | Bulk drawing sets → PyMuPDF |
| Scanned page handling | None (no render) | Renders to pixmap for OCR | Scanned pages → PyMuPDF |
| Coordinate detail | Char-level boxes | Block/span boxes | Fine anchoring → pdfplumber |
| Licensing | MIT | AGPL-3.0 (or commercial) | Legal review of the AGPL path |

### Decision guide

**Which to choose:** route, do not standardize. Send native pages that contain ruled priced tables — schedule-of-values sheets, change-order line grids, submittal cost logs — to pdfplumber, because its lattice strategy recovers cells that PyMuPDF would leave as loose spans. Send scanned pages and large native drawing sets to PyMuPDF, because only it renders for OCR and it clears bulk text far faster. If your organization cannot accept AGPL obligations and has no commercial PyMuPDF license, make pdfplumber the default and confine PyMuPDF to an isolated OCR-render service, or replace the render step with another tool. The typed result and the confidence bands are identical whichever engine ran, so a downstream consumer never needs to know which one produced a given row.

## Production Code Example

The contract below makes the *output* of extraction engine-agnostic: both lanes return the same frozen `ExtractionResult`, so routing never branches on which library ran. Each engine adapter reports a confidence score, and the router picks the engine from the page's character before scoring the result against the canonical bands.

```python
from __future__ import annotations

import logging
from decimal import Decimal, InvalidOperation
from typing import Literal, Protocol

from pydantic import BaseModel, ConfigDict, Field

logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)-8s | %(message)s")
logger = logging.getLogger("extract.router")

Engine = Literal["pdfplumber", "pymupdf"]
RouteState = Literal["auto_route", "human_review", "quarantine"]

AUTO_ROUTE = Decimal("0.92")   # site-canonical: >= 0.92 commits automatically
HUMAN_REVIEW = Decimal("0.75")  # 0.75-0.92 holds for an estimator to confirm


class LineItem(BaseModel):
    """One priced row lifted from a change-order or submittal table."""
    model_config = ConfigDict(frozen=True)
    description: str = Field(min_length=1, max_length=240)
    quantity: Decimal = Field(gt=0)
    unit_cost: Decimal = Field(ge=0, decimal_places=2)  # Decimal, never float
    bbox: tuple[float, float, float, float]             # x0, y0, x1, y1 in PDF points


class ExtractionResult(BaseModel):
    """Engine-agnostic output. Routing never inspects which library produced it."""
    model_config = ConfigDict(frozen=True)
    engine: Engine
    page_count: int = Field(ge=1)
    items: list[LineItem]
    confidence: Decimal = Field(ge=0, le=1)

    @property
    def route_state(self) -> RouteState:
        if self.confidence >= AUTO_ROUTE:
            return "auto_route"
        if self.confidence >= HUMAN_REVIEW:
            return "human_review"
        return "quarantine"


class Extractor(Protocol):
    """Both engine adapters satisfy this shape, so the caller stays engine-blind."""
    def extract(self, path: str) -> ExtractionResult: ...


def _to_decimal(raw: str) -> Decimal:
    # Strip thousands separators/currency; a bad amount must fail loudly, not coerce.
    cleaned = raw.replace(",", "").replace("$", "").strip()
    try:
        return Decimal(cleaned).quantize(Decimal("0.01"))
    except InvalidOperation as exc:
        raise ValueError(f"non-numeric amount {raw!r}") from exc
```

The two adapters wrap each library and return the shared contract. The router inspects the page for a text layer and dispatches accordingly; a page with no extractable text is a scanned page and takes the PyMuPDF render-and-OCR lane. Both are shown as thin, testable wrappers — the real per-library table calls live behind `_rows`.

```python
import pdfplumber  # MIT, pdfminer.six core
import fitz        # PyMuPDF, AGPL-3.0 core


class PdfplumberExtractor:
    """Native ruled tables: lattice strategy recovers priced grid cells."""

    def extract(self, path: str) -> ExtractionResult:
        items: list[LineItem] = []
        with pdfplumber.open(path) as pdf:
            for page in pdf.pages:
                for row in page.extract_tables({"vertical_strategy": "lines"}) or []:
                    for desc, qty, cost, box in _rows(row):
                        items.append(LineItem(
                            description=desc, quantity=Decimal(qty),
                            unit_cost=_to_decimal(cost), bbox=box,
                        ))
            conf = Decimal("0.95") if items else Decimal("0.40")
            return ExtractionResult(engine="pdfplumber", page_count=len(pdf.pages),
                                    items=items, confidence=conf)


class PyMuPDFExtractor:
    """Fast text + render-for-OCR: for large sets and scanned stamped drawings."""

    def extract(self, path: str) -> ExtractionResult:
        items: list[LineItem] = []
        doc = fitz.open(path)
        try:
            for page in doc:
                for desc, qty, cost, box in _rows(page.get_text("blocks")):
                    items.append(LineItem(
                        description=desc, quantity=Decimal(qty),
                        unit_cost=_to_decimal(cost), bbox=box,
                    ))
            # Scanned pages yield no text blocks -> lower confidence -> OCR/review.
            conf = Decimal("0.93") if items else Decimal("0.55")
            return ExtractionResult(engine="pymupdf", page_count=doc.page_count,
                                    items=items, confidence=conf)
        finally:
            doc.close()


def has_text_layer(path: str) -> bool:
    doc = fitz.open(path)
    try:
        return any(page.get_text("text").strip() for page in doc)
    finally:
        doc.close()


def route_extraction(path: str) -> ExtractionResult:
    """Pick the engine by page character, then score against canonical bands."""
    extractor: Extractor = PdfplumberExtractor() if has_text_layer(path) else PyMuPDFExtractor()
    result = extractor.extract(path)
    if result.route_state != "auto_route":
        logger.info("AUDIT | engine=%s state=%s | %s",
                    result.engine, result.route_state, result.model_dump_json())
    return result


if __name__ == "__main__":
    for pdf_path in ("native_change_order.pdf", "scanned_shop_drawing.pdf"):
        out = route_extraction(pdf_path)
        print(f"{pdf_path:<26} {out.engine:<11} conf={out.confidence} -> {out.route_state}")
```

## Common Mistakes and Gotchas

**Standardizing on one engine for the whole queue.** Teams pick PyMuPDF for its speed and then hand-roll table reconstruction from spans, or pick pdfplumber for its tables and watch a thousand-sheet bid package time out. Both are avoidable: the page's own character — text layer present or not, ruled table or free text — is the signal, and routing on it costs a single `has_text_layer` probe. A global default optimizes one document type at the expense of the others.

**Letting the extractor coerce money to float.** Both libraries return cell text as strings, and the tempting shortcut is `float(cell)`. A change-order subtotal of `12345.67` survives, but `1.234,56` from a European vendor quote silently becomes `1.234`, and the truncated cost auto-routes because the *extraction* was confident even though the *value* is wrong. Parse every amount through a `Decimal` converter that raises on anything non-numeric, and normalize locale formats before they reach the schema.

**Ignoring the AGPL boundary until legal review.** PyMuPDF's AGPL-3.0 terms attach network-copyleft obligations that many organizations cannot accept in a distributed service. Discovering this after PyMuPDF is woven through the ingestion core is expensive. Keep the engine choice behind the `Extractor` protocol from day one so the AGPL-licensed path is a single swappable adapter, and record in the audit line which engine touched each document.

## Where This Fits in the Pipeline

Engine selection is one decision inside [OCR preprocessing](https://www.construction-automation.org/automated-document-ingestion-parsing/ocr-preprocessing-for-construction-docs/), which prepares a page image before any text or table is lifted from it. Downstream, the typed `ExtractionResult` feeds [field extraction](https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/), which turns the raw rows into validated submittal and change-order fields, and its priced tables reconcile against the spreadsheet side through the [PDF/Excel sync pipelines](https://www.construction-automation.org/automated-document-ingestion-parsing/pdfexcel-sync-pipelines/). When a bid period floods the pipeline with hundreds of documents at once, the per-document `route_extraction` call runs inside the [async batching workflows](https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/) queue so extraction proceeds in bounded batches rather than blocking on one slow drawing set. The confidence bands applied here are the same `0.92` / `0.75` thresholds used across every routing decision on the site, so an extraction that lands in review behaves identically to a mapping or a submittal match that lands there.

## Frequently Asked Questions

<details class="faq-item">
<summary>Which library extracts priced change-order tables more reliably?</summary>

pdfplumber, on natively ruled tables. Its lattice strategy reconstructs cells from the table's ruling lines, which is how a schedule-of-values or change-order grid is drawn, and it exposes character-level bounding boxes to anchor each value. PyMuPDF returns text blocks and spans, leaving cell reconstruction to you, so a ruled priced grid is the case where pdfplumber earns its slower speed.

</details>

<details class="faq-item">
<summary>When is PyMuPDF the better choice?</summary>

When the workload is large or scanned. PyMuPDF's C core clears native text several times faster than pure-Python pdfplumber, and it is the only one of the two that renders a page to a pixmap for OCR. A bid package of hundreds of sheets, or a queue of scanned stamped drawings with no text layer, routes to PyMuPDF by construction.

</details>

<details class="faq-item">
<summary>Does the licensing difference actually matter?</summary>

It can. pdfplumber is MIT-licensed; PyMuPDF is AGPL-3.0 with a separate commercial license available from its vendor. AGPL's network-copyleft terms are a legal decision for your organization, not a technical one. Keeping the engine behind a single adapter interface means the AGPL-licensed path is one swappable component, and recording which engine touched each document keeps the obligation auditable.

</details>

<details class="faq-item">
<summary>How does the confidence score decide routing here?</summary>

The score is site-canonical. A clean native table read scores in the auto-route band (`0.92` and above), a page that yielded text but no confident table lands in the `0.75`–`0.92` human-review band, and a scanned page that produced no extractable rows falls below `0.75` and quarantines to the dead-letter queue for OCR or manual triage. The engine that produced the result does not change the bands.

</details>

<details class="faq-item">
<summary>Can I run both engines and compare their output?</summary>

Yes, and it is a reasonable strategy for high-value change orders. Because both adapters return the identical `ExtractionResult` contract, you can extract with each, compare the priced totals as `Decimal`, and treat a mismatch as a review trigger. The cost is double the extraction time, so reserve dual extraction for documents above the change-order draft threshold rather than the whole queue.

</details>

## Related

- [OCR Preprocessing for Construction Docs](https://www.construction-automation.org/automated-document-ingestion-parsing/ocr-preprocessing-for-construction-docs/)
- [Field Extraction Techniques](https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/)
- [PDF/Excel Sync Pipelines](https://www.construction-automation.org/automated-document-ingestion-parsing/pdfexcel-sync-pipelines/)
- [Async Batching Workflows](https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/)
- [Schema Validation Rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/)

← Back to [OCR Preprocessing for Construction Docs](https://www.construction-automation.org/automated-document-ingestion-parsing/ocr-preprocessing-for-construction-docs/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Choose between pdfplumber and PyMuPDF for construction submittal extraction",
  "description": "Route native ruled-table pages to pdfplumber and scanned or bulk pages to PyMuPDF, return an engine-agnostic typed ExtractionResult, and score its confidence against the site-canonical bands to auto-route, review, or quarantine.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Detect the page character",
      "text": "Probe each PDF for a text layer so native pages are separated from scanned pages that must be rendered for OCR.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/ocr-preprocessing-for-construction-docs/pdfplumber-vs-pymupdf-for-construction-submittals/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Route to the right engine",
      "text": "Send native ruled priced tables to pdfplumber for lattice cell recovery and send scanned or large drawing sets to PyMuPDF for fast render and OCR.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/ocr-preprocessing-for-construction-docs/pdfplumber-vs-pymupdf-for-construction-submittals/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Return an engine-agnostic contract",
      "text": "Wrap each library in an adapter that returns the same frozen ExtractionResult with Decimal amounts and bounding boxes so downstream consumers never branch on the engine.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/ocr-preprocessing-for-construction-docs/pdfplumber-vs-pymupdf-for-construction-submittals/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Score and route the result",
      "text": "Assign a confidence to the extraction and gate it with the site-canonical bands: auto-route at 0.92 and above, human review from 0.75 to 0.92, quarantine below 0.75.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/ocr-preprocessing-for-construction-docs/pdfplumber-vs-pymupdf-for-construction-submittals/#production-code-example"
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
      "name": "OCR Preprocessing for Construction Docs",
      "item": "https://www.construction-automation.org/automated-document-ingestion-parsing/ocr-preprocessing-for-construction-docs/"
    },
    {
      "@type": "ListItem",
      "position": 4,
      "name": "pdfplumber vs PyMuPDF",
      "item": "https://www.construction-automation.org/automated-document-ingestion-parsing/ocr-preprocessing-for-construction-docs/pdfplumber-vs-pymupdf-for-construction-submittals/"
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
      "name": "Which library extracts priced change-order tables more reliably?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "pdfplumber, on natively ruled tables. Its lattice strategy reconstructs cells from the table's ruling lines, which is how a schedule-of-values or change-order grid is drawn, and it exposes character-level bounding boxes to anchor each value. PyMuPDF returns text blocks and spans, leaving cell reconstruction to you."
      }
    },
    {
      "@type": "Question",
      "name": "When is PyMuPDF the better choice?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "When the workload is large or scanned. PyMuPDF's C core clears native text several times faster than pure-Python pdfplumber, and it is the only one of the two that renders a page to a pixmap for OCR. A bid package of hundreds of sheets or a queue of scanned stamped drawings routes to PyMuPDF by construction."
      }
    },
    {
      "@type": "Question",
      "name": "Does the licensing difference actually matter?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "It can. pdfplumber is MIT-licensed; PyMuPDF is AGPL-3.0 with a separate commercial license available from its vendor. AGPL's network-copyleft terms are a legal decision for your organization. Keeping the engine behind a single adapter interface makes the AGPL path one swappable component and keeps the obligation auditable."
      }
    },
    {
      "@type": "Question",
      "name": "How does the confidence score decide routing here?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The score is site-canonical. A clean native table read scores in the auto-route band of 0.92 and above, a page that yielded text but no confident table lands in the 0.75 to 0.92 human-review band, and a scanned page that produced no rows falls below 0.75 and quarantines. The engine that produced the result does not change the bands."
      }
    },
    {
      "@type": "Question",
      "name": "Can I run both engines and compare their output?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Yes, and it is reasonable for high-value change orders. Because both adapters return the identical ExtractionResult contract, you can extract with each, compare the priced totals as Decimal, and treat a mismatch as a review trigger. The cost is double the extraction time, so reserve dual extraction for documents above the change-order draft threshold."
      }
    }
  ]
}
</script>
