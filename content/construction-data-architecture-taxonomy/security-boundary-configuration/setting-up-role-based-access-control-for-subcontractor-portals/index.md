---
title: "Setting up role-based access control for subcontractor portals"
description: "Bind subcontractor portal access to contract scope in Python — role enums, WBS and budget-code boundaries, contract validity windows, deny-by-default routing, and audit-grade denial payloads."
slug: setting-up-role-based-access-control-for-subcontractor-portals
type: article
breadcrumb: "Role-Based Access Control for Subcontractor Portals"
datePublished: 2025-09-24
dateModified: 2026-06-27
---

# Setting up role-based access control for subcontractor portals

A subcontractor portal is the one surface where parties outside your organization read and write live project data — RFIs, submittals, change orders, and the budget lines those documents move. This page covers exactly one slice of that surface: how to bind every portal request to the scope of work named in the subcontractor's executed contract, so an access attempt is authorized against a *real boundary* — the work breakdown structure segments, cost codes, and document types that party is actually contracted for — before it ever touches a project endpoint. Generic enterprise role-based access control (RBAC) is not enough here, because a subcontractor's "view change order" right is never global; it is scoped to *their* WBS segments and *their* budget codes for the *duration* of their contract. The rules that make this predictable are part of the broader [construction data architecture and taxonomy](https://www.construction-automation.org/construction-data-architecture-taxonomy/), and the boundary primitives they build on come from [security boundary configuration](https://www.construction-automation.org/construction-data-architecture-taxonomy/security-boundary-configuration/). Get the scoping wrong and a drywall sub reads the mechanical contractor's markups; get the contract window wrong and an expired vendor keeps pulling RFIs for months.

## Key rules and specification

Author each control as an explicit, testable rule rather than a loose permission flag. Deny-by-default is the spine: a request is authorized only when it passes *every* check below, and any single failure denies with a specific, auditable reason. The table is the minimum viable boundary contract for a subcontractor session.

| Control | Rule | Why it matters |
| --- | --- | --- |
| `role` | enum `subcontractor_lead / subcontractor_field / subcontractor_accounting` | Closed role set; no wildcard or inherited roles that silently widen access |
| `action` | enum bound to role via a least-privilege matrix | A role maps to an explicit action set; unknown actions deny |
| `resource_wbs` | regex `^PROJ-\d{3}-\d{2}-\d{2}$`, must be in the contract's segments | Stops lateral movement into another trade's scope of work |
| `resource_budget_code` | MasterFormat `^\d{2} \d{2} \d{2}$`, must be in the contract's codes | Keeps financial visibility inside contracted cost centers |
| contract window | `valid_from <= now <= valid_to`, all timezone-aware UTC | An expired or not-yet-active contract grants nothing |
| denial payload | safe fallback route + structured audit record, never partial data | Compliance trail and no leakage of internal routing or metadata |

Two rules carry the most weight. The `resource_wbs` membership check is the boundary that prevents cross-trade exposure — without it, a valid role becomes a project-wide read. And the contract window must be enforced with timezone-aware timestamps, because a naive local `valid_to` is the classic way an access boundary drifts by hours across distributed field crews. The WBS element pattern itself (`PROJ-NNN-DIV-NN`) follows the conventions defined in [WBS mapping strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/), and the budget codes are the MasterFormat sections standardized under [budget code standardization](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/) — the access layer trusts those formats to already be normalized.

<svg viewBox="0 0 860 660" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="rbac-title rbac-desc" style="width:100%;max-width:860px;display:block;margin:0 auto;font-family:inherit;">
  <title id="rbac-title">Deny-by-default evaluation of a subcontractor portal request</title>
  <desc id="rbac-desc">A validated AccessRequest passes through four ordered gates checked against the server-side ContractScope: the contract validity window (valid_from less-than-or-equal now less-than-or-equal valid_to), WBS segment membership, budget-code membership, and the closed role-to-action matrix. Any single gate that fails branches into one DENY lane returning HTTP 403, routing to the neutral /access-denied fallback, writing a structured audit record, and never returning partial data, with the failing gate's reason recorded — CONTRACT_OUTSIDE_VALIDITY_WINDOW, WBS_SCOPE_MISMATCH, BUDGET_SCOPE_MISMATCH, or INSUFFICIENT_ROLE_PRIVILEGES. A request that clears all four gates is ALLOWED and routed to the scoped resource endpoint, then handed to legitimacy scoring whose canonical bands auto-route at or above 0.92, hold 0.75 to 0.92 for step-up review, and quarantine below 0.75.</desc>
  <defs>
    <marker id="rbac-arr" markerWidth="9" markerHeight="9" refX="6.5" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="currentColor"/>
    </marker>
  </defs>
  <!-- ContractScope source -->
  <rect x="18" y="210" width="158" height="138" rx="8" fill="currentColor" opacity="0.07" stroke="currentColor" stroke-width="1.5"/>
  <text x="97" y="234" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">ContractScope</text>
  <text x="97" y="252" text-anchor="middle" font-size="10" fill="currentColor">resolved server-side</text>
  <text x="97" y="278" text-anchor="middle" font-size="10" fill="currentColor">valid_from / valid_to</text>
  <text x="97" y="296" text-anchor="middle" font-size="10" fill="currentColor">wbs_segments</text>
  <text x="97" y="314" text-anchor="middle" font-size="10" fill="currentColor">budget_codes</text>
  <text x="97" y="334" text-anchor="middle" font-size="10" fill="currentColor">role matrix</text>
  <path d="M176,250 H200 V140 H235" fill="none" stroke="currentColor" stroke-width="1.3" stroke-dasharray="4 4" marker-end="url(#rbac-arr)"/>
  <path d="M176,278 H218 V260 H235" fill="none" stroke="currentColor" stroke-width="1.3" stroke-dasharray="4 4" marker-end="url(#rbac-arr)"/>
  <path d="M176,320 H200 V380 H235" fill="none" stroke="currentColor" stroke-width="1.3" stroke-dasharray="4 4" marker-end="url(#rbac-arr)"/>
  <!-- AccessRequest -->
  <rect x="230" y="20" width="200" height="52" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
  <text x="330" y="42" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor">AccessRequest</text>
  <text x="330" y="60" text-anchor="middle" font-size="10" fill="currentColor">validated model · extra forbidden</text>
  <line x1="330" y1="72" x2="330" y2="94" stroke="currentColor" stroke-width="1.5" marker-end="url(#rbac-arr)"/>
  <!-- Gate 1: contract window -->
  <polygon points="330,96 425,140 330,184 235,140" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="330" y="137" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Contract window</text>
  <text x="330" y="154" text-anchor="middle" font-size="10" fill="currentColor">valid_from ≤ now ≤ valid_to</text>
  <line x1="330" y1="184" x2="330" y2="216" stroke="currentColor" stroke-width="1.5" marker-end="url(#rbac-arr)"/>
  <text x="343" y="203" text-anchor="start" font-size="10" fill="currentColor">pass</text>
  <!-- Gate 2: WBS membership -->
  <polygon points="330,216 425,260 330,304 235,260" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="330" y="257" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">WBS membership</text>
  <text x="330" y="274" text-anchor="middle" font-size="10" fill="currentColor">resource_wbs ∈ segments</text>
  <line x1="330" y1="304" x2="330" y2="336" stroke="currentColor" stroke-width="1.5" marker-end="url(#rbac-arr)"/>
  <text x="343" y="323" text-anchor="start" font-size="10" fill="currentColor">pass</text>
  <!-- Gate 3: budget membership -->
  <polygon points="330,336 425,380 330,424 235,380" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="330" y="377" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Budget membership</text>
  <text x="330" y="394" text-anchor="middle" font-size="10" fill="currentColor">budget_code ∈ codes</text>
  <line x1="330" y1="424" x2="330" y2="456" stroke="currentColor" stroke-width="1.5" marker-end="url(#rbac-arr)"/>
  <text x="343" y="443" text-anchor="start" font-size="10" fill="currentColor">pass</text>
  <!-- Gate 4: role/action matrix -->
  <polygon points="330,456 425,500 330,544 235,500" fill="currentColor" opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
  <text x="330" y="497" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">Role / action</text>
  <text x="330" y="514" text-anchor="middle" font-size="10" fill="currentColor">action ∈ ROLE_ACTIONS</text>
  <line x1="330" y1="544" x2="330" y2="576" stroke="currentColor" stroke-width="1.5" marker-end="url(#rbac-arr)"/>
  <text x="343" y="563" text-anchor="start" font-size="10" fill="currentColor">pass</text>
  <!-- ALLOW -->
  <rect x="210" y="578" width="240" height="50" rx="8" fill="currentColor" opacity="0.14" stroke="currentColor" stroke-width="1.5"/>
  <text x="330" y="600" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">ALLOW · 200</text>
  <text x="330" y="617" text-anchor="middle" font-size="10" fill="currentColor">scoped endpoint → legitimacy score</text>
  <text x="330" y="646" text-anchor="middle" font-size="9.5" fill="currentColor">≥ 0.92 auto-route · 0.75–0.92 review · &lt; 0.75 quarantine</text>
  <!-- DENY lane -->
  <rect x="620" y="96" width="222" height="448" rx="8" fill="currentColor" opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
  <text x="731" y="300" text-anchor="middle" font-size="13" font-weight="700" fill="currentColor">DENY · 403</text>
  <text x="731" y="326" text-anchor="middle" font-size="10" fill="currentColor">route → /access-denied</text>
  <text x="731" y="344" text-anchor="middle" font-size="10" fill="currentColor">neutral fallback, no routing leak</text>
  <text x="731" y="372" text-anchor="middle" font-size="10" fill="currentColor">structured audit record:</text>
  <text x="731" y="390" text-anchor="middle" font-size="9.5" fill="currentColor">user · action · WBS · reason · at</text>
  <text x="731" y="418" text-anchor="middle" font-size="10" fill="currentColor">never partial data</text>
  <!-- fail branches into deny lane -->
  <line x1="425" y1="140" x2="620" y2="150" stroke="currentColor" stroke-width="1.5" marker-end="url(#rbac-arr)"/>
  <text x="520" y="133" text-anchor="middle" font-size="9" fill="currentColor">CONTRACT_OUTSIDE_VALIDITY_WINDOW</text>
  <line x1="425" y1="260" x2="620" y2="220" stroke="currentColor" stroke-width="1.5" marker-end="url(#rbac-arr)"/>
  <text x="520" y="247" text-anchor="middle" font-size="9" fill="currentColor">WBS_SCOPE_MISMATCH</text>
  <line x1="425" y1="380" x2="620" y2="430" stroke="currentColor" stroke-width="1.5" marker-end="url(#rbac-arr)"/>
  <text x="520" y="400" text-anchor="middle" font-size="9" fill="currentColor">BUDGET_SCOPE_MISMATCH</text>
  <line x1="425" y1="500" x2="620" y2="500" stroke="currentColor" stroke-width="1.5" marker-end="url(#rbac-arr)"/>
  <text x="520" y="491" text-anchor="middle" font-size="9" fill="currentColor">INSUFFICIENT_ROLE_PRIVILEGES</text>
</svg>

## Production access evaluator

The module below mirrors the boundary contract in Pydantic v2 models and evaluates a portal request deterministically. Roles and actions are `Literal` types so an unknown value fails at the model boundary, not deep in business logic; the WBS and budget patterns are regex-validated `Field`s; and the contract window is forced timezone-aware in a `field_validator`. The evaluator runs the gates in fixed order and, on any failure, returns a structured `AccessDecision` carrying a safe fallback route and an audit record — never partial project data. A request that clears the deterministic policy is then gated by a legitimacy-confidence score so that anomalous-but-permitted attempts (impossible travel, a burst of post-hours pulls) follow the pipeline's canonical bands: at or above `0.92` the session auto-routes, `0.75–0.92` is held for step-up review, and below `0.75` it is quarantined and alerted regardless of the role's nominal rights.

```python
from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

logger = logging.getLogger("construction.rbac")

Role = Literal["subcontractor_lead", "subcontractor_field", "subcontractor_accounting"]
Action = Literal[
    "view_rfi", "submit_rfi", "view_submittal",
    "submit_submittal", "view_change_order", "view_budget",
]

# Least-privilege matrix: each role maps to an explicit, CLOSED action set.
ROLE_ACTIONS: dict[str, frozenset[Action]] = {
    "subcontractor_lead": frozenset(
        {"view_rfi", "submit_rfi", "view_submittal", "submit_submittal", "view_change_order"}
    ),
    "subcontractor_field": frozenset({"view_rfi", "submit_rfi", "view_submittal"}),
    "subcontractor_accounting": frozenset({"view_change_order", "view_budget"}),
}

WBS_PATTERN = r"^PROJ-\d{3}-\d{2}-\d{2}$"        # PROJ-NNN-DIV-NN, e.g. PROJ-118-03-30
BUDGET_PATTERN = r"^\d{2} \d{2} \d{2}$"          # MasterFormat XX XX XX, e.g. 03 30 00


class ContractScope(BaseModel):
    """The signed-contract boundary a subcontractor's portal session is bound to."""

    model_config = {"extra": "forbid"}

    subcontractor_id: str = Field(pattern=r"^SUB-\d{4,6}$")
    valid_from: datetime
    valid_to: datetime
    wbs_segments: frozenset[str]
    budget_codes: frozenset[str]

    @field_validator("valid_from", "valid_to", mode="before")
    @classmethod
    def require_tz_aware(cls, v: Any) -> datetime:
        """Contract windows MUST be timezone-aware or the boundary drifts across crews."""
        if isinstance(v, str):
            v = datetime.fromisoformat(v.replace("Z", "+00:00"))
        if isinstance(v, datetime) and v.tzinfo is None:
            raise ValueError("contract window timestamps must be timezone-aware (UTC)")
        return v


class AccessRequest(BaseModel):
    """A single portal action, validated at the boundary before any gate runs."""

    model_config = {"extra": "forbid"}  # reject client-injected fields outright

    user_id: str
    role: Role
    project_id: str = Field(pattern=r"^PROJ-\d{3}$")
    action: Action
    resource_wbs: str = Field(pattern=WBS_PATTERN)
    resource_budget_code: str = Field(pattern=BUDGET_PATTERN)
    at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


class AccessDecision(BaseModel):
    status: Literal["ALLOW", "DENY"]
    reason: str
    http_status: int
    route: str
    audit: dict[str, str]


def _deny(req: AccessRequest, reason: str, http_status: int) -> AccessDecision:
    decision = AccessDecision(
        status="DENY",
        reason=reason,
        http_status=http_status,
        route="/api/v1/portals/access-denied",   # safe fallback, leaks no project routing
        audit={
            "user_id": req.user_id,
            "project_id": req.project_id,
            "action": req.action,
            "resource_wbs": req.resource_wbs,
            "violation": reason,
            "at": req.at.isoformat(),
        },
    )
    logger.warning("RBAC deny: %s", decision.model_dump_json())
    return decision


def evaluate_access(req: AccessRequest, scope: ContractScope) -> AccessDecision:
    """Deny-by-default: a request is allowed only if it clears EVERY gate, in order."""
    # 1. Contract validity window (tz-aware comparison only).
    if not (scope.valid_from <= req.at <= scope.valid_to):
        return _deny(req, "CONTRACT_OUTSIDE_VALIDITY_WINDOW", 403)

    # 2. WBS boundary: the request must target a contracted segment.
    if req.resource_wbs not in scope.wbs_segments:
        return _deny(req, "WBS_SCOPE_MISMATCH", 403)

    # 3. Budget boundary: financial visibility stays inside contracted codes.
    if req.resource_budget_code not in scope.budget_codes:
        return _deny(req, "BUDGET_SCOPE_MISMATCH", 403)

    # 4. Least-privilege action check against the closed role matrix.
    if req.action not in ROLE_ACTIONS[req.role]:
        return _deny(req, "INSUFFICIENT_ROLE_PRIVILEGES", 403)

    decision = AccessDecision(
        status="ALLOW",
        reason="POLICY_SATISFIED",
        http_status=200,
        route=f"/api/v1/projects/{req.project_id}/{req.action}/{req.resource_wbs}",
        audit={"user_id": req.user_id, "subcontractor_id": scope.subcontractor_id,
               "action": req.action, "at": req.at.isoformat()},
    )
    logger.info("RBAC allow: %s", decision.model_dump_json())
    return decision
```

Because both inputs are validated models, the evaluator can trust that `req.role` is a known role and `resource_wbs` already matches the project pattern; its only job is to compare the request against the contract boundary. Emitting the decision with `model_dump_json()` gives you a machine-readable line for a SIEM or compliance dashboard, and it satisfies the audit-trail intent of NIST SP 800-53 AC-3 (least privilege) without bolting logging on as an afterthought.

## Common mistakes and gotchas

- **Wildcard or inherited roles.** The moment a role maps to `"*"` or inherits from a broader template, "view change order" stops meaning "view *my* change orders." Keep `ROLE_ACTIONS` a closed `frozenset` per role and let the `Literal` type reject anything else at the model boundary — a closed matrix is the cheapest defense against privilege creep as new actions are added.
- **Naive contract-window timestamps.** A `valid_to` stored without a timezone compares against a UTC `now()` and silently grants (or revokes) access by hours, which on a multi-site job means an expired sub still pulls RFIs after midnight UTC. Force every window timestamp timezone-aware in a `field_validator(mode="before")`, the same way [RFI schema design](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/) normalizes its ISO 8601 fields, so the boundary is unambiguous everywhere.
- **Trusting client-supplied scope.** If the portal accepts an `access_tier`, `role`, or extra field from the request body, a crafted payload escalates itself. Set `model_config = {"extra": "forbid"}` so unexpected keys are rejected, and resolve the `ContractScope` server-side from the authenticated identity — never from the request.
- **Leaky denials.** Returning a 404 from the real resource route, or echoing back the project metadata the request named, hands an attacker a map of what exists. Every denial must route to one neutral fallback and carry its detail only into the audit log, not the HTTP response body.

## Integration pointer

This evaluator is the gate that sits in front of every subcontractor-facing endpoint, downstream of the boundary primitives defined in [security boundary configuration](https://www.construction-automation.org/construction-data-architecture-taxonomy/security-boundary-configuration/) and upstream of the project tracking database. The `ContractScope` it enforces is populated from the same WBS and cost-code taxonomy that the rest of the pipeline relies on, so the `resource_wbs` it checks is exactly the key produced by [how to map CSI MasterFormat to custom WBS codes in Python](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/how-to-map-csi-masterformat-to-custom-wbs-codes-in-python/), and the budget codes are the ones reconciled in [standardizing budget cost codes across Procore and Sage 300](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/standardizing-budget-cost-codes-across-procore-and-sage-300/). When a request is denied or an anomalous session is quarantined, the audit payload feeds [fallback alert routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/) so the right project controller is notified rather than the event vanishing into a log file.

## Frequently asked questions

<details class="faq-item">
<summary>Should the role-to-action matrix live in code or in the database?</summary>

Keep the *shape* in code as a closed `Literal`-typed matrix so unknown roles and actions fail at the type boundary, and keep the *per-contract scope* (WBS segments, budget codes, validity window) in the database, resolved server-side from the authenticated identity. Mixing the two — storing free-text role names in the database and trusting them — is how wildcard permissions creep in. The code defines what roles can exist; the contract record defines what this particular subcontractor's session is bound to.
</details>

<details class="faq-item">
<summary>How do I enforce the contract validity window correctly across time zones?</summary>

Store `valid_from` and `valid_to` as timezone-aware UTC, compare against a UTC `datetime.now(timezone.utc)`, and reject any naive timestamp at the model boundary. A naive `valid_to` is the most common cause of an expired subcontractor retaining access (or an active one being locked out) because the comparison silently assumes the server's local zone. Normalize on the way in, never at comparison time.
</details>

<details class="faq-item">
<summary>What should a denied request actually return to the portal?</summary>

One neutral fallback route and a generic status — never the real resource path, the project metadata the request named, or a 404 that confirms a resource exists. Put the violation reason, user, and targeted WBS into the structured audit record instead. The user sees "access denied"; your compliance dashboard and [fallback alert routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/) see the full forensic detail.
</details>

<details class="faq-item">
<summary>Where do the confidence bands fit if the policy is already deterministic?</summary>

The deterministic policy decides whether a request is *permitted*; the confidence score decides whether a permitted request is *trustworthy enough to auto-route*. A legitimacy score at or above 0.92 auto-routes, 0.75 to 0.92 holds the session for step-up review (re-authentication or document-control approval), and below 0.75 quarantines and alerts. This catches a valid credential being used anomalously — impossible travel, post-expiry retries — without weakening the hard policy gates.
</details>

## Related

- [Security Boundary Configuration](https://www.construction-automation.org/construction-data-architecture-taxonomy/security-boundary-configuration/) — the boundary primitives this access layer builds on
- [How to map CSI MasterFormat to custom WBS codes in Python](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/how-to-map-csi-masterformat-to-custom-wbs-codes-in-python/) — produces the WBS keys this evaluator scopes against
- [Standardizing budget cost codes across Procore and Sage 300](https://www.construction-automation.org/construction-data-architecture-taxonomy/budget-code-standardization/standardizing-budget-cost-codes-across-procore-and-sage-300/) — normalizes the budget codes the boundary checks
- [Designing fallback routing for disconnected field devices](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/designing-fallback-routing-for-disconnected-field-devices/) — where denial and quarantine alerts are routed
- [Best practices for structuring RFI JSON payloads for APIs](https://www.construction-automation.org/construction-data-architecture-taxonomy/rfi-schema-design/best-practices-for-structuring-rfi-json-payloads-for-apis/) — the payload contract these scoped endpoints serve

← Back to [Security Boundary Configuration](https://www.construction-automation.org/construction-data-architecture-taxonomy/security-boundary-configuration/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Setting up role-based access control for subcontractor portals",
  "description": "Bind subcontractor portal access to executed-contract scope in Python: define closed role and action enums, enforce WBS and budget-code boundaries with the contract validity window, and route denials to a safe fallback with an audit record.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Model the contract scope and request as closed types",
      "text": "Define role and action as Literal enums, validate the WBS and budget-code patterns with regex Fields, and forbid extra fields so client-injected scope is rejected at the model boundary.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/security-boundary-configuration/setting-up-role-based-access-control-for-subcontractor-portals/#production-access-evaluator"
    },
    {
      "@type": "HowToStep",
      "name": "Enforce the contract validity window",
      "text": "Force valid_from and valid_to to timezone-aware UTC in a field_validator and deny any request that falls outside the window before any other gate runs.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/security-boundary-configuration/setting-up-role-based-access-control-for-subcontractor-portals/#key-rules-and-specification"
    },
    {
      "@type": "HowToStep",
      "name": "Check WBS, budget, and role boundaries in order",
      "text": "Deny by default: require the resource WBS and budget code to be members of the contract scope and the action to be in the closed role matrix; any single failure denies with a specific reason.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/security-boundary-configuration/setting-up-role-based-access-control-for-subcontractor-portals/#production-access-evaluator"
    },
    {
      "@type": "HowToStep",
      "name": "Route denials safely and audit every decision",
      "text": "Return one neutral fallback route, never partial data or real resource paths, and emit a structured audit record so denials and quarantined anomalies feed compliance dashboards and alert routing.",
      "url": "https://www.construction-automation.org/construction-data-architecture-taxonomy/security-boundary-configuration/setting-up-role-based-access-control-for-subcontractor-portals/#production-access-evaluator"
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
      "name": "Should the role-to-action matrix live in code or in the database?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Keep the shape in code as a closed Literal-typed matrix so unknown roles and actions fail at the type boundary, and keep the per-contract scope (WBS segments, budget codes, validity window) in the database, resolved server-side from the authenticated identity. The code defines what roles can exist; the contract record defines what this subcontractor's session is bound to."
      }
    },
    {
      "@type": "Question",
      "name": "How do I enforce the contract validity window correctly across time zones?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Store valid_from and valid_to as timezone-aware UTC, compare against a UTC now(), and reject any naive timestamp at the model boundary. A naive valid_to is the most common cause of an expired subcontractor keeping access or an active one being locked out, because the comparison silently assumes the server's local zone."
      }
    },
    {
      "@type": "Question",
      "name": "What should a denied request actually return to the portal?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "One neutral fallback route and a generic status, never the real resource path, the project metadata the request named, or a 404 that confirms a resource exists. Put the violation reason, user, and targeted WBS into the structured audit record instead, which feeds the compliance dashboard and alert routing."
      }
    },
    {
      "@type": "Question",
      "name": "Where do the confidence bands fit if the policy is already deterministic?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The deterministic policy decides whether a request is permitted; the confidence score decides whether a permitted request is trustworthy enough to auto-route. A legitimacy score at or above 0.92 auto-routes, 0.75 to 0.92 holds for step-up review, and below 0.75 quarantines and alerts. This catches anomalous use of a valid credential without weakening the hard policy gates."
      }
    }
  ]
}
</script>
