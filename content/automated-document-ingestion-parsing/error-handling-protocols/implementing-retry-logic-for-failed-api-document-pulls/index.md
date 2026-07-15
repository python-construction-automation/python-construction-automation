---
title: "Implementing retry logic for failed API document pulls"
description: "Deterministic retry logic for construction document API pulls — retryable status codes, Retry-After backoff with jitter, idempotent change-order fetches, and dead-letter routing in Python."
slug: implementing-retry-logic-for-failed-api-document-pulls
type: article
breadcrumb: "Retry Logic for Failed API Pulls"
datePublished: 2025-09-09
dateModified: 2026-06-27
---

# Implementing retry logic for failed API document pulls

Construction ingestion pipelines pull submittals, RFIs, change orders, and takeoff spreadsheets from vendor platforms such as Procore, Autodesk Construction Cloud, and Bluebeam on a schedule that never matches the vendor's uptime. Network instability, aggressive per-tenant rate limits, and transient 5xx faults interrupt those pulls constantly, leaving estimators with incomplete cost data and project managers with stale revision histories. This page covers exactly one slice of the pipeline: how to wrap an outbound document `GET` so that a *transient* failure becomes a recoverable, automatically-retried event, while a *permanent* failure fails fast and lands in a review queue — without ever amplifying vendor throttling or silently fetching a duplicate change-order revision. Getting this boundary deterministic is what lets the rest of an [automated document ingestion and parsing](https://www.construction-automation.org/automated-document-ingestion-parsing/) workflow trust that a missing record means "genuinely absent," not "the network blinked." It is the network-resilience primitive the broader [error handling protocols](https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/) layer depends on.

## Key rules and specification

A production retry boundary is governed by a few non-negotiable constraints. Encode each as an explicit branch or typed field — never as an implicit "just retry everything" loop, which is how pipelines get themselves rate-limited into a death spiral.

| Rule | Specification |
| --- | --- |
| Retryable statuses | Retry **only** on `408, 429, 500, 502, 503, 504` and on connection/read timeouts |
| Non-retryable statuses | Fail fast on `400, 401, 403, 404, 422` — malformed request, dead credential, missing resource, or validation failure that repetition cannot fix |
| Backoff | Honor a vendor `Retry-After` header first; otherwise exponential backoff with randomized jitter to avoid synchronized retry storms |
| Attempt cap | Hard cap (e.g. 5 attempts) and a per-delay ceiling (300 s) so a worker never blocks indefinitely |
| Idempotency | Versioned pulls (change orders, drawing sets) must send `If-Match` / `If-None-Match` so a retry cannot ingest a duplicate revision |
| Timeouts | Explicit `(connect, read)` tuple; large binaries get a long read timeout but never an infinite one |
| Exhaustion | Exhausted retries route to a dead-letter queue with the last exception, never a swallowed `None` |

