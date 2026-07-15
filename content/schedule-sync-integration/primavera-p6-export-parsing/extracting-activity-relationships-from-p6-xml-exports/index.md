---
title: "Extracting Activity Relationships from P6 XML Exports"
description: "Extract predecessor and successor links with FS/SS/FF/SF type and lag from a Primavera P6 XML export using xml.etree.ElementTree, then build a typed adjacency map for critical-path work."
slug: extracting-activity-relationships-from-p6-xml-exports
type: article
breadcrumb: "Extract P6 XML Relationships"
datePublished: 2026-07-15
dateModified: 2026-07-15
---

# Extracting Activity Relationships from P6 XML Exports

A list of activities is not a schedule — the logic that connects them is. To rebuild a dependency graph and reason about the critical path, you need every relationship: which activity drives which, whether the link is finish-to-start or one of the three other types, and how much lag or lead sits on it. This page solves one precise problem: **how to extract predecessor and successor relationships, with their `FS`/`SS`/`FF`/`SF` type and their lag, from a Primavera P6 XML export into typed records, then assemble them into an adjacency map a critical-path routine can traverse.** The relationships live as `<Relationship>` elements under a namespaced root, they reference activities by internal object id rather than the display code, and their lag is stored in hours — three details that quietly break a naive read. This is a companion stage to [Primavera P6 export parsing](https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/) within [schedule sync integration](https://www.construction-automation.org/schedule-sync-integration/): the activity nodes come from parsing the `TASK` table, and the edges come from here. It targets Python automation builders who need a correct, typed dependency graph as the input to critical-path analysis.

<figure class="diagram">
<svg class="diagram__svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 820 480" role="img" aria-label="Flow from P6 XML Relationship elements to a dependency adjacency map: a P6 XML export is parsed with ElementTree using namespace-qualified lookups, each Relationship yields a predecessor object id, a successor object id, a link type mapped to FS, SS, FF, or SF, and a lag converted from hours to days. These build a typed ActivityRelationship, which populates an adjacency map of successors keyed by predecessor and predecessors keyed by successor." fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" font-family="system-ui, sans-serif">
  <title>P6 XML relationship extraction to adjacency map</title>
  <desc>A top-down diagram. A P6 XML export is parsed with xml.etree.ElementTree using namespace-qualified lookups. Each Relationship element yields four fields fanned out as chips: a predecessor object id, a successor object id, a link type mapped to one of FS, SS, FF, or SF, and a lag value converted from hours to whole days. The four fields converge into a typed ActivityRelationship record carrying a Literal rel_type and an integer lag_days. That record populates an adjacency map holding successors keyed by predecessor and predecessors keyed by successor, which becomes the dependency graph for critical-path work.</desc>
  <!-- A -->
  <rect x="290" y="22" width="240" height="52" rx="8" stroke-width="1.5"/>
  <text x="410" y="45" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">P6 XML export</text>
  <text x="410" y="63" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">&lt;Relationship&gt; elements</text>
  <line x1="410" y1="74" x2="410" y2="100" stroke-width="1.5"/>
  <polygon points="405,100 415,100 410,108" fill="currentColor" stroke="none"/>
  <!-- B -->
  <rect x="280" y="108" width="260" height="52" rx="8" stroke-width="1.5"/>
  <text x="410" y="131" text-anchor="middle" font-size="12.5" font-weight="600" fill="currentColor" stroke="none">ElementTree parse</text>
  <text x="410" y="149" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">namespace-qualified findall</text>
  <!-- fan to four chips -->
  <line x1="410" y1="160" x2="125" y2="200" stroke-width="1.5"/>
  <polygon points="122,194 131,198 120,203" fill="currentColor" stroke="none"/>
  <line x1="410" y1="160" x2="315" y2="200" stroke-width="1.5"/>
  <polygon points="311,194 320,197 313,204" fill="currentColor" stroke="none"/>
  <line x1="410" y1="160" x2="505" y2="200" stroke-width="1.5"/>
  <polygon points="500,197 509,194 507,204" fill="currentColor" stroke="none"/>
  <line x1="410" y1="160" x2="695" y2="200" stroke-width="1.5"/>
  <polygon points="690,194 699,198 698,203" fill="currentColor" stroke="none"/>
  <!-- chips -->
  <rect x="40" y="200" width="170" height="58" rx="8" stroke-width="1.5"/>
  <text x="125" y="225" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor" stroke="none">Predecessor</text>
  <text x="125" y="242" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">ObjectId</text>
  <rect x="230" y="200" width="170" height="58" rx="8" stroke-width="1.5"/>
  <text x="315" y="225" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor" stroke="none">Successor</text>
  <text x="315" y="242" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">ObjectId</text>
  <rect x="420" y="200" width="170" height="58" rx="8" stroke-width="1.5"/>
  <text x="505" y="225" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor" stroke="none">Type</text>
  <text x="505" y="242" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">FS · SS · FF · SF</text>
  <rect x="610" y="200" width="170" height="58" rx="8" stroke-width="1.5"/>
  <text x="695" y="225" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor" stroke="none">Lag</text>
  <text x="695" y="242" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">hours → days</text>
  <!-- chips converge to C -->
  <line x1="125" y1="258" x2="380" y2="298" stroke-width="1.5"/>
  <line x1="315" y1="258" x2="398" y2="298" stroke-width="1.5"/>
  <line x1="505" y1="258" x2="422" y2="298" stroke-width="1.5"/>
  <line x1="695" y1="258" x2="440" y2="298" stroke-width="1.5"/>
  <polygon points="405,298 415,298 410,306" fill="currentColor" stroke="none"/>
  <!-- C typed record -->
  <rect x="280" y="306" width="260" height="56" rx="8" stroke-width="1.5"/>
  <text x="410" y="330" text-anchor="middle" font-size="12.5" font-weight="600" fill="currentColor" stroke="none">ActivityRelationship</text>
  <text x="410" y="348" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">rel_type Literal · lag_days int</text>
  <line x1="410" y1="362" x2="410" y2="390" stroke-width="1.5"/>
  <polygon points="405,390 415,390 410,398" fill="currentColor" stroke="none"/>
  <!-- D adjacency -->
  <rect x="270" y="398" width="280" height="58" rx="8" stroke-width="1.5"/>
  <text x="410" y="423" text-anchor="middle" font-size="12.5" font-weight="600" fill="currentColor" stroke="none">Adjacency map</text>
  <text x="410" y="441" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">successors[pred] · predecessors[succ]</text>
</svg>
<figcaption>Each namespaced &lt;Relationship&gt; element becomes a typed edge; the edges populate a two-way adjacency map that is the dependency graph a critical-path routine walks.</figcaption>
</figure>

## Key Rules and Specification

Relationships are the edges of the schedule graph, and each one must be typed exactly at the boundary:

- **Namespaces are mandatory.** P6 XML declares a default namespace on its root, so [`xml.etree.ElementTree`](https://docs.python.org/3/library/xml.etree.elementtree.html) returns nothing from an unqualified `.//Relationship`. Every `iterfind` must pass the namespace map, and the URI carries the P6 version, so recover it from the root tag rather than hard-coding a release.
- **Relationships reference activities by object id.** A `<Relationship>` names its endpoints with `PredecessorActivityObjectId` and `SuccessorActivityObjectId` — the internal integer key, not the human `A1010` code. Rebuild the graph on object ids and translate to display codes only for reporting.
- **The link type is a closed set of four.** Every relationship is `FS`, `SS`, `FF`, or `SF` (finish-to-start, start-to-start, finish-to-finish, start-to-finish). Model it as a `Literal`, mapping P6's verbose `Finish to Start` text onto the two-letter code so a typo can never create a fifth type.
- **Lag is a signed duration in hours.** P6 stores lag as an hour count against a calendar; convert it to whole days and preserve the sign, because a negative lag is a lead and dropping the sign silently compresses the schedule.
- **Dangling endpoints are expected, not errors.** External relationships point at activities in another project not present in this export. Detect a reference that resolves to no known activity and record it as external rather than letting it inject a phantom node into the graph.
- **Build the map both ways.** A usable dependency graph needs `successors[predecessor]` for a forward pass and `predecessors[successor]` for a backward pass; populate both from the same typed edge.

| P6 `Type` text | Code | Meaning |
|----------------|------|---------|
| Finish to Start | `FS` | Successor starts after predecessor finishes |
| Start to Start | `SS` | Successor starts after predecessor starts |
| Finish to Finish | `FF` | Successor finishes after predecessor finishes |
| Start to Finish | `SF` | Successor finishes after predecessor starts |

## Production Code Example

The extractor parses the export once, qualifies every lookup with the recovered namespace, maps each relationship onto a typed `ActivityRelationship`, and accumulates the two-way adjacency map. A relationship whose endpoints are not both in the known-activity set is logged and set aside as external rather than added to the graph.

```python
from __future__ import annotations

import logging
import xml.etree.ElementTree as ET
from collections import defaultdict
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field, field_validator

logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)-8s | %(message)s")
logger = logging.getLogger("p6_relationships")

RelType = Literal["FS", "SS", "FF", "SF"]

# P6 XML spells the type out; collapse it onto the canonical two-letter code.
_TYPE_MAP: dict[str, RelType] = {
    "Finish to Start": "FS", "FS": "FS",
    "Start to Start": "SS", "SS": "SS",
    "Finish to Finish": "FF", "FF": "FF",
    "Start to Finish": "SF", "SF": "SF",
}


class ActivityRelationship(BaseModel):
    """A typed schedule-logic edge between two activities (by object id)."""

    predecessor_id: str = Field(min_length=1)
    successor_id: str = Field(min_length=1)
    rel_type: RelType
    lag_days: int                      # signed: negative lag is a lead

    @field_validator("successor_id")
    @classmethod
    def _no_self_loop(cls, v: str, info) -> str:
        if v == info.data.get("predecessor_id"):
            raise ValueError("relationship cannot link an activity to itself")
        return v


def _namespace(root: ET.Element) -> dict[str, str]:
    """Recover the P6 namespace from the root tag; the URI carries the version."""
    if root.tag.startswith("{"):
        return {"p6": root.tag[1:].split("}", 1)[0]}
    return {"p6": ""}


def _text(elem: ET.Element, tag: str, ns: dict[str, str]) -> str:
    child = elem.find(f"p6:{tag}", ns)
    return (child.text or "").strip() if child is not None else ""


def _lag_to_days(raw: str, day_hours: float = 8.0) -> int:
    hours = float(raw or 0.0)          # P6 lag is an hour count, and may be negative
    return int(round(hours / day_hours)) if day_hours else 0


def extract_relationships(
    path: Path,
    known_activity_ids: set[str],
) -> list[ActivityRelationship]:
    """Parse <Relationship> elements into typed edges, skipping external links."""
    root = ET.parse(path).getroot()    # raises ParseError on malformed XML
    ns = _namespace(root)
    edges: list[ActivityRelationship] = []

    for rel in root.iterfind(".//p6:Relationship", ns):
        pred = _text(rel, "PredecessorActivityObjectId", ns)
        succ = _text(rel, "SuccessorActivityObjectId", ns)
        raw_type = _text(rel, "Type", ns)

        if pred not in known_activity_ids or succ not in known_activity_ids:
            # External relationship into another project's schedule; not a graph node.
            logger.info("skipping external relationship %s -> %s", pred, succ)
            continue
        if raw_type not in _TYPE_MAP:
            logger.warning("unknown relationship type %r; quarantining edge", raw_type)
            continue

        edges.append(
            ActivityRelationship(
                predecessor_id=pred,
                successor_id=succ,
                rel_type=_TYPE_MAP[raw_type],
                lag_days=_lag_to_days(_text(rel, "Lag", ns)),
            )
        )
    return edges
```

With the typed edges in hand, the adjacency map is a small, deterministic fold. Keeping both directions in one structure means a forward critical-path pass and a backward float pass read from the same source of truth.

```python
def build_adjacency(
    edges: list[ActivityRelationship],
) -> dict[str, dict[str, list[ActivityRelationship]]]:
    """Fold typed edges into a two-way adjacency map for graph traversal."""
    successors: dict[str, list[ActivityRelationship]] = defaultdict(list)
    predecessors: dict[str, list[ActivityRelationship]] = defaultdict(list)
    for edge in edges:
        successors[edge.predecessor_id].append(edge)
        predecessors[edge.successor_id].append(edge)
    return {"successors": dict(successors), "predecessors": dict(predecessors)}


if __name__ == "__main__":
    known = {"1001", "1002", "1003"}          # object ids of activities in this export
    rels = extract_relationships(Path("schedule.xml"), known)
    graph = build_adjacency(rels)
    logger.info("extracted %d edges across %d driving activities",
                len(rels), len(graph["successors"]))
    for pred, out in graph["successors"].items():
        for e in out:
            print(f"{pred} --{e.rel_type} lag={e.lag_days}d--> {e.successor_id}")
```

## Common Mistakes and Gotchas

**Forgetting the namespace.** The single most common failure is `root.iterfind(".//Relationship")` returning an empty list on a file that plainly contains relationships. P6 XML declares a default namespace on the root, so the tag is really `{http://…}Relationship`. Qualify the search with the namespace map, and recover the URI from the root tag instead of pasting a version string that will not match the next client's export.

**Treating lag as days or dropping its sign.** P6 XML stores lag as an hour count, so a `Lag` of `40` on an eight-hour calendar is five days, not forty. Just as important, lag can be negative — a lead that pulls the successor earlier. Coercing lag with `abs()` or reading it as a raw day figure silently distorts the schedule, and the distortion only surfaces when the recomputed critical path disagrees with P6's.

**Adding dangling edges to the graph.** An export of one project still contains relationships to activities in linked projects. If the predecessor or successor object id is not among the activities you parsed, adding the edge injects a node with no dates and no float, which corrupts a forward pass. Check both endpoints against the known-activity set and record unmatched links as external rather than folding them into the adjacency map.

## Where This Fits in the Pipeline

This extractor supplies the edges for [Primavera P6 export parsing](https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/): the activity nodes come from the parsed `TASK` table, and the typed relationships here connect them into a directed graph. That graph is the direct input to [critical path delta detection](https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/), where a forward and backward pass over the adjacency map recomputes total float and the longest path, then compares two schedule updates to flag activities that gained or lost criticality. Because every edge is typed with a `Literal` relationship type and a signed integer lag, and because external links are set aside rather than silently dropped, the graph handed downstream is complete and traversable — a slipped dependency shows up as a real change, not as an artefact of a mis-parsed lag or a phantom node.

## Frequently Asked Questions

<details class="faq-item">
<summary>Why does findall return nothing on a P6 XML file that clearly has relationships?</summary>

Because the file declares a default XML namespace on its root element, so every tag is namespace-qualified under the hood. An unqualified `.//Relationship` search matches nothing. Pass a namespace map to `iterfind` with the P6 URI, and recover that URI from the root tag rather than hard-coding it, since the namespace string encodes the P6 version and differs between client releases.

</details>

<details class="faq-item">
<summary>Why reference activities by object id instead of the activity code?</summary>

P6 relationships name their endpoints with `PredecessorActivityObjectId` and `SuccessorActivityObjectId`, the internal integer keys, not the display code like `A1010`. Object ids are unique within the export and stable across the relationships, so building the graph on them avoids the ambiguity of activity codes that repeat across projects. Translate object ids back to display codes only when producing human-readable output.

</details>

<details class="faq-item">
<summary>What units is the lag in, and can it be negative?</summary>

Lag is stored as an hour count against a calendar, so it must be divided by the calendar's hours-per-day to express it in working days. It is signed: a negative lag is a lead that lets the successor start before the predecessor completes. Preserving the sign is essential — coercing it to an absolute value silently extends the schedule and makes a recomputed critical path disagree with P6's.

</details>

<details class="faq-item">
<summary>How should relationships to activities outside the export be handled?</summary>

Treat them as external, not as errors and not as graph nodes. A single-project export legitimately contains relationships whose other endpoint lives in a linked project. Check both the predecessor and successor object ids against the set of activities you actually parsed; if either is missing, log the edge as external and exclude it, so it never injects a dateless phantom node that would corrupt a forward pass.

</details>

<details class="faq-item">
<summary>Why model the relationship type as a Literal?</summary>

The four schedule-logic types — `FS`, `SS`, `FF`, `SF` — are a fixed vocabulary, and each one drives a different date constraint in critical-path math. Mapping P6's verbose `Finish to Start` text onto a two-letter `Literal` means an unexpected value raises at construction time instead of silently creating a fifth type that a traversal would mishandle. It also keeps the edge compact for the adjacency map.

</details>

## Related

- [Primavera P6 Export Parsing](https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/)
- [Parsing Primavera P6 XER Files with Python](https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/parsing-primavera-p6-xer-files-with-python/)
- [Critical Path Delta Detection](https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/)
- [Schedule Baseline Variance](https://www.construction-automation.org/schedule-sync-integration/schedule-baseline-variance/)
- [WBS Mapping Strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/)

← Back to [Primavera P6 Export Parsing](https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  "itemListElement": [
    {
      "@type": "ListItem",
      "position": 1,
      "name": "Construction Automation",
      "item": "https://www.construction-automation.org/"
    },
    {
      "@type": "ListItem",
      "position": 2,
      "name": "Schedule Sync & Critical Path Integration",
      "item": "https://www.construction-automation.org/schedule-sync-integration/"
    },
    {
      "@type": "ListItem",
      "position": 3,
      "name": "Primavera P6 Export Parsing",
      "item": "https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/"
    },
    {
      "@type": "ListItem",
      "position": 4,
      "name": "Extracting Activity Relationships from P6 XML Exports",
      "item": "https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/extracting-activity-relationships-from-p6-xml-exports/"
    }
  ]
}
</script>

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Extract activity relationships from a Primavera P6 XML export in Python",
  "description": "Parse the namespaced Relationship elements with xml.etree.ElementTree, map each link to a typed FS/SS/FF/SF relationship with signed lag in days, skip external endpoints, and fold the edges into a two-way adjacency map.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Parse relationships with the P6 namespace",
      "text": "Load the export with xml.etree.ElementTree, recover the version-specific namespace from the root tag, and iterate the namespace-qualified Relationship elements.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/extracting-activity-relationships-from-p6-xml-exports/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Type each edge",
      "text": "Map the verbose P6 type text onto an FS, SS, FF, or SF Literal, convert lag from hours to signed whole days, and validate a Pydantic ActivityRelationship keyed by predecessor and successor object id.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/extracting-activity-relationships-from-p6-xml-exports/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Set aside external endpoints",
      "text": "Check both endpoints against the known-activity object ids and log any unmatched relationship as external instead of injecting a dateless phantom node into the graph.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/extracting-activity-relationships-from-p6-xml-exports/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Build the two-way adjacency map",
      "text": "Fold the typed edges into successors keyed by predecessor and predecessors keyed by successor so a forward and backward critical-path pass share one source of truth.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/extracting-activity-relationships-from-p6-xml-exports/#production-code-example"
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
      "name": "Why does findall return nothing on a P6 XML file that clearly has relationships?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Because the file declares a default XML namespace on its root element, so every tag is namespace-qualified. An unqualified search for Relationship matches nothing. Pass a namespace map to iterfind with the P6 URI, and recover that URI from the root tag rather than hard-coding it, since the namespace string encodes the P6 version and differs between client releases."
      }
    },
    {
      "@type": "Question",
      "name": "Why reference activities by object id instead of the activity code?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "P6 relationships name their endpoints with PredecessorActivityObjectId and SuccessorActivityObjectId, the internal integer keys, not the display code. Object ids are unique within the export and stable across relationships, so building the graph on them avoids the ambiguity of activity codes that repeat across projects. Translate object ids to display codes only for human-readable output."
      }
    },
    {
      "@type": "Question",
      "name": "What units is the lag in, and can it be negative?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Lag is stored as an hour count against a calendar, so it must be divided by the calendar's hours-per-day to express it in working days. It is signed: a negative lag is a lead that lets the successor start before the predecessor completes. Preserving the sign is essential, because coercing it to an absolute value silently extends the schedule and makes a recomputed critical path disagree with P6's."
      }
    },
    {
      "@type": "Question",
      "name": "How should relationships to activities outside the export be handled?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Treat them as external, not as errors and not as graph nodes. A single-project export legitimately contains relationships whose other endpoint lives in a linked project. Check both object ids against the set of activities you parsed; if either is missing, log the edge as external and exclude it so it never injects a dateless phantom node that would corrupt a forward pass."
      }
    },
    {
      "@type": "Question",
      "name": "Why model the relationship type as a Literal?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The four schedule-logic types FS, SS, FF, and SF are a fixed vocabulary, and each drives a different date constraint in critical-path math. Mapping P6's verbose text onto a two-letter Literal means an unexpected value raises at construction time instead of silently creating a fifth type that a traversal would mishandle. It also keeps the edge compact for the adjacency map."
      }
    }
  ]
}
</script>
