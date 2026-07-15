---
title: "Celery vs asyncio for Construction Document Bursts"
description: "Celery vs asyncio for bid-period construction document bursts: durability, retries, dead-letter handling, back-pressure, throughput, and operational cost, with idempotent Decimal-safe task sketches."
slug: celery-vs-asyncio-for-construction-document-bursts
type: article
breadcrumb: "Celery vs asyncio"
datePublished: 2026-07-15
dateModified: 2026-07-15
---

# Celery vs asyncio for Construction Document Bursts

Construction document volume is not steady — it spikes. A bid period, an addendum drop, or a milestone submission lands hundreds of RFIs, submittals, and change orders in an hour, and the concurrency model that carries that burst decides whether the pipeline stays durable or quietly drops work. This page answers one precise question: **for a bid-period document burst, when does Celery's distributed task queue earn its operational weight, and when is a single-process asyncio bounded-gather the right tool instead?** Choosing wrong is expensive in opposite directions — Celery over a trivial workload buys you a broker to babysit, while asyncio over a durable workload loses in-flight documents on the first crash. Both sit at the same point in the pipeline, behind [automated document ingestion](https://www.construction-automation.org/automated-document-ingestion-parsing/) and inside the [async batching workflows](https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/) that absorb the spike, and both must hand quarantined work to the same downstream. This page is for Python automation builders who have to size the concurrency model to a real burst rather than a benchmark.

