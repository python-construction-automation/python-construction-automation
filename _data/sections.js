// Hand-curated metadata for the top-level content sections. Order here drives
// nav order, hero CTA order, and footer order.
module.exports = [
  {
    slug: "automated-document-ingestion-parsing",
    title: "Automated Document Ingestion & Parsing",
    short: "Document Ingestion",
    blurb:
      "Python pipelines for RFI/submittal parsing, OCR preprocessing, schema-validated field extraction, async batching, and PDF/Excel sync.",
    icon: "ingest",
    accent: "#1f4e79",
  },
  {
    slug: "construction-data-architecture-taxonomy",
    title: "Construction Data Architecture & Taxonomy",
    short: "Data Architecture",
    blurb:
      "Canonical schemas, WBS mapping, budget code standardization, RFI/submittal metadata frameworks, security boundaries, and fallback alert routing.",
    icon: "architecture",
    accent: "#f59e0b",
  },
  {
    slug: "schedule-sync-integration",
    title: "Schedule Sync & Critical Path Integration",
    short: "Schedule Sync",
    blurb:
      "Parse Primavera P6 and MS Project exports, detect critical-path deltas and total-float erosion, track baseline variance, and log schedule impacts from change orders and RFIs.",
    icon: "schedule",
    accent: "#0f766e",
  },
];
