---
title: "Fallback Alert Routing"
description: "Deterministic fallback alert routing for construction change orders: regex-validated routing metadata, confidence-scored approver resolution, timeout-driven escalation, and replayable offline queues in Python."
slug: fallback-alert-routing
type: guide
breadcrumb: "Fallback Alert Routing"
datePublished: 2025-09-15
dateModified: 2026-06-27
---

# Fallback Alert Routing

In construction project tracking, change orders rarely follow a linear approval path. Field conditions shift, budget thresholds trip multi-tier reviews, and mobile connectivity on active job sites drops without warning. The specific sub-problem this page solves is **how an automated pipeline guarantees that a cost-impacting alert reaches a qualified approver even when the primary route fails** — when the assigned project manager is unreachable, the network is down, or the cost-center owner cannot be resolved with confidence. When that guarantee is missing, change orders stall silently in transit: a $90,000 scope addition sits unacknowledged for days, the schedule slips against an unapproved baseline, and the audit trail shows a gap no one can explain. Inside a deterministic [construction data architecture and taxonomy](https://www.construction-automation.org/construction-data-architecture-taxonomy/), fallback alert routing is the escalation layer that makes "the alert was never delivered" an impossible outcome. This page details the ingestion-to-acknowledgment pipeline for that layer: the schema contract that carries routing metadata, the confidence-scored resolution of the responsible approver, and the timeout-driven escalation that survives network fragmentation and approver unavailability. It targets Python automation builders, project managers, and estimators who need predictable alert delivery under real-world failure.

## Prerequisites

This subsystem sits downstream of document parsing and approver-directory lookups, and upstream of the notification transport (SMS, email, push, or a workflow orchestrator). Before implementing the patterns below, you need:

- **Python 3.11+** with `pydantic` v2 for typed validation and the standard-library `hashlib`, `decimal`, `re`, `enum`, `datetime`, and `logging` modules. Every monetary field is a `Decimal`; no floating-point money participates in a routing threshold comparison.
- **A message broker** — RabbitMQ, AWS SQS, or Kafka — with a configured dead-letter queue so payloads that fail validation after maximum retries are parked for reconciliation rather than dropped. The replay semantics here reuse the same dead-letter conventions described in [error handling protocols](https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/).
- **A persistent local queue** on the field client (SQLite or an embedded key-value store) so alerts raised while a device is offline survive an app restart. The offline-first dispatch contract is covered in depth in [designing fallback routing for disconnected field devices](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/designing-fallback-routing-for-disconnected-field-devices/).
- **A resolved cost taxonomy.** Each alert references a WBS node that must align with the project's breakdown structure, the same taxonomy that drives [WBS mapping strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/), and a budget code validated against the canonical scheme from [budget code standardization](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/). Routing decisions are only as trustworthy as the cost data they key on.
- **An upstream extraction step** that has already produced a structured change order record and a per-field confidence score. Alerts lifted from scanned change orders inherit confidence metadata; the resolver below depends on it to decide whether an approver target can be trusted automatically.

The pipeline assumes inbound payloads have already cleared structural [schema validation rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/) at the gateway, so the work here is routing evaluation and escalation rather than document parsing. During bid-period bursts, alerts arrive through the same [async queue architecture](https://www.construction-automation.org/automated-document-ingestion-parsing/async-batching-workflows/) that buffers the rest of the ingestion pipeline.

## Architecture: inputs, decisions, and escalation branches

Fallback routing is not a single `if` statement — it is an ordered decision pipeline where every branch terminates in a *structured, replayable* outcome rather than a dropped message. The engine evaluates three concurrent conditions: device connectivity, financial impact, and approver availability. A payload that passes connectivity can still exceed a financial threshold; an approver target resolved with low confidence should never auto-route. The diagram below traces a change order alert from inbound payload to either an acknowledged approval, an escalated fallback, or a quarantined record awaiting manual triage.

<figure class="diagram">
<svg class="diagram__svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 880 1210" role="img" aria-label="Decision pipeline for fallback alert routing, tracing a change order payload through schema validation, device connectivity, confidence-scored owner resolution, financial-threshold escalation, and timeout promotion, with every terminal outcome — offline fallback, executive escalation, standard approval, promotion, and quarantine — written to an append-only audit log." fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" font-family="system-ui, sans-serif">
  <title>Fallback alert routing decision pipeline</title>
  <desc>A top-down flowchart. A change order payload enters schema validation; an invalid payload is quarantined to a dead-letter queue. A valid payload checks device connectivity: an offline device persists the payload to a local queue and routes via SMS or email fallback. An online device resolves the cost-center owner with a confidence score: at or above 0.92 it auto-routes to the resolved owner, between 0.75 and 0.92 it routes but is flagged for human review, and below 0.75 it is quarantined. The routed alert is then checked against the budget impact threshold: over threshold escalates straight to the executive last in chain, otherwise it goes to the primary approver. If the primary approver acknowledges before timeout the standard approval flow proceeds; if not, the next identifier in the escalation chain is promoted. Offline fallback, executive escalation, standard approval, promotion, and quarantine all write to an append-only audit log.</desc>
  <!-- A: change order payload -->
  <rect x="255" y="20" width="250" height="46" rx="8" stroke-width="1.5"/>
  <text x="380" y="41" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Change order payload</text>
  <text x="380" y="57" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">inbound from ingestion</text>
  <line x1="380" y1="66" x2="380" y2="86" stroke-width="1.5"/>
  <polygon points="375,86 385,86 380,94" fill="currentColor" stroke="none"/>
  <!-- B: schema valid? -->
  <polygon points="380,94 510,140 380,186 250,140" stroke="#f59e0b" stroke-width="1.5"/>
  <text x="380" y="144" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Schema valid?</text>
  <text x="398" y="208" text-anchor="start" font-size="11" fill="currentColor" stroke="none">Yes</text>
  <line x1="380" y1="186" x2="380" y2="216" stroke-width="1.5"/>
  <polygon points="375,216 385,216 380,224" fill="currentColor" stroke="none"/>
  <text x="208" y="130" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">No</text>
  <line x1="250" y1="140" x2="95" y2="140" stroke-width="1.5"/>
  <!-- C: device connectivity? -->
  <polygon points="380,224 510,270 380,316 250,270" stroke="#f59e0b" stroke-width="1.5"/>
  <text x="380" y="274" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Device connectivity?</text>
  <text x="400" y="340" text-anchor="start" font-size="11" fill="currentColor" stroke="none">Online</text>
  <line x1="380" y1="316" x2="380" y2="358" stroke-width="1.5"/>
  <polygon points="375,358 385,358 380,366" fill="currentColor" stroke="none"/>
  <text x="548" y="261" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">Offline</text>
  <line x1="510" y1="270" x2="582" y2="270" stroke-width="1.5"/>
  <polygon points="582,265 582,275 590,270" fill="currentColor" stroke="none"/>
  <!-- D: offline fallback -->
  <rect x="590" y="242" width="220" height="56" rx="8" stroke-width="1.5"/>
  <text x="700" y="266" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Persist to local queue</text>
  <text x="700" y="284" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">SMS / email fallback</text>
  <line x1="810" y1="270" x2="850" y2="270" stroke-width="1.5"/>
  <!-- E: resolve owner -->
  <rect x="255" y="366" width="250" height="50" rx="8" stroke-width="1.5"/>
  <text x="380" y="388" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Resolve cost-center owner</text>
  <text x="380" y="405" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">WBS node → approver</text>
  <line x1="380" y1="416" x2="380" y2="446" stroke-width="1.5"/>
  <polygon points="375,446 385,446 380,454" fill="currentColor" stroke="none"/>
  <!-- F: confidence band? -->
  <polygon points="380,454 510,500 380,546 250,500" stroke="#f59e0b" stroke-width="1.5"/>
  <text x="380" y="504" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Resolver confidence?</text>
  <text x="402" y="578" text-anchor="start" font-size="11" fill="currentColor" stroke="none">≥ 0.92</text>
  <line x1="380" y1="546" x2="380" y2="592" stroke-width="1.5"/>
  <polygon points="375,592 385,592 380,600" fill="currentColor" stroke="none"/>
  <text x="550" y="492" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">0.75 – 0.92</text>
  <line x1="510" y1="500" x2="582" y2="500" stroke-width="1.5"/>
  <polygon points="582,495 582,505 590,500" fill="currentColor" stroke="none"/>
  <text x="200" y="492" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">&lt; 0.75</text>
  <line x1="250" y1="500" x2="95" y2="500" stroke-width="1.5"/>
  <!-- H: human review (rejoins I) -->
  <rect x="590" y="472" width="220" height="56" rx="8" stroke-width="1.5"/>
  <text x="700" y="496" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Route + flag</text>
  <text x="700" y="514" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">human review</text>
  <line x1="700" y1="528" x2="700" y2="668" stroke-width="1.5"/>
  <line x1="700" y1="668" x2="380" y2="668" stroke-width="1.5"/>
  <!-- G: auto-route -->
  <rect x="255" y="600" width="250" height="52" rx="8" stroke-width="1.5"/>
  <text x="380" y="623" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Auto-route to owner</text>
  <text x="380" y="640" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">resolved approver</text>
  <line x1="380" y1="652" x2="380" y2="682" stroke-width="1.5"/>
  <polygon points="375,676 385,676 380,684" fill="currentColor" stroke="none"/>
  <!-- I: over threshold? -->
  <polygon points="380,684 510,730 380,776 250,730" stroke="#f59e0b" stroke-width="1.5"/>
  <text x="380" y="734" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Over threshold?</text>
  <text x="398" y="802" text-anchor="start" font-size="11" fill="currentColor" stroke="none">No</text>
  <line x1="380" y1="776" x2="380" y2="810" stroke-width="1.5"/>
  <polygon points="375,810 385,810 380,818" fill="currentColor" stroke="none"/>
  <text x="548" y="721" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">Yes</text>
  <line x1="510" y1="730" x2="582" y2="730" stroke-width="1.5"/>
  <polygon points="582,725 582,735 590,730" fill="currentColor" stroke="none"/>
  <!-- J: executive escalation -->
  <rect x="590" y="702" width="220" height="56" rx="8" stroke-width="1.5"/>
  <text x="700" y="726" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Executive escalation</text>
  <text x="700" y="744" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">last in chain</text>
  <line x1="810" y1="730" x2="850" y2="730" stroke-width="1.5"/>
  <!-- K: primary approver -->
  <rect x="255" y="818" width="250" height="52" rx="8" stroke-width="1.5"/>
  <text x="380" y="841" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Primary approver</text>
  <text x="380" y="858" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">timeout window armed</text>
  <line x1="380" y1="870" x2="380" y2="912" stroke-width="1.5"/>
  <polygon points="375,912 385,912 380,920" fill="currentColor" stroke="none"/>
  <!-- L: ack before timeout? -->
  <polygon points="380,920 510,966 380,1012 250,966" stroke="#f59e0b" stroke-width="1.5"/>
  <text x="380" y="970" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Ack before timeout?</text>
  <text x="398" y="1038" text-anchor="start" font-size="11" fill="currentColor" stroke="none">Yes</text>
  <line x1="380" y1="1012" x2="380" y2="1046" stroke-width="1.5"/>
  <polygon points="375,1046 385,1046 380,1054" fill="currentColor" stroke="none"/>
  <text x="548" y="957" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">No</text>
  <line x1="510" y1="966" x2="582" y2="966" stroke-width="1.5"/>
  <polygon points="582,961 582,971 590,966" fill="currentColor" stroke="none"/>
  <!-- N: promote next -->
  <rect x="590" y="938" width="220" height="56" rx="8" stroke-width="1.5"/>
  <text x="700" y="962" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Promote next in</text>
  <text x="700" y="980" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">escalation chain</text>
  <line x1="810" y1="966" x2="850" y2="966" stroke-width="1.5"/>
  <!-- M: standard approval -->
  <rect x="255" y="1054" width="250" height="52" rx="8" stroke-width="1.5"/>
  <text x="380" y="1077" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Standard approval flow</text>
  <text x="380" y="1094" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">acknowledged</text>
  <line x1="380" y1="1106" x2="380" y2="1119" stroke-width="1.5"/>
  <polygon points="375,1111 385,1111 380,1119" fill="currentColor" stroke="none"/>
  <!-- Q: quarantine (left bus) -->
  <line x1="95" y1="140" x2="95" y2="592" stroke="#f59e0b" stroke-width="1.5"/>
  <polygon points="90,592 100,592 95,600" fill="#f59e0b" stroke="none"/>
  <rect x="10" y="600" width="170" height="56" rx="8" stroke="#f59e0b" stroke-width="1.5"/>
  <text x="95" y="624" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Quarantine</text>
  <text x="95" y="642" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">manual triage / DLQ</text>
  <line x1="95" y1="656" x2="95" y2="1150" stroke-width="1.5"/>
  <line x1="95" y1="1150" x2="277" y2="1150" stroke-width="1.5"/>
  <polygon points="277,1145 277,1155 285,1150" fill="currentColor" stroke="none"/>
  <!-- right bus: D, J, N → audit log -->
  <line x1="850" y1="270" x2="850" y2="1150" stroke-width="1.5"/>
  <line x1="850" y1="1150" x2="483" y2="1150" stroke-width="1.5"/>
  <polygon points="483,1145 483,1155 475,1150" fill="currentColor" stroke="none"/>
  <!-- X: audit log (cylinder) -->
  <ellipse cx="380" cy="1130" rx="95" ry="14" stroke-width="1.5"/>
  <path d="M285 1130 v40 a95 14 0 0 0 190 0 v-40" stroke-width="1.5"/>
  <text x="380" y="1150" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Audit log</text>
  <text x="380" y="1167" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">append-only trail</text>
</svg>
<figcaption>Every branch terminates in a structured, replayable outcome rather than a dropped message: connectivity is evaluated before identity, the confidence bands gate owner resolution, the financial threshold compresses the chain to the executive, and an unacknowledged alert promotes the next identifier — with each terminal outcome written to the append-only audit log.</figcaption>
</figure>

The confidence branches map to the site-canonical bands, applied here to **approver resolution**: when the engine maps a payload's `wbs_node` to a responsible cost-center owner, a match score of `0.92` or above auto-routes to that owner, a score of `0.75`–`0.92` routes the alert but flags it for human review, and anything below `0.75` is quarantined to a manual-triage queue rather than risk notifying the wrong stakeholder about a six-figure change.

| Stage | Input | Output | Error branch |
| --- | --- | --- | --- |
| Schema validation | Raw payload dict | Typed `ChangeOrderPayload` | Pattern/type failure → quarantine |
| Connectivity check | Device heartbeat age | Online / degraded / offline | Stale heartbeat → offline fallback |
| Owner resolution | `wbs_node` + discipline | Approver id + confidence | Score < 0.75 → quarantine |
| Threshold routing | `budget_impact_usd` | Approver or executive chain | Over tolerance → executive bypass |
| Timeout evaluation | Acknowledgment age | Hold or promote next in chain | Timeout → promote fallback |

## Step-by-step implementation

The following module is production-grade: strict typing, Pydantic v2 validation, deterministic hashing for idempotent retries, confidence-scored resolution, and structured logging. It is designed for direct integration into serverless functions, Celery workers, or containerized microservices.

### Step 1 — Model the payload with regex-validated routing metadata

Every alert must carry explicit routing metadata rather than relying on implicit organizational hierarchy. The schema constrains the construction-domain identifiers — the `wbs_node` follows the canonical `PROJ-NNN-DIV-NN` element pattern, the `masterformat_division` follows the `XX XX XX` MasterFormat pattern, and the discipline is a `Literal` so an unknown trade can never enter the router. Monetary impact is a `Decimal`; the escalation chain is validated to be non-empty so there is always a fallback target.

```python
import hashlib
import logging
from datetime import datetime, timezone
from decimal import Decimal
from enum import Enum
from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("fallback_router")

# Site-canonical confidence bands for approver resolution.
AUTO_ROUTE_THRESHOLD = Decimal("0.92")
HUMAN_REVIEW_THRESHOLD = Decimal("0.75")

# Financial threshold above which an alert bypasses mid-tier review.
EXECUTIVE_BYPASS_USD = Decimal("50000.00")

Discipline = Literal["ARCH", "STR", "MEP", "CIV", "ELEC", "PLMB"]


class ConnectivityStatus(str, Enum):
    ONLINE = "online"
    DEGRADED = "degraded"
    OFFLINE = "offline"


class ChangeOrderPayload(BaseModel):
    change_order_id: str = Field(..., min_length=1)
    primary_approver_id: str
    secondary_approver_id: str
    # Ordered, role-based fallback targets; last entry is the executive backstop.
    escalation_chain: list[str] = Field(default_factory=list)
    timeout_seconds: int = Field(ge=30, default=3600)
    budget_impact_usd: Decimal = Field(ge=Decimal("0"))
    # WBS element pattern PROJ-NNN-DIV-NN, e.g. RVR-014-03-02.
    wbs_node: str = Field(pattern=r"^[A-Z]{2,5}-\d{3}-\d{2}-\d{2}$")
    # MasterFormat division pattern XX XX XX, e.g. 03 30 00.
    masterformat_division: str = Field(pattern=r"^\d{2} \d{2} \d{2}$")
    discipline: Discipline
    device_connectivity_status: ConnectivityStatus
    submitted_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

    @field_validator("escalation_chain")
    @classmethod
    def validate_chain(cls, v: list[str]) -> list[str]:
        if not v:
            raise ValueError("escalation_chain must contain at least one fallback identifier")
        return v
```

### Step 2 — Resolve the cost-center owner with a confidence score

The router maps the payload's `wbs_node` and discipline to a responsible approver. In production this is a directory lookup or fuzzy match against an org chart; the score it returns drives the routing state. Resolution is separated from the routing decision so the confidence band can be applied uniformly, exactly as it is for alias matching in budget code standardization.

```python
class ResolverOutcome(str, Enum):
    AUTO = "auto_route"           # >= 0.92
    REVIEW = "human_review"       # 0.75 - 0.92
    QUARANTINE = "quarantine"     # < 0.75


class OwnerResolution(BaseModel):
    approver_id: Optional[str]
    confidence: Decimal
    outcome: ResolverOutcome


def resolve_cost_center_owner(
    payload: ChangeOrderPayload,
    directory: dict[str, tuple[str, Decimal]],
) -> OwnerResolution:
    """
    Map a WBS node to its cost-center owner and classify the match by confidence.

    `directory` maps a wbs_node to (approver_id, confidence). A real implementation
    would fall back to a discipline-level owner when the exact node is absent; the
    confidence band, not the lookup mechanics, is what gates the routing decision.
    """
    approver_id, confidence = directory.get(
        payload.wbs_node, (payload.primary_approver_id, Decimal("0.0"))
    )

    if confidence >= AUTO_ROUTE_THRESHOLD:
        outcome = ResolverOutcome.AUTO
    elif confidence >= HUMAN_REVIEW_THRESHOLD:
        outcome = ResolverOutcome.REVIEW
    else:
        # Below 0.75 we do not trust any owner mapping for a financial alert.
        outcome = ResolverOutcome.QUARANTINE
        approver_id = None

    logger.info(
        "Resolved CO %s -> %s (confidence=%s, outcome=%s)",
        payload.change_order_id, approver_id, confidence, outcome.value,
    )
    return OwnerResolution(approver_id=approver_id, confidence=confidence, outcome=outcome)
```

### Step 3 — Evaluate the routing decision

The decision engine applies the three conditions in priority order. Connectivity comes first because an offline device can never receive a synchronous notification regardless of who the correct approver is. Financial impact compresses the chain — a change above the executive bypass threshold routes straight to the last identifier. Finally, a timed-out acknowledgment promotes the next identifier in the chain. The deterministic SHA-256 hash of the change order id keys idempotent processing so a broker redelivery is a no-op, not a duplicate alert.

```python
class RoutingResult(BaseModel):
    target_approver: Optional[str]
    routing_path: str
    fallback_triggered: bool
    needs_human_review: bool
    reason: str
    payload_hash: str


def compute_idempotent_hash(order_id: str) -> str:
    """Deterministic SHA-256 of the change order id for idempotent retries."""
    return hashlib.sha256(order_id.encode("utf-8")).hexdigest()


def evaluate_routing(
    payload: ChangeOrderPayload,
    directory: dict[str, tuple[str, Decimal]],
    now: Optional[datetime] = None,
) -> RoutingResult:
    now = now or datetime.now(timezone.utc)
    payload_hash = compute_idempotent_hash(payload.change_order_id)

    # 1. Connectivity fallback — offline devices cannot be reached synchronously.
    if payload.device_connectivity_status == ConnectivityStatus.OFFLINE:
        target = payload.escalation_chain[0]
        logger.info("Offline fallback engaged for CO %s -> %s", payload.change_order_id, target)
        return RoutingResult(
            target_approver=target,
            routing_path="sms_email_fallback",
            fallback_triggered=True,
            needs_human_review=False,
            reason="device_offline_fallback",
            payload_hash=payload_hash,
        )

    # 2. Resolve the responsible owner and apply the confidence band.
    resolution = resolve_cost_center_owner(payload, directory)
    if resolution.outcome == ResolverOutcome.QUARANTINE:
        return RoutingResult(
            target_approver=None,
            routing_path="quarantine",
            fallback_triggered=True,
            needs_human_review=True,
            reason="owner_resolution_below_threshold",
            payload_hash=payload_hash,
        )

    target = resolution.approver_id or payload.primary_approver_id
    needs_review = resolution.outcome == ResolverOutcome.REVIEW
    reason = "primary_route_available"

    # 3. Financial-threshold escalation — bypass mid-tier for high-impact changes.
    if payload.budget_impact_usd > EXECUTIVE_BYPASS_USD:
        target = payload.escalation_chain[-1]
        reason = "executive_threshold_bypass"
        logger.info("High impact %s on CO %s -> executive %s",
                    payload.budget_impact_usd, payload.change_order_id, target)

    # 4. Timeout promotion — unacknowledged past timeout promotes the next target.
    age_seconds = (now - payload.submitted_at).total_seconds()
    if age_seconds > payload.timeout_seconds:
        target = payload.escalation_chain[0]
        reason = "approval_timeout"
        logger.warning("Timeout on CO %s -> promote %s", payload.change_order_id, target)
        return RoutingResult(
            target_approver=target, routing_path="escalation",
            fallback_triggered=True, needs_human_review=needs_review,
            reason=reason, payload_hash=payload_hash,
        )

    return RoutingResult(
        target_approver=target,
        routing_path="standard_approval",
        fallback_triggered=False,
        needs_human_review=needs_review,
        reason=reason,
        payload_hash=payload_hash,
    )
```

### Step 4 — Wrap ingestion with deterministic error handling

The ingestion wrapper is the only place that touches untrusted input. A `ValidationError` routes to the dead-letter queue for reconciliation; any other exception is logged at `critical` and the payload is held, never silently dropped. The returned `RoutingResult` is what the transport layer dispatches and the audit log records.

```python
from pydantic import ValidationError


def process_change_order(
    raw_data: dict,
    directory: dict[str, tuple[str, Decimal]],
) -> Optional[RoutingResult]:
    """Validate, route, and surface every outcome as a structured result or DLQ signal."""
    try:
        payload = ChangeOrderPayload.model_validate(raw_data)
    except ValidationError as exc:
        logger.error("Schema validation failed; routing to DLQ: %s", exc)
        return None  # caller publishes the raw message to the dead-letter queue

    try:
        result = evaluate_routing(payload, directory)
    except Exception as exc:  # defensive: never lose a financial alert
        logger.critical("Unexpected routing error for %s: %s", payload.change_order_id, exc)
        return None

    logger.info("CO %s routed via %s -> %s (review=%s)",
                payload.change_order_id, result.routing_path,
                result.target_approver, result.needs_human_review)
    return result


if __name__ == "__main__":
    owner_directory = {"RVR-014-03-02": ("USR_PM_01", Decimal("0.97"))}
    sample = {
        "change_order_id": "CO-2024-8842",
        "primary_approver_id": "USR_PM_01",
        "secondary_approver_id": "USR_EST_02",
        "escalation_chain": ["USR_DIR_03", "USR_VP_04"],
        "timeout_seconds": 3600,
        "budget_impact_usd": "75000.00",
        "wbs_node": "RVR-014-03-02",
        "masterformat_division": "03 30 00",
        "discipline": "STR",
        "device_connectivity_status": "online",
        "submitted_at": "2024-05-15T08:30:00Z",
    }
    decision = process_change_order(sample, owner_directory)
    print(decision.model_dump_json(indent=2) if decision else "REJECTED -> DLQ")
```

## Schema and configuration reference

| Field | Type / constraint | Purpose | Failure mode |
| --- | --- | --- | --- |
| `change_order_id` | `str`, min length 1 | Idempotency key (hashed) | Empty → validation error → DLQ |
| `primary_approver_id` | `str` | First-line approver | — |
| `secondary_approver_id` | `str` | Backstop when chain is short | — |
| `escalation_chain` | `list[str]`, non-empty | Ordered fallback targets | Empty → validation error → DLQ |
| `timeout_seconds` | `int`, ≥ 30 | Acknowledgment window | < 30 → validation error |
| `budget_impact_usd` | `Decimal`, ≥ 0 | Threshold comparison | Float input loses precision |
| `wbs_node` | regex `^[A-Z]{2,5}-\d{3}-\d{2}-\d{2}$` | Resolver lookup key | Malformed → DLQ |
| `masterformat_division` | regex `^\d{2} \d{2} \d{2}$` | MasterFormat alignment | Malformed → DLQ |
| `discipline` | `Literal[...]` | Discipline-level owner fallback | Unknown trade → DLQ |
| `device_connectivity_status` | `Enum` | Selects synchronous vs. offline path | — |

| Constant | Value | Meaning |
| --- | --- | --- |
| `AUTO_ROUTE_THRESHOLD` | `0.92` | Resolver score that auto-routes to the resolved owner |
| `HUMAN_REVIEW_THRESHOLD` | `0.75` | Floor for routing with a human-review flag |
| `EXECUTIVE_BYPASS_USD` | `50000.00` | Impact above which the chain compresses to the executive |

## Verification and testing

Confirm correct behavior with deterministic assertions over each branch. Because the engine accepts an injected `now`, timeout logic is testable without sleeping.

```python
from datetime import timedelta

directory = {"RVR-014-03-02": ("USR_PM_01", Decimal("0.97"))}
base = {
    "change_order_id": "CO-TEST-1", "primary_approver_id": "USR_PM_01",
    "secondary_approver_id": "USR_EST_02", "escalation_chain": ["USR_DIR_03", "USR_VP_04"],
    "wbs_node": "RVR-014-03-02", "masterformat_division": "03 30 00",
    "discipline": "STR", "device_connectivity_status": "online",
    "budget_impact_usd": "1000.00",
    "submitted_at": datetime.now(timezone.utc).isoformat(),
}

# Offline payloads take the SMS/email fallback to the first chain entry.
offline = ChangeOrderPayload.model_validate({**base, "device_connectivity_status": "offline"})
assert evaluate_routing(offline, directory).routing_path == "sms_email_fallback"

# High impact compresses the chain to the executive backstop.
big = ChangeOrderPayload.model_validate({**base, "budget_impact_usd": "75000.00"})
assert evaluate_routing(big, directory).target_approver == "USR_VP_04"

# A stale payload past its timeout promotes the next identifier.
stale = ChangeOrderPayload.model_validate(base)
later = stale.submitted_at + timedelta(seconds=stale.timeout_seconds + 1)
assert evaluate_routing(stale, directory, now=later).reason == "approval_timeout"

# A low-confidence owner mapping quarantines rather than guessing.
low = ChangeOrderPayload.model_validate({**base, "wbs_node": "ZZZ-999-99-99"})
assert evaluate_routing(low, directory).routing_path == "quarantine"

# Idempotency: the same id always hashes identically.
assert compute_idempotent_hash("CO-TEST-1") == compute_idempotent_hash("CO-TEST-1")
print("all routing assertions passed")
```

Run the module directly (`python fallback_router.py`) to see a fully serialized `RoutingResult`, or wire these assertions into CI as a `pytest` module so a schema change that breaks a branch fails the build.

## Troubleshooting

**Alerts silently disappear during a site outage.** The device went offline but the client never persisted the payload locally, so the message was lost when the app was backgrounded. Confirm the offline branch writes to the persistent local queue *before* attempting any network call, and pair it with the replay loop from [designing fallback routing for disconnected field devices](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/designing-fallback-routing-for-disconnected-field-devices/).

**A six-figure change routes to the wrong reviewer.** The `wbs_node` resolved to an owner with a confidence below `0.92`, so the engine routed on a weak match. Inspect the resolver score: scores in the `0.75`–`0.92` band should carry a `needs_human_review` flag, and anything below `0.75` should quarantine. If a valid node is scoring low, the directory is stale — reconcile it against current [WBS mapping strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/).

**The same alert fires twice after a broker redelivery.** Idempotency is not enforced at the sink. The `payload_hash` must be checked against an already-processed set before dispatch; redelivery after a transient fault is expected, so the second pass should be a no-op rather than a duplicate notification.

**A threshold comparison routes a change to the wrong tier by one cent.** `budget_impact_usd` was ingested as a `float`, so `49999.995` rounded across the `50000.00` boundary. Keep the field as `Decimal` end to end and reject float input at the gateway; binary floating point cannot represent currency exactly.

**Valid change orders pile up in the dead-letter queue.** The `wbs_node` or `masterformat_division` regex is rejecting a legitimate but differently formatted code — for example a European source emitting `03.30.00`. Normalize the code to the canonical pattern during ingestion (the same normalization that powers [budget code standardization](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/)) before it reaches this schema, rather than loosening the contract.

## Frequently Asked Questions

<details class="faq-item">
<summary>Why carry an explicit escalation_chain instead of looking up the org chart at routing time?</summary>

Routing decisions must be deterministic and replayable. If the engine queried a live org chart, a re-run after a personnel change would produce a different target for the same historical alert, breaking the audit trail. Embedding the ordered chain in the payload freezes the routing intent at submission time, so a redelivered or replayed message always escalates to the same identifiers.

</details>

<details class="faq-item">
<summary>How do the confidence bands apply to alert routing?</summary>

They govern owner resolution. When the engine maps a `wbs_node` to a cost-center owner, a match of `0.92` or above auto-routes to that owner. A match of `0.75`–`0.92` still routes but sets a `needs_human_review` flag so a coordinator confirms the target. Below `0.75` the alert is quarantined to manual triage — a financial change is never sent to a weakly matched approver.

</details>

<details class="faq-item">
<summary>Why is budget_impact_usd a Decimal rather than a float?</summary>

Threshold comparisons decide which approval tier sees the change. Binary floating point cannot represent values like `50000.00` exactly, so a `float` can land a change on the wrong side of the executive bypass by a fraction of a cent. A `Decimal` field, validated at the boundary, makes the threshold comparison exact and auditable.

</details>

<details class="faq-item">
<summary>What happens when the device is offline at the moment the alert is raised?</summary>

The engine takes the offline branch immediately: it persists the payload to a local queue and marks the route as an SMS/email fallback to the first chain entry, because a synchronous push cannot reach a disconnected device. On reconnection, a dispatch loop with idempotency keys and exponential backoff replays the queue without creating duplicates.

</details>

<details class="faq-item">
<summary>Why hash the change order id for idempotency?</summary>

Brokers redeliver. A deterministic SHA-256 of the `change_order_id` is a stable key the sink can check before notifying an approver, so a message that is redelivered after a transient fault produces no second alert. Pairing the hash check with the frozen escalation chain makes the whole route idempotent end to end.

</details>

## Related

- [Designing fallback routing for disconnected field devices](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/designing-fallback-routing-for-disconnected-field-devices/)
- [WBS Mapping Strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/)
- [Budget Code Standardization](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/)
- [RFI Schema Design](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/)
- [Error Handling Protocols](https://www.construction-automation.org/automated-document-ingestion-parsing/error-handling-protocols/)

← Back to [Construction Data Architecture & Taxonomy](https://www.construction-automation.org/construction-data-architecture-taxonomy/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Build deterministic fallback alert routing for construction change orders",
  "description": "Model routing metadata as a regex-validated schema, resolve the cost-center owner with confidence scoring, evaluate connectivity, financial, and timeout conditions, then wrap ingestion with deterministic error handling.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Model the payload with regex-validated routing metadata",
      "text": "Define a Pydantic v2 schema with a regex-constrained WBS node and MasterFormat division, a Literal discipline, a Decimal budget impact, and a non-empty escalation chain.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/#step-1-model-the-payload-with-regex-validated-routing-metadata"
    },
    {
      "@type": "HowToStep",
      "name": "Resolve the cost-center owner with a confidence score",
      "text": "Map the WBS node to a responsible approver and classify the match by confidence band: auto-route at 0.92 and above, flag for review in the 0.75 to 0.92 band, quarantine below 0.75.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/#step-2-resolve-the-cost-center-owner-with-a-confidence-score"
    },
    {
      "@type": "HowToStep",
      "name": "Evaluate the routing decision",
      "text": "Apply connectivity, financial-threshold, and timeout conditions in priority order, using a deterministic hash of the change order id for idempotent retries.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/#step-3-evaluate-the-routing-decision"
    },
    {
      "@type": "HowToStep",
      "name": "Wrap ingestion with deterministic error handling",
      "text": "Validate untrusted input, route validation failures to the dead-letter queue, and hold unexpected errors at critical severity so no financial alert is silently dropped.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/#step-4-wrap-ingestion-with-deterministic-error-handling"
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
      "name": "Why carry an explicit escalation chain instead of looking up the org chart at routing time?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Routing decisions must be deterministic and replayable. A live org-chart query would produce a different target for the same historical alert after a personnel change, breaking the audit trail. Embedding the ordered chain in the payload freezes the routing intent at submission time, so a redelivered message always escalates to the same identifiers."
      }
    },
    {
      "@type": "Question",
      "name": "How do the confidence bands apply to alert routing?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "They govern owner resolution. When the engine maps a WBS node to a cost-center owner, a match of 0.92 or above auto-routes to that owner. A match of 0.75 to 0.92 routes but flags the alert for human review. Below 0.75 the alert is quarantined to manual triage so a financial change is never sent to a weakly matched approver."
      }
    },
    {
      "@type": "Question",
      "name": "Why is budget impact a Decimal rather than a float?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Threshold comparisons decide which approval tier sees a change. Binary floating point cannot represent values like 50000.00 exactly, so a float can land a change on the wrong side of the executive bypass by a fraction of a cent. A Decimal field validated at the boundary makes the comparison exact and auditable."
      }
    },
    {
      "@type": "Question",
      "name": "What happens when the device is offline when the alert is raised?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The engine takes the offline branch immediately: it persists the payload to a local queue and routes via SMS or email fallback to the first chain entry, because a synchronous push cannot reach a disconnected device. On reconnection a dispatch loop with idempotency keys and exponential backoff replays the queue without duplicates."
      }
    },
    {
      "@type": "Question",
      "name": "Why hash the change order id for idempotency?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Brokers redeliver. A deterministic SHA-256 of the change order id is a stable key the sink checks before notifying an approver, so a message redelivered after a transient fault produces no second alert. Pairing the hash check with the frozen escalation chain makes the whole route idempotent end to end."
      }
    }
  ]
}
</script>
