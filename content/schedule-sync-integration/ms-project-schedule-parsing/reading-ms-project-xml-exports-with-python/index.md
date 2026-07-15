---
title: "Reading MS Project XML Exports with Python"
description: "Read Microsoft Project MSPDI XML in Python with ElementTree: bind the default namespace, decode PT#H#M#S working-time durations, and coerce bare local timestamps into timezone-aware datetimes, yielding typed tasks."
slug: reading-ms-project-xml-exports-with-python
type: article
breadcrumb: "Read MS Project XML"
datePublished: 2026-07-15
dateModified: 2026-07-15
---

# Reading MS Project XML Exports with Python

A Microsoft Project schedule saved as XML is a well-formed MSPDI document, but three details trip up nearly every first-pass parser. This page solves one precise problem: **how to read an MSPDI export with the standard-library `xml.etree.ElementTree` so that namespace-qualified tags resolve, `PT#H#M#S` durations decode to working days, and bare local timestamps become timezone-aware `datetime` values — yielding a typed task record rather than a bag of strings.** Get any one of those wrong and the failure is silent: an unqualified tag lookup returns an empty list from a full schedule, a duration parsed as elapsed time understates every task, and a naive timestamp corrupts float math the instant it meets a timezone-aware activity from another tool. This reader is the extraction front end for [MS Project schedule parsing](https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/); it produces the normalized fields that stage then binds to a WBS node. It targets Python automation builders who need MSPDI reads that behave identically across every export a scheduling team hands them.

<figure class="diagram">
<svg class="diagram__svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 840 470" role="img" aria-label="Reading an MSPDI XML export in four stages: parse the file and register the default namespace, iterate namespace-qualified Task elements while skipping the UID 0 summary, decode PT#H#M#S durations into working days and stamp bare timestamps with the project time zone, then yield a typed ParsedTask. A namespace or format failure diverts to a rejected-row branch." fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" font-family="system-ui, sans-serif">
  <title>MSPDI read pipeline: namespace, iterate, normalize, yield</title>
  <desc>A left-to-right flow. Stage one parses the MSPDI file and registers the default namespace http://schemas.microsoft.com/project under the prefix p. Stage two iterates namespace-qualified Task elements and skips the reserved UID 0 project-summary row. Stage three decodes each PT#H#M#S working-time duration into working days using HoursPerDay and stamps each bare local timestamp with the project time zone to make it timezone-aware. Stage four yields a typed ParsedTask. A failure in namespace binding or duration and date format diverts that row to a rejected branch below rather than emitting a malformed task.</desc>
  <!-- Stage 1 -->
  <rect x="24" y="60" width="180" height="80" rx="8" stroke-width="1.5"/>
  <text x="114" y="92" text-anchor="middle" font-size="12.5" font-weight="600" fill="currentColor" stroke="none">1 · Parse + bind ns</text>
  <text x="114" y="112" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">register prefix p →</text>
  <text x="114" y="127" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">schemas.microsoft.com/project</text>
  <line x1="204" y1="100" x2="236" y2="100" stroke-width="1.5"/>
  <polygon points="236,95 236,105 244,100" fill="currentColor" stroke="none"/>
  <!-- Stage 2 -->
  <rect x="246" y="60" width="180" height="80" rx="8" stroke-width="1.5"/>
  <text x="336" y="92" text-anchor="middle" font-size="12.5" font-weight="600" fill="currentColor" stroke="none">2 · Iterate tasks</text>
  <text x="336" y="112" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">findall p:Task</text>
  <text x="336" y="127" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">skip UID 0</text>
  <line x1="426" y1="100" x2="458" y2="100" stroke-width="1.5"/>
  <polygon points="458,95 458,105 466,100" fill="currentColor" stroke="none"/>
  <!-- Stage 3 -->
  <rect x="468" y="60" width="180" height="80" rx="8" stroke-width="1.5"/>
  <text x="558" y="92" text-anchor="middle" font-size="12.5" font-weight="600" fill="currentColor" stroke="none">3 · Normalize</text>
  <text x="558" y="112" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">PT#H#M#S → days</text>
  <text x="558" y="127" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">local → tz-aware</text>
  <line x1="648" y1="100" x2="680" y2="100" stroke-width="1.5"/>
  <polygon points="680,95 680,105 688,100" fill="currentColor" stroke="none"/>
  <!-- Stage 4 -->
  <rect x="690" y="60" width="126" height="80" rx="8" stroke-width="1.5"/>
  <text x="753" y="94" text-anchor="middle" font-size="12.5" font-weight="600" fill="currentColor" stroke="none">4 · Yield</text>
  <text x="753" y="114" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">typed</text>
  <text x="753" y="129" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">ParsedTask</text>
  <!-- failure drop from stage 1 and 3 -->
  <line x1="114" y1="140" x2="114" y2="360" stroke-width="1.5"/>
  <line x1="558" y1="140" x2="558" y2="360" stroke-width="1.5"/>
  <polygon points="109,360 119,360 114,368" fill="currentColor" stroke="none"/>
  <polygon points="553,360 563,360 558,368" fill="currentColor" stroke="none"/>
  <text x="200" y="250" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">unbound namespace</text>
  <text x="644" y="250" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">bad duration / naive dt</text>
  <!-- rejected box -->
  <rect x="300" y="368" width="240" height="56" rx="8" stroke="#f59e0b" stroke-width="1.5"/>
  <text x="420" y="392" text-anchor="middle" font-size="12.5" font-weight="600" fill="currentColor" stroke="none">Rejected row</text>
  <text x="420" y="410" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">logged · never emitted as a task</text>
  <line x1="114" y1="396" x2="298" y2="396" stroke-width="1.5"/>
  <line x1="558" y1="396" x2="542" y2="396" stroke-width="1.5"/>
