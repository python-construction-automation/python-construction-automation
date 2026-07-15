---
title: "Parsing Primavera P6 XER Files with Python"
description: "Parse a Primavera P6 XER file in Python without silent data loss: decode CP1252, dispatch the %T/%F/%R/%E record markers, and build typed Pydantic ScheduleActivity rows."
slug: parsing-primavera-p6-xer-files-with-python
type: article
breadcrumb: "Parsing P6 XER Files"
datePublished: 2026-07-15
dateModified: 2026-07-15
---

# Parsing Primavera P6 XER Files with Python

The XER file is Primavera P6's native interchange format, and it looks deceptively like a CSV — until a smart quote in an activity name crashes the reader, an embedded tab splits one row into two, or a new P6 version shifts every column by one. This page solves one precise problem: **how to parse an XER export reliably into typed rows without silent data loss**, respecting its versioned header, its `%T`/`%F`/`%R`/`%E` record markers, its tab delimiting, and its Windows-1252 encoding, so that every `TASK`, `PROJWBS`, and `CALENDAR` row survives the trip into a typed record. XER is not one table; it is a stack of relational tables concatenated into a single text file, each announced by a marker line. Get the decoding wrong and the failure is quiet — activity names lose characters, float lands in the wrong column, and nothing raises. This is the reader stage of [Primavera P6 export parsing](https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/) within [schedule sync integration](https://www.construction-automation.org/schedule-sync-integration/), and it targets Python automation builders who need every row to arrive intact and typed.

<figure class="diagram">
<svg class="diagram__svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 820 500" role="img" aria-label="XER parsing flow: an XER export file encoded in CP1252 and tab-delimited is read line by line by a csv reader that dispatches on the record marker. The percent-T marker sets the current table, percent-F captures field headers, percent-R emits a data row, and percent-E ends the file. A percent-R row is zipped with the captured headers into a row dict, which is validated into a typed ScheduleActivity." fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" font-family="system-ui, sans-serif">
  <title>XER record-marker dispatch to typed rows</title>
  <desc>A top-down diagram. An XER export file, CP1252-encoded and tab-delimited, feeds a csv reader that dispatches on the first cell of each line, the record marker. Four marker chips fan out: percent-T sets the current table such as PROJWBS or TASK, percent-F captures the field header list, percent-R emits a data row, and percent-E marks end of file and stops. The percent-R path passes down to a stage that zips the captured headers with the row cells into a row dict, which is then validated into a typed, WBS-bound ScheduleActivity record.</desc>
  <!-- A input -->
  <rect x="290" y="24" width="240" height="52" rx="8" stroke-width="1.5"/>
  <text x="410" y="47" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">XER export file</text>
  <text x="410" y="65" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">CP1252 · tab-delimited · ERMHDR first</text>
  <line x1="410" y1="76" x2="410" y2="102" stroke-width="1.5"/>
  <polygon points="405,102 415,102 410,110" fill="currentColor" stroke="none"/>
  <!-- B dispatch -->
  <rect x="270" y="110" width="280" height="52" rx="8" stroke-width="1.5"/>
  <text x="410" y="133" text-anchor="middle" font-size="12.5" font-weight="600" fill="currentColor" stroke="none">csv.reader over lines</text>
  <text x="410" y="151" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">dispatch on record marker</text>
  <!-- fan out to four chips -->
  <line x1="410" y1="162" x2="125" y2="204" stroke-width="1.5"/>
  <polygon points="122,198 131,202 120,207" fill="currentColor" stroke="none"/>
  <line x1="410" y1="162" x2="315" y2="204" stroke-width="1.5"/>
  <polygon points="311,198 320,201 313,208" fill="currentColor" stroke="none"/>
  <line x1="410" y1="162" x2="505" y2="204" stroke-width="1.5"/>
  <polygon points="500,201 509,198 507,208" fill="currentColor" stroke="none"/>
  <line x1="410" y1="162" x2="695" y2="204" stroke-width="1.5"/>
  <polygon points="690,198 699,202 698,207" fill="currentColor" stroke="none"/>
  <!-- chips -->
  <rect x="40" y="204" width="170" height="66" rx="8" stroke-width="1.5"/>
  <text x="125" y="232" text-anchor="middle" font-size="12.5" font-weight="700" fill="currentColor" stroke="none">%T</text>
  <text x="125" y="252" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">set current table</text>
  <rect x="230" y="204" width="170" height="66" rx="8" stroke-width="1.5"/>
  <text x="315" y="232" text-anchor="middle" font-size="12.5" font-weight="700" fill="currentColor" stroke="none">%F</text>
  <text x="315" y="252" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">capture headers</text>
  <rect x="420" y="204" width="170" height="66" rx="8" stroke="#f59e0b" stroke-width="1.5"/>
  <text x="505" y="232" text-anchor="middle" font-size="12.5" font-weight="700" fill="currentColor" stroke="none">%R</text>
  <text x="505" y="252" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">emit data row</text>
  <rect x="610" y="204" width="170" height="66" rx="8" stroke-width="1.5"/>
  <text x="695" y="232" text-anchor="middle" font-size="12.5" font-weight="700" fill="currentColor" stroke="none">%E</text>
  <text x="695" y="252" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">end of file · stop</text>
  <!-- %R down to row dict -->
  <line x1="505" y1="270" x2="505" y2="316" stroke-width="1.5"/>
  <polygon points="500,316 510,316 505,324" fill="currentColor" stroke="none"/>
  <!-- C row dict -->
  <rect x="345" y="324" width="320" height="52" rx="8" stroke-width="1.5"/>
  <text x="505" y="347" text-anchor="middle" font-size="12.5" font-weight="600" fill="currentColor" stroke="none">zip(headers, cells[1:]) → row dict</text>
  <text x="505" y="365" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">keyed by field name, not position</text>
  <line x1="505" y1="376" x2="505" y2="404" stroke-width="1.5"/>
  <polygon points="500,404 510,404 505,412" fill="currentColor" stroke="none"/>
  <!-- D ScheduleActivity -->
  <rect x="365" y="412" width="280" height="58" rx="8" stroke-width="1.5"/>
  <text x="505" y="436" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor" stroke="none">ScheduleActivity</text>
  <text x="505" y="455" text-anchor="middle" font-size="10.5" fill="currentColor" stroke="none">typed · WBS-bound · validated</text>
