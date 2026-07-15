---
title: "Tracking Multi-Party Submittal Approval Chains"
description: "Model the GC to architect to engineer submittal approval routing as an ordered, typed Pydantic v2 workflow with per-party status Literals and deterministic next-approver resolution that stays auditable and idempotent on retries."
slug: tracking-multi-party-submittal-approval-chains
type: article
breadcrumb: "Track Multi-Party Approvals"
datePublished: 2026-07-15
dateModified: 2026-07-15
---

# Tracking Multi-Party Submittal Approval Chains

A submittal is rarely approved by one person. A shop drawing routes from the general contractor, who checks it for completeness, to the architect of record, who confirms design intent, to the engineer of record, who signs off on the calculations — and each handoff is a place where the record can lose track of *whose turn it is*. When the routing state lives in a spreadsheet or a mutable "current approver" column, a retried notification double-advances the chain, an out-of-turn approval slips through, and an audit cannot reconstruct who held the package when. This page solves one precise problem: **how to model the multi-party approval routing as an ordered, typed workflow in Pydantic v2 — per-party status as a `Literal`, a canonical routing order, and a deterministic next-approver resolution — so that routing is auditable, out-of-turn actions are rejected, and re-applying an approval on a retry is a guaranteed no-op.** It is the routing layer that sits on top of the [submittal metadata frameworks](https://www.construction-automation.org/construction-data-architecture-taxonomy/submittal-metadata-frameworks/): the framework says *what* the submittal is, and this workflow says *where it is in review and who acts next*. It targets Python builders who need approval state that a distributed queue can retry safely and an auditor can trust.

<figure class="diagram">
<svg class="diagram__svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 470" role="img" aria-label="A multi-party submittal approval chain routing left to right: the submittal enters at the general contractor, then the architect, then the engineer, and finally to for-record approval, advancing on each approval. The general contractor has approved, the architect is the current approver and is pending, and the engineer is still waiting. A reject or revise decision at any party returns the submittal to the originator as a new revision. A footer notes that the next approver is the first party still pending and that replaying a recorded decision is a no-op." fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" font-family="system-ui, sans-serif">
  <title>Multi-party submittal approval routing</title>
  <desc>A left-to-right routing diagram. A submittal revision enters at the general contractor stage, advances on approval to the architect, then to the engineer, then to a for-record approval box. The general contractor step shows status approved, the architect step is marked the current approver with status pending, and the engineer step shows status waiting. A cursor labelled current approver points at the architect. Dashed arrows labelled reject or revise run from each approver down to a return-to-originator box that mints a new revision. A footer strip states that the deterministic next approver is the first party still pending and that replaying a decision already recorded is an idempotent no-op.</desc>
  <defs>
    <marker id="ap-arr" markerWidth="9" markerHeight="9" refX="6.5" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="currentColor"/>
    </marker>
  </defs>
  <!-- cursor -->
  <text x="435" y="98" text-anchor="middle" font-size="10" font-weight="600" fill="currentColor" stroke="none">current approver</text>
  <polygon points="425,104 445,104 435,116" fill="currentColor" stroke="none"/>
  <!-- Enter -->
  <rect x="20" y="120" width="120" height="96" rx="9" fill="currentColor" opacity="0.12" stroke-width="1.5"/>
  <text x="80" y="160" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor" stroke="none">Submittal</text>
  <text x="80" y="180" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">R01 enters</text>
  <!-- GC -->
  <rect x="175" y="120" width="150" height="96" rx="9" fill="currentColor" opacity="0.05" stroke-width="1.5"/>
  <text x="250" y="145" text-anchor="middle" font-size="11" font-weight="700" fill="currentColor" stroke="none">General Contractor</text>
  <text x="250" y="162" text-anchor="middle" font-size="9.5" fill="currentColor" stroke="none">completeness check</text>
  <rect x="190" y="176" width="120" height="26" rx="6" fill="currentColor" opacity="0.14" stroke-width="1.2"/>
  <text x="250" y="193" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor" stroke="none">approved</text>
  <!-- Architect -->
  <rect x="360" y="120" width="150" height="96" rx="9" fill="currentColor" opacity="0.10" stroke-width="1.8" stroke="#f59e0b"/>
  <text x="435" y="145" text-anchor="middle" font-size="11" font-weight="700" fill="currentColor" stroke="none">Architect (AOR)</text>
  <text x="435" y="162" text-anchor="middle" font-size="9.5" fill="currentColor" stroke="none">design intent</text>
  <rect x="375" y="176" width="120" height="26" rx="6" fill="currentColor" opacity="0.08" stroke-width="1.2" stroke-dasharray="5 3"/>
  <text x="435" y="193" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor" stroke="none">pending</text>
  <!-- Engineer -->
  <rect x="545" y="120" width="150" height="96" rx="9" fill="currentColor" opacity="0.05" stroke-width="1.5"/>
  <text x="620" y="145" text-anchor="middle" font-size="11" font-weight="700" fill="currentColor" stroke="none">Engineer (EOR)</text>
  <text x="620" y="162" text-anchor="middle" font-size="9.5" fill="currentColor" stroke="none">calculations</text>
  <rect x="560" y="176" width="120" height="26" rx="6" fill="currentColor" opacity="0.04" stroke-width="1.2" stroke-dasharray="5 3"/>
  <text x="620" y="193" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor" stroke="none">waiting</text>
  <!-- For Record -->
  <rect x="735" y="120" width="145" height="96" rx="9" fill="currentColor" opacity="0.06" stroke-width="1.5"/>
  <text x="807" y="160" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor" stroke="none">Approved</text>
  <text x="807" y="180" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">for record</text>
  <!-- advance arrows -->
  <line x1="140" y1="168" x2="175" y2="168" stroke-width="1.5" marker-end="url(#ap-arr)"/>
  <line x1="325" y1="168" x2="360" y2="168" stroke-width="1.5" marker-end="url(#ap-arr)"/>
  <text x="342" y="159" text-anchor="middle" font-size="9" fill="currentColor" stroke="none">approve</text>
  <line x1="510" y1="168" x2="545" y2="168" stroke-width="1.5" marker-end="url(#ap-arr)"/>
  <text x="527" y="159" text-anchor="middle" font-size="9" fill="currentColor" stroke="none">approve</text>
  <line x1="695" y1="168" x2="735" y2="168" stroke-width="1.5" marker-end="url(#ap-arr)"/>
  <text x="715" y="159" text-anchor="middle" font-size="9" fill="currentColor" stroke="none">approve</text>
  <!-- return branches (dashed) -->
  <line x1="250" y1="216" x2="440" y2="338" stroke-width="1.3" stroke-dasharray="6 4" marker-end="url(#ap-arr)"/>
  <line x1="435" y1="216" x2="450" y2="338" stroke-width="1.3" stroke-dasharray="6 4" marker-end="url(#ap-arr)"/>
  <line x1="620" y1="216" x2="460" y2="338" stroke-width="1.3" stroke-dasharray="6 4" marker-end="url(#ap-arr)"/>
  <text x="335" y="300" text-anchor="middle" font-size="9.5" fill="currentColor" stroke="none">reject / revise</text>
  <!-- return box -->
  <rect x="300" y="340" width="300" height="54" rx="8" fill="currentColor" opacity="0.06" stroke-width="1.5" stroke-dasharray="5 4"/>
  <text x="450" y="362" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">Return to originator</text>
  <text x="450" y="381" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">new revision R02, chain restarts</text>
  <!-- footer -->
  <rect x="20" y="410" width="860" height="46" rx="8" fill="currentColor" opacity="0.05" stroke-width="1.4"/>
  <text x="450" y="430" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor" stroke="none">Deterministic next approver = first party still pending</text>
  <text x="450" y="447" text-anchor="middle" font-size="9.5" fill="currentColor" stroke="none">Idempotent: replaying a decision already recorded returns the workflow unchanged</text>
</svg>
<figcaption>Approval advances only through the current approver; a reject or revise at any party returns the package as a new revision, and replaying a recorded decision is a no-op the workflow guarantees.</figcaption>
</figure>

## Key Rules and Specification

The workflow is an ordered pipeline whose only legal transitions move it forward through one approver at a time. These rules are enforced in the model:

- **Routing order is canonical and fixed.** The steps follow the `general_contractor` → `architect` → `engineer` order, validated against a single source of truth. A chain whose steps are out of order is rejected, so routing can never skip the general contractor's completeness check.
- **Each party appears at most once.** A role may occupy exactly one step. Duplicating an approver would make "whose turn is it?" ambiguous and let the same party act twice.
- **Per-party status is a `Literal`.** Each step's `status` is one of `pending`, `approved`, `approved_as_noted`, `rejected`, or `revise_and_resubmit` — never a free string — so the state machine cannot land in an unrecognized state that routing would mishandle.
- **The next approver is derived, not stored.** The current approver is the first step still `pending`, computed from the ordered steps. There is no mutable cursor column to fall out of sync with the statuses.
- **Decisions are sequential.** A step can only be decided when every earlier step has advanced (`approved` or `approved_as_noted`). An out-of-turn decision — the engineer approving while the architect is still pending — is rejected at construction time.
- **A halt returns the package.** A `rejected` or `revise_and_resubmit` at any party moves the workflow to `returned`; the submittal goes back to the originator as a new revision rather than continuing down the chain.
- **Applying a recorded decision is idempotent.** Re-submitting an approval a party has already given returns the identical workflow, so a redelivered queue message never double-advances the routing.

| Field | Type / pattern | Rule | Why it matters |
|-------|----------------|------|----------------|
| `role` | `ApproverRole` Literal | Unique, in routing order | Fixes who reviews and in what sequence |
| `status` | `StepStatus` Literal | Sequential transitions only | Blocks out-of-turn and unknown states |
| `decided_at` | timezone-aware `datetime` | Present iff decided | Time-stamps the audit trail |
| `submittal_number` | `XX XX XX-NNN` | Matches the package | Binds the workflow to one submittal |
| `revision_id` | `^R\d{2}$` | The revision under review | Ties routing to a specific revision |

## Production Code Example

A single step is an immutable record of one party's decision. It validates that a decided step carries a timestamp and a pending step does not, so a half-recorded decision cannot exist. The routing order is a module-level constant — the one place the GC-architect-engineer sequence is defined.

```python
from __future__ import annotations

import logging
from datetime import datetime, timezone
from decimal import Decimal
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

logging.basicConfig(level=logging.INFO, format="%(levelname)s | %(message)s")
logger = logging.getLogger("submittal.approval_chain")

ApproverRole = Literal["general_contractor", "architect", "engineer"]
# Canonical routing order: GC coordinates, architect confirms intent, engineer signs off.
ROUTING_ORDER: tuple[ApproverRole, ...] = ("general_contractor", "architect", "engineer")

StepStatus = Literal["pending", "approved", "approved_as_noted", "rejected", "revise_and_resubmit"]
Decision = Literal["approved", "approved_as_noted", "rejected", "revise_and_resubmit"]
ADVANCING = ("approved", "approved_as_noted")
HALTING = ("rejected", "revise_and_resubmit")


class ApprovalStep(BaseModel):
    """One party's slot in the approval chain — immutable once decided."""

    model_config = ConfigDict(frozen=True)

    role: ApproverRole
    party_name: str = Field(min_length=2, max_length=120)
    status: StepStatus = "pending"
    decided_at: Optional[datetime] = None
    comment: Optional[str] = Field(default=None, max_length=400)

    @field_validator("decided_at")
    @classmethod
    def _require_tz(cls, v: Optional[datetime]) -> Optional[datetime]:
        if v is not None and v.tzinfo is None:
            raise ValueError("decided_at must be timezone-aware (ISO 8601)")
        return v.astimezone(timezone.utc) if v is not None else None

    @model_validator(mode="after")
    def _decided_has_timestamp(self) -> "ApprovalStep":
        decided = self.status != "pending"
        if decided and self.decided_at is None:
            raise ValueError(f"{self.role} is {self.status} but has no decided_at")
        if not decided and self.decided_at is not None:
            raise ValueError(f"{self.role} is pending but carries a decided_at")
        return self
```

The workflow owns the ordering invariants and the routing logic. Its validator enforces the canonical order, single occupancy, and sequential decisions; `next_approver` and `state` are pure derivations of the step tuple; and `apply_decision` is idempotent and turn-checked, returning a *new* validated workflow so the structure is safe to retry.

```python
WorkflowState = Literal["in_review", "approved", "returned"]


class ApprovalWorkflow(BaseModel):
    """An ordered, immutable multi-party approval chain for one submittal revision."""

    model_config = ConfigDict(frozen=True)

    submittal_number: str = Field(pattern=r"^\d{2} \d{2} \d{2}-\d{3}$")
    revision_id: str = Field(pattern=r"^R\d{2}$")
    wbs_node: str = Field(pattern=r"^PROJ-\d{3}-(ARCH|STR|MEP|CIV|ELEC|PLMB)-\d{2}$")
    steps: tuple[ApprovalStep, ...] = Field(min_length=1)

    @model_validator(mode="after")
    def _ordered_and_sequential(self) -> "ApprovalWorkflow":
        roles = tuple(s.role for s in self.steps)
        if roles != tuple(r for r in ROUTING_ORDER if r in roles):
            raise ValueError(f"steps must follow routing order {ROUTING_ORDER}, got {roles}")
        if len(set(roles)) != len(roles):
            raise ValueError("each party may appear at most once in the chain")
        require_pending = False
        for s in self.steps:
            if require_pending and s.status != "pending":
                raise ValueError(f"{s.role} decided before an earlier step finished")
            if s.status in HALTING or s.status == "pending":
                require_pending = True  # nothing after a halt or a pending step may be decided
        return self

    @property
    def state(self) -> WorkflowState:
        if any(s.status in HALTING for s in self.steps):
            return "returned"
        if all(s.status in ADVANCING for s in self.steps):
            return "approved"
        return "in_review"

    @property
    def next_approver(self) -> Optional[ApprovalStep]:
        if self.state != "in_review":
            return None
        return next((s for s in self.steps if s.status == "pending"), None)

    def apply_decision(
        self, role: ApproverRole, decision: Decision, decided_at: datetime,
        comment: Optional[str] = None,
    ) -> "ApprovalWorkflow":
        target = next((s for s in self.steps if s.role == role), None)
        if target is None:
            raise ValueError(f"{role} is not part of this chain")
        if target.status == decision:
            logger.info("idempotent replay: %s already %s", role, decision)
            return self  # retry-safe no-op
        current = self.next_approver
        if current is None or current.role != role:
            raise ValueError(f"out-of-turn decision: {role} is not the current approver")
        updated = tuple(
            s.model_copy(update={"status": decision, "decided_at": decided_at, "comment": comment})
            if s.role == role else s
            for s in self.steps
        )
        return ApprovalWorkflow(
            submittal_number=self.submittal_number, revision_id=self.revision_id,
            wbs_node=self.wbs_node, steps=updated,
        )
```

An inbound approval message must be matched to the workflow it belongs to, and that match — the one non-deterministic step — uses the site-canonical confidence bands. An exact `submittal_number` hit auto-applies; a fuzzy match waits for a coordinator; anything weaker is quarantined rather than applied to the wrong package.

```python
AUTO_ROUTE = Decimal("0.92")     # site-canonical: >= 0.92 applies automatically
HUMAN_REVIEW = Decimal("0.75")   # 0.75-0.92 waits for a coordinator; < 0.75 quarantines

RouteState = Literal["auto_route", "human_review", "quarantine"]


def route_inbound_approval(
    workflow: ApprovalWorkflow, inbound_number: str, match_confidence: Decimal
) -> RouteState:
    """Decide whether an inbound approval message binds to this workflow."""
    confidence = Decimal("0.99") if inbound_number == workflow.submittal_number else match_confidence
    if confidence >= AUTO_ROUTE:
        return "auto_route"
    if confidence >= HUMAN_REVIEW:
        return "human_review"
    return "quarantine"


if __name__ == "__main__":
    wf = ApprovalWorkflow(
        submittal_number="05 12 00-007", revision_id="R01", wbs_node="PROJ-014-STR-02",
        steps=(
            ApprovalStep(role="general_contractor", party_name="Turner Construction"),
            ApprovalStep(role="architect", party_name="HOK"),
            ApprovalStep(role="engineer", party_name="Thornton Tomasetti"),
        ),
    )
    now = datetime(2026, 6, 1, 10, 0, tzinfo=timezone.utc)
    print("next:", wf.next_approver.role)
    wf = wf.apply_decision("general_contractor", "approved", now)
    replay = wf.apply_decision("general_contractor", "approved", now)  # retry
    print("replay is a no-op:", replay is wf, "| next:", wf.next_approver.role)
    wf = wf.apply_decision("architect", "approved_as_noted", now)
    wf = wf.apply_decision("engineer", "approved", now)
    print("final state:", wf.state)
```

## Common Mistakes and Gotchas

**A mutable "current approver" column.** Storing the active party in its own field means every advance is two writes — mark this step decided, point the cursor at the next — and a crash between them leaves the cursor lying about the state. Derive the next approver from the ordered statuses instead: the current party is simply the first step still pending, so there is no second write to fail and the cursor can never contradict the record.

**Non-idempotent decision handlers.** Approval events arrive over a queue that redelivers on transient faults, so `apply_decision` must be safe to call twice. If the handler blindly advances, a redelivered "architect approved" message pushes the package to the engineer twice — or worse, past a reviewer entirely. Making a replay of an already-recorded decision return the unchanged workflow turns retries into no-ops, which is what lets the routing run behind an at-least-once broker.

**Trusting the message to say who may approve.** An inbound event can claim any role, but authorization is not the message's to assert — the party permitted to act at each step is governed by [security boundary configuration](https://www.construction-automation.org/construction-data-architecture-taxonomy/security-boundary-configuration/), and the turn is enforced by `next_approver`. Applying a decision because the payload named a role, without checking that the role is the current approver and is authorized, is how an out-of-turn or forged approval enters the ledger. Reject the out-of-turn action and let a stalled or disputed approval escalate through [fallback alert routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/).

## Where This Fits in the Pipeline

This workflow is the routing layer on top of the [submittal metadata frameworks](https://www.construction-automation.org/construction-data-architecture-taxonomy/submittal-metadata-frameworks/): once a submittal revision is a typed, routable record, the approval chain governs its passage from general contractor to architect to engineer. Which party is authorized to act at each step is enforced by [security boundary configuration](https://www.construction-automation.org/construction-data-architecture-taxonomy/security-boundary-configuration/), and an approval whose review SLA lapses — a package sitting unactioned past its clock — is escalated by [fallback alert routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/) rather than being handled inline, so escalation policy lives in one place. The same ordered, idempotent routing discipline models the question-and-response threads in [RFI schema design](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/). The confidence bands that bind an inbound approval message to its workflow are the same `0.92` and `0.75` thresholds applied across every routing decision on the site, so a fuzzy match is treated with identical caution here as at document intake.

## Frequently Asked Questions

<details class="faq-item">
<summary>Why derive the next approver instead of storing a cursor?</summary>

A stored cursor is a second piece of state that has to be updated in lockstep with each step's status, and any failure between the two writes leaves it pointing at the wrong party. Deriving the next approver as the first step still pending makes the cursor a pure function of the ordered statuses, so it can never contradict the record and there is no extra write to lose on a crash.

</details>

<details class="faq-item">
<summary>How is the workflow made idempotent for a retrying queue?</summary>

`apply_decision` checks whether the target step already holds the incoming decision and, if so, returns the identical workflow unchanged. A redelivered approval message therefore advances the chain exactly once no matter how many times it is processed, which is what makes the routing safe behind an at-least-once broker that redelivers on transient faults.

</details>

<details class="faq-item">
<summary>What stops the engineer from approving before the architect?</summary>

The workflow validator enforces sequential decisions: a step can only be decided when every earlier step has advanced, and `apply_decision` additionally rejects any action from a party that is not the current approver. An out-of-turn decision raises rather than silently reordering the chain, so the engineer's sign-off can never precede the architect's review.

</details>

<details class="faq-item">
<summary>What happens when a party rejects or asks for a revision?</summary>

A `rejected` or `revise_and_resubmit` decision moves the workflow to the `returned` state, which stops the chain and sends the package back to the originator as a new revision rather than continuing to the next approver. The routing does not skip ahead on a halt, so a design concern raised by the architect is resolved before the engineer ever sees the package.

</details>

<details class="faq-item">
<summary>Why keep each step immutable?</summary>

Freezing each step means a recorded decision cannot be quietly edited, which preserves the audit trail of who acted and when. A change to the routing produces a new validated workflow through `apply_decision`, so every transition is re-checked against the ordering invariants and a serialized snapshot always reflects a legal routing state.

</details>

## Related

- [Submittal Metadata Frameworks](https://www.construction-automation.org/construction-data-architecture-taxonomy/submittal-metadata-frameworks/)
- [Security Boundary Configuration](https://www.construction-automation.org/construction-data-architecture-taxonomy/security-boundary-configuration/)
- [Fallback Alert Routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/)
- [RFI Schema Design](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/)

← Back to [Submittal Metadata Frameworks](https://www.construction-automation.org/construction-data-architecture-taxonomy/submittal-metadata-frameworks/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Track multi-party submittal approval chains in Python",
  "description": "Model the general contractor to architect to engineer approval routing as an ordered, typed Pydantic v2 workflow with per-party status Literals, deterministic next-approver resolution, and idempotent decision handling.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Define the immutable approval step",
      "text": "Model each party's slot as a frozen step with a role Literal, a status Literal, and a timestamp that is present only when the step is decided.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/submittal-metadata-frameworks/tracking-multi-party-submittal-approval-chains/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Enforce the canonical routing order",
      "text": "Validate that the steps follow the general contractor, architect, engineer order with each party appearing once and decisions applied sequentially.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/submittal-metadata-frameworks/tracking-multi-party-submittal-approval-chains/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Derive the next approver and state",
      "text": "Compute the current approver as the first pending step and the workflow state as in review, returned, or approved directly from the step statuses.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/submittal-metadata-frameworks/tracking-multi-party-submittal-approval-chains/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Apply decisions idempotently and by confidence",
      "text": "Reject out-of-turn actions, make replaying a recorded decision a no-op, and bind an inbound approval message to its workflow with the site confidence bands.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/submittal-metadata-frameworks/tracking-multi-party-submittal-approval-chains/#production-code-example"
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
      "name": "Why derive the next approver instead of storing a cursor?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "A stored cursor is a second piece of state that has to be updated in lockstep with each step's status, and any failure between the two writes leaves it pointing at the wrong party. Deriving the next approver as the first pending step makes the cursor a pure function of the ordered statuses, so it can never contradict the record."
      }
    },
    {
      "@type": "Question",
      "name": "How is the workflow made idempotent for a retrying queue?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "apply_decision checks whether the target step already holds the incoming decision and returns the identical workflow unchanged if so. A redelivered approval message advances the chain exactly once no matter how many times it is processed, which makes the routing safe behind an at-least-once broker."
      }
    },
    {
      "@type": "Question",
      "name": "What stops the engineer from approving before the architect?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The validator enforces sequential decisions: a step can only be decided when every earlier step has advanced, and apply_decision rejects any action from a party that is not the current approver. An out-of-turn decision raises rather than silently reordering the chain."
      }
    },
    {
      "@type": "Question",
      "name": "What happens when a party rejects or asks for a revision?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "A rejected or revise-and-resubmit decision moves the workflow to the returned state, which stops the chain and sends the package back to the originator as a new revision rather than continuing to the next approver. The routing does not skip ahead on a halt."
      }
    },
    {
      "@type": "Question",
      "name": "Why keep each step immutable?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Freezing each step means a recorded decision cannot be quietly edited, preserving the audit trail of who acted and when. A change to the routing produces a new validated workflow, so every transition is re-checked against the ordering invariants and a serialized snapshot always reflects a legal routing state."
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
      "name": "Construction Data Architecture & Taxonomy",
      "item": "https://www.construction-automation.org/construction-data-architecture-taxonomy/"
    },
    {
      "@type": "ListItem",
      "position": 3,
      "name": "Submittal Metadata Frameworks",
      "item": "https://www.construction-automation.org/construction-data-architecture-taxonomy/submittal-metadata-frameworks/"
    },
    {
      "@type": "ListItem",
      "position": 4,
      "name": "Track Multi-Party Approvals",
      "item": "https://www.construction-automation.org/construction-data-architecture-taxonomy/submittal-metadata-frameworks/tracking-multi-party-submittal-approval-chains/"
    }
  ]
}
</script>