The non-retryable set matters most. A `401` means the OAuth token expired and belongs in [security boundary configuration](https://www.construction-automation.org/construction-data-architecture-taxonomy/security-boundary-configuration/) for rotation, not in a retry loop; a `422` means the payload failed the vendor's contract and belongs in the same [schema validation rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/) remediation path used elsewhere in the pipeline. Retrying either one only burns quota and delays throughput.

## Typed retry policy

Express the policy as a Pydantic v2 model so the constraints above are validated at construction time rather than discovered at 2 a.m. during a bid-period burst. Tagging each pull with the construction `document_type` lets you tune attempt counts per artifact — a pay application is worth more retries than a thumbnail preview.

```python
from typing import Literal

from pydantic import BaseModel, Field, field_validator

DocumentType = Literal["RFI", "SUBMITTAL", "CHANGE_ORDER", "PAY_APP", "DRAWING_SET"]

# Transient faults worth retrying; everything else fails fast.
RETRYABLE_STATUS_CODES: frozenset[int] = frozenset({408, 429, 500, 502, 503, 504})
PERMANENT_STATUS_CODES: frozenset[int] = frozenset({400, 401, 403, 404, 422})


class RetryPolicy(BaseModel):
    """Validated, per-document retry configuration."""

    document_type: DocumentType
    max_attempts: int = Field(default=5, ge=1, le=10)
    connect_timeout: float = Field(default=10.0, gt=0)
    read_timeout: float = Field(default=300.0, gt=0)   # large binaries need headroom
    max_backoff_seconds: float = Field(default=300.0, gt=0)  # ceiling per delay
    require_idempotency: bool = True

    @field_validator("read_timeout")
    @classmethod
    def read_must_exceed_connect(cls, v: float, info) -> float:
        connect = info.data.get("connect_timeout", 0.0)
        if v <= connect:
            raise ValueError("read_timeout must exceed connect_timeout")
        return v
```

## Production retry implementation

The implementation below uses `tenacity` for declarative retry control and `requests` for transport. It distinguishes transient from permanent failures, respects `Retry-After`, streams large PDF/Excel binaries without exhausting worker memory, and routes exhausted pulls to a dead-letter callback. See the [tenacity documentation](https://tenacity.readthedocs.io/en/latest/) for the async-compatible decorators referenced in the gotchas below.

```python
import logging
import random
from typing import Callable, Optional

import requests
from requests.exceptions import ConnectionError, HTTPError, Timeout
from tenacity import (
    before_sleep_log,
    retry,
    retry_if_exception,
    stop_after_attempt,
    RetryError,
)

logger = logging.getLogger("construction.doc_ingestion")


def is_retryable(exc: BaseException) -> bool:
    """True only for transient faults — never for permanent client errors."""
    if isinstance(exc, (ConnectionError, Timeout)):
        return True
    if isinstance(exc, HTTPError) and exc.response is not None:
        return exc.response.status_code in RETRYABLE_STATUS_CODES
    return False


def wait_with_retry_after(retry_state) -> float:
    """Respect the vendor Retry-After header; else exponential backoff + jitter."""
    exc = retry_state.outcome.exception()
    if isinstance(exc, HTTPError) and exc.response is not None:
        header = exc.response.headers.get("Retry-After")
        if header and header.isdigit():
            return min(int(header), 300)  # cap to prevent worker starvation
    # Fallback: exponential backoff with randomized jitter to avoid retry storms.
    base = min(2 ** retry_state.attempt_number, 60)
    return base + random.uniform(0, base * 0.5)


def fetch_construction_document(
    url: str,
    headers: dict[str, str],
    policy: RetryPolicy,
) -> bytes:
    """Retrieve a versioned construction document with deterministic retries."""

    @retry(
        retry=retry_if_exception(is_retryable),
        wait=wait_with_retry_after,
        stop=stop_after_attempt(policy.max_attempts),
        before_sleep=before_sleep_log(logger, logging.WARNING),
        reraise=True,
    )
    def _do_fetch() -> bytes:
        # Idempotency: If-None-Match prevents re-ingesting a revision a retry
        # already pulled. The caller seeds headers with the stored ETag.
        if policy.require_idempotency and "If-None-Match" not in headers:
            logger.warning("Idempotent pull requested without ETag for %s", url)
        resp = requests.get(
            url,
            headers=headers,
            timeout=(policy.connect_timeout, policy.read_timeout),
            stream=True,
        )
        resp.raise_for_status()
        # Stream in chunks: a 500 MB drawing set must not be loaded whole.
        payload = bytearray()
        for chunk in resp.iter_content(chunk_size=8192):
            if chunk:
                payload.extend(chunk)
        return bytes(payload)

    return _do_fetch()


def pull_with_dlq_routing(
    url: str,
    headers: dict[str, str],
    policy: RetryPolicy,
    dlq_callback: Callable[[str, BaseException], None],
) -> Optional[bytes]:
    """Catch exhausted/permanent failures and route them to a dead-letter queue."""
    try:
        return fetch_construction_document(url, headers, policy)
    except RetryError as e:
        last = e.last_attempt.exception()
        logger.error("Retries exhausted for %s: %s", url, last)
        dlq_callback(url, last)
    except HTTPError as e:
        # Permanent client error (401/404/422) — fail fast, no retries spent.
        logger.error("Permanent failure for %s: %s", url, e)
        dlq_callback(url, e)
    except Exception as e:  # noqa: BLE001 - last-resort isolation per worker task
        logger.critical("Unexpected failure for %s: %s", url, e)
        dlq_callback(url, e)
    return None
```

A pull that exhausts its retries is not lost — it lands in the dead-letter queue alongside the same human-review band the pipeline uses for sub-`0.92` confidence records, so a document control specialist triages a stuck Procore pull through the identical workflow as a low-confidence OCR extraction.

<svg viewBox="0 0 810 560" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="retry-title retry-desc" style="width:100%;max-width:810px;display:block;margin:0 auto;font-family:inherit;">
  <title id="retry-title">Retry decision flow for a failed document pull</title>
  <desc id="retry-desc">An outbound GET produces an HTTP response that branches by status code. A 2xx success streams chunks and returns bytes. A 4xx response (400, 401, 403, 404, 422) is a permanent failure that fails fast with no retry. A 5xx, 429, 408, or timeout is a transient fault that waits for the Retry-After header or otherwise backs off with jitter, then checks whether attempts remain: if yes it loops back to the GET, if no it is exhausted. Both permanent failures and exhausted retries route to a dead-letter queue carrying the last exception and attempt count.</desc>
  <defs>
    <marker id="rl-arr" markerWidth="9" markerHeight="9" refX="6.5" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="currentColor"/>
    </marker>
  </defs>
  <!-- GET -->
  <rect x="310" y="20" width="180" height="46" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="400" y="40" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor">Outbound GET</text>
  <text x="400" y="57" text-anchor="middle" font-size="11" fill="currentColor">fetch document</text>
  <line x1="400" y1="66" x2="400" y2="94" stroke="currentColor" stroke-width="1.5" marker-end="url(#rl-arr)"/>
  <!-- status diamond -->
  <polygon points="400,96 540,168 400,240 260,168" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="400" y="164" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">HTTP response</text>
  <text x="400" y="182" text-anchor="middle" font-size="11" fill="currentColor">status code</text>
  <!-- success branch -->
  <line x1="400" y1="240" x2="400" y2="278" stroke="currentColor" stroke-width="1.5" marker-end="url(#rl-arr)"/>
  <text x="416" y="262" text-anchor="middle" font-size="11" fill="currentColor">2xx</text>
  <rect x="320" y="280" width="160" height="48" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="400" y="301" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Success</text>
  <text x="400" y="318" text-anchor="middle" font-size="11" fill="currentColor">stream chunks</text>
  <line x1="400" y1="328" x2="400" y2="356" stroke="currentColor" stroke-width="1.5" marker-end="url(#rl-arr)"/>
  <rect x="320" y="358" width="160" height="42" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="400" y="384" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Return bytes</text>
  <!-- permanent branch -->
  <line x1="260" y1="168" x2="214" y2="168" stroke="currentColor" stroke-width="1.5" marker-end="url(#rl-arr)"/>
  <text x="237" y="159" text-anchor="middle" font-size="11" fill="currentColor">4xx</text>
  <rect x="22" y="140" width="190" height="58" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="117" y="163" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Permanent — fail fast</text>
  <text x="117" y="181" text-anchor="middle" font-size="11" fill="currentColor">400·401·403·404·422</text>
  <!-- transient branch -->
  <line x1="540" y1="168" x2="594" y2="168" stroke="currentColor" stroke-width="1.5" marker-end="url(#rl-arr)"/>
  <text x="567" y="159" text-anchor="middle" font-size="11" fill="currentColor">5xx</text>
  <rect x="596" y="140" width="190" height="58" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="691" y="163" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Transient fault</text>
  <text x="691" y="181" text-anchor="middle" font-size="11" fill="currentColor">5xx · 429 · 408 · timeout</text>
  <line x1="691" y1="198" x2="691" y2="226" stroke="currentColor" stroke-width="1.5" marker-end="url(#rl-arr)"/>
  <!-- backoff -->
  <rect x="586" y="228" width="210" height="58" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="691" y="251" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Wait Retry-After</text>
  <text x="691" y="269" text-anchor="middle" font-size="11" fill="currentColor">else backoff + jitter</text>
  <line x1="691" y1="286" x2="691" y2="314" stroke="currentColor" stroke-width="1.5" marker-end="url(#rl-arr)"/>
  <!-- attempts diamond -->
  <polygon points="691,316 786,372 691,428 596,372" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="691" y="368" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Attempts</text>
  <text x="691" y="385" text-anchor="middle" font-size="11" fill="currentColor">left?</text>
  <!-- retry loop back to GET -->
  <path d="M596,372 L560,372 L560,43 L492,43" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="5 4" marker-end="url(#rl-arr)"/>
  <text x="552" y="250" text-anchor="end" font-size="11" fill="currentColor">yes · retry</text>
  <!-- exhausted to DLQ -->
  <path d="M691,428 L691,505 L522,505" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#rl-arr)"/>
  <text x="699" y="452" text-anchor="start" font-size="11" fill="currentColor">no · exhausted</text>
  <!-- permanent to DLQ -->
  <path d="M117,198 L117,505 L298,505" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#rl-arr)"/>
  <!-- DLQ -->
  <rect x="300" y="476" width="220" height="58" rx="8" fill="currentColor" opacity="0.14" stroke="currentColor" stroke-width="1.5"/>
  <text x="410" y="500" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Dead-letter queue</text>
  <text x="410" y="518" text-anchor="middle" font-size="11" fill="currentColor">last exception · attempt count</text>
</svg>

## Common mistakes and gotchas

- **Retrying 4xx client errors.** A blanket `except requests.RequestException: retry()` re-pulls a `401` five times before failing, wasting quota and delaying every queued document behind it while the token stays dead. Worse, retrying a `404` masks a genuinely deleted change order as a transient blip. Split the predicate: only `408/429/5xx` and timeouts retry; permanent codes route straight to the dead-letter queue for credential rotation or estimator review.
- **Backoff with no jitter.** Fixed or purely-exponential backoff makes every worker that hit the same `429` wake up at the same instant and stampede the vendor again — the thundering-herd failure. Always add randomized jitter, and honor `Retry-After` first since the vendor is telling you exactly when its quota window resets.
- **Blocking the event loop with synchronous retries.** Dropping this synchronous `requests` call inside an [async batching workflow](https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/) freezes the whole worker for the entire backoff duration — a 5-minute `Retry-After` stalls every concurrent pull. Wrap it in `asyncio.to_thread`, or migrate to `httpx` with tenacity's async decorators, so one slow vendor never blocks the rest of the burst.

## Integration pointer

This retry boundary sits at the very edge of the pipeline, between the vendor API and everything downstream. A worker in the [async batching workflows](https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/) tier calls `pull_with_dlq_routing` for each queued document, and only successfully-fetched bytes proceed to extraction and the same [schema validation rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/) gate every record must pass. When the pull is a versioned change order, the `If-None-Match` discipline here is what keeps the idempotency promise that [parsing unstructured PDF change orders with Python and pypdf](https://www.construction-automation.org/automated-document-ingestion-parsing/pdfexcel-sync-pipelines/parsing-unstructured-pdf-change-orders-with-python-and-pypdf2/) relies on downstream. Validate the boundary against simulated outages with `toxiproxy` or `pytest-httpserver`: assert that `429` honors `Retry-After`, that `404`/`401` bypass retries entirely, and that connection timeouts respect the `(connect, read)` tuple instead of hanging.

## Frequently asked questions

<details class="faq-item">
<summary>Should I retry a 429 immediately or wait for the Retry-After header?</summary>

Always wait. A `429 Too Many Requests` means you have already exceeded the tenant quota, so an immediate retry is guaranteed to fail and counts against you again. Parse the `Retry-After` header — vendors send it precisely to tell you when the window resets — and only fall back to exponential backoff with jitter when the header is absent or non-numeric.
</details>

<details class="faq-item">
<summary>Why exclude 404 from the retry set when documents do sometimes appear late?</summary>

A `404` is a permanent answer to the request as written: the resource is not at that URL right now. Eventual-consistency lag is real, but the correct fix is a separate scheduled re-poll with a fresh request, not a tight retry loop that burns its whole attempt budget in seconds while the document is still being published vendor-side. Route the `404` to the dead-letter queue and let a delayed re-enqueue handle late arrivals.
</details>

<details class="faq-item">
<summary>How do I keep retries from ingesting a duplicate change-order revision?</summary>

Send conditional request headers. Store the last `ETag` you successfully ingested and pass it as `If-None-Match`; the vendor returns `304 Not Modified` when nothing changed, so a retry that races a successful pull cannot create a second copy of the same revision. For writes or claims, use `If-Match` against the expected version so a stale retry is rejected rather than applied twice.
</details>

<details class="faq-item">
<summary>What belongs in the dead-letter queue payload?</summary>

The original URL, the `document_type`, the final exception (status code and message), the attempt count, and a timestamp — enough for a document control specialist to triage without re-running the job. Keep it strongly typed and machine-readable so the same alert-routing logic that handles low-confidence extractions can classify an exhausted pull by error code.
</details>

## Related

- [Error Handling Protocols](https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/) — the exception-routing layer this retry boundary plugs into
- [Async Batching Workflows](https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/) — the queue tier that schedules each document pull
- [Validating extracted RFI fields against custom JSON schemas](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/validating-extracted-rfi-fields-against-custom-json-schemas/) — the schema gate fetched bytes must pass
- [Parsing unstructured PDF change orders with Python and pypdf](https://www.construction-automation.org/automated-document-ingestion-parsing/pdfexcel-sync-pipelines/parsing-unstructured-pdf-change-orders-with-python-and-pypdf2/) — the idempotent change-order consumer downstream
- [Setting up role-based access control for subcontractor portals](https://www.construction-automation.org/construction-data-architecture-taxonomy/security-boundary-configuration/setting-up-role-based-access-control-for-subcontractor-portals/) — where expired-credential (401) failures get resolved

← Back to [Error Handling Protocols](https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Implementing retry logic for failed API document pulls",
  "description": "Wrap construction document API pulls with deterministic retry logic: retryable status codes, Retry-After backoff with jitter, idempotent versioned fetches, and dead-letter routing.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Define a typed retry policy",
      "text": "Express attempt caps, timeouts, and idempotency requirements as a validated Pydantic v2 model keyed by construction document type.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/implementing-retry-logic-for-failed-api-document-pulls/#typed-retry-policy"
    },
    {
      "@type": "HowToStep",
      "name": "Split transient from permanent failures",
      "text": "Retry only on 408/429/5xx and timeouts; fail fast on 400/401/403/404/422 so credential and validation errors do not burn quota.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/implementing-retry-logic-for-failed-api-document-pulls/#production-retry-implementation"
    },
    {
      "@type": "HowToStep",
      "name": "Back off with Retry-After and jitter",
      "text": "Honor the vendor Retry-After header first, otherwise apply exponential backoff with randomized jitter under a hard delay ceiling.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/implementing-retry-logic-for-failed-api-document-pulls/#production-retry-implementation"
    },
    {
      "@type": "HowToStep",
      "name": "Route exhausted pulls to a dead-letter queue",
      "text": "Stream large binaries safely, preserve idempotency with conditional headers, and forward exhausted or permanent failures to a dead-letter callback for triage.",
      "url": "https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/implementing-retry-logic-for-failed-api-document-pulls/#production-retry-implementation"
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
      "name": "Should I retry a 429 immediately or wait for the Retry-After header?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Always wait. A 429 means you already exceeded the tenant quota, so an immediate retry is guaranteed to fail and counts against you again. Parse the Retry-After header to know when the window resets, and fall back to exponential backoff with jitter only when the header is absent."
      }
    },
    {
      "@type": "Question",
      "name": "Why exclude 404 from the retry set when documents sometimes appear late?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "A 404 is a permanent answer to the request as written. The fix for eventual-consistency lag is a separate scheduled re-poll with a fresh request, not a tight retry loop that burns its attempt budget in seconds. Route the 404 to the dead-letter queue and re-enqueue later."
      }
    },
    {
      "@type": "Question",
      "name": "How do I keep retries from ingesting a duplicate change-order revision?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Send conditional headers. Store the last successfully ingested ETag and pass it as If-None-Match so the vendor returns 304 when nothing changed; a retry that races a successful pull cannot create a duplicate. For writes, use If-Match against the expected version."
      }
    },
    {
      "@type": "Question",
      "name": "What belongs in the dead-letter queue payload?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The original URL, the document type, the final exception with status code and message, the attempt count, and a timestamp. Keep it strongly typed and machine-readable so existing alert-routing logic can classify an exhausted pull by error code."
      }
    }
  ]
}
</script>
