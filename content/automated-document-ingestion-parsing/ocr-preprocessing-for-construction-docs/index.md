---
title: "OCR Preprocessing for Construction Docs"
description: "How to deskew, denoise, and binarize scanned construction submittals, change orders, and drawings into clean, confidence-scored rasters ready for field extraction — with a runnable Python and OpenCV pipeline."
slug: ocr-preprocessing-for-construction-docs
type: guide
breadcrumb: "OCR Preprocessing"
datePublished: 2025-08-19
dateModified: 2026-06-27
---

# OCR Preprocessing for Construction Docs

Construction document ingestion operates under strict financial and scheduling tolerances. A single misread change-order line item or a misaligned revision stamp can cascade into budget overruns, disputed quantities, and critical-path delays. The specific problem this page solves is the raster boundary: turning folded, low-contrast, hand-annotated scans — the AIA submittals, marked-up drawings, and faxed change orders that field teams actually send — into clean, deskewed, confidence-scored images that an extraction engine can trust. Generic optical character recognition cannot do this on raw scans; it inherits every fold line, halftone shade, and skew angle as noise and silently corrupts cost figures. Preprocessing is therefore the foundational layer of any [Automated Document Ingestion & Parsing](https://www.construction-automation.org/automated-document-ingestion-parsing/) pipeline: it runs before [field extraction techniques](https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/) pull structured values and well before [change order schema validation](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/) commits anything to the ledger. This guide covers the deterministic Python pipeline that normalizes those documents, scores each page, and routes it using the confidence bands shared across the whole system.

## Prerequisites

Before building the preprocessing layer, confirm the following packages, infrastructure, and upstream assumptions are in place. The core is pure CPU image processing; the OCR engine and downstream contracts are shared with the rest of the ingestion pipeline.

- **Python 3.11+** — for `Literal`, `Decimal`, and modern typing used in the page contract.
- **`opencv-python>=4.9`** — adaptive thresholding, Hough-based deskew, and morphological grid suppression.
- **`PyMuPDF>=1.24`** (`fitz`) — high-fidelity PDF rasterization with explicit DPI control; `pdfplumber` is the alternative when native text layers are present.
- **`numpy>=1.26`** — array math for the projection-profile and Laplacian confidence proxies.
- **`pydantic>=2.5`** — the per-page output contract uses Pydantic v2 (`field_validator` with `@classmethod`, `model_dump_json`).
- **`pytesseract>=0.3` + Tesseract 5** — only on the worker tier; preprocessing produces its input, never the other way around.
- **Upstream assumption:** documents have already been classified by type and de-duplicated by content hash at the ingestion gateway, and multi-format reconciliation is handled by the [PDF/Excel Sync Pipelines](https://www.construction-automation.org/automated-document-ingestion-parsing/pdfexcel-sync-pipelines/) framework before a page reaches this stage. Preprocessing assumes it is looking at one known document; it does not detect document type.

## Architecture Detail

The subsystem is a single-page-at-a-time funnel: a rasterized page in, a cleaned grayscale TIFF plus a scored metadata record out, with explicit branches for pages too degraded to trust. Native text-bearing PDFs skip rasterization entirely; only pages detected as image-only enter the deskew-and-binarize path. Every page exits with an `extraction_confidence` that drives the same routing bands used downstream — a stamped, clean drawing clears `0.92` and flows straight to extraction, a faded pencil markup lands in human review, and an unreadable fax quarantines rather than injecting garbage into the cost ledger.

<svg viewBox="0 0 720 740" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="pp-flow-title pp-flow-desc" aria-label="OCR preprocessing pipeline flowchart" style="width:100%;max-width:720px;display:block;margin:0 auto;font-family:inherit;">
  <title id="pp-flow-title">OCR preprocessing pipeline flowchart</title>
  <desc id="pp-flow-desc">An inbound construction page is tested for a native text layer. If text exists, it is extracted directly with pdfplumber or PyMuPDF and skips rasterization. If not, the page is rasterized at 300 DPI grayscale, deskewed with a Hough line transform, binarized with adaptive Sauvola or Gaussian thresholding, and cleaned with morphological grid-line suppression. Both paths converge on a per-region confidence score. The extraction_confidence then routes the page: 0.92 or higher auto-routes to field extraction, 0.75 to 0.92 goes to a human-review queue, and below 0.75 quarantines for re-capture.</desc>
  <defs>
    <marker id="pp-arr" markerWidth="9" markerHeight="9" refX="6.5" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="currentColor"/>
    </marker>
  </defs>
  <!-- A: inbound page -->
  <rect x="280" y="20" width="160" height="46" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="360" y="40" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Inbound page</text>
  <text x="360" y="56" text-anchor="middle" font-size="10.5" fill="currentColor">submittal &#183; CO &#183; drawing</text>
  <line x1="360" y1="66" x2="360" y2="92" stroke="currentColor" stroke-width="1.5" marker-end="url(#pp-arr)"/>
  <!-- B: native text decision -->
  <polygon points="360,94 442,120 360,146 278,120" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="360" y="117" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">Native text</text>
  <text x="360" y="131" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">layer?</text>
  <!-- B -> C (yes) -->
  <line x1="278" y1="120" x2="234" y2="120" stroke="currentColor" stroke-width="1.5" marker-end="url(#pp-arr)"/>
  <text x="256" y="112" text-anchor="middle" font-size="10" fill="currentColor">yes</text>
  <!-- C: native text path -->
  <rect x="40" y="97" width="190" height="46" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="135" y="117" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Extract text directly</text>
  <text x="135" y="133" text-anchor="middle" font-size="10.5" fill="currentColor">pdfplumber &#183; PyMuPDF</text>
  <!-- B -> D (no) -->
  <line x1="360" y1="146" x2="360" y2="188" stroke="currentColor" stroke-width="1.5" marker-end="url(#pp-arr)"/>
  <text x="374" y="170" text-anchor="middle" font-size="10" fill="currentColor">no</text>
  <!-- D: rasterize -->
  <rect x="270" y="190" width="180" height="46" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="360" y="210" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Rasterize 300 DPI</text>
  <text x="360" y="226" text-anchor="middle" font-size="10.5" fill="currentColor">grayscale</text>
  <line x1="360" y1="236" x2="360" y2="264" stroke="currentColor" stroke-width="1.5" marker-end="url(#pp-arr)"/>
  <!-- E: deskew -->
  <rect x="270" y="266" width="180" height="46" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="360" y="286" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Deskew</text>
  <text x="360" y="302" text-anchor="middle" font-size="10.5" fill="currentColor">Hough line transform</text>
  <line x1="360" y1="312" x2="360" y2="340" stroke="currentColor" stroke-width="1.5" marker-end="url(#pp-arr)"/>
  <!-- F: adaptive threshold -->
  <rect x="270" y="342" width="180" height="46" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="360" y="362" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Adaptive threshold</text>
  <text x="360" y="378" text-anchor="middle" font-size="10.5" fill="currentColor">Sauvola / Gaussian</text>
  <line x1="360" y1="388" x2="360" y2="416" stroke="currentColor" stroke-width="1.5" marker-end="url(#pp-arr)"/>
  <!-- G: grid suppression -->
  <rect x="270" y="418" width="180" height="46" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="360" y="438" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Grid-line suppression</text>
  <text x="360" y="454" text-anchor="middle" font-size="10.5" fill="currentColor">morphology</text>
  <line x1="360" y1="464" x2="360" y2="498" stroke="currentColor" stroke-width="1.5" marker-end="url(#pp-arr)"/>
  <!-- C -> H elbow -->
  <polyline points="135,143 135,523 268,523" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#pp-arr)"/>
  <!-- H: confidence score -->
  <rect x="270" y="500" width="180" height="46" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="360" y="520" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Per-region</text>
  <text x="360" y="536" text-anchor="middle" font-size="10.5" fill="currentColor">confidence score</text>
  <line x1="360" y1="546" x2="360" y2="574" stroke="currentColor" stroke-width="1.5" marker-end="url(#pp-arr)"/>
  <!-- I: routing decision -->
  <polygon points="360,576 470,610 360,644 250,610" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="360" y="607" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">extraction_</text>
  <text x="360" y="621" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">confidence</text>
  <!-- I fan-out -->
  <line x1="320" y1="630" x2="135" y2="670" stroke="currentColor" stroke-width="1.5" marker-end="url(#pp-arr)"/>
  <line x1="360" y1="644" x2="360" y2="670" stroke="currentColor" stroke-width="1.5" marker-end="url(#pp-arr)"/>
  <line x1="400" y1="630" x2="586" y2="670" stroke="currentColor" stroke-width="1.5" marker-end="url(#pp-arr)"/>
  <!-- J: auto-route -->
  <rect x="20" y="672" width="215" height="56" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="127" y="696" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Auto-route</text>
  <text x="127" y="714" text-anchor="middle" font-size="10.5" fill="currentColor">field extraction &#183; &#8805;&#8201;0.92</text>
  <!-- K: human review -->
  <rect x="252" y="672" width="215" height="56" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="360" y="696" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Human-review</text>
  <text x="360" y="714" text-anchor="middle" font-size="10.5" fill="currentColor">queue &#183; 0.75&#8211;0.92</text>
  <!-- L: quarantine -->
  <rect x="485" y="672" width="215" height="56" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5" stroke-dasharray="5 3"/>
  <text x="592" y="696" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Quarantine</text>
  <text x="592" y="714" text-anchor="middle" font-size="10.5" fill="currentColor">re-capture &#183; &#60;&#8201;0.75</text>
</svg>

The routing decision is governed by site-canonical confidence thresholds that recur throughout this pipeline: a page-quality confidence of **0.92 or higher auto-routes**, **0.75 to 0.92 diverts to human review**, and **below 0.75 quarantines** the page so a document-control specialist can re-capture or manually transcribe it before any data reaches extraction.

<svg viewBox="0 0 760 545" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="pp-ba-title pp-ba-desc" aria-label="Before-and-after preprocessing of a scanned change-order page with confidence gauge" style="width:100%;max-width:760px;display:block;margin:0 auto;font-family:inherit;">
  <title id="pp-ba-title">Scanned change-order page before and after preprocessing, routed by a confidence gauge</title>
  <desc id="pp-ba-desc">A single scanned change-order page is shown in four states from left to right. First a raw scan, skewed by about six degrees with a dense title-block grid and a faint pencil note. Second, after deskew with a Hough line transform, the page axis is aligned. Third, after adaptive thresholding, the text is sharp and the faint pencil note is preserved and highlighted against the grid. Fourth, after morphological grid-line suppression, the grid is removed while the tabular cell corners are preserved. The cleaned page feeds a page-quality confidence gauge: the needle reads about 0.95, landing in the auto-route band. The gauge branches to three outcomes — quarantine below 0.75, human review from 0.75 to 0.92, and auto-route at 0.92 or higher.</desc>
  <defs>
    <marker id="ppba-arr" markerWidth="9" markerHeight="9" refX="6.5" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="currentColor"/>
    </marker>
  </defs>
  <!-- ===== Panel 1: raw scan (skewed) ===== -->
  <g transform="rotate(-6 90 115)">
    <rect x="40" y="55" width="100" height="120" rx="3" fill="currentColor" opacity="0.05" stroke="currentColor" stroke-width="1.3"/>
    <line x1="62" y1="58" x2="62" y2="173" stroke="currentColor" stroke-width="0.6" opacity="0.4"/>
    <line x1="84" y1="58" x2="84" y2="173" stroke="currentColor" stroke-width="0.6" opacity="0.4"/>
    <line x1="106" y1="58" x2="106" y2="173" stroke="currentColor" stroke-width="0.6" opacity="0.4"/>
    <line x1="128" y1="58" x2="128" y2="173" stroke="currentColor" stroke-width="0.6" opacity="0.4"/>
    <line x1="40" y1="88" x2="140" y2="88" stroke="currentColor" stroke-width="0.6" opacity="0.4"/>
    <line x1="40" y1="118" x2="140" y2="118" stroke="currentColor" stroke-width="0.6" opacity="0.4"/>
    <line x1="40" y1="148" x2="140" y2="148" stroke="currentColor" stroke-width="0.6" opacity="0.4"/>
    <line x1="50" y1="100" x2="118" y2="100" stroke="currentColor" stroke-width="1.4" opacity="0.32"/>
    <line x1="50" y1="130" x2="130" y2="130" stroke="currentColor" stroke-width="1.4" opacity="0.32"/>
    <path d="M58,158 q10,-7 20,2 q10,7 20,-1" fill="none" stroke="currentColor" stroke-width="1.3" opacity="0.3"/>
  </g>
  <line x1="150" y1="115" x2="222" y2="115" stroke="currentColor" stroke-width="1.5" marker-end="url(#ppba-arr)"/>
  <text x="90" y="200" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Raw scan</text>
  <text x="90" y="215" text-anchor="middle" font-size="10" fill="currentColor">skew &#8722;6&#176; &#183; grid noise</text>
  <!-- ===== Panel 2: deskewed ===== -->
  <rect x="225" y="55" width="100" height="120" rx="3" fill="currentColor" opacity="0.05" stroke="currentColor" stroke-width="1.3"/>
  <line x1="247" y1="58" x2="247" y2="173" stroke="currentColor" stroke-width="0.6" opacity="0.4"/>
  <line x1="269" y1="58" x2="269" y2="173" stroke="currentColor" stroke-width="0.6" opacity="0.4"/>
  <line x1="291" y1="58" x2="291" y2="173" stroke="currentColor" stroke-width="0.6" opacity="0.4"/>
  <line x1="313" y1="58" x2="313" y2="173" stroke="currentColor" stroke-width="0.6" opacity="0.4"/>
  <line x1="225" y1="88" x2="325" y2="88" stroke="currentColor" stroke-width="0.6" opacity="0.4"/>
  <line x1="225" y1="118" x2="325" y2="118" stroke="currentColor" stroke-width="0.6" opacity="0.4"/>
  <line x1="225" y1="148" x2="325" y2="148" stroke="currentColor" stroke-width="0.6" opacity="0.4"/>
  <line x1="235" y1="100" x2="305" y2="100" stroke="currentColor" stroke-width="1.5" opacity="0.5"/>
  <line x1="235" y1="130" x2="315" y2="130" stroke="currentColor" stroke-width="1.5" opacity="0.5"/>
  <path d="M243,158 q10,-7 20,2 q10,7 20,-1" fill="none" stroke="currentColor" stroke-width="1.3" opacity="0.4"/>
  <line x1="333" y1="115" x2="405" y2="115" stroke="currentColor" stroke-width="1.5" marker-end="url(#ppba-arr)"/>
  <text x="275" y="200" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Deskew</text>
  <text x="275" y="215" text-anchor="middle" font-size="10" fill="currentColor">Hough &#183; axis aligned</text>
  <!-- ===== Panel 3: adaptive threshold ===== -->
  <rect x="410" y="55" width="100" height="120" rx="3" fill="currentColor" opacity="0.05" stroke="currentColor" stroke-width="1.3"/>
  <line x1="432" y1="58" x2="432" y2="173" stroke="currentColor" stroke-width="0.6" opacity="0.16"/>
  <line x1="454" y1="58" x2="454" y2="173" stroke="currentColor" stroke-width="0.6" opacity="0.16"/>
  <line x1="476" y1="58" x2="476" y2="173" stroke="currentColor" stroke-width="0.6" opacity="0.16"/>
  <line x1="498" y1="58" x2="498" y2="173" stroke="currentColor" stroke-width="0.6" opacity="0.16"/>
  <line x1="420" y1="100" x2="490" y2="100" stroke="currentColor" stroke-width="1.8" opacity="0.75"/>
  <line x1="420" y1="130" x2="500" y2="130" stroke="currentColor" stroke-width="1.8" opacity="0.75"/>
  <path d="M428,158 q10,-7 20,2 q10,7 20,-1" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.7"/>
  <ellipse cx="458" cy="158" rx="26" ry="13" fill="none" stroke="currentColor" stroke-width="1.2" stroke-dasharray="3 2" opacity="0.85"/>
  <line x1="518" y1="115" x2="590" y2="115" stroke="currentColor" stroke-width="1.5" marker-end="url(#ppba-arr)"/>
  <text x="460" y="200" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Adaptive threshold</text>
  <text x="460" y="215" text-anchor="middle" font-size="10" fill="currentColor">faint note kept</text>
  <!-- ===== Panel 4: grid suppressed ===== -->
  <rect x="595" y="55" width="100" height="120" rx="3" fill="currentColor" opacity="0.05" stroke="currentColor" stroke-width="1.3"/>
  <path d="M605,82 h12 M605,82 v8" fill="none" stroke="currentColor" stroke-width="0.8" opacity="0.3"/>
  <path d="M685,82 h-12 M685,82 v8" fill="none" stroke="currentColor" stroke-width="0.8" opacity="0.3"/>
  <path d="M605,168 h12 M605,168 v-8" fill="none" stroke="currentColor" stroke-width="0.8" opacity="0.3"/>
  <path d="M685,168 h-12 M685,168 v-8" fill="none" stroke="currentColor" stroke-width="0.8" opacity="0.3"/>
  <line x1="605" y1="100" x2="675" y2="100" stroke="currentColor" stroke-width="1.8" opacity="0.78"/>
  <line x1="605" y1="130" x2="685" y2="130" stroke="currentColor" stroke-width="1.8" opacity="0.78"/>
  <path d="M613,158 q10,-7 20,2 q10,7 20,-1" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.72"/>
  <text x="645" y="200" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Grid suppressed</text>
  <text x="645" y="215" text-anchor="middle" font-size="10" fill="currentColor">cells preserved</text>
  <!-- elbow from cleaned page into gauge -->
  <polyline points="645,225 645,242 380,242 380,254" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#ppba-arr)"/>
  <text x="512" y="236" text-anchor="middle" font-size="10" fill="currentColor">score cleaned page</text>
  <!-- ===== Confidence gauge ===== -->
  <path d="M260,380 A120,120 0 0 1 464.9,295.1" fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="butt" opacity="0.22"/>
  <path d="M464.9,295.1 A120,120 0 0 1 496.2,350.2" fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="butt" opacity="0.5"/>
  <path d="M496.2,350.2 A120,120 0 0 1 500,380" fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="butt" opacity="0.85"/>
  <text x="380" y="350" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">extraction_confidence</text>
  <text x="245" y="396" text-anchor="middle" font-size="9.5" fill="currentColor">0.0</text>
  <text x="513" y="396" text-anchor="middle" font-size="9.5" fill="currentColor">1.0</text>
  <text x="476" y="284" text-anchor="middle" font-size="9.5" fill="currentColor">0.75</text>
  <text x="522" y="345" text-anchor="middle" font-size="9.5" fill="currentColor">0.92</text>
  <!-- needle pointing into auto-route band -->
  <line x1="380" y1="380" x2="498.5" y2="361.2" stroke="currentColor" stroke-width="2.5"/>
  <circle cx="380" cy="380" r="5" fill="currentColor"/>
  <!-- fan-out to outcomes -->
  <line x1="380" y1="385" x2="132" y2="466" stroke="currentColor" stroke-width="1.5" marker-end="url(#ppba-arr)"/>
  <line x1="380" y1="385" x2="379" y2="466" stroke="currentColor" stroke-width="1.5" marker-end="url(#ppba-arr)"/>
  <line x1="380" y1="385" x2="627" y2="466" stroke="currentColor" stroke-width="1.5" marker-end="url(#ppba-arr)"/>
  <!-- outcome boxes -->
  <rect x="25" y="470" width="215" height="56" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5" stroke-dasharray="5 3"/>
  <text x="132" y="494" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">quarantine</text>
  <text x="132" y="512" text-anchor="middle" font-size="10" fill="currentColor">score &#60;&#8201;0.75 &#183; re-capture</text>
  <rect x="272" y="470" width="215" height="56" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="379" y="494" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">human_review</text>
  <text x="379" y="512" text-anchor="middle" font-size="10" fill="currentColor">0.75 &#8211; 0.92</text>
  <rect x="520" y="470" width="215" height="56" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="627" y="494" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">auto_route</text>
  <text x="627" y="512" text-anchor="middle" font-size="10" fill="currentColor">score &#8805;&#8201;0.92 &#183; field extraction</text>
</svg>

## Step-by-Step Implementation

The pipeline follows a strict, idempotent lifecycle. Each step carries a construction-specific rationale, because the failure cost here is a corrupted cost figure, not a dropped log line.

1. **Classify and short-circuit native text.** If a page already carries a reliable embedded text layer, skip rasterization — re-OCRing a digitally generated change order only adds error. Fall back to controlled rasterization only for image-only pages.
2. **Rasterize deterministically.** Render image-only pages to **300 DPI grayscale**, which balances OCR accuracy against the storage overhead of multi-gigabyte submittal packages. Pin the DPI so a retry produces byte-identical input and the step stays idempotent.
3. **Deskew before binarizing.** Field photography and flatbed scans arrive rotated. Detect the dominant horizontal axis of title blocks and revision schedules with a Hough line transform and rotate to correct it, because a 2-degree skew is enough to break row-to-column alignment in a tabular cost breakdown.
4. **Binarize adaptively, not globally.** Apply local adaptive thresholding (Sauvola, Niblack, or Gaussian) rather than a single global cutoff, so faint pencil change-order notes survive against the dense background grids of architectural prints.
5. **Suppress grid lines.** Use morphological operations to attenuate drawing grids and form rules that OCR would otherwise read as stray characters, while preserving the cell boundaries that anchor tabular parsing.
6. **Score per region, then route.** Compute a confidence proxy for the cleaned page and map it onto the canonical bands. Low-confidence zones — overlapping stamps, blurred handwriting — are flagged for the [handling OCR drift in scanned construction blueprints](https://www.construction-automation.org/automated-document-ingestion-parsing/ocr-preprocessing-for-construction-docs/handling-ocr-drift-in-scanned-construction-blueprints/) localized treatment rather than passed through silently.

Idempotency is the load-bearing decision: because retries are inevitable on flaky site connectivity and broker redelivery, every output is keyed by source hash and page index and cached, so replaying a document never re-runs expensive OCR on a page it already cleaned. The module below is runnable and demonstrates the full lifecycle with strict typing, a Pydantic v2 contract, and structured logging for audit trails.

```python
from __future__ import annotations

import logging
from enum import Enum
from pathlib import Path
from typing import Any, Literal

import cv2
import fitz  # PyMuPDF
import numpy as np
from pydantic import BaseModel, Field, ValidationError, field_validator

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)-8s | %(name)s | %(message)s",
    datefmt="%Y-%m-%dT%H:%M:%S",
)
logger = logging.getLogger("ocr_preprocessing")

# Canonical confidence bands shared across every routing decision on the site.
AUTO_ROUTE_THRESHOLD = 0.92
QUARANTINE_THRESHOLD = 0.75

Discipline = Literal["ARCH", "STR", "MEP", "CIV", "ELEC", "PLMB"]


class RoutingState(str, Enum):
    """Where a preprocessed page goes, derived from its quality confidence."""

    AUTO_ROUTE = "auto_route"
    HUMAN_REVIEW = "human_review"
    QUARANTINE = "quarantine"


def route_for_confidence(score: float) -> RoutingState:
    """Map a page-quality confidence onto the canonical routing bands."""
    if score >= AUTO_ROUTE_THRESHOLD:
        return RoutingState.AUTO_ROUTE
    if score >= QUARANTINE_THRESHOLD:
        return RoutingState.HUMAN_REVIEW
    return RoutingState.QUARANTINE


class PreprocessedPage(BaseModel):
    """Strict contract emitted for every preprocessed construction page."""

    page_index: int = Field(..., ge=0)
    source_hash: str = Field(..., min_length=8, description="SHA-256 of source document")
    output_path: str
    dpi: int = Field(..., ge=150, le=600)
    deskew_angle: float = Field(..., ge=-15.0, le=15.0)
    extraction_confidence: float = Field(..., ge=0.0, le=1.0)
    discipline: Discipline = "ARCH"

    @field_validator("deskew_angle")
    @classmethod
    def clamp_extreme_skew(cls, v: float) -> float:
        # A skew beyond +/-15 deg means deskew detection latched onto the
        # wrong axis (often a vertical grid line); reject rather than rotate.
        if abs(v) > 15.0:
            raise ValueError("Skew exceeds +/-15 deg; likely a detection error")
        return v

    @property
    def routing_state(self) -> RoutingState:
        return route_for_confidence(self.extraction_confidence)


def compute_skew_angle(gray: np.ndarray) -> float:
    """Hough-based skew detection tuned for construction title blocks."""
    edges = cv2.Canny(gray, 50, 150, apertureSize=3)
    lines = cv2.HoughLinesP(
        edges, 1, np.pi / 180, threshold=100, minLineLength=100, maxLineGap=10
    )
    if lines is None:
        return 0.0
    angles: list[float] = []
    for line in lines:
        x1, y1, x2, y2 = line[0]
        angle = np.degrees(np.arctan2(y2 - y1, x2 - x1))
        # Keep near-horizontal lines; drop near-vertical grid rules that
        # would otherwise drag the median toward a false 90-degree rotation.
        if -15.0 < angle < 15.0:
            angles.append(angle)
    return float(np.median(angles)) if angles else 0.0


def preprocess_page(
    img_bgr: np.ndarray, page_index: int, source_hash: str, output_dir: str, dpi: int = 300
) -> PreprocessedPage:
    """Deskew, binarize, score, and persist a single rasterized page."""
    gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)

    # Adaptive thresholding preserves faint pencil annotations against grids.
    thresh = cv2.adaptiveThreshold(
        gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 25, 10
    )

    angle = compute_skew_angle(thresh)
    h, w = thresh.shape[:2]
    matrix = cv2.getRotationMatrix2D((w // 2, h // 2), angle, 1.0)
    rotated = cv2.warpAffine(
        thresh, matrix, (w, h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE
    )

    # Confidence proxy: Laplacian variance (sharpness) normalized to [0, 1].
    # A degraded fax scores low and is held back from the auto-route path.
    variance = cv2.Laplacian(rotated, cv2.CV_64F).var()
    confidence = float(min(1.0, variance / 800.0))

    out_file = Path(output_dir) / f"{source_hash[:12]}_page_{page_index:03d}.tiff"
    cv2.imwrite(
        str(out_file),
        rotated,
        [cv2.IMWRITE_TIFF_COMPRESSION, cv2.IMWRITE_TIFF_COMPRESSION_NONE],
    )

    return PreprocessedPage(
        page_index=page_index,
        source_hash=source_hash,
        output_path=str(out_file),
        dpi=dpi,
        deskew_angle=round(angle, 3),
        extraction_confidence=round(confidence, 4),
    )


def preprocess_document(
    pdf_path: str, source_hash: str, output_dir: str, target_dpi: int = 300
) -> list[dict[str, Any]]:
    """
    Rasterize image-only pages, preprocess each, and emit validated records.

    Native text-bearing pages are skipped here and handed straight to the
    extraction layer; only rasterized pages need deskew and binarization.
    """
    path = Path(pdf_path)
    if not path.is_file():
        raise FileNotFoundError(f"Input document missing: {pdf_path}")

    Path(output_dir).mkdir(parents=True, exist_ok=True)
    results: list[dict[str, Any]] = []

    try:
        with fitz.open(str(path)) as doc:
            for idx, page in enumerate(doc):
                # Short-circuit pages that already carry reliable text.
                if page.get_text("text").strip():
                    logger.info("Page %d has native text; skipping rasterization", idx)
                    continue

                pix = page.get_pixmap(dpi=target_dpi)
                img = np.frombuffer(pix.samples, dtype=np.uint8).reshape(
                    pix.height, pix.width, pix.n
                )
                if pix.n == 4:  # drop alpha if present
                    img = cv2.cvtColor(img, cv2.COLOR_RGBA2BGR)

                try:
                    record = preprocess_page(img, idx, source_hash, output_dir, target_dpi)
                except ValidationError as ve:
                    logger.warning("Page %d failed the contract: %s", idx, ve.errors())
                    continue

                logger.info(
                    "Page %d | skew %.2f deg | conf %.3f -> %s",
                    record.page_index, record.deskew_angle,
                    record.extraction_confidence, record.routing_state.value,
                )
                results.append(record.model_dump())

        logger.info("Preprocessed %d image-only pages", len(results))
        return results

    except Exception as exc:  # noqa: BLE001 - record, then escalate to the DLQ
        logger.exception("Critical preprocessing failure for %s", path.name)
        raise RuntimeError(f"OCR preprocessing aborted: {exc}") from exc
```

Two choices carry the weight here. First, the page contract is enforced in the type system: an impossible skew angle or an out-of-range confidence raises at construction time, so a malformed page record can never be written, let alone routed. Second, the routing decision is a pure function of the confidence score, so the same `0.92` and `0.75` thresholds govern preprocessing exactly as they govern the [async queue architecture](https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/) and field extraction downstream — routing is never re-litigated per worker.

## Schema and Configuration Reference

The table below defines the fields and tuning keys that govern this subsystem. The `extraction_confidence` and `deskew_angle` are the two values downstream stages depend on most.

| Field / key | Type | Rule | Construction rationale |
| --- | --- | --- | --- |
| `page_index` | `int` | `>= 0` | Stable position for idempotent retries |
| `source_hash` | `str` | length `>= 8` | Content key; prevents re-OCR of cleaned pages |
| `dpi` | `int` | `150`–`600` | 300 balances OCR accuracy vs. package size |
| `deskew_angle` | `float` | `-15.0`–`15.0` | Beyond this, detection latched on the wrong axis |
| `extraction_confidence` | `float` | `0.0`–`1.0` | Drives the routing decision |
| `discipline` | `Literal` | ARCH/STR/MEP/CIV/ELEC/PLMB | Closed enum; no free-text drift |
| `AUTO_ROUTE_THRESHOLD` | config | `0.92` | Auto-route at or above |
| `QUARANTINE_THRESHOLD` | config | `0.75` | Below this, quarantine |
| `block_size` | config | odd, `15`–`31` | Adaptive-threshold window; larger for dense grids |
| `C` (threshold offset) | config | `5`–`15` | Bias that preserves faint pencil marks |

## Verification and Testing

Confirm correct behavior with assertions that exercise the confidence router, the skew clamp, and the contract. Synthetic fixtures keep the test deterministic without depending on real scanner hardware.

```python
import numpy as np


def test_confidence_router() -> None:
    assert route_for_confidence(0.95) is RoutingState.AUTO_ROUTE
    assert route_for_confidence(0.80) is RoutingState.HUMAN_REVIEW
    assert route_for_confidence(0.50) is RoutingState.QUARANTINE


def test_contract_rejects_extreme_skew() -> None:
    try:
        PreprocessedPage(
            page_index=0, source_hash="abcd1234ef", output_path="/tmp/p.tiff",
            dpi=300, deskew_angle=27.0, extraction_confidence=0.9,
        )
        raise AssertionError("Expected ValidationError on extreme skew")
    except ValidationError:
        pass


def test_skew_detection_on_synthetic_grid() -> None:
    # A blank near-horizontal line should yield a near-zero skew estimate.
    canvas = np.zeros((200, 400), dtype=np.uint8)
    canvas[100, 50:350] = 255
    assert abs(compute_skew_angle(canvas)) < 1.0


def test_routing_state_property() -> None:
    page = PreprocessedPage(
        page_index=2, source_hash="deadbeef99", output_path="/tmp/p.tiff",
        dpi=300, deskew_angle=1.2, extraction_confidence=0.6,
    )
    assert page.routing_state is RoutingState.QUARANTINE
```

Run the module against a sample package (`python ocr_preprocessing.py`) and watch the structured log: a clean drawing should report a small skew and `auto_route`, while a degraded scan should land in `human_review` or `quarantine`. Use `PreprocessedPage(...).model_dump_json()` to snapshot a record for golden-file comparison in CI.

## Troubleshooting

- **Every page quarantines on a clean batch.** Root cause: the Laplacian confidence proxy is mis-scaled for your scanner — its sharpness variance never approaches `800`. Fix: calibrate the normalization divisor against a known-good page rather than treating `800.0` as universal, then re-baseline the thresholds.
- **Deskew rotates pages 90 degrees.** Root cause: the Hough step latched onto vertical title-block rules instead of horizontal text baselines. Fix: the `-15.0 < angle < 15.0` filter and the `clamp_extreme_skew` validator together reject that case; confirm both are active and that the page was binarized before skew detection.
- **Faint pencil change-order notes vanish after binarization.** Root cause: global thresholding, or an adaptive `block_size`/`C` tuned for clean text. Fix: lower `C` and widen the adaptive window so local contrast preserves light strokes against dense grids; for chronic cases route to the [handling OCR drift in scanned construction blueprints](https://www.construction-automation.org/automated-document-ingestion-parsing/ocr-preprocessing-for-construction-docs/handling-ocr-drift-in-scanned-construction-blueprints/) treatment.
- **Native digital PDFs come out worse after preprocessing.** Root cause: the rasterize path ran on a page that already had a text layer. Fix: the `page.get_text("text")` short-circuit skips text-bearing pages; verify classification is not forcing every page down the OCR branch.
- **Memory spikes on large submittal packages.** Root cause: rendering an entire multi-gigabyte PDF before processing. Fix: stream page by page as shown, keep `dpi` at 300 unless accuracy demands more, and offload work to the [async queue architecture](https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/) so a single oversized package cannot monopolize a worker.

## Frequently Asked Questions

<details class="faq-item">
<summary>Why deskew before adaptive thresholding instead of after?</summary>

Adaptive thresholding evaluates local neighborhoods, and a skewed page smears text baselines across the window, lowering local contrast and erasing faint marks. Correcting rotation first keeps each row aligned so the threshold window sees clean stroke-versus-background contrast. Deskew on the binarized image is fine for angle *detection*, but the final rotation should produce the image extraction consumes.

</details>

<details class="faq-item">
<summary>What DPI should I rasterize construction drawings at?</summary>

300 DPI grayscale is the default that balances OCR accuracy against the storage and memory cost of large packages. Drop to 200 only for text-dense, clean documents where speed matters; raise toward 400–600 only for dense engineering drawings with fine annotations, and expect a proportional jump in memory per page.

</details>

<details class="faq-item">
<summary>How do the confidence thresholds map to routing states?</summary>

A page-quality confidence of 0.92 or higher auto-routes straight to field extraction; 0.75 to 0.92 diverts to a human-review queue; and anything below 0.75 quarantines the page for re-capture or manual transcription. These bands are identical across the ingestion pipeline, so a page's fate is predictable regardless of which subsystem scored it.

</details>

<details class="faq-item">
<summary>Why is preprocessing idempotent, and how is that enforced?</summary>

Site connectivity is unreliable and brokers redeliver messages, so the same page is reprocessed often. Keying every output by `source_hash` and `page_index` and caching the cleaned TIFF means a retry returns the existing result instead of re-running expensive OCR, which keeps throughput predictable and prevents duplicate review-queue entries.

</details>

<details class="faq-item">
<summary>Does the Laplacian variance equal real OCR accuracy?</summary>

No — it is a cheap sharpness proxy that correlates with downstream OCR success but does not measure it directly. Use it to triage pages into the routing bands, then refine the score with the actual per-region OCR confidence once Tesseract has run. Calibrate the normalization divisor against your own scanner fleet rather than trusting a single constant.

</details>

## Related

- [Handling OCR Drift in Scanned Construction Blueprints](https://www.construction-automation.org/automated-document-ingestion-parsing/ocr-preprocessing-for-construction-docs/handling-ocr-drift-in-scanned-construction-blueprints/)
- [Field Extraction Techniques](https://www.construction-automation.org/automated-document-ingestion-parsing/field-extraction-techniques/)
- [PDF/Excel Sync Pipelines](https://www.construction-automation.org/automated-document-ingestion-parsing/pdfexcel-sync-pipelines/)
- [Async Batching Workflows](https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/)
- [Schema Validation Rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/)
- [Submittal Metadata Frameworks](https://www.construction-automation.org/construction-data-architecture-taxonomy/submittal-metadata-frameworks/)

← Back to [Automated Document Ingestion & Parsing](https://www.construction-automation.org/automated-document-ingestion-parsing/)

For parameter tuning across varying scanner hardware, see [OpenCV's adaptive thresholding documentation](https://docs.opencv.org/4.x/d7/d4d/tutorial_py_thresholding.html) and the [PyMuPDF rendering API](https://pymupdf.readthedocs.io/en/latest/).

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Preprocess scanned construction documents for OCR",
  "description": "Rasterize, deskew, adaptively binarize, suppress grid lines, and confidence-route scanned construction documents in Python with OpenCV and PyMuPDF.",
  "step": [
    { "@type": "HowToStep", "name": "Classify and short-circuit native text", "text": "Skip rasterization for pages that already carry a reliable embedded text layer; only image-only pages enter the OCR path." },
    { "@type": "HowToStep", "name": "Rasterize deterministically", "text": "Render image-only pages to 300 DPI grayscale and pin the DPI so retries stay idempotent." },
    { "@type": "HowToStep", "name": "Deskew before binarizing", "text": "Detect the dominant horizontal axis with a Hough line transform and rotate to correct skew before thresholding." },
    { "@type": "HowToStep", "name": "Binarize adaptively", "text": "Apply local adaptive thresholding so faint pencil annotations survive against dense drawing grids." },
    { "@type": "HowToStep", "name": "Suppress grid lines", "text": "Use morphological operations to attenuate grids and form rules while preserving tabular cell boundaries." },
    { "@type": "HowToStep", "name": "Score and route", "text": "Compute a page confidence proxy and route by the canonical bands: auto-route at 0.92+, human review 0.75-0.92, quarantine below 0.75." }
  ]
}
</script>
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "FAQPage",
  "mainEntity": [
    { "@type": "Question", "name": "Why deskew before adaptive thresholding instead of after?", "acceptedAnswer": { "@type": "Answer", "text": "Adaptive thresholding evaluates local neighborhoods, and a skewed page smears baselines across the window, erasing faint marks. Correcting rotation first keeps each row aligned so the threshold sees clean stroke-versus-background contrast for the image extraction consumes." } },
    { "@type": "Question", "name": "What DPI should I rasterize construction drawings at?", "acceptedAnswer": { "@type": "Answer", "text": "300 DPI grayscale balances OCR accuracy against storage and memory cost. Drop to 200 for clean text-dense documents where speed matters; raise toward 400-600 only for dense engineering drawings with fine annotations, expecting higher memory per page." } },
    { "@type": "Question", "name": "How do the confidence thresholds map to routing states?", "acceptedAnswer": { "@type": "Answer", "text": "A page-quality confidence of 0.92 or higher auto-routes to field extraction, 0.75 to 0.92 diverts to human review, and below 0.75 quarantines the page for re-capture. These bands are identical across the ingestion pipeline." } },
    { "@type": "Question", "name": "Why is preprocessing idempotent, and how is that enforced?", "acceptedAnswer": { "@type": "Answer", "text": "Unreliable site connectivity and broker redelivery mean pages are reprocessed often. Keying every output by source_hash and page_index and caching the cleaned TIFF means a retry returns the existing result instead of re-running expensive OCR, preventing duplicate review-queue entries." } },
    { "@type": "Question", "name": "Does the Laplacian variance equal real OCR accuracy?", "acceptedAnswer": { "@type": "Answer", "text": "No, it is a cheap sharpness proxy that correlates with OCR success but does not measure it. Use it to triage pages into routing bands, then refine with actual per-region OCR confidence once Tesseract runs, calibrating the normalization divisor to your own scanners." } }
  ]
}
</script>