</svg>
<figcaption>Reading MSPDI is a four-stage pipe: bind the namespace, iterate real tasks, normalize durations and dates, and yield a typed record — with namespace and format failures routed to a logged rejection rather than a malformed task.</figcaption>
</figure>

## Key Rules and Specification

A reliable MSPDI reader enforces the schema's quirks at the boundary rather than hoping the export is clean. The rules below govern every read:

- **The default namespace is not optional.** MSPDI declares `xmlns="http://schemas.microsoft.com/project"` on the root `<Project>`. `ElementTree` qualifies every tag with that URI, so a lookup for the bare tag `"Task"` matches nothing. Register the namespace under a prefix and query `p:Task`.
- **Durations are working-time ISO 8601.** `PT8H0M0S` is one eight-hour working day, not a third of a calendar day. Divide the parsed hours by the calendar's `HoursPerDay` (usually 8) to get working days; never treat the value as elapsed clock time.
- **Timestamps are bare local.** `<Start>` and `<Finish>` are written as `2026-07-15T08:00:00` with no offset. Stamp each with the project's IANA time zone so the value is timezone-aware before it leaves the reader, exactly as the [ISO 8601 date and time standard](https://www.iso.org/iso-8601-date-and-time-format.html) intends.
- **UID 0 is a phantom.** Task `UID` 0 is the reserved project-summary row with no scope. Skip it. The `<ID>` field is the 1-based ordinal that field staff recognize.
- **Absent children are `None`, not empty strings.** An optional element such as `<Notes>` may be missing entirely; a namespace-safe accessor must return a default rather than raising an `AttributeError` on `child.text`.

| MSPDI element | Raw form | Reader output | Coercion |
|---------------|----------|---------------|----------|
| `Task/UID` | `"12"` | `int` id, UID 0 skipped | `int(...)` |
| `Task/Name` | `"Erect steel"` | `str` | strip, default label |
| `Task/Duration` | `PT16H0M0S` | `Decimal("2.000")` days | ÷ `HoursPerDay` |
| `Task/Start` | `2026-07-15T08:00:00` | tz-aware `datetime` | stamp project zone |
| `Task/Finish` | `2026-07-17T17:00:00` | tz-aware `datetime` | stamp project zone |

## Production Code Example