<figure class="diagram">
<svg class="diagram__svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 840 502" role="img" aria-label="A bid-period document burst splits into two concurrency models. Celery routes through a durable broker to a multi-process worker pool with retry and backoff and a dead-letter queue, fitting durable cross-host throughput. asyncio routes through one event loop with a bounded-gather semaphore and in-process retry, fitting I/O-bound bursts on a single host at low operational cost." fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" font-family="system-ui, sans-serif">
  <title>Celery versus asyncio for a document burst</title>
  <desc>A comparison diagram. A bid-period document burst at the top splits into two columns. The Celery column stacks a durable broker on Redis or RabbitMQ, a worker pool of N processes that scales across hosts, a retry-and-backoff stage using acks_late and max_retries, and a dead-letter queue where records park after N failures. Its fit is durability, retries, and cross-host throughput. The asyncio column stacks a single event loop, a Semaphore-bounded gather that applies back-pressure in-process, in-process retry that is lost on crash, and gathered results with no cross-host scale. Its fit is I/O-bound bursts at low operational cost on one host.</desc>
  <defs>
    <marker id="ca-arr" markerWidth="9" markerHeight="9" refX="6.5" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="currentColor" stroke="none"/>
    </marker>
  </defs>
  <!-- input -->
  <rect x="300" y="16" width="240" height="48" rx="8" fill="currentColor" opacity="0.12" stroke-width="1.5"/>
  <text x="420" y="38" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Bid-period document burst</text>
  <text x="420" y="55" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">hundreds of RFIs / submittals / COs</text>
  <!-- split -->
  <line x1="420" y1="64" x2="420" y2="82" stroke-width="1.5"/>
  <line x1="210" y1="82" x2="630" y2="82" stroke-width="1.5"/>
  <line x1="210" y1="82" x2="210" y2="100" stroke-width="1.5" marker-end="url(#ca-arr)"/>
  <line x1="630" y1="82" x2="630" y2="100" stroke-width="1.5" marker-end="url(#ca-arr)"/>
  <!-- left header -->
  <rect x="90" y="102" width="240" height="40" rx="8" fill="currentColor" opacity="0.14" stroke-width="1.5"/>
  <text x="210" y="127" text-anchor="middle" font-size="12.5" font-weight="700" fill="currentColor" stroke="none">Celery — distributed queue</text>
  <!-- right header -->
  <rect x="510" y="102" width="240" height="40" rx="8" fill="currentColor" opacity="0.14" stroke-width="1.5"/>
  <text x="630" y="127" text-anchor="middle" font-size="12.5" font-weight="700" fill="currentColor" stroke="none">asyncio — single process</text>
  <!-- header to first box -->
  <line x1="210" y1="142" x2="210" y2="158" stroke-width="1.5" marker-end="url(#ca-arr)"/>
  <line x1="630" y1="142" x2="630" y2="158" stroke-width="1.5" marker-end="url(#ca-arr)"/>
  <!-- LEFT stack -->
  <rect x="90" y="160" width="240" height="46" rx="8" fill="currentColor" opacity="0.07" stroke-width="1.5"/>
  <text x="210" y="181" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">Broker (Redis / RabbitMQ)</text>
  <text x="210" y="197" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">durable queue, survives restart</text>
  <line x1="210" y1="206" x2="210" y2="220" stroke-width="1.5" marker-end="url(#ca-arr)"/>
  <rect x="90" y="222" width="240" height="46" rx="8" fill="currentColor" opacity="0.07" stroke-width="1.5"/>
  <text x="210" y="243" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">Worker pool (N processes)</text>
  <text x="210" y="259" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">scales across hosts</text>
  <line x1="210" y1="268" x2="210" y2="282" stroke-width="1.5" marker-end="url(#ca-arr)"/>
  <rect x="90" y="284" width="240" height="46" rx="8" fill="currentColor" opacity="0.07" stroke-width="1.5"/>
  <text x="210" y="305" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">Retry + backoff</text>
  <text x="210" y="321" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">acks_late · max_retries</text>
  <line x1="210" y1="330" x2="210" y2="344" stroke-width="1.5" marker-end="url(#ca-arr)"/>
  <rect x="90" y="346" width="240" height="46" rx="8" fill="currentColor" opacity="0.07" stroke-width="1.5" stroke-dasharray="5 4"/>
  <text x="210" y="367" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">Dead-letter queue</text>
  <text x="210" y="383" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">parked after N fails</text>
  <line x1="210" y1="392" x2="210" y2="406" stroke-width="1.5" marker-end="url(#ca-arr)"/>
  <!-- RIGHT stack -->
  <rect x="510" y="160" width="240" height="46" rx="8" fill="currentColor" opacity="0.07" stroke-width="1.5"/>
  <text x="630" y="181" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">Event loop (1 process)</text>
  <text x="630" y="197" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">async / await, in-memory</text>
  <line x1="630" y1="206" x2="630" y2="220" stroke-width="1.5" marker-end="url(#ca-arr)"/>
  <rect x="510" y="222" width="240" height="46" rx="8" fill="currentColor" opacity="0.07" stroke-width="1.5"/>
  <text x="630" y="243" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">Semaphore(N) bounded gather</text>
  <text x="630" y="259" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">back-pressure in-process</text>
  <line x1="630" y1="268" x2="630" y2="282" stroke-width="1.5" marker-end="url(#ca-arr)"/>
  <rect x="510" y="284" width="240" height="46" rx="8" fill="currentColor" opacity="0.07" stroke-width="1.5"/>
  <text x="630" y="305" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">In-process retry</text>
  <text x="630" y="321" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">lost on crash</text>
  <line x1="630" y1="330" x2="630" y2="344" stroke-width="1.5" marker-end="url(#ca-arr)"/>
  <rect x="510" y="346" width="240" height="46" rx="8" fill="currentColor" opacity="0.07" stroke-width="1.5"/>
  <text x="630" y="367" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">Gathered results</text>
  <text x="630" y="383" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">no cross-host scale</text>
  <line x1="630" y1="392" x2="630" y2="406" stroke-width="1.5" marker-end="url(#ca-arr)"/>
  <!-- fit boxes -->
  <rect x="90" y="408" width="240" height="66" rx="8" fill="currentColor" opacity="0.12" stroke-width="1.5"/>
  <text x="210" y="431" text-anchor="middle" font-size="11.5" font-weight="700" fill="currentColor" stroke="none">Fit</text>
  <text x="210" y="449" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">durability · retries</text>
  <text x="210" y="465" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">cross-host throughput</text>
  <rect x="510" y="408" width="240" height="66" rx="8" fill="currentColor" opacity="0.12" stroke-width="1.5"/>
  <text x="630" y="431" text-anchor="middle" font-size="11.5" font-weight="700" fill="currentColor" stroke="none">Fit</text>
  <text x="630" y="449" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">I/O-bound bursts · low ops cost</text>
  <text x="630" y="465" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">single host</text>