</svg>
<figcaption>Each XER line is dispatched on its record marker; only the %R rows, zipped with the header list captured from the preceding %F line, become typed activity records.</figcaption>
</figure>

## Key Rules and Specification

A robust XER reader is a small state machine that reads the file exactly once and enforces the format's contract at every line:

- **The header line is `ERMHDR`.** The first line of every XER file is an `ERMHDR` record carrying the export version, date, and originating database. It is not a table; skip it, or read the version if you branch on P6 releases, but never feed it to a table parser.
- **Four record markers govern state.** `%T <TABLE>` opens a table, `%F <field…>` declares that table's column headers, `%R <value…>` is a data row, and `%E` marks end of file. Any line whose first cell is not one of these is ignored by design.
- **Encoding is Windows-1252, always.** P6 writes XER as `cp1252`, so a UTF-8 read fails on the first smart quote, en dash, or degree sign in an activity name. Decode explicitly as `cp1252`; never suppress the error, which deletes characters silently.
- **It is tab-delimited, but not tab-*split*.** Activity names and notes routinely contain literal tabs and embedded newlines. Use the `csv` module with `delimiter="\t"` and `newline=""` so quoted or multi-line fields stay whole; a bare `str.split("\t")` fabricates phantom columns.
- **Key rows by header name, not index.** A newer P6 version adds columns, so positional access (`cells[7]`) silently reads the wrong field after an upgrade. Zip each `%R` row against the `%F` headers captured for the *current* table and access fields by name.
- **`%E` is authoritative.** Stop at the end marker; treat anything after it as absent rather than parsing trailing bytes.

