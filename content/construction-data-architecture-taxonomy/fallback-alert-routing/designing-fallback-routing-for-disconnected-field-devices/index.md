---
title: "Designing fallback routing for disconnected field devices"
description: "Build an on-device queue that survives cellular dead zones on a job site — durable local persistence, clock-skew-safe timestamps, idempotent replay, and confidence-band routing when a field device reconnects."
slug: designing-fallback-routing-for-disconnected-field-devices
type: article
breadcrumb: "Disconnected Field Devices"
datePublished: 2025-09-30
dateModified: 2026-06-27
---

# Designing fallback routing for disconnected field devices

Connectivity on an active construction site is never a given: cellular dead zones below a deck pour, RF interference from tower cranes, and basement levels with no signal routinely cut a tablet or sensor off mid-submission. This page covers exactly one slice of that problem — how to design an *on-device* fallback queue that captures a change order, RFI, daily log, or safety incident the instant it is created, persists it durably while the device is offline, and then replays it deterministically when the radio comes back, without losing data, duplicating postings, or routing a high-impact payload to the wrong reviewer. It is the device-side complement to the broader [fallback alert routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/) workflow, which assumes a payload has already reached the gateway; here the gateway is unreachable, so the routing decision must be staged locally and resolved on reconnect. Every field record it queues still carries the identifiers defined by the parent [Construction Data Architecture & Taxonomy](https://www.construction-automation.org/construction-data-architecture-taxonomy/) layer, so the codes that route it offline are the same ones that aggregate it once it lands.

## Key rules and specification

Treat the disconnected window as a first-class operating mode, not an error path. The constraints below are what separate a queue that silently corrupts the ledger from one that is replay-safe.

| Rule | Specification | Why it matters downstream |
| --- | --- | --- |
| Durable local store | Write to a transactional store (SQLite WAL), not in-memory or a flat file | An app crash or battery death before sync must not lose the record |
| Idempotency key | Deterministic hash of `device_id + captured_at + doc_type` | Network flapping replays the same payload; the server must dedupe |
| Monotonic capture time | Stamp `captured_at` in UTC; also record device clock-skew | A device with a wrong clock posts a change order to the wrong day |
| Schema version pin | Every record carries a `schema_version` Literal | A device offline for weeks may pre-date the current gateway schema |
| Priority preemption | Safety incidents and high-cost change orders jump the queue | A routine daily log must never delay an injury report on reconnect |
| Confidence-band routing | Score each record `0.92` auto-route, `0.75–0.92` review, `<0.75` quarantine | Stale or skewed records get a human, not a silent auto-post |
| Bounded retention | Cap queue size and age; quarantine never auto-purges | A device offline for a month cannot exhaust local storage |

Two rules carry the most weight on a disconnected device. **Monotonic capture time** is the one most teams overlook: a field tablet whose clock has drifted (or reset to epoch after a dead battery) will stamp every queued record with a wrong time, so on reconnect the gateway routes a `$40,000` change order against the wrong billing period. Record the skew at capture and let it drive the confidence score. And **idempotency** is non-negotiable, because the failure mode here is not a single outage but *flapping* — the radio oscillates between one and two bars, the dispatch loop fires repeatedly, and without a deterministic key the same safety incident is filed three times.

## Production code example

The module below is a self-contained on-device router. It validates each field record with a Pydantic v2 model (Literal-typed document and discipline codes, regex-checked [WBS element](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/) and MasterFormat division), persists it to a WAL-mode SQLite queue, and on reconnect assigns a routing confidence that follows the pipeline's canonical bands — `0.92` and above auto-routes, `0.75–0.92` goes to human review, and anything below `0.75` (or any safety incident) is quarantined for a person to clear. It is the same confidence contract the [schema validation rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/) gates apply at the gateway, pushed down to the edge.

```python
from __future__ import annotations

import hashlib
import json
import logging
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Iterator, Literal

from pydantic import BaseModel, Field, field_validator

logger = logging.getLogger("construction.field_fallback")

DocType = Literal["change_order", "rfi", "daily_log", "submittal", "safety_incident"]
Discipline = Literal["ARCH", "STR", "MEP", "CIV", "ELEC", "PLMB"]
SchemaVersion = Literal["1.0", "1.1", "2.0"]
RoutingAction = Literal["auto_route", "human_review", "quarantine"]

# WBS elements follow PROJ-NNN-DIV-NN; MasterFormat divisions are XX XX XX.
_WBS = r"^[A-Z]{2,5}-\d{3}-\d{2}-\d{2}$"
_MASTERFORMAT = r"^\d{2} \d{2} \d{2}$"

# A payload below this confidence is never auto-posted on reconnect.
AUTO_ROUTE = 0.92
REVIEW_FLOOR = 0.75
# Beyond this skew the device clock is untrustworthy; force review.
MAX_TRUSTED_SKEW_SECONDS = 120


class FieldRecord(BaseModel):
    """A field-captured payload staged for routing once connectivity returns."""

    model_config = {"frozen": True, "extra": "forbid"}

    device_id: str = Field(min_length=3, max_length=48)
    doc_type: DocType
    discipline: Discipline
    wbs_element: str = Field(pattern=_WBS)
    masterformat_division: str = Field(pattern=_MASTERFORMAT)
    budget_impact_usd: float = Field(ge=0.0)
    schema_version: SchemaVersion
    captured_at: datetime
    clock_skew_seconds: float = Field(ge=0.0, default=0.0)
    body: dict[str, Any] = Field(default_factory=dict)

    @field_validator("captured_at")
    @classmethod
    def _require_utc(cls, v: datetime) -> datetime:
        # A naive timestamp from an offline device routes to the wrong day.
        if v.tzinfo is None:
            raise ValueError("captured_at must be timezone-aware UTC")
        return v.astimezone(timezone.utc)

    @property
    def idempotency_key(self) -> str:
        # Deterministic: flapping replays collapse to one server-side record.
        seed = f"{self.device_id}:{self.captured_at.isoformat()}:{self.doc_type}"
        return hashlib.sha256(seed.encode()).hexdigest()

    def routing(self, current_schema: SchemaVersion) -> tuple[RoutingAction, float, str]:
        """Score the record against the canonical confidence bands."""
        confidence = 1.0
        notes: list[str] = []
        if self.clock_skew_seconds > MAX_TRUSTED_SKEW_SECONDS:
            confidence -= 0.30
            notes.append(f"clock skew {self.clock_skew_seconds:.0f}s")
        if self.schema_version != current_schema:
            confidence -= 0.20
            notes.append(f"schema {self.schema_version} != {current_schema}")
        detail = "; ".join(notes) or "clean"

        # Safety incidents are escalated to a human regardless of score.
        if self.doc_type == "safety_incident":
            return "quarantine", confidence, "safety_incident: human review required"
        if confidence >= AUTO_ROUTE:
            return "auto_route", confidence, detail
        if confidence >= REVIEW_FLOOR:
            return "human_review", confidence, detail
        return "quarantine", confidence, detail


class FieldQueue:
    """Durable, replay-safe on-device queue backed by WAL-mode SQLite."""

    def __init__(self, db_path: str) -> None:
        self.db_path = db_path
        with self._conn() as c:
            c.execute("PRAGMA journal_mode=WAL")  # survive crashes mid-write
            c.execute(
                """CREATE TABLE IF NOT EXISTS queue (
                    key TEXT PRIMARY KEY,
                    priority INTEGER NOT NULL,
                    captured_at TEXT NOT NULL,
                    record TEXT NOT NULL,
                    synced INTEGER NOT NULL DEFAULT 0
                )"""
            )

    @contextmanager
    def _conn(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.db_path)
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def enqueue(self, record: FieldRecord) -> str:
        # Safety incidents (0) preempt change orders (1) preempt everything else (2).
        priority = 0 if record.doc_type == "safety_incident" else (
            1 if record.doc_type == "change_order" and record.budget_impact_usd > 50_000 else 2
        )
        with self._conn() as c:
            c.execute(
                "INSERT OR IGNORE INTO queue (key, priority, captured_at, record) "
                "VALUES (?, ?, ?, ?)",
                (record.idempotency_key, priority,
                 record.captured_at.isoformat(), record.model_dump_json()),
            )
        logger.info("queued %s key=%s", record.doc_type, record.idempotency_key[:12])
        return record.idempotency_key

    def drain(self, current_schema: SchemaVersion) -> list[dict[str, Any]]:
        """On reconnect: route pending records by priority, then capture order."""
        results: list[dict[str, Any]] = []
        with self._conn() as c:
            rows = c.execute(
                "SELECT key, record FROM queue WHERE synced = 0 "
                "ORDER BY priority ASC, captured_at ASC"
            ).fetchall()
            for key, raw in rows:
                record = FieldRecord.model_validate_json(raw)
                action, confidence, detail = record.routing(current_schema)
                if action == "auto_route":
                    # Real dispatch goes here; the key is the server dedupe token.
                    c.execute("UPDATE queue SET synced = 1 WHERE key = ?", (key,))
                    logger.info("auto_route %s conf=%.2f", key[:12], confidence)
                else:
                    logger.warning("%s %s conf=%.2f (%s)", action, key[:12], confidence, detail)
                results.append({"key": key, "action": action,
                                "confidence": round(confidence, 2), "detail": detail})
        return results
```

<svg viewBox="0 0 760 720" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="ffq-title ffq-desc" style="width:100%;max-width:760px;display:block;margin:1.5rem auto;font-family:inherit;">
  <title id="ffq-title">On-device fallback queue: capture offline, replay on reconnect</title>
  <desc id="ffq-desc">While the device is offline in a cellular dead zone, a field capture (RFI, change order, or safety log) is validated by a Pydantic FieldRecord with Literal codes and a UTC capture time plus clock skew, then written to a crash-safe WAL SQLite queue under an idempotency key (sha256 of device, time, and type) that makes flapping retries deduplicate. When the radio returns, drain() reads unsynced records ordered by priority — safety incidents first, then change orders over fifty thousand dollars, then routine logs — and scores each one, subtracting 0.30 for clock skew beyond 120 seconds and 0.20 for schema drift. A score of 0.92 or higher auto-routes and marks the record synced; 0.75 to 0.92 goes to human review; below 0.75, or any safety incident, is quarantined for a person to clear and is never auto-purged.</desc>
  <defs>
    <marker id="ffq-arr" markerWidth="9" markerHeight="9" refX="6.5" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="currentColor"/>
    </marker>
  </defs>
  <!-- OFFLINE phase container -->
  <rect x="20" y="24" width="720" height="256" rx="10" fill="currentColor" opacity="0.04" stroke="currentColor" stroke-width="1.5" stroke-dasharray="5 4"/>
  <text x="34" y="44" font-size="12" font-weight="700" fill="currentColor" opacity="0.85">On device · offline (cellular dead zone)</text>
  <!-- capture -->
  <rect x="260" y="54" width="240" height="54" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="380" y="76" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor">Field capture</text>
  <text x="380" y="94" text-anchor="middle" font-size="11" fill="currentColor">RFI · change order · safety log</text>
  <!-- validate -->
  <line x1="380" y1="108" x2="380" y2="134" stroke="currentColor" stroke-width="1.5" marker-end="url(#ffq-arr)"/>
  <rect x="260" y="136" width="240" height="54" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="380" y="158" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor">Pydantic FieldRecord</text>
  <text x="380" y="176" text-anchor="middle" font-size="11" fill="currentColor">Literal codes · UTC time + skew</text>
  <!-- WAL queue -->
  <line x1="380" y1="190" x2="380" y2="216" stroke="currentColor" stroke-width="1.5" marker-end="url(#ffq-arr)"/>
  <rect x="260" y="218" width="240" height="54" rx="8" fill="currentColor" opacity="0.07" stroke="currentColor" stroke-width="1.5" stroke-dasharray="4 3"/>
  <text x="380" y="240" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor">WAL SQLite queue</text>
  <text x="380" y="258" text-anchor="middle" font-size="11" fill="currentColor">atomic write · crash-safe</text>
  <!-- idempotency annotation -->
  <text x="512" y="225" font-size="11" font-weight="600" fill="currentColor">INSERT OR IGNORE</text>
  <text x="512" y="241" font-size="10.5" fill="currentColor">key = sha256(device ·</text>
  <text x="512" y="255" font-size="10.5" fill="currentColor">time · type)</text>
  <text x="512" y="269" font-size="10.5" fill="currentColor" opacity="0.85">flap-safe dedupe</text>
  <!-- reconnect bridge -->
  <line x1="380" y1="272" x2="380" y2="316" stroke="currentColor" stroke-width="1.5" marker-end="url(#ffq-arr)"/>
  <text x="392" y="296" text-anchor="start" font-size="11" font-weight="600" fill="currentColor">radio returns</text>
  <!-- RECONNECT phase container -->
  <rect x="20" y="300" width="720" height="400" rx="10" fill="currentColor" opacity="0.04" stroke="currentColor" stroke-width="1.5" stroke-dasharray="5 4"/>
  <text x="34" y="320" font-size="12" font-weight="700" fill="currentColor" opacity="0.85">On reconnect · replay</text>
  <!-- drain -->
  <rect x="260" y="332" width="240" height="56" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="380" y="355" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor">drain() where synced = 0</text>
  <text x="380" y="373" text-anchor="middle" font-size="11" fill="currentColor">ORDER BY priority, captured_at</text>
  <!-- priority annotation -->
  <text x="34" y="346" font-size="11" font-weight="600" fill="currentColor">priority order</text>
  <text x="34" y="362" font-size="10.5" fill="currentColor">1 · safety_incident</text>
  <text x="34" y="376" font-size="10.5" fill="currentColor">2 · change order &#62; $50k</text>
  <text x="34" y="390" font-size="10.5" fill="currentColor">3 · daily log · RFI</text>
  <!-- to confidence -->
  <line x1="380" y1="388" x2="380" y2="416" stroke="currentColor" stroke-width="1.5" marker-end="url(#ffq-arr)"/>
  <!-- confidence diamond -->
  <polygon points="380,418 490,470 380,522 270,470" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="380" y="466" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">confidence</text>
  <text x="380" y="483" text-anchor="middle" font-size="11" fill="currentColor">score</text>
  <!-- scoring annotation -->
  <text x="512" y="430" font-size="10.5" fill="currentColor">&#8722; 0.30 skew &#62; 120s</text>
  <text x="512" y="446" font-size="10.5" fill="currentColor">&#8722; 0.20 schema drift</text>
  <!-- branches -->
  <path d="M270,470 L135,470 L135,616" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#ffq-arr)"/>
  <text x="200" y="462" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor">&#8805; 0.92</text>
  <line x1="380" y1="522" x2="380" y2="616" stroke="currentColor" stroke-width="1.5" marker-end="url(#ffq-arr)"/>
  <text x="416" y="566" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor">0.75&#8211;0.92</text>
  <path d="M490,470 L625,470 L625,616" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#ffq-arr)"/>
  <text x="560" y="462" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor">&#60; 0.75 · safety</text>
  <!-- disposition boxes -->
  <rect x="30" y="618" width="210" height="60" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="135" y="642" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Auto-route</text>
  <text x="135" y="660" text-anchor="middle" font-size="11" fill="currentColor">dispatch · SET synced = 1</text>
  <rect x="275" y="618" width="210" height="60" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="380" y="642" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Human review</text>
  <text x="380" y="660" text-anchor="middle" font-size="11" fill="currentColor">reconciliation console</text>
  <rect x="520" y="618" width="210" height="60" rx="8" fill="currentColor" opacity="0.07" stroke="currentColor" stroke-width="1.5" stroke-dasharray="4 3"/>
  <text x="625" y="642" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Quarantine</text>
  <text x="625" y="660" text-anchor="middle" font-size="11" fill="currentColor">person clears · never purged</text>
</svg>

## Common mistakes and gotchas

- **Trusting the device clock.** An offline tablet whose battery died comes back with a clock at epoch or hours adrift, and a naive `datetime.now()` stamp routes the record to the wrong billing period or sort position. Always capture `clock_skew_seconds` against a server time delta at sync and let it pull the confidence below `0.92` so a human confirms the date before it posts — the same naive-timestamp failure that breaks routing across time zones at the gateway.
- **Queuing without an idempotency key.** Network flapping is the normal case, not the exception: the radio reconnects, the dispatch loop fires, and the connection drops again mid-POST. Without the deterministic `idempotency_key`, the retry files a second safety incident or a duplicate change order. The `INSERT OR IGNORE` on the hash collapses replays locally, and the same key becomes the server's dedupe token. This is the device-side mirror of the retry discipline in [error handling protocols](https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/).
- **Auto-purging to reclaim storage.** When the bounded queue fills, deleting the oldest records to make room throws away exactly the data the device went offline to protect. Cap retention by *count and age*, but only ever purge records already marked `synced`; quarantined and unsent records must block new captures (and warn the user) rather than be silently dropped.

## Integration pointer

This queue runs at the very edge of the pipeline, on the field device itself, and hands off to the server-side [fallback alert routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/) engine the moment connectivity returns — `auto_route` records flow straight to the gateway under their idempotency key, while `human_review` and `quarantine` records surface in the same reconciliation console an estimator uses for flagged cost data. The `budget_impact_usd` threshold that preempts a change order in the local queue should match the executive-bypass threshold defined in [budget code standardization](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/), so a payload that is urgent offline stays urgent online. And because every queued record is already a validated, versioned model, it slots cleanly into the gateway's [RFI schema design](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/) contract without a second parse — the device and the server speak the same schema, the same confidence bands, and the same audit format.

## Frequently asked questions

<details class="faq-item">
<summary>Why SQLite WAL instead of a JSON file or in-memory queue on the device?</summary>

A field device can lose power or be force-killed by the OS at any moment, often mid-write. An in-memory queue evaporates and a flat JSON file can be left half-written and unparseable. SQLite in WAL (write-ahead logging) mode commits each record atomically and recovers cleanly after a crash, so a change order captured one second before the battery dies is still there on the next boot. It also gives you indexed priority ordering for the reconnect drain without loading the whole queue into memory.
</details>

<details class="faq-item">
<summary>How does the confidence score decide routing on reconnect?</summary>

Each record starts at `1.0` and loses confidence for the two risks unique to a disconnected device: a clock skew beyond the trusted window and a `schema_version` that no longer matches the gateway. A score of `0.92` or higher auto-routes, `0.75` to `0.92` goes to human review, and anything below `0.75` is quarantined. Safety incidents are quarantined for human review regardless of score, because an injury report is never something a heuristic should silently auto-file.
</details>

<details class="faq-item">
<summary>What stops network flapping from filing the same record twice?</summary>

The `idempotency_key` is a SHA-256 hash of `device_id`, `captured_at`, and `doc_type`, so an identical capture always produces an identical key. Locally, `INSERT OR IGNORE` means a retried enqueue is a no-op. On the wire, the same key travels with the payload as the server's dedupe token, so even if the radio drops mid-POST and the drain loop resends, the gateway resolves both attempts to one authoritative record instead of double-booking it.
</details>

<details class="faq-item">
<summary>How long should records stay on the device before they sync?</summary>

Retention is bounded by count and age, not by an aggressive purge. Records marked `synced` can be trimmed once they exceed the retention window, but unsent and quarantined records must persist until they are delivered or cleared by a person — even if that means the device for several weeks. If the queue approaches its cap, warn the user and block new low-priority captures rather than discarding queued data, since storage pressure is never a reason to lose an unsent safety or cost record.
</details>

## Related

- [Fallback Alert Routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/) — the server-side engine this on-device queue hands off to
- [WBS Mapping Strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/) — the WBS element format each queued record carries
- [Budget Code Standardization](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/) — where the high-cost preemption threshold is defined
- [Best practices for structuring RFI JSON payloads for APIs](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/best-practices-for-structuring-rfi-json-payloads-for-apis/) — the envelope contract these records validate against
- [Implementing retry logic for failed API document pulls](https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/implementing-retry-logic-for-failed-api-document-pulls/) — the backoff and replay discipline the reconnect drain reuses

← Back to [Fallback Alert Routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "Article",
  "headline": "Designing fallback routing for disconnected field devices",
  "description": "Build an on-device queue that survives cellular dead zones on a job site: durable local persistence, clock-skew-safe timestamps, idempotent replay, and confidence-band routing on reconnect.",
  "datePublished": "2025-09-30",
  "dateModified": "2026-06-27",
  "author": {"@type": "Organization", "name": "Construction Automation"},
  "publisher": {"@type": "Organization", "name": "Construction Automation"},
  "mainEntityOfPage": "https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/designing-fallback-routing-for-disconnected-field-devices/"
}
</script>

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  "itemListElement": [
    {"@type": "ListItem", "position": 1, "name": "Construction Data Architecture & Taxonomy", "item": "https://www.construction-automation.org/construction-data-architecture-taxonomy/"},
    {"@type": "ListItem", "position": 2, "name": "Fallback Alert Routing", "item": "https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/"},
    {"@type": "ListItem", "position": 3, "name": "Disconnected Field Devices", "item": "https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/designing-fallback-routing-for-disconnected-field-devices/"}
  ]
}
</script>

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Designing fallback routing for disconnected field devices",
  "description": "Capture, persist, and replay field records from a disconnected construction device with idempotent, confidence-band routing.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Validate and stamp the record at capture",
      "text": "Validate each field record with a Pydantic model using Literal document and discipline codes and regex-checked WBS and MasterFormat identifiers, stamping a timezone-aware UTC capture time plus the device clock skew.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/designing-fallback-routing-for-disconnected-field-devices/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Persist durably to a WAL-mode queue",
      "text": "Write the record to a WAL-mode SQLite queue under a deterministic idempotency key so a crash or network flap cannot lose or duplicate it.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/designing-fallback-routing-for-disconnected-field-devices/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Drain by priority on reconnect",
      "text": "When connectivity returns, drain pending records by priority then capture order so safety incidents and high-cost change orders dispatch ahead of routine logs.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/designing-fallback-routing-for-disconnected-field-devices/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Route by confidence band",
      "text": "Score each record against clock skew and schema drift, auto-routing at 0.92 or higher, sending 0.75 to 0.92 to human review, and quarantining anything lower or any safety incident.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/designing-fallback-routing-for-disconnected-field-devices/#production-code-example"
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
      "name": "Why SQLite WAL instead of a JSON file or in-memory queue on the device?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "A field device can lose power or be killed mid-write. In-memory queues evaporate and flat JSON files can be left half-written. SQLite in WAL mode commits each record atomically and recovers after a crash, so a change order captured a second before the battery dies survives. It also gives indexed priority ordering for the reconnect drain without loading the whole queue into memory."
      }
    },
    {
      "@type": "Question",
      "name": "How does the confidence score decide routing on reconnect?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Each record starts at 1.0 and loses confidence for clock skew beyond the trusted window and a schema_version that no longer matches the gateway. 0.92 or higher auto-routes, 0.75 to 0.92 goes to human review, and below 0.75 is quarantined. Safety incidents are quarantined for human review regardless of score."
      }
    },
    {
      "@type": "Question",
      "name": "What stops network flapping from filing the same record twice?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The idempotency key is a SHA-256 hash of device_id, captured_at, and doc_type, so an identical capture yields an identical key. Locally INSERT OR IGNORE makes a retried enqueue a no-op, and the same key travels with the payload as the server dedupe token, so a resend after a dropped POST resolves to one authoritative record."
      }
    },
    {
      "@type": "Question",
      "name": "How long should records stay on the device before they sync?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Retention is bounded by count and age, not an aggressive purge. Synced records can be trimmed past the retention window, but unsent and quarantined records persist until delivered or cleared by a person. If the queue nears its cap, warn the user and block new low-priority captures rather than discard queued data."
      }
    }
  ]
}
</script>