</svg>
<figcaption>The two models diverge on durability: Celery persists every task in a broker and parks failures in a dead-letter queue, while asyncio holds the whole burst in one process and loses in-flight work on a crash — which is exactly the axis that should drive the choice.</figcaption>
</figure>

## Key Rules and Specification

The two models solve the same throughput problem with different guarantees. The rules below separate the properties that matter for construction document work — where a lost change order is a lost cost event — from the ones that only matter at a benchmark.

- **Durability is Celery's defining property.** A Celery task is persisted in the broker before a worker touches it, so a worker crash mid-document redelivers the task rather than dropping it. asyncio holds the entire burst in one process's memory; if that process dies, every in-flight and queued coroutine is gone.
- **Retries and dead-lettering are first-class in Celery.** `acks_late` with a bounded `max_retries` and exponential backoff gives automatic redelivery, and exhausted tasks park in a dead-letter queue for replay. asyncio has no built-in retry or dead-letter concept — you build both by hand, and they live only as long as the process does.
- **Back-pressure differs in mechanism.** asyncio bounds concurrency with a `Semaphore(N)` inside a single `gather`, so the loop never opens more than N connections at once. Celery bounds it with worker concurrency and broker prefetch across processes and hosts, which scales past what one event loop can drive.
- **Throughput ceilings are set by the workload shape.** For I/O-bound work — network document pulls, API calls — one asyncio loop saturates a host cheaply. For CPU-bound parsing or work that must span multiple machines, Celery's process pool is the only one that scales horizontally.
- **Operational cost is real and asymmetric.** Celery adds a broker, worker supervision, and monitoring to run and page on. asyncio adds nothing beyond the Python process, which is its main advantage for a modest, self-contained burst.
- **Both must be idempotent and Decimal-safe.** Whichever model runs, a redelivered or retried task must produce the identical result, so every task is keyed on a document identity and every money field in the payload is a `Decimal`, never a `float`. Quarantine decisions use the canonical bands: `0.92` and above auto-routes, `0.75`–`0.92` reviews, below `0.75` dead-letters.

| Dimension | Celery (distributed queue) | asyncio (single process) |
|-----------|----------------------------|--------------------------|
| Durability | Task persisted in broker; survives restart | In-memory; lost on crash |
| Retries / dead-letter | Built-in (`acks_late`, `max_retries`, DLQ) | Hand-rolled, process-lifetime only |
| Back-pressure | Worker concurrency + prefetch | `Semaphore(N)` bounded gather |
| Horizontal scale | Across hosts | Single host / single loop |
| Best workload | Durable, CPU-bound, or multi-host | I/O-bound bursts on one host |
| Operational cost | Broker + workers + monitoring | Just the Python process |

### Decision guide

**Which to choose:** let durability requirements decide, not raw speed. If losing an in-flight document is unacceptable — the usual case for change orders and submittals that carry cost — choose Celery, because the broker persists the work and the dead-letter queue guarantees nothing vanishes on a crash. If the burst is I/O-bound (pulling documents from a portal API), fits on one host, and any lost work can simply be re-fetched, choose asyncio for its near-zero operational cost. A common and correct hybrid is asyncio *inside* a Celery task: Celery owns durability and retries across the burst, while a bounded-gather drives the I/O-heavy fan-out within each task. Reach for that when the fetch is I/O-bound but the outcome must not be lost.

## Production Code Example

Both sketches process the same unit of work — a document reference resolved to a typed, Decimal-safe result — and both are idempotent: the task key is the document hash, so a redelivery or a retry is a no-op. The shared payload and the idempotency guard come first.

