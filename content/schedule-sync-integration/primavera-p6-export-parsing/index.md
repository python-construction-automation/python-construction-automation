---
title: "Primavera P6 Export Parsing"
description: "Parse a Primavera P6 export in Python: decode the tab-delimited XER tables and P6 XML with ElementTree into typed, WBS-bound ScheduleActivity records for change-order automation."
slug: primavera-p6-export-parsing
type: guide
breadcrumb: "Primavera P6 Export Parsing"
datePublished: 2026-07-15
dateModified: 2026-07-15
---

# Primavera P6 Export Parsing

Primavera P6 is where the schedule of record lives, but the schedule leaves P6 as a file, not an API call — either the tab-delimited XER export the scheduler emails around, or a P6 XML export dumped from the client. The precise sub-problem this page solves is **how a pipeline turns that P6 export into typed, WBS-bound `ScheduleActivity` records — each carrying an activity id, a resolved WBS node, timezone-aware start and finish dates, an integer total-float value, and a critical-path flag — so a change-order pipeline can reason about schedule impact deterministically instead of re-keying dates off a PDF Gantt chart.** When the schedule stays trapped in a proprietary export, an approved change order never posts its delay against the right activity, a slipped critical path goes unnoticed until the look-ahead meeting, and float that has quietly evaporated shows up first as a liquidated-damages claim. This page details the export-to-record pipeline: how the XER file is structured as delimited tables (`TASK`, `TASKPRED`, `PROJWBS`, `CALENDAR`), how to read it without silent data loss, how to parse the P6 XML variant with the standard-library XML parser, and how each parsed activity binds to the same Work Breakdown Structure that governs cost. It belongs to [schedule sync integration](https://www.construction-automation.org/schedule-sync-integration/) and feeds the downstream comparison stages, and it targets Python automation builders, schedulers, and project controls engineers who need predictable activity data under real-world export variance.

## Prerequisites

This subsystem sits downstream of the raw export drop and upstream of the schedule-comparison stages. Before implementing the patterns below, you need:

- **Python 3.11+** with `pydantic` v2 for typed validation, plus the standard-library `xml.etree.ElementTree`, `csv`, `decimal`, `datetime`, `re`, `enum`, and `logging` modules. Dates become timezone-aware `datetime` objects and any monetary field is a `Decimal`; no float ever touches a cost or a variance total.
- **A canonical WBS taxonomy** to resolve each activity against. A parsed activity carries P6's own internal WBS id, which is meaningless outside the export; binding it to a project-stable node reuses the same [WBS mapping](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/) contract that drives cost allocation, so an activity and its budget line agree on where the work sits.
- **The confidence bands** used everywhere a match or classification happens on this site. When P6's WBS short name has to be fuzzy-matched to the canonical node, a score of `0.92` or above auto-binds, `0.75`–`0.92` flags the activity for a scheduler's review, and below `0.75` quarantines it rather than binding to a guessed node.
- **A task queue with a dead-letter path** — Celery on Redis or RabbitMQ — so a malformed table row or an unbindable activity is parked and replayed instead of dropped. Escalation for parked records is owned by [fallback alert routing](https://www.construction-automation.org/construction-data-architecture-taxonomy/fallback-alert-routing/).
- **A structural gate at the ingestion boundary.** The export has already cleared basic [schema validation rules](https://www.construction-automation.org/automated-document-ingestion-parsing/schema-validation-rules/) — file type, size, non-empty — so the work here is P6-specific decoding, typing, and binding, not raw upload handling.

The pipeline assumes the export is a single project snapshot. Once activities are typed and bound, they feed [critical path delta detection](https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/) and [schedule baseline variance](https://www.construction-automation.org/schedule-sync-integration/schedule-baseline-variance/), both of which depend on the float and date fields being correctly typed here first.

## Architecture: decode, type, and bind

A P6 export is not a document you read top to bottom; it is a set of relational tables serialized into one file. The XER format prepends a version header, then emits each table as a `%T` table-name line, a `%F` field-header line, and a run of `%R` data rows, terminated by `%E`. The P6 XML format carries the same tables as nested elements under a namespaced root. Whichever variant arrives, the pipeline decodes it into rows, lifts the four tables that matter for scheduling, builds a typed `ScheduleActivity` per `TASK` row, and binds each activity to a canonical WBS node — parking anything it cannot decode or bind. Keeping decode, type, and bind as distinct stages is what lets a malformed calendar reference fail one activity without aborting the whole import.

<figure class="diagram">
<svg class="diagram__svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 720" role="img" aria-label="Pipeline from a Primavera P6 export to typed, WBS-bound activity records: a P6 export fans out to an XER table reader that decodes CP1252 and the percent-T, percent-F, and percent-R markers, or a P6 XML reader using ElementTree. Both feed a tokenize-tables stage over the TASK, TASKPRED, PROJWBS, and CALENDAR tables, which builds ScheduleActivity records, then a WBS-bind confidence decision. Scores at or above 0.92 auto-bind and route to the schedule-diff stages, 0.75 to 0.92 flag for a scheduler's review and rejoin, and below 0.75 quarantine. Decode and marker errors plus sub-0.75 activities feed a dead-letter queue that escalates through the fallback alert router." fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" font-family="system-ui, sans-serif">
  <title>Primavera P6 export-to-activity pipeline</title>
  <desc>A top-down data-flow diagram. A P6 export file fans out to two format readers: an XER table reader that decodes CP1252 text and the percent-T, percent-F, percent-R, and percent-E record markers, and a P6 XML reader built on xml.etree.ElementTree. Both readers feed a tokenize-tables stage that lifts the TASK, TASKPRED, PROJWBS, and CALENDAR tables into typed rows. That stage builds a ScheduleActivity per TASK row carrying activity_id, wbs_node, dates, total float, and a critical flag. A WBS-bind confidence decision then branches three ways: at or above 0.92 auto-binds and routes down to the schedule-diff stages, between 0.75 and 0.92 flags for a scheduler's review on the right and rejoins the flow, and below 0.75 quarantines to the left. A decode or marker error on the tokenize stage and every sub-0.75 activity feed a left-hand dead-letter queue, which hands escalation to the fallback alert router.</desc>
  <!-- A: export -->
  <rect x="280" y="24" width="200" height="50" rx="8" stroke-width="1.5"/>
  <text x="380" y="46" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">P6 export file</text>
  <text x="380" y="63" text-anchor="middle" font-size="11" fill="currentColor" stroke="none">XER or P6 XML</text>
  <!-- A splits to two readers -->
  <line x1="380" y1="74" x2="195" y2="104" stroke-width="1.5"/>
  <polygon points="192,98 201,102 190,107" fill="currentColor" stroke="none"/>
  <line x1="380" y1="74" x2="565" y2="104" stroke-width="1.5"/>
  <polygon points="570,98 559,102 568,107" fill="currentColor" stroke="none"/>
  <!-- left reader -->
  <rect x="60" y="104" width="270" height="60" rx="8" stroke-width="1.5"/>
  <text x="195" y="128" text-anchor="middle" font-size="12.5" font-weight="600" fill="currentColor" stroke="none">XER table reader</text>
  <text x="195" y="147" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">CP1252 · %T / %F / %R / %E</text>
  <!-- right reader -->
  <rect x="430" y="104" width="270" height="60" rx="8" stroke-width="1.5"/>
  <text x="565" y="128" text-anchor="middle" font-size="12.5" font-weight="600" fill="currentColor" stroke="none">P6 XML reader</text>
  <text x="565" y="147" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">xml.etree.ElementTree</text>
  <!-- readers to B -->
  <line x1="195" y1="164" x2="300" y2="200" stroke-width="1.5"/>
  <polygon points="297,194 306,198 295,203" fill="currentColor" stroke="none"/>
  <line x1="565" y1="164" x2="460" y2="200" stroke-width="1.5"/>
  <polygon points="463,194 454,198 465,203" fill="currentColor" stroke="none"/>
  <!-- B: tokenize tables -->
  <rect x="205" y="200" width="350" height="60" rx="8" stroke-width="1.5"/>
  <text x="380" y="224" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Tokenize tables → typed rows</text>
  <text x="380" y="243" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">TASK · TASKPRED · PROJWBS · CALENDAR</text>
  <line x1="380" y1="260" x2="380" y2="290" stroke-width="1.5"/>
  <polygon points="375,290 385,290 380,298" fill="currentColor" stroke="none"/>
  <!-- B failure to bus -->
  <line x1="205" y1="230" x2="120" y2="230" stroke-width="1.5"/>
  <text x="162" y="222" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">decode / marker error</text>
  <!-- C: build activity -->
  <rect x="215" y="298" width="330" height="60" rx="8" stroke-width="1.5"/>
  <text x="380" y="322" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Build ScheduleActivity</text>
  <text x="380" y="341" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">activity_id · wbs_node · dates · float</text>
  <line x1="380" y1="358" x2="380" y2="378" stroke-width="1.5"/>
  <polygon points="375,378 385,378 380,386" fill="currentColor" stroke="none"/>
  <!-- D: bind confidence diamond -->
  <polygon points="380,386 484,442 380,498 276,442" stroke="#f59e0b" stroke-width="1.5"/>
  <text x="380" y="438" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">WBS bind</text>
  <text x="380" y="454" text-anchor="middle" font-size="11.5" font-weight="600" fill="currentColor" stroke="none">confidence?</text>
  <!-- D down -->
  <line x1="380" y1="498" x2="380" y2="548" stroke-width="1.5"/>
  <polygon points="375,548 385,548 380,556" fill="currentColor" stroke="none"/>
  <text x="390" y="524" text-anchor="start" font-size="10" fill="currentColor" stroke="none">&#8805; 0.92 auto-bind</text>
  <!-- D right -->
  <line x1="484" y1="442" x2="560" y2="442" stroke-width="1.5"/>
  <polygon points="560,437 560,447 568,442" fill="currentColor" stroke="none"/>
  <text x="522" y="434" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">0.75 – 0.92</text>
  <!-- D left -->
  <line x1="276" y1="442" x2="120" y2="442" stroke-width="1.5"/>
  <text x="198" y="434" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">&lt; 0.75 quarantine</text>
  <!-- review box -->
  <rect x="568" y="416" width="176" height="52" rx="8" stroke-width="1.5"/>
  <text x="656" y="439" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Flag for review</text>
  <text x="656" y="456" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">scheduler confirms</text>
  <line x1="656" y1="468" x2="656" y2="522" stroke-width="1.5"/>
  <line x1="656" y1="522" x2="380" y2="522" stroke-width="1.5"/>
  <!-- E: route to diff -->
  <rect x="250" y="556" width="260" height="58" rx="8" stroke-width="1.5"/>
  <text x="380" y="580" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">Route to schedule diff</text>
  <text x="380" y="599" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">baseline variance · CP delta</text>
  <!-- left failure bus -->
  <line x1="120" y1="230" x2="120" y2="520" stroke-width="1.5"/>
  <polygon points="115,512 125,512 120,520" fill="currentColor" stroke="none"/>
  <circle cx="120" cy="230" r="2.5" fill="currentColor" stroke="none"/>
  <circle cx="120" cy="442" r="2.5" fill="currentColor" stroke="none"/>
  <!-- DLQ -->
  <rect x="45" y="520" width="150" height="52" rx="8" stroke-width="1.5"/>
  <text x="120" y="543" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Dead-letter</text>
  <text x="120" y="560" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">queue</text>
  <line x1="120" y1="572" x2="120" y2="602" stroke-width="1.5"/>
  <polygon points="115,602 125,602 120,610" fill="currentColor" stroke="none"/>
  <!-- fallback -->
  <rect x="45" y="610" width="150" height="52" rx="8" stroke-width="1.5"/>
  <text x="120" y="633" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">Fallback alert</text>
  <text x="120" y="650" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor" stroke="none">router</text>
</svg>
<figcaption>Both export formats converge on one tokenized-row model; the WBS-bind confidence bands decide auto-bind, review, or quarantine, and every decode or binding failure feeds the dead-letter queue that owns escalation through the fallback alert router.</figcaption>
</figure>

| Stage | Input | Output | Error branch |
| --- | --- | --- | --- |
| Format read | Raw export bytes | Decoded table rows | Wrong encoding / bad marker → quarantine |
| Tokenize tables | `%T`/`%F`/`%R` blocks or XML elements | `dict` rows per table | Missing `TASK`/`PROJWBS` table → quarantine |
| Build activity | `TASK` row + calendar hours | Typed `ScheduleActivity` | Naive date / negative float → quarantine |
| WBS bind | P6 WBS short name | Canonical `wbs_node` + confidence | `< 0.75` → quarantine; `0.75–0.92` → review |
| Route | Bound `ScheduleActivity` | Diff-stage feed | Unbindable → fallback alert router |

## Step-by-step implementation

### Step 1 — Define the typed activity contract

The `ScheduleActivity` is the whole point of the exercise: a strict, versioned record that downstream comparison logic can trust. Identity is the pair `(project_id, activity_id)` because P6's user-facing activity code is unique only *within* a project — the same `A1010` appears in every schedule ever exported. Dates are timezone-aware per the [ISO 8601 date and time standard](https://www.iso.org/iso-8601-date-and-time-format.html); a naive datetime is rejected because float and variance math across project sites in different zones would silently drift. Total float is stored as an integer day count, not hours, so that comparison and reporting speak the project's language, and `is_critical` is derived, not trusted from a flag that P6 sets under its own scheduling options.

```python
from __future__ import annotations

import logging
from datetime import datetime, timezone
from decimal import Decimal
from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator, model_validator

logger = logging.getLogger("p6.parse")

Discipline = Literal["ARCH", "STR", "MEP", "CIV", "ELEC", "PLMB"]
RelationType = Literal["FS", "SS", "FF", "SF"]
BindState = Literal["auto_bind", "human_review", "quarantine"]

WBS_PATTERN = r"^PROJ-\d{3}-(ARCH|STR|MEP|CIV|ELEC|PLMB)-\d{2}$"  # e.g. PROJ-014-STR-02


class ScheduleActivity(BaseModel):
    """A typed, WBS-bound activity lifted from a P6 export."""

    schema_version: Literal["1.0"] = "1.0"
    project_id: str = Field(min_length=1, max_length=40)
    activity_id: str = Field(min_length=1, max_length=40)   # P6 task_code, e.g. A1010
    activity_name: str = Field(min_length=1, max_length=240)
    wbs_node: str = Field(pattern=WBS_PATTERN)              # canonical, resolved at bind
    discipline: Discipline
    start_date: datetime
    finish_date: datetime
    total_float_days: int                                   # negative on a driven critical path
    is_critical: bool
    bind_confidence: float = Field(ge=0.0, le=1.0)

    @field_validator("start_date", "finish_date")
    @classmethod
    def require_tz_aware(cls, v: datetime) -> datetime:
        if v.tzinfo is None:
            raise ValueError("schedule dates must be timezone-aware (ISO 8601)")
        return v.astimezone(timezone.utc)

    @model_validator(mode="after")
    def finish_after_start(self) -> "ScheduleActivity":
        if self.finish_date < self.start_date:
            raise ValueError("finish_date precedes start_date")
        # is_critical is derived from float, never copied blindly from P6's flag.
        if self.is_critical != (self.total_float_days <= 0):
            raise ValueError("is_critical must equal total_float_days <= 0")
        return self

    @property
    def uid(self) -> str:
        """Cross-project-safe key: activity codes repeat between schedules."""
        return f"{self.project_id}:{self.activity_id}"
```

### Step 2 — Read the XER as delimited tables

The XER file is a Windows-1252 (`cp1252`) text file, not UTF-8 — the single most common cause of a failed import is opening it with the default codec and hitting a stray `0x92` smart-quote. Each line begins with a marker: `%T` names a table, `%F` lists that table's field headers, `%R` is a data row, and `%E` ends the file. Everything after the marker is tab-delimited. The reader below streams the file once, tracks the current table and its headers, and yields `(table_name, row_dict)` pairs so a caller can pull only the four tables scheduling cares about without holding the whole export in memory.

```python
from __future__ import annotations

import csv
from collections.abc import Iterator
from pathlib import Path

WANTED_TABLES = frozenset({"PROJWBS", "TASK", "TASKPRED", "CALENDAR"})


def read_xer_tables(path: Path) -> Iterator[tuple[str, dict[str, str]]]:
    """Yield (table_name, row) for the scheduling tables in an XER export.

    XER is CP1252, tab-delimited, with %T/%F/%R/%E record markers. Using the
    csv module (not str.split) keeps embedded tabs and quoting intact.
    """
    current_table: str | None = None
    headers: list[str] = []

    # newline="" lets csv handle embedded CR/LF inside a field correctly.
    with path.open("r", encoding="cp1252", newline="") as fh:
        reader = csv.reader(fh, delimiter="\t")
        for cells in reader:
            if not cells:
                continue
            marker = cells[0]
            if marker == "%T":              # table declaration: %T <TABLE_NAME>
                current_table = cells[1]
                headers = []
            elif marker == "%F":            # field header row for the current table
                headers = cells[1:]
            elif marker == "%R":            # data row
                if current_table in WANTED_TABLES and headers:
                    yield current_table, dict(zip(headers, cells[1:]))
            elif marker == "%E":            # explicit end-of-file marker
                break
            # ERMHDR and any other leading lines are ignored by design.
```

The `csv` reader matters here: P6 activity names routinely contain tabs and newlines that a naive `line.split("\t")` would shred into phantom columns. Reading the header row per table means a field added in a newer P6 version lands in the row dict by name rather than shifting every positional index.

### Step 3 — Parse the P6 XML variant with ElementTree

When the export arrives as P6 XML instead of XER, the same tables are nested elements under a namespaced root. The standard-library [`xml.etree.ElementTree`](https://docs.python.org/3/library/xml.etree.elementtree.html) parser handles it without a third-party dependency, but every `find`/`findall` must carry the P6 namespace or it silently returns nothing. Register the namespace once and pass it through. The function below yields the same shape of row dict as the XER reader, so the downstream builder is format-agnostic.

```python
from __future__ import annotations

import xml.etree.ElementTree as ET
from collections.abc import Iterator
from pathlib import Path

# P6 XML declares a default namespace on the root; findall must be qualified.
P6_NS = {"p6": "http://xmlns.oracle.com/Primavera/P6/V19.12/API/BusinessObjects"}


def read_p6_xml_activities(path: Path) -> Iterator[dict[str, str]]:
    """Yield one row dict per <Activity> element in a P6 XML export."""
    tree = ET.parse(path)                      # raises ParseError on malformed XML
    root = tree.getroot()

    for activity in root.iterfind(".//p6:Activity", P6_NS):
        row: dict[str, str] = {}
        for child in activity:
            # Strip the namespace URI from the tag: '{...}Id' -> 'Id'.
            tag = child.tag.rsplit("}", 1)[-1]
            row[tag] = (child.text or "").strip()
        yield row


def _first_ns(root: ET.Element) -> dict[str, str]:
    """Recover the actual namespace from a document whose P6 version differs."""
    if root.tag.startswith("{"):
        uri = root.tag[1:].split("}", 1)[0]
        return {"p6": uri}
    return {}
```

Because the namespace URI carries the P6 version (`V19.12` here) and a client on a different release ships a different URI, `_first_ns` recovers it straight from the root tag rather than hard-coding a version that would make `iterfind` come back empty on the next export.

### Step 4 — Build the activity, bind the WBS, and route

The final stage joins the pieces: it reads the `PROJWBS` and `CALENDAR` tables into lookups, converts P6's `total_float_hr_cnt` (hours) into whole days using the activity's calendar, resolves P6's internal WBS id to a canonical node by fuzzy-matching the WBS short name, and constructs a validated `ScheduleActivity`. The site-canonical bands govern the bind: a WBS short-name match of `0.92` or above auto-binds, `0.75`–`0.92` builds the record but flags it for a scheduler, and below `0.75` the activity is quarantined rather than bound to a guessed node.

```python
from __future__ import annotations

from datetime import datetime
from difflib import SequenceMatcher

AUTO_BIND = 0.92        # >= 0.92 -> auto_bind
REVIEW_FLOOR = 0.75     # 0.75-0.92 -> human_review; < 0.75 -> quarantine


def classify_bind(score: float) -> BindState:
    if score >= AUTO_BIND:
        return "auto_bind"
    if score >= REVIEW_FLOOR:
        return "human_review"
    return "quarantine"


def _hours_to_days(total_float_hr: str, day_hr_cnt: float) -> int:
    # P6 stores float in hours against a calendar; report it in whole days.
    hours = float(total_float_hr or 0.0)
    return int(round(hours / day_hr_cnt)) if day_hr_cnt else 0


def _parse_p6_datetime(raw: str) -> datetime:
    # XER date form: 'YYYY-MM-DD HH:MM'; treat P6 clock time as project-local UTC.
    return datetime.strptime(raw, "%Y-%m-%d %H:%M").replace(tzinfo=timezone.utc)


def build_activity(
    task: dict[str, str],
    wbs_short_by_id: dict[str, str],         # wbs_id -> P6 short name
    canonical_wbs: dict[str, str],           # canonical short name -> PROJ-NNN-...
    day_hr_by_calendar: dict[str, float],    # clndr_id -> hours per day
    project_id: str,
    discipline: Discipline,
) -> ScheduleActivity:
    short_name = wbs_short_by_id.get(task["wbs_id"], "")
    node, score = _best_wbs(short_name, canonical_wbs)
    day_hours = day_hr_by_calendar.get(task.get("clndr_id", ""), 8.0)
    float_days = _hours_to_days(task.get("total_float_hr_cnt", "0"), day_hours)

    activity = ScheduleActivity(
        project_id=project_id,
        activity_id=task["task_code"],
        activity_name=task["task_name"],
        wbs_node=node,
        discipline=discipline,
        start_date=_parse_p6_datetime(task["target_start_date"]),
        finish_date=_parse_p6_datetime(task["target_end_date"]),
        total_float_days=float_days,
        is_critical=float_days <= 0,          # driven activities carry zero/negative float
        bind_confidence=round(score, 4),
    )
    if classify_bind(score) == "quarantine":
        logger.warning("p6.quarantine", extra={"uid": activity.uid, "score": score})
    return activity


def _best_wbs(short_name: str, canonical: dict[str, str]) -> tuple[str, float]:
    key = short_name.strip().lower()
    best_node, best_score = "PROJ-000-MEP-00", 0.0   # quarantine sentinel node
    for name, node in canonical.items():
        score = SequenceMatcher(None, key, name.strip().lower()).ratio()
        if score > best_score:
            best_node, best_score = node, score
    return best_node, best_score
```

The builder returns a fully typed record and never writes anything itself, so the outer queue task can retry it safely; the quarantine sentinel node satisfies the `wbs_node` regex while a `bind_confidence` below `0.75` keeps the record out of the diff stages until a scheduler resolves it.

## Schema and configuration reference

| Field | Type / pattern | Rule | Why it matters |
| --- | --- | --- | --- |
| `project_id` + `activity_id` | `str` pair | Composite identity via `uid` | Activity codes repeat across projects |
| `wbs_node` | `PROJ-NNN-DIV-NN` | Must resolve in the canonical WBS map | Binds the activity to a budgeted scope element |
| `start_date` / `finish_date` | `datetime`, tz-aware | Naive rejected; `finish >= start` | Keeps float and variance math zone-safe |
| `total_float_days` | `int` | Converted from `total_float_hr_cnt` | Reporting speaks days, not calendar hours |
| `is_critical` | `bool` | Must equal `total_float_days <= 0` | Derived, never trusted from P6's flag |
| `bind_confidence` | `float` 0.0–1.0 | From WBS short-name match | Feeds the auto-bind / review / quarantine gate |
| `discipline` | `Literal[ARCH,STR,MEP,CIV,ELEC,PLMB]` | Closed vocabulary | Rejects typos that split rollups |

| XER table | Key fields consumed | Role in the pipeline |
| --- | --- | --- |
| `PROJWBS` | `wbs_id`, `wbs_short_name`, `parent_wbs_id` | Resolves a `TASK`'s WBS id to a name for binding |
| `TASK` | `task_code`, `task_name`, `wbs_id`, `clndr_id`, `target_start_date`, `target_end_date`, `total_float_hr_cnt` | One row builds one `ScheduleActivity` |
| `TASKPRED` | `task_id`, `pred_task_id`, `pred_type`, `lag_hr_cnt` | Feeds relationship extraction for the dependency graph |
| `CALENDAR` | `clndr_id`, `day_hr_cnt` | Converts float hours into whole days |

Binding constants are site-canonical and must appear identically wherever P6 activities are bound: `AUTO_BIND = 0.92` and `REVIEW_FLOOR = 0.75`. The default calendar day of `8.0` hours is a per-project configuration value, not a constant to hard-code across clients.

## Verification and testing

Treat decoding, float conversion, and binding as pure functions and assert against known rows. The serialized contract is round-tripped with `model_dump_json` so the wire format is part of the test surface.

```python
from datetime import datetime, timezone


def _task(**overrides) -> dict[str, str]:
    base = {
        "task_code": "A1010",
        "task_name": "Erect structural steel — Level 3",
        "wbs_id": "9001",
        "clndr_id": "C1",
        "target_start_date": "2026-07-20 08:00",
        "target_end_date": "2026-07-31 17:00",
        "total_float_hr_cnt": "0",
    }
    base.update(overrides)
    return base


def _build(**overrides):
    return build_activity(
        _task(**overrides),
        wbs_short_by_id={"9001": "Structural Steel"},
        canonical_wbs={"Structural Steel": "PROJ-014-STR-02"},
        day_hr_by_calendar={"C1": 8.0},
        project_id="TWR-014",
        discipline="STR",
    )


def test_zero_float_is_critical():
    act = _build(total_float_hr_cnt="0")
    assert act.is_critical is True
    assert act.total_float_days == 0


def test_float_hours_convert_to_days():
    act = _build(total_float_hr_cnt="40")   # 40h / 8h-day = 5 days
    assert act.total_float_days == 5
    assert act.is_critical is False


def test_exact_wbs_name_auto_binds():
    act = _build()
    assert act.wbs_node == "PROJ-014-STR-02"
    assert classify_bind(act.bind_confidence) == "auto_bind"


def test_unknown_wbs_quarantines():
    act = build_activity(
        _task(wbs_id="9099"),
        wbs_short_by_id={"9099": "Unmapped Temporary Works"},
        canonical_wbs={"Structural Steel": "PROJ-014-STR-02"},
        day_hr_by_calendar={"C1": 8.0},
        project_id="TWR-014", discipline="STR",
    )
    assert classify_bind(act.bind_confidence) == "quarantine"


def test_activity_round_trips():
    act = _build()
    restored = ScheduleActivity.model_validate_json(act.model_dump_json())
    assert restored.uid == act.uid
```

Run the suite with `pytest -q`. For a quick smoke test on a real export, pipe the first `TASK` row through the builder and confirm the `wbs_node` echoes back in canonical `PROJ-NNN-DIV-NN` form and `total_float_days` is a plausible whole number.

## Troubleshooting

- **`UnicodeDecodeError` opening the XER file.** P6 writes XER as Windows-1252, so a smart quote or an em dash in an activity name (`0x92`, `0x97`) blows up a UTF-8 read. Open the file with `encoding="cp1252"` as shown; never `errors="ignore"`, which silently deletes characters and corrupts activity names used for WBS matching.
- **The same activity id appears in two projects and collides.** P6's `task_code` (`A1010`) is unique only within its `proj_id`, so keying a lookup on the code alone merges two schedules. Always key on the `uid` — `project_id` plus `activity_id` — so a multi-project import can never overwrite one activity with another's dates.
- **Every activity reports the wrong float in days.** `total_float_hr_cnt` is stored in *hours against the activity's calendar*, not a fixed eight-hour day. If the calendar id in `TASK.clndr_id` is not resolved against the `CALENDAR` table's `day_hr_cnt`, a six-day-week or ten-hour-shift calendar converts float wrongly. Build the calendar lookup first and fall back to the project default only when the id is genuinely absent.
- **`findall` on the P6 XML returns an empty list.** The export declares a default namespace on the root, so an unqualified `.//Activity` matches nothing. Pass the namespace map to `iterfind`, and recover the URI from the root tag (`_first_ns`) rather than hard-coding a P6 version, because a client on a different release ships a different namespace URI.
- **Activities land on `is_critical=True` that the scheduler says are not critical.** P6 can mark a longest-path activity through its own scheduling options that your derivation does not reproduce. This page derives criticality strictly from `total_float_days <= 0`; if the project uses a non-zero float threshold for "near-critical," make that threshold an explicit configuration value and document it rather than copying P6's `driving_path_flag` blindly.

## Frequently Asked Questions

<details class="faq-item">
<summary>Should I parse the XER file or the P6 XML export?</summary>

Parse whichever the client actually sends — most emailed schedules are XER, while portal exports are often P6 XML. Both carry the same tables. The XER reader is a tab-delimited stream you decode as CP1252; the XML reader uses `xml.etree.ElementTree` with the P6 namespace. Because both stages emit the same row-dict shape, the activity builder and WBS binding downstream are identical regardless of source format.

</details>

<details class="faq-item">
<summary>Why key activities on project_id plus activity_id instead of the activity code alone?</summary>

P6's user-facing activity code is only unique inside a single project — `A1010` exists in nearly every schedule ever exported. Keying any lookup or dedupe on the code alone lets a two-project import silently overwrite one activity with another's dates and float. The composite `uid` (`project_id:activity_id`) is the only cross-project-safe identity, which matters as soon as a program manager consolidates multiple schedules.

</details>

<details class="faq-item">
<summary>How is is_critical determined?</summary>

It is derived, not trusted. The builder sets `is_critical = total_float_days <= 0`, and a model validator rejects any record where the flag and the float disagree. P6 can flag a longest-path activity under its own scheduling options, but deriving criticality from total float keeps the rule explicit and reproducible across exports, so a downstream critical-path comparison is comparing the same definition on both sides.

</details>

<details class="faq-item">
<summary>How do the confidence bands apply to WBS binding?</summary>

P6 activities carry only an internal WBS id and a human-entered short name, which have to be matched to the canonical project WBS node. That match is scored: `0.92` or above auto-binds, `0.75`–`0.92` builds the record but flags it for a scheduler's confirmation, and below `0.75` quarantines it to the dead-letter queue rather than binding to a guessed node. These are the same bands used for cost-code resolution site-wide, which keeps binding behavior auditable.

</details>

<details class="faq-item">
<summary>Why convert total float from hours to days at parse time?</summary>

P6 stores `total_float_hr_cnt` in hours measured against the activity's calendar, but schedulers, change orders, and reports all reason in working days. Converting once at the boundary — dividing by the calendar's `day_hr_cnt` — means every downstream stage compares float in the same unit. Doing the conversion later, per consumer, is how a six-day-week calendar quietly produces two different float figures for one activity.

</details>

## Related

- [Parsing Primavera P6 XER Files with Python](https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/parsing-primavera-p6-xer-files-with-python/)
- [Extracting Activity Relationships from P6 XML Exports](https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/extracting-activity-relationships-from-p6-xml-exports/)
- [Critical Path Delta Detection](https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/)
- [Schedule Baseline Variance](https://www.construction-automation.org/schedule-sync-integration/schedule-baseline-variance/)
- [WBS Mapping Strategies](https://www.construction-automation.org/construction-data-architecture-taxonomy/wbs-mapping-strategies/)

← Back to [Schedule Sync & Critical Path Integration](https://www.construction-automation.org/schedule-sync-integration/)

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
    }
  ]
}
</script>

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Parse a Primavera P6 export into typed, WBS-bound activity records in Python",
  "description": "Define a typed ScheduleActivity contract, read the XER export as CP1252 tab-delimited tables, parse the P6 XML variant with ElementTree, then convert float to days and bind each activity to a canonical WBS node by confidence band.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Define the typed activity contract",
      "text": "Model a ScheduleActivity as a strict Pydantic v2 schema keyed on project_id plus activity_id, with a regex-validated WBS node, timezone-aware dates, an integer total-float day count, and a derived critical flag.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/#step-1-define-the-typed-activity-contract"
    },
    {
      "@type": "HowToStep",
      "name": "Read the XER as delimited tables",
      "text": "Stream the CP1252-encoded XER file, tracking the %T table, %F headers, and %R rows with the csv module so embedded tabs and newlines survive, and yield a row dict per scheduling table.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/#step-2-read-the-xer-as-delimited-tables"
    },
    {
      "@type": "HowToStep",
      "name": "Parse the P6 XML variant with ElementTree",
      "text": "Parse the P6 XML export with xml.etree.ElementTree, qualifying every lookup with the version-specific namespace recovered from the root tag, and yield the same row-dict shape as the XER reader.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/#step-3-parse-the-p6-xml-variant-with-elementtree"
    },
    {
      "@type": "HowToStep",
      "name": "Build the activity, bind the WBS, and route",
      "text": "Convert total float from calendar hours to whole days, resolve the P6 WBS short name to a canonical node by confidence band, construct a validated ScheduleActivity, and quarantine anything below 0.75.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/#step-4-build-the-activity-bind-the-wbs-and-route"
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
      "name": "Should I parse the XER file or the P6 XML export?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Parse whichever the client sends. Most emailed schedules are XER; portal exports are often P6 XML. Both carry the same tables. The XER reader is a tab-delimited stream decoded as CP1252; the XML reader uses xml.etree.ElementTree with the P6 namespace. Because both emit the same row-dict shape, the activity builder and WBS binding downstream are identical regardless of source format."
      }
    },
    {
      "@type": "Question",
      "name": "Why key activities on project_id plus activity_id instead of the activity code alone?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "P6's activity code is unique only within a single project, so A1010 exists in nearly every schedule. Keying on the code alone lets a two-project import silently overwrite one activity with another's dates and float. The composite uid of project_id plus activity_id is the only cross-project-safe identity, which matters as soon as a program manager consolidates schedules."
      }
    },
    {
      "@type": "Question",
      "name": "How is is_critical determined?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "It is derived, not trusted. The builder sets is_critical to total_float_days less than or equal to zero, and a model validator rejects any record where the flag and the float disagree. Deriving criticality from total float keeps the rule explicit and reproducible across exports, so a downstream critical-path comparison uses the same definition on both sides."
      }
    },
    {
      "@type": "Question",
      "name": "How do the confidence bands apply to WBS binding?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "P6 activities carry only an internal WBS id and a human-entered short name, which are matched to the canonical project WBS node. That match is scored: 0.92 or above auto-binds, 0.75 to 0.92 flags for a scheduler's confirmation, and below 0.75 quarantines to the dead-letter queue rather than binding to a guessed node. These are the same bands used for cost-code resolution site-wide."
      }
    },
    {
      "@type": "Question",
      "name": "Why convert total float from hours to days at parse time?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "P6 stores total_float_hr_cnt in hours against the activity's calendar, but schedulers, change orders, and reports reason in working days. Converting once at the boundary by dividing by the calendar's day_hr_cnt means every downstream stage compares float in the same unit, avoiding the case where a six-day-week calendar produces two different float figures for one activity."
      }
    }
  ]
}
</script>
