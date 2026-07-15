---
title: "Designing Dead-Letter Queues for Document Pipelines"
description: "Design a dead-letter queue for construction document pipelines that retains the original payload, validation output, and exception context, supports replay-after-fix, and keys idempotent replay on a document hash."
slug: designing-dead-letter-queues-for-document-pipelines
type: article
breadcrumb: "Dead-Letter Queues"
datePublished: 2026-07-15
dateModified: 2026-07-15
---

# Designing Dead-Letter Queues for Document Pipelines

When a change order fails validation or a submittal parse throws, the pipeline has two honest choices: park the document somewhere it can be recovered, or lose it. A dead-letter queue is the parking, and its design decides whether "recover it" is a real operation or a hopeful one. This page solves one precise problem: **how to design a dead-letter queue that retains the original payload, the validation output, and the exception context together, supports replay after the underlying fix, and makes that replay idempotent by keying on a document hash** — so a corrected document reprocesses exactly once and a fixed batch never double-posts. The dead-letter queue is the backstop of the [error handling protocols](https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/) that guard [automated document ingestion](https://www.construction-automation.org/automated-document-ingestion-parsing/): every quarantined record, every exhausted retry, and every sub-threshold match lands here rather than vanishing. It targets Python automation builders who need a recovery path with an audit trail, not a graveyard of unparseable files.

<figure class="diagram">
<svg class="diagram__svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 840 552" role="img" aria-label="A failed pipeline stage writes a dead-letter envelope holding the original payload, validation output, exception context, and a document hash with attempt count. The envelope escalates to the fallback alert router and, after a fix, feeds a replay whose idempotency guard checks whether the document hash is already committed: if not, the corrected document re-enters the pipeline; if so, the replay is a no-op." fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" font-family="system-ui, sans-serif">
  <title>Dead-letter queue with idempotent replay-after-fix</title>
  <desc>A flow diagram. A document pipeline stage that extracts, validates, and routes throws on exception into a dead-letter envelope, created one per failed document. The envelope retains four things: the original payload as immutable raw bytes, the validation output naming which rule failed, the exception context with type, message, and traceback, and the document hash with an attempt count and first-seen timestamp. From the envelope two paths leave: an escalation to the fallback alert router that pages the on-call estimator, and a replay-after-fix path. Replay passes through an idempotency guard that asks whether the document hash is already committed. If no, the corrected document re-enters the pipeline; if yes, the replay is an idempotent no-op.</desc>
  <defs>
    <marker id="dlq-arr" markerWidth="9" markerHeight="9" refX="6.5" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="currentColor" stroke="none"/>
    </marker>
  </defs>
  <!-- pipeline -->
  <rect x="290" y="16" width="260" height="52" rx="8" fill="currentColor" opacity="0.12" stroke-width="1.5"/>
  <text x="420" y="38" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Document pipeline stage</text>
  <text x="420" y="55" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">extract · validate · route</text>
  <line x1="420" y1="68" x2="420" y2="96" stroke-width="1.5" marker-end="url(#dlq-arr)"/>
  <text x="430" y="86" text-anchor="start" font-size="10" fill="currentColor" stroke="none">on exception</text>
  <!-- DLQ envelope -->
  <rect x="150" y="98" width="540" height="150" rx="8" fill="currentColor" opacity="0.05" stroke-width="1.5"/>
  <text x="420" y="120" text-anchor="middle" font-size="12.5" font-weight="600" fill="currentColor" stroke="none">Dead-letter envelope — one per failed document</text>
  <rect x="166" y="134" width="250" height="46" rx="6" fill="currentColor" opacity="0.10" stroke-width="1.2"/>
  <text x="291" y="155" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor" stroke="none">original payload</text>
  <text x="291" y="171" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">raw bytes · immutable</text>
  <rect x="428" y="134" width="250" height="46" rx="6" fill="currentColor" opacity="0.10" stroke-width="1.2"/>
  <text x="553" y="155" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor" stroke="none">validation output</text>
  <text x="553" y="171" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">which rule failed</text>
  <rect x="166" y="188" width="250" height="46" rx="6" fill="currentColor" opacity="0.10" stroke-width="1.2"/>
  <text x="291" y="209" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor" stroke="none">exception context</text>
  <text x="291" y="225" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">type · message · traceback</text>
  <rect x="428" y="188" width="250" height="46" rx="6" fill="currentColor" opacity="0.14" stroke-width="1.2"/>
  <text x="553" y="209" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor" stroke="none">doc_hash + attempts</text>
  <text x="553" y="225" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">idempotency key · first_seen</text>
  <!-- split from envelope -->
  <line x1="420" y1="248" x2="420" y2="264" stroke-width="1.5"/>
  <line x1="230" y1="264" x2="610" y2="264" stroke-width="1.5"/>
  <line x1="230" y1="264" x2="230" y2="290" stroke-width="1.5" marker-end="url(#dlq-arr)"/>
  <line x1="610" y1="264" x2="610" y2="290" stroke-width="1.5" marker-end="url(#dlq-arr)"/>
  <text x="150" y="280" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">escalate</text>
  <text x="690" y="280" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">after fix</text>
  <!-- fallback router -->
  <rect x="110" y="292" width="240" height="56" rx="8" fill="currentColor" opacity="0.08" stroke-width="1.5"/>
  <text x="230" y="316" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor" stroke="none">Fallback alert router</text>
  <text x="230" y="334" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">escalation · on-call page</text>
  <!-- replay after fix -->
  <rect x="490" y="292" width="240" height="56" rx="8" fill="currentColor" opacity="0.10" stroke-width="1.5"/>
  <text x="610" y="316" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor" stroke="none">Replay after fix</text>
  <text x="610" y="334" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">corrected mapping / schema</text>
  <line x1="610" y1="348" x2="610" y2="374" stroke-width="1.5" marker-end="url(#dlq-arr)"/>
  <!-- idempotency guard -->
  <polygon points="610,376 698,412 610,448 522,412" stroke="#f59e0b" stroke-width="1.5"/>
  <text x="610" y="408" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor" stroke="none">doc_hash already</text>
  <text x="610" y="423" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor" stroke="none">committed?</text>
  <!-- no -> re-enter -->
  <line x1="522" y1="412" x2="432" y2="412" stroke-width="1.5" marker-end="url(#dlq-arr)"/>
  <text x="477" y="404" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">no</text>
  <rect x="190" y="386" width="240" height="52" rx="8" fill="currentColor" opacity="0.12" stroke-width="1.5"/>
  <text x="310" y="409" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor" stroke="none">Re-enter pipeline</text>
  <text x="310" y="427" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">reprocess corrected doc</text>
  <!-- yes -> skip -->
  <line x1="610" y1="448" x2="610" y2="476" stroke-width="1.5" marker-end="url(#dlq-arr)"/>
  <text x="620" y="466" text-anchor="start" font-size="10" fill="currentColor" stroke="none">yes</text>
  <rect x="490" y="478" width="240" height="52" rx="8" fill="currentColor" opacity="0.08" stroke-width="1.5" stroke-dasharray="5 4"/>
  <text x="610" y="501" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor" stroke="none">Skip — idempotent no-op</text>
  <text x="610" y="519" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">already committed</text>
  <!-- loop back to pipeline -->
  <line x1="190" y1="412" x2="40" y2="412" stroke-width="1.5" stroke-dasharray="5 4"/>
  <line x1="40" y1="412" x2="40" y2="42" stroke-width="1.5" stroke-dasharray="5 4"/>
  <line x1="40" y1="42" x2="288" y2="42" stroke-width="1.5" stroke-dasharray="5 4" marker-end="url(#dlq-arr)"/>
  <text x="70" y="230" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">corrected</text>
</svg>
<figcaption>A dead-letter envelope keeps the payload, the validation output, and the exception context together so replay after a fix is a real operation; the idempotency guard on the document hash is what makes replaying a corrected batch safe rather than a source of duplicates.</figcaption>
</figure>

## Key Rules and Specification

A dead-letter queue is only useful if what it stores is enough to fix the problem and replay safely. The rules below separate a recoverable envelope from a graveyard entry.

- **Retain the original payload, unmodified.** The raw bytes as received — the PDF, the spreadsheet row, the API JSON — are stored immutably. Replay reprocesses the *original*, not a partially-transformed intermediate, so a fix to the parser is genuinely re-exercised against the real input.
- **Retain the validation output beside it.** The envelope records which rule failed and what the validator produced, not just that something failed. An operator fixing a schema or a mapping needs to see the specific rejection, and an auditor needs the decision that parked the record.
- **Retain the exception context.** The exception type, message, and traceback are captured so a transient fault (a timeout) is distinguishable from a permanent one (a malformed document). The disposition — retry versus park-for-fix — depends on that distinction.
- **Key everything on a document hash.** A stable content hash (SHA-256 of the original payload) is the envelope's identity and the idempotency key. Replay commits through that key, so a corrected document reprocesses exactly once even if the same batch is replayed twice.
- **Replay after fix, do not blind-retry.** Automatic retry with backoff handles transient faults upstream; the dead-letter queue is for records that need a *change* — a new mapping, a schema correction, a locale rule — before they can succeed. Replay is a deliberate operation, taken after the fix lands.
- **Escalation lives elsewhere.** The queue parks and preserves; deciding who gets paged and when an SLA is breached is handed to [fallback alert routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/), so escalation policy stays in one place. Records that arrive here below the canonical `0.75` confidence band are the routing quarantine, distinct from an exception.

| Envelope field | Purpose | Used by |
|----------------|---------|---------|
| `doc_hash` | Identity + idempotency key | Replay guard, dedup |
| `payload` | Immutable original bytes | Replay reprocessing |
| `validation_output` | Which rule failed | Operator fix, audit |
| `exception_context` | Type · message · traceback | Transient vs permanent triage |
| `attempts` / `first_seen` | Retry accounting | Escalation, SLA clock |
| `reason` | `validation` · `exception` · `low_confidence` | Routing to the right fix |

## Production Code Example

The envelope is a typed Pydantic contract so a malformed dead-letter entry is itself a caught error rather than a second silent failure. The document hash is computed from the original bytes and is the record's identity. Structured diagnostics are written per the [Python Logging HOWTO](https://docs.python.org/3/howto/logging.html) so every park and replay is traceable.

```python
from __future__ import annotations

import hashlib
import logging
import traceback
from datetime import datetime, timezone
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)-8s | %(message)s")
logger = logging.getLogger("dlq")

DeadLetterReason = Literal["validation", "exception", "low_confidence"]

QUARANTINE_FLOOR = Decimal("0.75")  # site-canonical: below this a record dead-letters


def document_hash(payload: bytes) -> str:
    """Stable content identity; the idempotency key for replay."""
    return hashlib.sha256(payload).hexdigest()


class DeadLetter(BaseModel):
    """Everything needed to diagnose, fix, and safely replay one failed document."""
    model_config = ConfigDict(frozen=True)

    doc_hash: str = Field(min_length=64, max_length=64)
    reason: DeadLetterReason
    payload: bytes                                   # original, immutable
    validation_output: str = Field(default="")       # which rule failed
    exception_context: str = Field(default="")        # type · message · traceback
    attempts: int = Field(default=1, ge=1)
    first_seen: datetime
    confidence: Decimal | None = Field(default=None, ge=0, le=1)

    def escalation_payload(self) -> dict[str, str]:
        # Handed to the fallback alert router; carries identity, not the raw bytes.
        return {"doc_hash": self.doc_hash, "reason": self.reason,
                "attempts": str(self.attempts), "first_seen": self.first_seen.isoformat()}


def to_dead_letter(
    payload: bytes,
    reason: DeadLetterReason,
    *,
    validation_output: str = "",
    exc: BaseException | None = None,
    confidence: Decimal | None = None,
) -> DeadLetter:
    """Build an envelope from a failure, capturing full exception context."""
    ctx = ""
    if exc is not None:
        ctx = "".join(traceback.format_exception(type(exc), exc, exc.__traceback__))
    dl = DeadLetter(
        doc_hash=document_hash(payload),
        reason=reason,
        payload=payload,
        validation_output=validation_output,
        exception_context=ctx,
        first_seen=datetime.now(timezone.utc),
        confidence=confidence,
    )
    logger.warning("DEAD-LETTER | hash=%s reason=%s | %s",
                   dl.doc_hash[:12], reason, validation_output or (exc and str(exc)) or "")
    return dl
```

Replay is idempotent by construction: the guard checks a durable committed-set keyed on the document hash, so replaying a corrected batch reprocesses each document at most once. The `process` callback is the same pipeline entry point that originally failed; after the fix lands it now succeeds, and its result commits under the hash.

```python
from typing import Callable

# Stand-ins for durable stores (a DB unique index / Redis set in production).
_COMMITTED: set[str] = set()
_DEAD_LETTERS: dict[str, DeadLetter] = {}


def park(dl: DeadLetter) -> None:
    """Store one envelope per document hash; a re-park just bumps the attempt count."""
    existing = _DEAD_LETTERS.get(dl.doc_hash)
    if existing is not None:
        dl = dl.model_copy(update={"attempts": existing.attempts + 1,
                                   "first_seen": existing.first_seen})
    _DEAD_LETTERS[dl.doc_hash] = dl


def replay(doc_hash: str, process: Callable[[bytes], str]) -> str:
    """Replay one parked document after the underlying fix. Idempotent on doc_hash."""
    dl = _DEAD_LETTERS.get(doc_hash)
    if dl is None:
        return "not_found"
    if dl.doc_hash in _COMMITTED:            # already succeeded on an earlier replay
        logger.info("replay skip (committed) %s", doc_hash[:12])
        return "skipped"
    try:
        outcome = process(dl.payload)         # re-exercise the corrected pipeline
    except Exception as exc:                   # still broken -> re-park with fresh context
        park(to_dead_letter(dl.payload, dl.reason, exc=exc))
        return "still_failing"
    _COMMITTED.add(dl.doc_hash)                # commit under the idempotency key
    del _DEAD_LETTERS[dl.doc_hash]
    logger.info("replay ok %s -> %s", doc_hash[:12], outcome)
    return outcome


if __name__ == "__main__":
    bad = b'{"change_order": "CO-014", "amount": "1.234,56"}'  # locale bug, will be fixed
    dl = to_dead_letter(bad, "validation", validation_output="amount not canonical Decimal")
    park(dl)
    # After deploying the European-decimal fix, replay is safe to run repeatedly:
    print(replay(dl.doc_hash, lambda p: "auto_route"))  # -> auto_route
    print(replay(dl.doc_hash, lambda p: "auto_route"))  # -> skipped (idempotent)
```

## Common Mistakes and Gotchas

**Storing the error but not the payload.** A dead-letter queue that logs the exception and drops the original document is a graveyard: you know something failed, but you cannot replay it because the input is gone. Retain the raw bytes immutably. Replay must reprocess the *original* through the fixed pipeline, and that is impossible if only a stack trace survived.

**Blind-retrying what needs a fix.** Retrying a document that fails because of a bad mapping or an unhandled locale just burns attempts and, with `acks_late`, can loop forever. Separate transient faults — handled by [retry logic with backoff](https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/) upstream — from permanent ones that belong in the dead-letter queue awaiting a code or configuration change. The `exception_context` is what lets an operator tell them apart.

**Replaying without an idempotency key.** Re-running a fixed batch of change orders without a commit guard double-posts every one that had actually succeeded on a partial earlier replay. Key the commit on the document hash and check a durable committed-set before reprocessing, so replaying the same batch twice is safe. Idempotency is not a nicety here; it is the difference between a recovery tool and a way to inflate committed cost.

## Where This Fits in the Pipeline

The dead-letter queue is the backstop of the [error handling protocols](https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/) that wrap every ingestion stage. It receives three kinds of record: exceptions thrown during parsing, failures from the [schema validation rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/) at the boundary, and low-confidence results below the canonical `0.75` band that were quarantined rather than committed. During a bid-period spike, the durable-queue model behind [async batching workflows](https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/) feeds its exhausted tasks here, and the queue's own escalation is delegated to [fallback alert routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/) so the on-call estimator is paged from one place. Because the confidence bands and the idempotency key are the same ones used everywhere on the site, a document parked here and replayed after a fix rejoins the pipeline exactly as if it had never failed — once, and with its full audit trail intact.

## Frequently Asked Questions

<details class="faq-item">
<summary>What has to be in a dead-letter envelope for replay to work?</summary>

The original payload as immutable bytes, the validation output that names which rule failed, the exception context with type and traceback, and a document hash that serves as both identity and idempotency key. The payload is what replay reprocesses; the validation output and exception context are what an operator needs to make the fix; the hash is what makes replay safe to run more than once.

</details>

<details class="faq-item">
<summary>How is replay made idempotent?</summary>

By keying the commit on the document hash. Before reprocessing, replay checks a durable committed-set for that hash; if it is present, the replay is a no-op. When reprocessing succeeds, the hash is added to the set. Replaying the same corrected batch twice therefore reprocesses each document at most once, so a partial earlier replay can never cause a double-post.

</details>

<details class="faq-item">
<summary>When should a document be dead-lettered instead of retried?</summary>

Retry transient faults — a timeout, a broker hiccup — with backoff upstream. Dead-letter records that need a change before they can succeed: a missing mapping, a schema correction, an unhandled locale. The exception context is the signal; a `TimeoutError` is transient, while a `ValidationError` on a malformed amount is permanent until the code or configuration is fixed.

</details>

<details class="faq-item">
<summary>Who handles escalation from the dead-letter queue?</summary>

The fallback alert router. The queue's job is to park and preserve; deciding who gets paged, and when an SLA on a parked record is breached, is escalation policy that lives in one place so it stays consistent. The envelope hands the router its identity and attempt count, not the raw bytes.

</details>

<details class="faq-item">
<summary>How do low-confidence records relate to exceptions here?</summary>

They share the queue but carry a different `reason`. A record below the site-canonical `0.75` confidence band is a routing quarantine — it parsed cleanly but could not be trusted to auto-route — while an exception is a hard failure. Tagging each envelope with its reason lets replay send it to the right fix: a human decision for the quarantine, a code or config change for the exception.

</details>

## Related

- [Error Handling Protocols](https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/)
- [Async Batching Workflows](https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/)
- [Fallback Alert Routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/)
- [Schema Validation Rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/)
- [PDF/Excel Sync Pipelines](https://www.construction-automation.org/automated-document-ingestion-parsing/pdfexcel-sync-pipelines/)

← Back to [Error Handling Protocols](https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Design a dead-letter queue for a construction document pipeline",
  "description": "Build a dead-letter envelope that retains the original payload, validation output, and exception context, escalate through the fallback alert router, and replay after a fix idempotently by keying the commit on a document hash.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Capture a complete envelope on failure",
      "text": "Store the immutable original payload, the validation output naming which rule failed, and the full exception context, all keyed on a document hash.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/designing-dead-letter-queues-for-document-pipelines/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Distinguish transient from permanent failures",
      "text": "Use the exception context to separate faults that should retry with backoff from records that need a mapping, schema, or locale fix before they can succeed.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/designing-dead-letter-queues-for-document-pipelines/#key-rules-and-specification"
    },
    {
      "@type": "HowToStep",
      "name": "Replay after the fix, idempotently",
      "text": "Reprocess the original payload through the corrected pipeline and commit under the document hash, checking a durable committed-set first so a replayed batch reprocesses each document at most once.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/designing-dead-letter-queues-for-document-pipelines/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Delegate escalation",
      "text": "Hand the envelope's identity and attempt count to the fallback alert router so paging and SLA policy live in one place rather than in the queue.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/designing-dead-letter-queues-for-document-pipelines/#production-code-example"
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
      "name": "Error Handling Protocols",
      "item": "https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/"
    },
    {
      "@type": "ListItem",
      "position": 4,
      "name": "Dead-Letter Queues",
      "item": "https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/designing-dead-letter-queues-for-document-pipelines/"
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
      "name": "What has to be in a dead-letter envelope for replay to work?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The original payload as immutable bytes, the validation output that names which rule failed, the exception context with type and traceback, and a document hash that serves as both identity and idempotency key. The payload is what replay reprocesses, the validation output and exception context are what an operator needs to make the fix, and the hash is what makes replay safe to run more than once."
      }
    },
    {
      "@type": "Question",
      "name": "How is replay made idempotent?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "By keying the commit on the document hash. Before reprocessing, replay checks a durable committed-set for that hash; if it is present, the replay is a no-op. When reprocessing succeeds, the hash is added to the set. Replaying the same corrected batch twice therefore reprocesses each document at most once, so a partial earlier replay can never cause a double-post."
      }
    },
    {
      "@type": "Question",
      "name": "When should a document be dead-lettered instead of retried?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Retry transient faults like a timeout or a broker hiccup with backoff upstream. Dead-letter records that need a change before they can succeed: a missing mapping, a schema correction, an unhandled locale. The exception context is the signal; a TimeoutError is transient, while a ValidationError on a malformed amount is permanent until the code or configuration is fixed."
      }
    },
    {
      "@type": "Question",
      "name": "Who handles escalation from the dead-letter queue?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The fallback alert router. The queue's job is to park and preserve; deciding who gets paged, and when an SLA on a parked record is breached, is escalation policy that lives in one place so it stays consistent. The envelope hands the router its identity and attempt count, not the raw bytes."
      }
    },
    {
      "@type": "Question",
      "name": "How do low-confidence records relate to exceptions here?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "They share the queue but carry a different reason. A record below the site-canonical 0.75 confidence band is a routing quarantine that parsed cleanly but could not be trusted to auto-route, while an exception is a hard failure. Tagging each envelope with its reason lets replay send it to the right fix: a human decision for the quarantine, a code or config change for the exception."
      }
    }
  ]
}
</script>