```python
from __future__ import annotations

import logging
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)-8s | %(message)s")
logger = logging.getLogger("burst")

RouteState = Literal["auto_route", "human_review", "quarantine"]

AUTO_ROUTE = Decimal("0.92")
HUMAN_REVIEW = Decimal("0.75")


class DocResult(BaseModel):
    """Decimal-safe outcome of processing one construction document."""
    model_config = ConfigDict(frozen=True)
    doc_hash: str = Field(min_length=64, max_length=64)  # sha-256 hex; the idempotency key
    cost_impact: Decimal = Field(ge=0, decimal_places=2)  # Decimal, never float
    confidence: Decimal = Field(ge=0, le=1)

    @property
    def route_state(self) -> RouteState:
        if self.confidence >= AUTO_ROUTE:
            return "auto_route"
        if self.confidence >= HUMAN_REVIEW:
            return "human_review"
        return "quarantine"


_SEEN: set[str] = set()  # stand-in for a durable idempotency store (Redis SETNX, unique index)


def already_done(doc_hash: str) -> bool:
    """Idempotency guard: a replayed document is committed at most once."""
    if doc_hash in _SEEN:
        logger.info("skip replay %s", doc_hash[:12])
        return True
    _SEEN.add(doc_hash)
    return False


def process_document(doc_hash: str, raw_cost: str, confidence: str) -> DocResult:
    """Pure, deterministic core. Same input -> same DocResult, so retries are safe."""
    return DocResult(
        doc_hash=doc_hash,
        cost_impact=Decimal(raw_cost).quantize(Decimal("0.01")),
        confidence=Decimal(confidence),
    )
```

The Celery task wraps that core with durable retry and dead-lettering. `acks_late` means the broker only drops the task after it succeeds, so a worker crash redelivers it; an exhausted retry raises into the dead-letter queue rather than vanishing.

```python
from celery import Celery
from celery.exceptions import MaxRetriesExceededError

app = Celery("ingest", broker="redis://localhost:6379/0")


@app.task(bind=True, acks_late=True, max_retries=5, default_retry_delay=10)
def ingest_document(self, doc_hash: str, raw_cost: str, confidence: str) -> str:
    """Durable, idempotent task. Retries with backoff; dead-letters when exhausted."""
    if already_done(doc_hash):
        return "duplicate"
    try:
        result = process_document(doc_hash, raw_cost, confidence)
    except Exception as exc:  # transient pull/parse fault -> retry with backoff
        try:
            raise self.retry(exc=exc, countdown=10 * (2 ** self.request.retries))
        except MaxRetriesExceededError:
            logger.error("dead-letter %s after retries: %s", doc_hash[:12], exc)
            app.send_task("ingest.dead_letter", args=[doc_hash, str(exc)])
            return "dead_letter"
    logger.info("celery %s -> %s", doc_hash[:12], result.route_state)
    return result.route_state
```

The asyncio equivalent handles the whole burst in one process, bounding concurrency with a semaphore so the fan-out never opens more than `limit` connections at once. It is idempotent and Decimal-safe by reusing the same core, but note what it does *not* have: no broker, so a crash loses the in-flight batch.

```python
import asyncio


async def _pull_and_process(sem: asyncio.Semaphore, ref: tuple[str, str, str]) -> DocResult | None:
    doc_hash, raw_cost, confidence = ref
    async with sem:  # back-pressure: at most `limit` concurrent pulls
        if already_done(doc_hash):
            return None
        await asyncio.sleep(0)  # stand-in for an awaited I/O-bound document pull
        result = process_document(doc_hash, raw_cost, confidence)
        logger.info("asyncio %s -> %s", doc_hash[:12], result.route_state)
        return result


async def run_burst(refs: list[tuple[str, str, str]], limit: int = 20) -> list[DocResult]:
    """Bounded-gather over a burst. return_exceptions keeps one bad doc from killing the run."""
    sem = asyncio.Semaphore(limit)
    outcomes = await asyncio.gather(
        *(_pull_and_process(sem, r) for r in refs), return_exceptions=True
    )
    results: list[DocResult] = []
    for outcome in outcomes:
        if isinstance(outcome, Exception):
            logger.error("burst item failed, would dead-letter: %s", outcome)
        elif outcome is not None:
            results.append(outcome)
    return results


if __name__ == "__main__":
    batch = [(f"{i:064x}", "7500.00", "0.94") for i in range(3)]
    for r in asyncio.run(run_burst(batch)):
        print(r.doc_hash[:12], r.cost_impact, r.route_state)
```