The reader below binds the namespace once, iterates real tasks, and yields a frozen, typed `ParsedTask`. Duration decoding and timestamp coercion are pure functions so a broker retry reads the identical values. The `ElementTree` API used here is the standard-library one documented in the [Python `xml.etree.ElementTree` reference](https://docs.python.org/3/library/xml.etree.elementtree.html).

```python
from __future__ import annotations

import logging
import re
from datetime import datetime
from decimal import Decimal
from typing import Iterator
from xml.etree.ElementTree import Element, parse
from zoneinfo import ZoneInfo

from pydantic import BaseModel, ConfigDict, Field, field_validator

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)-8s | %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
logger = logging.getLogger("mspdi.reader")

# MSPDI declares this as the default namespace on <Project>; ElementTree qualifies
# EVERY tag with it, so all find/findall paths must go through the prefix.
MSPDI_NS = {"p": "http://schemas.microsoft.com/project"}

# MS Project writes durations as ISO 8601 working-time: PT<h>H<m>M<s>S.
_DURATION_RE = re.compile(r"^PT(\d+)H(\d+)M(\d+)S$")


class ParsedTask(BaseModel):
    """A typed MSPDI task row, before WBS binding."""

    model_config = ConfigDict(frozen=True)

    uid: int = Field(ge=1)              # UID 0 (project summary) is never emitted
    ordinal_id: int = Field(ge=1)       # the 1-based <ID> field staff reference
    name: str = Field(min_length=1, max_length=240)
    outline_number: str
    is_summary: bool
    duration_days: Decimal = Field(ge=0)
    start: datetime
    finish: datetime

    @field_validator("start", "finish")
    @classmethod
    def require_tz_aware(cls, v: datetime) -> datetime:
        if v.tzinfo is None:
            raise ValueError("timestamps must be timezone-aware")
        return v


def _text(node: Element, path: str, default: str | None = None) -> str | None:
    """Namespace-safe child text lookup that tolerates absent/empty elements."""
    child = node.find(path, MSPDI_NS)
    if child is None or child.text is None or not child.text.strip():
        return default
    return child.text.strip()


def duration_to_days(raw: str, hours_per_day: Decimal = Decimal("8")) -> Decimal:
    """Decode a PT#H#M#S working-time duration into working days. Pure, idempotent."""
    match = _DURATION_RE.match(raw.strip())
    if match is None:
        raise ValueError(f"Unrecognized MSPDI duration: {raw!r}")
    hours, minutes, seconds = (Decimal(g) for g in match.groups())
    total_hours = hours + (minutes / Decimal("60")) + (seconds / Decimal("3600"))
    return (total_hours / hours_per_day).quantize(Decimal("0.001"))


def to_aware(raw: str, project_tz: ZoneInfo) -> datetime:
    """Parse a bare MSPDI local timestamp and make it timezone-aware."""
    parsed = datetime.fromisoformat(raw)       # 2026-07-15T08:00:00 — no offset
    if parsed.tzinfo is not None:
        return parsed
    return parsed.replace(tzinfo=project_tz)


def read_tasks(
    xml_path: str,
    project_tz: ZoneInfo,
    hours_per_day: Decimal = Decimal("8"),
) -> Iterator[ParsedTask]:
    """Yield one typed ParsedTask per real MSPDI task; log and skip bad rows."""
    root = parse(xml_path).getroot()
    tasks_block = root.find("p:Tasks", MSPDI_NS)
    if tasks_block is None:
        raise ValueError("No <Tasks> block; file is not an MSPDI schedule export")

    for task in tasks_block.findall("p:Task", MSPDI_NS):
        uid = _text(task, "p:UID")
        if uid is None or uid == "0":
            continue  # missing UID, or the reserved project-summary row
        try:
            yield ParsedTask(
                uid=int(uid),
                ordinal_id=int(_text(task, "p:ID", default="0") or "0"),
                name=_text(task, "p:Name", default="(unnamed task)") or "(unnamed task)",
                outline_number=_text(task, "p:OutlineNumber", default="") or "",
                is_summary=(_text(task, "p:Summary", default="0") == "1"),
                duration_days=duration_to_days(
                    _text(task, "p:Duration") or "PT0H0M0S", hours_per_day
                ),
                start=to_aware(_text(task, "p:Start") or "", project_tz),
                finish=to_aware(_text(task, "p:Finish") or "", project_tz),
            )
        except (ValueError, TypeError) as exc:
            logger.warning("Skipping task UID %s: %s", uid, exc)
            continue


if __name__ == "__main__":
    tz = ZoneInfo("America/New_York")
    for parsed in read_tasks("schedule.xml", tz):
        flag = "summary" if parsed.is_summary else "leaf"
        print(f"{parsed.uid:>4} {flag:<8} {parsed.duration_days!s:>7}d  {parsed.name}")
```

## Common Mistakes and Gotchas

**Unqualified tag lookups that silently find nothing.** The single most common MSPDI bug is calling `root.findall("Task")` or `task.find("Duration")` without the namespace map. Because `ElementTree` prefixes every tag with the full URI, the bare name never matches and the reader reports zero tasks on a complete schedule — with no exception to signal the mistake. Always pass `MSPDI_NS` and prefix the path (`p:Task`), and consider asserting the task count is non-zero before proceeding so an empty read fails loudly instead of continuing.

**Treating the duration as elapsed clock time.** Parsing `PT8H0M0S` and dividing by 24 to get "days" understates the task to a third of a day. MSPDI durations are working-time; the correct divisor is the calendar's `HoursPerDay`. Reading the calendar's `<HoursPerDay>` once and threading it through `duration_to_days` keeps every task on the same working-day basis the schedule was planned in.

**Leaving timestamps naive.** `datetime.fromisoformat("2026-07-15T08:00:00")` returns a naive value because MSPDI omits the offset. If that value reaches any comparison against a timezone-aware activity — say a Primavera P6 record already normalized to UTC — Python either raises `TypeError: can't compare offset-naive and offset-aware datetimes` or, worse, compares local wall-clock to UTC and reports a phantom multi-hour drift. Stamp the project zone at read time and never emit a naive timestamp.

## Where This Fits in the Pipeline

This reader is the extraction front end of [MS Project schedule parsing](https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/), itself one arm of the broader [schedule sync integration](https://www.construction-automation.org/schedule-sync-integration/) subsystem. It stops at typed, normalized fields; the next stage, [mapping MS Project tasks to WBS elements](https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/mapping-ms-project-tasks-to-wbs-elements/), takes each `ParsedTask` and resolves its `outline_number` to a canonical `PROJ-NNN-DIV-NN` node before the record becomes a full `ScheduleActivity`. Keeping reading and binding as separate stages means an export-format quirk never contaminates the WBS crosswalk, and a crosswalk change never forces a re-read of the XML. Downstream, the emitted activities feed critical-path and baseline comparison exactly as the Primavera P6 records do, because both arrive in the identical contract.

## Frequently Asked Questions

<details class="faq-item">
<summary>Why does findall("Task") return an empty list from a valid file?</summary>

Because MSPDI tags are namespace-qualified. `ElementTree` reads `xmlns="http://schemas.microsoft.com/project"` off the root and prefixes every tag with that URI internally, so the bare name `"Task"` never matches. Register the namespace under a prefix (`{"p": "http://schemas.microsoft.com/project"}`) and query `p:Task`, or the reader reports zero tasks on a full schedule with no error to signal why.

</details>

<details class="faq-item">
<summary>How do I convert a PT8H0M0S duration to days?</summary>

Match the `PT<h>H<m>M<s>S` pattern, sum hours plus minutes over 60 plus seconds over 3600, and divide by the calendar's `HoursPerDay`. On a standard 8-hour calendar `PT8H0M0S` becomes exactly one working day and `PT16H0M0S` becomes two. The value is working-time, so dividing by 24 is always wrong.

</details>

<details class="faq-item">
<summary>Why must the timestamps be made timezone-aware?</summary>

MSPDI writes `<Start>` and `<Finish>` as bare local datetimes with no offset. Left naive, they cannot be compared against timezone-aware activities from another scheduling tool without either a `TypeError` or a silent wall-clock-versus-UTC drift. Stamping the project's IANA zone at read time makes every timestamp unambiguous before it leaves the reader.

</details>

<details class="faq-item">
<summary>Should I use iterparse for large MSPDI files?</summary>

For very large schedules, `iterparse` streams elements and lowers peak memory, and you can clear each `<Task>` after reading it. The namespace, duration, and timezone rules are identical either way — the qualified tag names and the same pure normalizers apply. Start with `parse` for clarity; switch to `iterparse` only when a profile shows the tree is the memory bottleneck.

</details>

<details class="faq-item">
<summary>What happens to a task with a malformed duration or date?</summary>

The reader logs a warning keyed on the task UID and skips that single row rather than aborting the whole file. Isolating the failure per row means one corrupt export line never discards the hundreds of clean tasks around it, and the logged UID gives a scheduler an exact record to correct upstream.

</details>

## Related

- [MS Project Schedule Parsing](https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/)
- [Mapping MS Project Tasks to WBS Elements](https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/mapping-ms-project-tasks-to-wbs-elements/)
- [Primavera P6 Export Parsing](https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/)
- [WBS Mapping Strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/)
- [Schema Validation Rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/)

← Back to [MS Project Schedule Parsing](https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Read a Microsoft Project MSPDI XML export with Python and ElementTree",
  "description": "Bind the MSPDI default namespace, iterate namespace-qualified Task elements while skipping the UID 0 summary, decode PT#H#M#S working-time durations to days, and coerce bare local timestamps into timezone-aware datetimes to yield typed tasks.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Bind the namespace and iterate tasks",
      "text": "Register the MSPDI default namespace under a prefix, find the Tasks block, and iterate p:Task elements while skipping the reserved UID 0 project-summary row.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/reading-ms-project-xml-exports-with-python/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Decode durations to working days",
      "text": "Match the PT#H#M#S working-time duration and divide the total hours by the calendar HoursPerDay to produce a Decimal number of working days.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/reading-ms-project-xml-exports-with-python/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Coerce timestamps to timezone-aware",
      "text": "Parse each bare local MSPDI timestamp with datetime.fromisoformat and stamp it with the project IANA time zone so no naive datetime leaves the reader.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/reading-ms-project-xml-exports-with-python/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Yield a typed ParsedTask",
      "text": "Assemble the normalized fields into a frozen Pydantic ParsedTask, logging and skipping any row whose duration or timestamp fails to parse.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/reading-ms-project-xml-exports-with-python/#production-code-example"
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
      "name": "Why does findall(\"Task\") return an empty list from a valid file?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Because MSPDI tags are namespace-qualified. ElementTree reads the default namespace off the root and prefixes every tag with that URI internally, so the bare name Task never matches. Register the namespace under a prefix and query p:Task, or the reader reports zero tasks on a full schedule with no error."
      }
    },
    {
      "@type": "Question",
      "name": "How do I convert a PT8H0M0S duration to days?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Match the PT<h>H<m>M<s>S pattern, sum hours plus minutes over 60 plus seconds over 3600, and divide by the calendar HoursPerDay. On a standard 8-hour calendar PT8H0M0S becomes one working day and PT16H0M0S becomes two. The value is working-time, so dividing by 24 is always wrong."
      }
    },
    {
      "@type": "Question",
      "name": "Why must the timestamps be made timezone-aware?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "MSPDI writes Start and Finish as bare local datetimes with no offset. Left naive, they cannot be compared against timezone-aware activities from another tool without a TypeError or a silent wall-clock-versus-UTC drift. Stamping the project IANA zone at read time makes every timestamp unambiguous before it leaves the reader."
      }
    },
    {
      "@type": "Question",
      "name": "Should I use iterparse for large MSPDI files?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "For very large schedules, iterparse streams elements and lowers peak memory, and you can clear each Task after reading it. The namespace, duration, and timezone rules are identical either way. Start with parse for clarity and switch to iterparse only when a profile shows the tree is the memory bottleneck."
      }
    },
    {
      "@type": "Question",
      "name": "What happens to a task with a malformed duration or date?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The reader logs a warning keyed on the task UID and skips that single row rather than aborting the whole file. Isolating the failure per row means one corrupt export line never discards the clean tasks around it, and the logged UID gives a scheduler an exact record to correct upstream."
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
      "name": "Schedule Sync & Critical Path Integration",
      "item": "https://www.construction-automation.org/schedule-sync-integration/"
    },
    {
      "@type": "ListItem",
      "position": 3,
      "name": "MS Project Schedule Parsing",
      "item": "https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/"
    },
    {
      "@type": "ListItem",
      "position": 4,
      "name": "Reading MS Project XML Exports with Python",
      "item": "https://www.construction-automation.org/schedule-sync-integration/ms-project-schedule-parsing/reading-ms-project-xml-exports-with-python/"
    }
  ]
}
</script>