| Marker | Meaning | Reader action |
|--------|---------|---------------|
| `ERMHDR` | Export version header | Read version or skip; never a table row |
| `%T` | Table declaration | Set current table, clear headers |
| `%F` | Field header list | Capture headers for the current table |
| `%R` | Data row | Zip with headers → typed row dict |
| `%E` | End of file | Stop reading |

## Production Code Example

The reader below streams the file once, dispatches on the record marker, and yields `(table_name, row_dict)` pairs only for the scheduling tables — nothing is held in memory beyond the current headers. Pattern details for the markers follow the standard [Python `re` module documentation](https://docs.python.org/3/library/re.html), though the dispatch here needs only exact string equality.

```python
from __future__ import annotations

import csv
import logging
from collections.abc import Iterator
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field, field_validator

logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)-8s | %(message)s")
logger = logging.getLogger("xer_reader")

WANTED_TABLES = frozenset({"PROJWBS", "TASK", "TASKPRED", "CALENDAR"})


def read_xer_tables(path: Path) -> Iterator[tuple[str, dict[str, str]]]:
    """Stream (table_name, row) pairs from an XER export without data loss.

    XER is CP1252, tab-delimited, with ERMHDR then %T/%F/%R/%E markers. Reading
    with csv (not str.split) preserves embedded tabs and newlines inside fields.
    """
    current_table: str | None = None
    headers: list[str] = []

    with path.open("r", encoding="cp1252", newline="") as fh:
        reader = csv.reader(fh, delimiter="\t")
        for cells in reader:
            if not cells:
                continue
            marker = cells[0]
            if marker == "%T":                 # %T <TABLE_NAME>
                current_table = cells[1] if len(cells) > 1 else None
                headers = []
            elif marker == "%F":               # header row for current table
                headers = cells[1:]
            elif marker == "%R":               # data row
                if current_table in WANTED_TABLES and headers:
                    values = cells[1:]
                    if len(values) != len(headers):
                        # Never guess: a length mismatch is corruption, not a row.
                        logger.warning(
                            "row width mismatch in %s: %d headers, %d values",
                            current_table, len(headers), len(values),
                        )
                        continue
                    yield current_table, dict(zip(headers, values))
            elif marker == "%E":               # explicit end of file
                break
            # ERMHDR and unknown markers fall through untouched, by design.
```

With the stream in hand, building a typed record is a validation step, not more parsing. The `ScheduleActivity` model rejects a naive date or a bad WBS code at construction time, so a malformed `TASK` row raises loudly instead of poisoning a downstream schedule comparison.

```python
Discipline = Literal["ARCH", "STR", "MEP", "CIV", "ELEC", "PLMB"]
WBS_PATTERN = r"^PROJ-\d{3}-(ARCH|STR|MEP|CIV|ELEC|PLMB)-\d{2}$"


class ScheduleActivity(BaseModel):
    project_id: str = Field(min_length=1, max_length=40)
    activity_id: str = Field(min_length=1, max_length=40)   # P6 task_code
    activity_name: str = Field(min_length=1, max_length=240)
    wbs_node: str = Field(pattern=WBS_PATTERN)
    discipline: Discipline
    start_date: datetime
    finish_date: datetime
    total_float_days: int

    @field_validator("start_date", "finish_date")
    @classmethod
    def _tz_aware(cls, v: datetime) -> datetime:
        if v.tzinfo is None:
            raise ValueError("schedule dates must be timezone-aware")
        return v.astimezone(timezone.utc)

    @property
    def is_critical(self) -> bool:
        return self.total_float_days <= 0


def _p6_dt(raw: str) -> datetime:
    # XER date form is 'YYYY-MM-DD HH:MM'; treat P6 clock time as project UTC.
    return datetime.strptime(raw, "%Y-%m-%d %H:%M").replace(tzinfo=timezone.utc)


def build_activity(task: dict[str, str], project_id: str, wbs_node: str,
                   discipline: Discipline, day_hours: float = 8.0) -> ScheduleActivity:
    float_hr = float(task.get("total_float_hr_cnt", "0") or 0.0)
    return ScheduleActivity(
        project_id=project_id,
        activity_id=task["task_code"],
        activity_name=task["task_name"],       # embedded tabs already preserved
        wbs_node=wbs_node,
        discipline=discipline,
        start_date=_p6_dt(task["target_start_date"]),
        finish_date=_p6_dt(task["target_end_date"]),
        total_float_days=int(round(float_hr / day_hours)),
    )


if __name__ == "__main__":
    export = Path("schedule.xer")
    tasks = [row for table, row in read_xer_tables(export) if table == "TASK"]
    logger.info("read %d TASK rows", len(tasks))
    if tasks:
        act = build_activity(tasks[0], project_id="TWR-014",
                             wbs_node="PROJ-014-STR-02", discipline="STR")
        print(act.model_dump_json(indent=2))
```

## Common Mistakes and Gotchas

**Opening the file as UTF-8.** The default `open()` codec is UTF-8, and the first Windows-1252 smart quote (`0x92`) in an activity name raises `UnicodeDecodeError`. The reflex fix — `errors="ignore"` — is worse: it deletes the offending byte, so `"Owner's steel"` becomes `"Owners steel"` and the WBS name match downstream quietly degrades. Always decode as `cp1252` and let genuinely corrupt files fail.

**Splitting on tabs by hand.** `line.split("\t")` looks equivalent to a CSV read until an activity name contains a literal tab or a note field spans two lines. Then one logical row becomes two malformed ones, every subsequent column shifts, and float lands under the wrong header — with no exception raised. The `csv` reader with `newline=""` is what keeps multi-line and tab-bearing fields intact.

**Reading fields by position.** Hard-coding `cells[7]` for `total_float_hr_cnt` works until the client upgrades P6 and a new column appears earlier in the `%F` list. Every positional index after it now points one field left, and the import reads plausible-but-wrong data. Zipping each `%R` row against the `%F` headers for its table makes the reader immune to column additions — the field is fetched by name or it is absent.

## Where This Fits in the Pipeline

This reader is the front door of [Primavera P6 export parsing](https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/): it turns the raw XER stack of tables into the row dicts every later stage consumes. The `TASK` rows it yields become typed activities and bind to a canonical WBS node; the `TASKPRED` rows it surfaces are handed to [extracting activity relationships](https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/extracting-activity-relationships-from-p6-xml-exports/), which rebuilds the dependency graph from predecessor and successor links. Once activities and relationships are typed, the resolved records feed [critical path delta detection](https://www.construction-automation.org/schedule-sync-integration/critical-path-delta-detection/), where two schedule updates are compared for float and longest-path movement. Because this stage keys every row by header name and preserves every character, the comparison downstream is trustworthy — nothing it sees was silently dropped at the boundary.

## Frequently Asked Questions

<details class="faq-item">
<summary>Why is the XER file encoded in CP1252 rather than UTF-8?</summary>

XER is an older interchange format written by a Windows application, so P6 emits it as Windows-1252 (`cp1252`). Activity names carry smart quotes, en dashes, and degree signs from that code page. Opening the file as UTF-8 raises `UnicodeDecodeError` on the first such byte, and suppressing the error deletes characters. Decoding explicitly as `cp1252` is the only lossless option.

</details>

<details class="faq-item">
<summary>What do the %T, %F, %R, and %E markers mean?</summary>

They are XER's record-type markers on the first tab-delimited cell of each line. `%T` opens a table and names it, `%F` declares that table's column headers, `%R` is a data row for the current table, and `%E` marks the end of the file. A reader tracks the current table and its headers as it streams, zipping each `%R` row against the most recent `%F` header list.

</details>

<details class="faq-item">
<summary>Why use the csv module instead of splitting on tabs?</summary>

P6 activity names and notes contain literal tabs and embedded newlines. A bare `str.split("\t")` turns one such row into several malformed ones and shifts every downstream column, with no error raised. The `csv` reader with `delimiter="\t"` and `newline=""` treats those characters as field content, so each logical row survives intact and stays aligned with its headers.

</details>

<details class="faq-item">
<summary>How do I stay compatible when P6 adds columns in a new version?</summary>

Never read fields by numeric index. Each table declares its own `%F` header row, so zipping the `%R` values against those headers gives a dict keyed by field name. When a newer P6 release inserts a column, the header list grows and your `row["total_float_hr_cnt"]` still resolves correctly, whereas a positional `cells[7]` would silently read the neighbouring field.

</details>

<details class="faq-item">
<summary>What should happen when a row's width does not match its headers?</summary>

Treat it as corruption, not data. If a `%R` row has a different number of values than its table's `%F` headers, the reader logs a warning and skips the row rather than zipping a misaligned dict that would place float under the wrong key. Silent best-effort alignment is exactly how bad schedule data reaches a change-order calculation undetected.

</details>

## Related

- [Primavera P6 Export Parsing](https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/)
- [Extracting Activity Relationships from P6 XML Exports](https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/extracting-activity-relationships-from-p6-xml-exports/)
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
      "name": "Parsing Primavera P6 XER Files with Python",
      "item": "https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/parsing-primavera-p6-xer-files-with-python/"
    }
  ]
}
</script>

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Parse a Primavera P6 XER file into typed rows with Python",
  "description": "Decode the CP1252 XER export, dispatch the ERMHDR header and %T/%F/%R/%E record markers with the csv module, zip each row against its table headers, and validate into a typed ScheduleActivity.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Stream the XER with a marker state machine",
      "text": "Open the file as CP1252 with the csv module, tracking the current %T table and its %F headers, emitting a row dict per %R line and stopping at %E while ignoring the ERMHDR header.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/parsing-primavera-p6-xer-files-with-python/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Key rows by header name",
      "text": "Zip each %R value list against the %F headers captured for the current table so fields are accessed by name and a new P6 column never shifts positional reads.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/parsing-primavera-p6-xer-files-with-python/#production-code-example"
    },
    {
      "@type": "HowToStep",
      "name": "Validate into a typed activity",
      "text": "Construct a Pydantic v2 ScheduleActivity from a TASK row, rejecting naive dates and malformed WBS codes and converting float hours to whole days.",
      "url": "https://www.construction-automation.org/schedule-sync-integration/primavera-p6-export-parsing/parsing-primavera-p6-xer-files-with-python/#production-code-example"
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
      "name": "Why is the XER file encoded in CP1252 rather than UTF-8?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "XER is an older interchange format written by a Windows application, so P6 emits it as Windows-1252. Activity names carry smart quotes, en dashes, and degree signs from that code page. Opening the file as UTF-8 raises UnicodeDecodeError on the first such byte, and suppressing the error deletes characters. Decoding explicitly as cp1252 is the only lossless option."
      }
    },
    {
      "@type": "Question",
      "name": "What do the %T, %F, %R, and %E markers mean?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "They are XER record-type markers on the first tab-delimited cell of each line. %T opens a table and names it, %F declares that table's column headers, %R is a data row for the current table, and %E marks the end of file. A reader tracks the current table and its headers as it streams, zipping each %R row against the most recent %F header list."
      }
    },
    {
      "@type": "Question",
      "name": "Why use the csv module instead of splitting on tabs?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "P6 activity names and notes contain literal tabs and embedded newlines. A bare str.split on tab turns one such row into several malformed ones and shifts every downstream column, with no error raised. The csv reader with a tab delimiter and newline empty-string treats those characters as field content, so each logical row survives intact and stays aligned with its headers."
      }
    },
    {
      "@type": "Question",
      "name": "How do I stay compatible when P6 adds columns in a new version?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Never read fields by numeric index. Each table declares its own %F header row, so zipping the %R values against those headers gives a dict keyed by field name. When a newer P6 release inserts a column, the header list grows and a lookup by field name still resolves correctly, whereas a positional index would silently read the neighbouring field."
      }
    },
    {
      "@type": "Question",
      "name": "What should happen when a row's width does not match its headers?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Treat it as corruption, not data. If a %R row has a different number of values than its table's %F headers, the reader logs a warning and skips the row rather than zipping a misaligned dict that would place float under the wrong key. Silent best-effort alignment is how bad schedule data reaches a change-order calculation undetected."
      }
    }
  ]
}
</script>