## Common Mistakes and Gotchas

**Choosing asyncio for durable work because it benchmarks faster.** A bounded-gather clears an I/O-bound burst quickly, and that speed is seductive — until the process is redeployed mid-burst and every in-flight change order is gone with no redelivery. Speed is the wrong axis for durable cost documents. If losing a document is unacceptable, the broker is not overhead, it is the requirement, and Celery is the answer even though its steady-state throughput per host may be lower.

**Skipping the idempotency key on retries.** Both models retry, and a retry that is not idempotent double-posts. A Celery task redelivered after `acks_late`, or an asyncio coroutine re-run after a caught exception, must be keyed on the document hash so the second run is a no-op. Without the guard, one addendum burst can draft the same change order twice and inflate committed cost.

**Running an unbounded gather over the whole burst.** Firing `asyncio.gather` over hundreds of document pulls with no semaphore opens hundreds of simultaneous connections, exhausts the source system's limits, and turns a burst into an outage. The `Semaphore(N)` is not optional back-pressure; it is what keeps the single-process model from becoming a self-inflicted denial of service against the portal you are pulling from.

## Where This Fits in the Pipeline

This decision lives inside the [async batching workflows](https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/) that absorb a bid-period spike before any document reaches validation. Whichever model runs, an exhausted or low-confidence document is handed to the [error handling protocols](https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/), whose dead-letter queue retains the payload for replay, and SLA-breaching escalations are routed by [fallback alert routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/) so the on-call estimator is paged from one place. The priced tables the burst produces reconcile against the spreadsheet side through the [PDF/Excel sync pipelines](https://www.construction-automation.org/automated-document-ingestion-parsing/pdfexcel-sync-pipelines/). The confidence bands used to decide auto-route versus quarantine here are the same `0.92` / `0.75` thresholds applied everywhere on the site, so a document parked during a burst behaves identically to one parked during a quiet afternoon.

## Frequently Asked Questions

<details class="faq-item">
<summary>Is Celery always the safer choice for construction documents?</summary>

For work that must not be lost, yes — its durability is the deciding property. A Celery task is persisted in the broker before a worker runs it, so a crash redelivers rather than drops the document, and exhausted retries park in a dead-letter queue. If a lost in-flight document would mean a lost cost event, that guarantee outweighs asyncio's lower operational cost.

</details>

<details class="faq-item">
<summary>When is asyncio genuinely the better fit?</summary>

When the burst is I/O-bound, fits on a single host, and any lost work can simply be re-fetched. Pulling hundreds of documents from a portal API is exactly that shape: one event loop with a bounded gather saturates the host cheaply and adds no broker, no workers, and nothing extra to monitor. The moment durability or multi-host scale is required, that advantage disappears.

</details>

<details class="faq-item">
<summary>Can I use both together?</summary>

Yes, and it is often the right answer. Run asyncio inside a Celery task: Celery owns durability, retries, and dead-lettering across the burst, while a bounded-gather drives the I/O-heavy document pulls within each task. You get the broker's guarantees on the outcome and the event loop's efficiency on the fan-out.

</details>

<details class="faq-item">
<summary>How do I keep retries from double-posting a change order?</summary>

Key every task on the document hash and commit through an idempotency guard. Both a redelivered Celery task and a re-run asyncio coroutine call the same pure core, and the guard — a unique index or a Redis SETNX on the hash — makes the second run a no-op. Idempotency is what makes retry-heavy durability safe rather than a source of duplicate cost.

</details>

<details class="faq-item">
<summary>Where do the confidence bands come in for a burst?</summary>

Each processed document carries a Decimal confidence that is gated by the site-canonical bands regardless of which model ran: `0.92` and above auto-routes, `0.75`–`0.92` flags for human review, and below `0.75` dead-letters. The concurrency model changes how the work is scheduled and made durable, not how a result is judged once it exists.

</details>

## Related

- [Async Batching Workflows](https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/)
- [Error Handling Protocols](https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/)
- [Fallback Alert Routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/)
- [PDF/Excel Sync Pipelines](https://www.construction-automation.org/automated-document-ingestion-parsing/pdfexcel-sync-pipelines/)
- [Schema Validation Rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/)

← Back to [Async Batching Workflows](https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Choose between Celery and asyncio for a construction document burst",
  "description": "Decide by durability: use Celery's broker and dead-letter queue when in-flight documents must not be lost, use an asyncio bounded gather for I/O-bound single-host bursts, and keep every task idempotent and Decimal-safe.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Characterize the burst",
      "text": "Determine whether the workload is I/O-bound or CPU-bound, whether it fits on one host, and whether a lost in-flight document is acceptable.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/celery-vs-asyncio-for-construction-document-bursts/#key-rules-and-specification"
    },
    {
      "@type": "HowToStep",
      "name": "Pick the model by durability",
      "text": "Choose Celery when work must survive a crash through the broker and dead-letter queue, and choose asyncio when a bounded gather on one host suffices and lost work can be re-fetched.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/celery-vs-asyncio-for-construction-document-bursts/#decision-guide"
    },
    {
      "@type": "HowToStep",
      "name": "Make every task idempotent and Decimal-safe",
      "text": "Key each task on the document hash so a retry or redelivery is a no-op, and carry every money field as Decimal rather than float.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/celery-vs-asyncio-for-construction-document-bursts/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Bound concurrency and route by confidence",
      "text": "Apply back-pressure with worker concurrency in Celery or a Semaphore in asyncio, then gate each result with the site-canonical bands to auto-route, review, or dead-letter.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/celery-vs-asyncio-for-construction-document-bursts/#production-code-example"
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
      "name": "Async Batching Workflows",
      "item": "https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/"
    },
    {
      "@type": "ListItem",
      "position": 4,
      "name": "Celery vs asyncio",
      "item": "https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/celery-vs-asyncio-for-construction-document-bursts/"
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
      "name": "Is Celery always the safer choice for construction documents?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "For work that must not be lost, yes. A Celery task is persisted in the broker before a worker runs it, so a crash redelivers rather than drops the document, and exhausted retries park in a dead-letter queue. If a lost in-flight document would mean a lost cost event, that guarantee outweighs asyncio's lower operational cost."
      }
    },
    {
      "@type": "Question",
      "name": "When is asyncio genuinely the better fit?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "When the burst is I/O-bound, fits on a single host, and any lost work can be re-fetched. Pulling hundreds of documents from a portal API is exactly that shape: one event loop with a bounded gather saturates the host cheaply and adds no broker or workers to monitor. Once durability or multi-host scale is required, that advantage disappears."
      }
    },
    {
      "@type": "Question",
      "name": "Can I use Celery and asyncio together?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Yes, and it is often the right answer. Run asyncio inside a Celery task: Celery owns durability, retries, and dead-lettering across the burst while a bounded gather drives the I/O-heavy document pulls within each task. You get the broker's guarantees on the outcome and the event loop's efficiency on the fan-out."
      }
    },
    {
      "@type": "Question",
      "name": "How do I keep retries from double-posting a change order?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Key every task on the document hash and commit through an idempotency guard. Both a redelivered Celery task and a re-run asyncio coroutine call the same pure core, and the guard, a unique index or a Redis SETNX on the hash, makes the second run a no-op. Idempotency is what makes retry-heavy durability safe rather than a source of duplicate cost."
      }
    },
    {
      "@type": "Question",
      "name": "Where do the confidence bands come in for a burst?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Each processed document carries a Decimal confidence gated by the site-canonical bands regardless of which model ran: 0.92 and above auto-routes, 0.75 to 0.92 flags for human review, and below 0.75 dead-letters. The concurrency model changes how work is scheduled and made durable, not how a result is judged once it exists."
      }
    }
  ]
}
</script>
