#!/usr/bin/env python3
from __future__ import annotations

import argparse
import csv
import json
import re
import shutil
from pathlib import Path
from typing import Any

import pdfplumber
from bs4 import BeautifulSoup


SESSION_DIRS = [
    "Weekend",
    "Free Practice 1",
    "Free Practice 2",
    "Free Practice 3",
    "Sprint Qualifying",
    "Sprint",
    "Qualifying",
    "Race",
    "FIA Communications",
    "Press Conferences",
]

TIME_RE = re.compile(r"^\d+:\d{2}\.\d{3}$")
CLOCK_RE = re.compile(r"^\d{2}:\d{2}:\d{2}$")
FLOAT_RE = re.compile(r"^\d+(?:\.\d+)?$")
PAGE_RE = re.compile(r"^Page \d+ of \d+$")

COPYRIGHT_PREFIXES = (
    "© ",
    "The F1 FORMULA 1 logo",
    "Formula 1 company.",
    "No part of these",
    "daily press and regular printed publications",
    "results/data relate and provided that the copyright symbol",
    "l’Automobile. All rights reserved.",
    "Weather Data Supplied by FIA",
    "Timekeeper:",
    "Confidential Information for Formula 1 Teams Only",
)


def slugify(value: str) -> str:
    value = value.strip().lower()
    value = re.sub(r"[^a-z0-9]+", "_", value)
    return value.strip("_") or "item"


def ensure_dir(path: Path) -> None:
    path.mkdir(parents=True, exist_ok=True)


def write_json(path: Path, payload: object) -> None:
    path.write_text(json.dumps(payload, indent=2, ensure_ascii=True) + "\n", encoding="utf-8")


def write_csv_rows(path: Path, rows: list[dict[str, Any]]) -> None:
    if not rows:
        return
    fieldnames = list(rows[0].keys())
    for row in rows[1:]:
        for key in row.keys():
            if key not in fieldnames:
                fieldnames.append(key)
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)


def clean_cell(value: str | None) -> str:
    return re.sub(r"\s+", " ", (value or "").replace("\n", " ")).strip()


def normalize_table(table: list[list[str | None]]) -> list[list[str]]:
    cleaned: list[list[str]] = []
    for row in table:
        values = [clean_cell(cell) for cell in row]
        if any(values):
            cleaned.append(values)
    return cleaned


def extract_pdf_content(raw_path: Path) -> tuple[list[str], list[dict[str, Any]]]:
    text_pages: list[str] = []
    tables: list[dict[str, Any]] = []

    with pdfplumber.open(raw_path) as pdf:
        for page_number, page in enumerate(pdf.pages, start=1):
            page_text = (page.extract_text() or "").strip()
            text_pages.append(page_text)
            for table_index, table in enumerate(page.extract_tables() or [], start=1):
                cleaned = normalize_table(table)
                if not cleaned:
                    continue
                tables.append(
                    {
                        "page": page_number,
                        "table_index": table_index,
                        "row_count": len(cleaned),
                        "column_count": max(len(row) for row in cleaned),
                        "rows": cleaned,
                    }
                )

    return text_pages, tables


def useful_lines(text: str) -> list[str]:
    lines: list[str] = []
    for raw_line in text.splitlines():
        line = clean_cell(raw_line)
        if not line or PAGE_RE.match(line):
            continue
        if any(line.startswith(prefix) for prefix in COPYRIGHT_PREFIXES):
            continue
        if line == "TRACK":
            continue
        lines.append(line)
    return lines


def split_driver_and_team(tokens: list[str]) -> tuple[str, str]:
    if len(tokens) < 4:
        raise ValueError(f"Unable to split driver/team from tokens: {tokens}")
    driver = " ".join(tokens[0:2])
    team = " ".join(tokens[2:])
    return driver, team


def parse_standard_classification(lines: list[str]) -> dict[str, Any] | None:
    header_index = next((i for i, line in enumerate(lines) if line.startswith("NO DRIVER")), None)
    if header_index is None:
        return None

    title = next((line for line in lines if "Classification" in line), "Classification")
    rows: list[dict[str, Any]] = []
    for line in lines[header_index + 1 :]:
        if line.startswith(("POLE POSITION LAP", "FASTEST LAP", "NOT CLASSIFIED")):
            break
        if not re.match(r"^\d+\s+\d+\s+", line):
            continue
        tokens = line.split()
        gap = ""
        interval = ""
        session_time_idx = next((i for i in range(4, len(tokens)) if TIME_RE.match(tokens[i])), None)
        if session_time_idx is None:
            continue
        pos, car_no = tokens[0], tokens[1]
        driver = " ".join(tokens[2:4])
        team = " ".join(tokens[4:session_time_idx])
        tail = tokens[session_time_idx:]
        if len(tail) < 4:
            continue
        session_time = tail[0]
        laps = tail[1]
        kmh = tail[-2]
        time_of_day = tail[-1]
        middle = tail[2:-2]
        if len(middle) >= 1:
            gap = middle[0]
        if len(middle) >= 2:
            interval = middle[1]
        rows.append(
            {
                "position": pos,
                "car_no": car_no,
                "driver": driver,
                "team": team,
                "session_time": session_time,
                "laps": laps,
                "gap": gap,
                "interval": interval,
                "kmh": kmh,
                "time_of_day": time_of_day,
            }
        )

    if not rows:
        return None

    return {"kind": "session_classification", "title": title, "rows": rows}


def parse_qualifying_classification(lines: list[str]) -> dict[str, Any] | None:
    header_index = next((i for i, line in enumerate(lines) if line.startswith("NO DRIVER")), None)
    if header_index is None:
        return None

    rows: list[dict[str, Any]] = []
    extras: dict[str, Any] = {}

    for line in lines[header_index + 1 :]:
        if line == "POLE POSITION LAP":
            extras["pole_position_lap"] = None
            continue
        if line == "FASTEST LAP":
            extras["fastest_lap"] = None
            continue
        if "pole_position_lap" in extras and extras["pole_position_lap"] is None:
            tokens = line.split()
            if len(tokens) >= 6 and tokens[-1] == "KM/H" and TIME_RE.match(tokens[-3]):
                extras["pole_position_lap"] = {
                    "car_no": tokens[0],
                    "driver": " ".join(tokens[1:3]),
                    "team": " ".join(tokens[3:-3]),
                    "lap_time": tokens[-3],
                    "average_speed_kmh": tokens[-2],
                }
            continue
        if "fastest_lap" in extras and extras["fastest_lap"] is None:
            tokens = line.split()
            if len(tokens) >= 6 and tokens[-1] == "KM/H" and TIME_RE.match(tokens[-3]):
                extras["fastest_lap"] = {
                    "car_no": tokens[0],
                    "driver": " ".join(tokens[1:3]),
                    "team": " ".join(tokens[3:-3]),
                    "lap_time": tokens[-3],
                    "average_speed_kmh": tokens[-2],
                }
            continue
        if extras.get("pole_position_lap") is None and re.match(r"^\d+\s+\d+\s+", line):
            tokens = line.split()
            first_time_idx = next((i for i in range(4, len(tokens)) if TIME_RE.match(tokens[i])), None)
            if first_time_idx is None:
                continue
            driver = " ".join(tokens[2:4])
            team = " ".join(tokens[4:first_time_idx])
            q_times = tokens[first_time_idx:]
            rows.append(
                {
                    "position": tokens[0],
                    "car_no": tokens[1],
                    "driver": driver,
                    "team": team,
                    "q1_time": q_times[0],
                    "q1_laps": q_times[1],
                    "percent": q_times[2],
                    "q1_time_of_day": q_times[3],
                    "q2_time": q_times[4] if len(q_times) >= 7 else "",
                    "q2_laps": q_times[5] if len(q_times) >= 7 else "",
                    "q2_time_of_day": q_times[6] if len(q_times) >= 7 else "",
                    "q3_time": q_times[7] if len(q_times) >= 10 else "",
                    "q3_laps": q_times[8] if len(q_times) >= 10 else "",
                    "q3_time_of_day": q_times[9] if len(q_times) >= 10 else "",
                }
            )
            continue
    if not rows:
        return None

    return {"kind": "qualifying_classification", "rows": rows, **extras}


def parse_race_classification(lines: list[str]) -> dict[str, Any] | None:
    header_index = next((i for i, line in enumerate(lines) if line.startswith("NO DRIVER")), None)
    if header_index is None:
        return None

    results: list[dict[str, Any]] = []
    fastest_lap: dict[str, Any] | None = None
    mode = "classified"

    for line in lines[header_index + 1 :]:
        if line == "NOT CLASSIFIED":
            mode = "not_classified"
            continue
        if line == "FASTEST LAP":
            mode = "fastest_lap"
            continue
        if mode == "fastest_lap":
            tokens = line.split()
            if len(tokens) >= 8 and TIME_RE.match(tokens[-5]):
                fastest_lap = {
                    "car_no": tokens[0],
                    "driver": " ".join(tokens[1:3]),
                    "team": " ".join(tokens[3:-5]),
                    "lap_time": tokens[-5],
                    "lap": tokens[-2],
                    "average_speed_kmh": tokens[-1],
                }
            break
        if not re.match(r"^\d+\s+\d+\s+", line):
            continue
        tokens = line.split()
        laps_idx = next(
            (
                i
                for i in range(4, len(tokens) - 1)
                if tokens[i].isdigit()
                and (
                    re.match(r"^\d+:\d{2}(?::\d{2})?\.\d{3}$", tokens[i + 1])
                    or tokens[i + 1] in {"DNF", "DNS"}
                )
            ),
            None,
        )
        if laps_idx is None:
            continue
        pos = tokens[0]
        car_no = tokens[1]
        driver = " ".join(tokens[2:4])
        team = " ".join(tokens[4:laps_idx])
        rest_tokens = tokens[laps_idx:]
        laps = rest_tokens[0]
        race_time = rest_tokens[1]
        remainder = rest_tokens[2:]
        if mode == "classified":
            pts = remainder[-1] if remainder and remainder[-1].isdigit() else ""
            remainder = remainder[:-1] if pts else remainder
            gap = ""
            interval = ""
            kmh = ""
            fastest = ""
            on_lap = ""
            if len(remainder) >= 3 and FLOAT_RE.match(remainder[-3]) and TIME_RE.match(remainder[-2]) and remainder[-1].isdigit():
                kmh = remainder[-3]
                fastest = remainder[-2]
                on_lap = remainder[-1]
                remainder = remainder[:-3]
            middle = remainder
            if len(middle) == 1:
                gap = middle[0]
            elif len(middle) == 2:
                if middle[1] in {"LAP", "LAPS"}:
                    gap = " ".join(middle)
                else:
                    gap, interval = middle
            elif len(middle) == 3:
                gap = " ".join(middle[:2])
                interval = middle[2]
            elif len(middle) >= 4:
                gap = " ".join(middle[:2])
                interval = " ".join(middle[2:])
            status = "classified"
        else:
            pts = ""
            status = "not_classified"
            gap = ""
            interval = ""
            kmh = ""
            fastest = ""
            on_lap = ""
            if len(remainder) >= 3 and FLOAT_RE.match(remainder[-3]) and TIME_RE.match(remainder[-2]):
                kmh = remainder[-3]
                fastest = remainder[-2]
                if remainder[-1].isdigit():
                    on_lap = remainder[-1]
                    remainder = remainder[:-3]
                else:
                    remainder = remainder[:-2]
            middle = remainder
            if len(middle) == 1:
                gap = middle[0]
            elif len(middle) == 2:
                gap = " ".join(middle)
            elif len(middle) >= 3:
                gap = " ".join(middle[:2])
                interval = " ".join(middle[2:])

        results.append(
            {
                "classification_status": status,
                "position": pos,
                "car_no": car_no,
                "driver": driver,
                "team": team,
                "laps": laps,
                "race_time": race_time,
                "gap": gap,
                "interval": interval,
                "kmh": kmh,
                "fastest_lap": fastest,
                "fastest_lap_on": on_lap,
                "points": pts,
            }
        )

    if not results:
        return None

    return {"kind": "race_classification", "rows": results, "fastest_lap_summary": fastest_lap}


def parse_fastest_laps(lines: list[str]) -> dict[str, Any] | None:
    header_index = next((i for i, line in enumerate(lines) if line.startswith("NO DRIVER")), None)
    if header_index is None:
        return None

    rows: list[dict[str, Any]] = []
    for line in lines[header_index + 1 :]:
        if not re.match(r"^\d+\s+\d+\s+", line):
            continue
        tokens = line.split()
        time_of_day = tokens[-1]
        kmh = tokens[-2]
        if len(tokens) >= 10 and FLOAT_RE.match(tokens[-4]):
            gap = tokens[-4]
            interval = tokens[-3]
            on_lap = tokens[-5]
            lap_time = tokens[-6]
            middle_end = -6
        else:
            gap = ""
            interval = ""
            on_lap = tokens[-3]
            lap_time = tokens[-4]
            middle_end = -4
        driver, team = split_driver_and_team(tokens[2:middle_end])
        rows.append(
            {
                "rank": tokens[0],
                "car_no": tokens[1],
                "driver": driver,
                "team": team,
                "lap_time": lap_time,
                "on_lap": on_lap,
                "gap": gap,
                "interval": interval,
                "kmh": kmh,
                "time_of_day": time_of_day,
            }
        )

    return {"kind": "fastest_laps", "rows": rows} if rows else None


def parse_best_sector_times(lines: list[str]) -> dict[str, Any] | None:
    header_index = next((i for i, line in enumerate(lines) if line.startswith("Sector 1 TIME")), None)
    if header_index is None:
        return None

    rows: list[dict[str, Any]] = []
    for line in lines[header_index + 1 :]:
        tokens = line.split()
        if len(tokens) != 13 or not tokens[0].isdigit():
            continue
        rank = tokens[0]
        rows.extend(
            [
                {
                    "rank": rank,
                    "sector": "sector_1",
                    "car_no": tokens[1],
                    "driver": f"{tokens[2]} {tokens[3]}",
                    "time": tokens[4],
                },
                {
                    "rank": rank,
                    "sector": "sector_2",
                    "car_no": tokens[5],
                    "driver": f"{tokens[6]} {tokens[7]}",
                    "time": tokens[8],
                },
                {
                    "rank": rank,
                    "sector": "sector_3",
                    "car_no": tokens[9],
                    "driver": f"{tokens[10]} {tokens[11]}",
                    "time": tokens[12],
                },
            ]
        )

    return {"kind": "best_sector_times", "rows": rows} if rows else None


def parse_maximum_speeds(lines: list[str]) -> dict[str, Any] | None:
    header_index = next((i for i, line in enumerate(lines) if line.startswith("SPEED TRAP")), None)
    if header_index is None:
        return None

    points = ["speed_trap", "finish_line", "intermediate_1", "intermediate_2"]
    rows: list[dict[str, Any]] = []

    for line in lines[header_index + 1 :]:
        tokens = line.split()
        if len(tokens) != 17 or not tokens[0].isdigit():
            continue
        rank = tokens[0]
        for offset, point in enumerate(points):
            start = 1 + (offset * 4)
            rows.append(
                {
                    "rank": rank,
                    "measurement_point": point,
                    "car_no": tokens[start],
                    "driver": f"{tokens[start + 1]} {tokens[start + 2]}",
                    "speed_kmh": tokens[start + 3],
                }
            )

    return {"kind": "maximum_speeds", "rows": rows} if rows else None


def parse_race_control_messages(lines: list[str]) -> dict[str, Any] | None:
    header_index = next((i for i, line in enumerate(lines) if line == "TIME MESSAGE"), None)
    if header_index is None:
        return None

    rows: list[dict[str, Any]] = []
    for line in lines[header_index + 1 :]:
        match = re.match(r"^(?P<time>\d{2}:\d{2})\s+(?P<message>.+)$", line)
        if match:
            rows.append(match.groupdict())

    return {"kind": "race_control_messages", "rows": rows} if rows else None


def parse_on_track_analysis(lines: list[str]) -> dict[str, Any] | None:
    title_index = next((i for i, line in enumerate(lines) if line.endswith("On Track Analysis")), None)
    if title_index is None:
        return None

    rows: list[dict[str, Any]] = []
    current_drivers: dict[str, str] = {}
    stint_counts: dict[str, int] = {}

    for line in lines[title_index + 1 :]:
        if line == "TRANSPONDER PIT EXIT LAPS PIT ENTRY TRANSPONDER PIT EXIT LAPS PIT ENTRY":
            continue
        pair_match = re.match(r"^(?P<car1>\d+)\s+(?P<driver1>\S+\s+\S+)\s+(?P<car2>\d+)\s+(?P<driver2>\S+\s+\S+)$", line)
        if pair_match:
            current_drivers[pair_match.group("car1")] = pair_match.group("driver1")
            current_drivers[pair_match.group("car2")] = pair_match.group("driver2")
            continue
        tokens = line.split()
        if len(tokens) not in {4, 8} or not tokens[0].isdigit():
            continue
        for chunk_start in range(0, len(tokens), 4):
            car_no, pit_exit, laps, pit_entry = tokens[chunk_start : chunk_start + 4]
            driver = current_drivers.get(car_no, "")
            stint_counts[car_no] = stint_counts.get(car_no, 0) + 1
            rows.append(
                {
                    "car_no": car_no,
                    "driver": driver,
                    "stint_number": stint_counts[car_no],
                    "pit_exit": pit_exit,
                    "laps": laps,
                    "pit_entry": pit_entry,
                    "stint_complete": str(pit_entry != "INCOMPLETE").lower(),
                }
            )

    return {"kind": "on_track_analysis", "rows": rows} if rows else None


def parse_pit_stop_summary(lines: list[str]) -> dict[str, Any] | None:
    header_index = next((i for i, line in enumerate(lines) if line.startswith("NO DRIVER ENTRANT LAP")), None)
    if header_index is None:
        return None

    rows: list[dict[str, Any]] = []
    for line in lines[header_index + 1 :]:
        if not re.match(r"^\d+\s+\S+\s+\S+\s+", line):
            continue
        tokens = line.split()
        lap = tokens[-5]
        time_of_day = tokens[-4]
        stop_number = tokens[-3]
        stop_duration = tokens[-2]
        total_pit_time = tokens[-1]
        driver, team = split_driver_and_team(tokens[1:-5])
        rows.append(
            {
                "car_no": tokens[0],
                "driver": driver,
                "team": team,
                "lap": lap,
                "time_of_day": time_of_day,
                "stop_number": stop_number,
                "stop_duration": stop_duration,
                "total_pit_time": total_pit_time,
            }
        )

    return {"kind": "pit_stop_summary", "rows": rows} if rows else None


def parse_weather_report(lines: list[str]) -> dict[str, Any] | None:
    if not any("Weather Report" in line for line in lines):
        return None

    text = "\n".join(lines)
    report = {
        "kind": "weather_report",
        "report_title": next((line for line in lines if "Weather Report" in line), ""),
    }
    patterns = {
        "air_pressure_max_mbar": r"Maximum:\s*([0-9.]+)\s*mBars Minimum:\s*[0-9.]+\s*mBars",
        "air_pressure_min_mbar": r"Maximum:\s*[0-9.]+\s*mBars Minimum:\s*([0-9.]+)\s*mBars",
        "wind_speed_max_ms": r"WIND SPEED WIND DIRECTION\s+Maximum:\s*([0-9.]+)\s*m/s Minimum:\s*[0-9.]+\s*m/s",
        "wind_speed_min_ms": r"WIND SPEED WIND DIRECTION\s+Maximum:\s*[0-9.]+\s*m/s Minimum:\s*([0-9.]+)\s*m/s",
        "humidity_max_pct": r"Maximum:\s*([0-9.]+)% Minimum:\s*[0-9.]+%",
        "humidity_min_pct": r"Maximum:\s*[0-9.]+% Minimum:\s*([0-9.]+)%",
        "air_temp_max_c": r"Air Maximum:\s*([0-9.]+)°C Air Minimum:\s*[0-9.]+°C",
        "air_temp_min_c": r"Air Maximum:\s*[0-9.]+°C Air Minimum:\s*([0-9.]+)°C",
        "track_temp_max_c": r"Track Maximum:\s*([0-9.]+)°C Track Minimum:\s*[0-9.]+°C",
        "track_temp_min_c": r"Track Maximum:\s*[0-9.]+°C Track Minimum:\s*([0-9.]+)°C",
    }
    for key, pattern in patterns.items():
        match = re.search(pattern, text)
        if match:
            report[key] = match.group(1)

    return report


def parse_html_article(raw_path: Path, processed_dir: Path) -> dict[str, Any]:
    html = raw_path.read_text(encoding="utf-8")
    soup = BeautifulSoup(html, "lxml")

    title = soup.title.get_text(" ", strip=True) if soup.title else raw_path.stem
    headings = [node.get_text(" ", strip=True) for node in soup.find_all(["h1", "h2", "h3"]) if node.get_text(" ", strip=True)]
    paragraphs = [node.get_text(" ", strip=True) for node in soup.find_all("p") if node.get_text(" ", strip=True)]
    article_title = headings[0] if headings else title

    slug = slugify(raw_path.stem)
    text_file = processed_dir / f"{slug}.txt"
    text_file.write_text("\n\n".join([article_title] + paragraphs).strip() + "\n", encoding="utf-8")

    normalized = {
        "kind": "html_article",
        "title": title,
        "article_title": article_title,
        "headings": headings,
        "paragraph_count": len(paragraphs),
        "paragraphs": paragraphs,
    }
    normalized_name = f"{slug}_normalized.json"
    write_json(processed_dir / normalized_name, normalized)

    manifest = {
        "source_file": raw_path.name,
        "source_type": "html",
        "text_file": text_file.name,
        "normalized_json": normalized_name,
        "title": title,
        "article_title": article_title,
    }
    write_json(processed_dir / f"{slug}.json", manifest)
    return manifest


def select_parser(base_name: str) -> Any:
    if "raceprovisionalclassification" in base_name:
        return parse_race_classification
    if "qualifyingsessionprovisionalclassification" in base_name:
        return parse_qualifying_classification
    if base_name.endswith("classification_v01") or "sessionclassification" in base_name:
        return parse_standard_classification
    if "fastestlaps" in base_name:
        return parse_fastest_laps
    if "bestsectortimes" in base_name:
        return parse_best_sector_times
    if "maximumspeeds" in base_name:
        return parse_maximum_speeds
    if "racecontrolmessages" in base_name:
        return parse_race_control_messages
    if "ontrackanalysis" in base_name:
        return parse_on_track_analysis
    if "pitstopsummary" in base_name:
        return parse_pit_stop_summary
    if "weatherreport" in base_name:
        return parse_weather_report
    return None


def build_pdf_manifest(raw_path: Path, processed_dir: Path) -> dict[str, Any]:
    base_name = raw_path.stem
    text_pages, tables = extract_pdf_content(raw_path)
    lines = useful_lines("\n".join(text_pages))
    cleaned_text = "\n".join(lines).strip() + "\n"

    text_file = processed_dir / f"{base_name}.txt"
    text_file.write_text(cleaned_text, encoding="utf-8")

    manifest: dict[str, Any] = {
        "source_file": raw_path.name,
        "source_type": "pdf",
        "page_count": len(text_pages),
        "text_file": text_file.name,
        "raw_table_count": len(tables),
    }

    if tables:
        tables_name = f"{base_name}_tables.json"
        write_json(processed_dir / tables_name, {"tables": tables})
        manifest["raw_tables_json"] = tables_name

        max_width = max(table["column_count"] for table in tables)
        combined_rows: list[dict[str, Any]] = []
        for table in tables:
            for row_index, row in enumerate(table["rows"], start=1):
                padded = row + [""] * (max_width - len(row))
                combined_rows.append(
                    {
                        "source_page": table["page"],
                        "source_table": table["table_index"],
                        "source_row": row_index,
                        **{f"col_{i+1}": value for i, value in enumerate(padded)},
                    }
                )
        combined_name = f"{base_name}_rows.csv"
        write_csv_rows(processed_dir / combined_name, combined_rows)
        manifest["raw_rows_csv"] = combined_name

    parser = select_parser(base_name)
    normalized_payload = parser(lines) if parser else None
    if normalized_payload:
        normalized_name = f"{base_name}_normalized.json"
        write_json(processed_dir / normalized_name, normalized_payload)
        manifest["normalized_json"] = normalized_name
        manifest["normalized_kind"] = normalized_payload["kind"]

        normalized_rows = normalized_payload.get("rows")
        if isinstance(normalized_rows, list) and normalized_rows and isinstance(normalized_rows[0], dict):
            normalized_csv = f"{base_name}_normalized.csv"
            write_csv_rows(processed_dir / normalized_csv, normalized_rows)
            manifest["normalized_csv"] = normalized_csv

    manifest_name = f"{base_name}.json"
    write_json(processed_dir / manifest_name, manifest)
    manifest["manifest_file"] = manifest_name
    return manifest


def summarize_session(session_name: str, manifests: list[dict[str, Any]], processed_dir: Path) -> str:
    lines = [f"# {session_name}", ""]
    pdf_manifests = [item for item in manifests if item["source_type"] == "pdf"]
    html_manifests = [item for item in manifests if item["source_type"] == "html"]
    lines.append(f"- Source files processed: {len(manifests)}")
    lines.append(f"- PDF documents: {len(pdf_manifests)}")
    lines.append(f"- HTML documents: {len(html_manifests)}")
    lines.append("")

    for manifest in manifests:
        lines.append(f"## {manifest['source_file']}")
        lines.append(f"- Type: {manifest['source_type']}")
        if "normalized_kind" in manifest:
            lines.append(f"- Normalized output: `{manifest['normalized_kind']}`")
        if manifest.get("normalized_json"):
            normalized_path = processed_dir / manifest["normalized_json"]
            payload = json.loads(normalized_path.read_text(encoding="utf-8"))
            rows = payload.get("rows", [])
            if payload["kind"] in {"session_classification", "qualifying_classification", "race_classification"} and rows:
                top_rows = rows[:5]
                lines.append("- Top entries:")
                for row in top_rows:
                    if payload["kind"] == "race_classification":
                        lines.append(
                            f"  - P{row['position']} {row['driver']} ({row['team']}) | laps {row['laps']} | gap {row['gap'] or '-'}"
                        )
                    elif payload["kind"] == "qualifying_classification":
                        lines.append(
                            f"  - P{row['position']} {row['driver']} ({row['team']}) | Q3 {row['q3_time'] or '-'} | Q2 {row['q2_time'] or '-'}"
                        )
                    else:
                        lines.append(
                            f"  - P{row['position']} {row['driver']} ({row['team']}) | time {row['session_time']} | laps {row['laps']}"
                        )
            elif payload["kind"] == "weather_report":
                details = []
                for key in ("air_temp_min_c", "air_temp_max_c", "track_temp_min_c", "track_temp_max_c"):
                    if key in payload:
                        details.append(f"{key}={payload[key]}")
                if details:
                    lines.append(f"- Weather summary: {', '.join(details)}")
            elif payload["kind"] == "race_control_messages":
                lines.append(f"- Messages parsed: {len(rows)}")
            elif payload["kind"] == "on_track_analysis":
                lines.append(f"- Stints parsed: {len(rows)}")
            elif payload["kind"] == "pit_stop_summary":
                lines.append(f"- Pit stops parsed: {len(rows)}")
            elif payload["kind"] in {"maximum_speeds", "best_sector_times", "fastest_laps"}:
                lines.append(f"- Rows parsed: {len(rows)}")
        lines.append("")

    return "\n".join(lines).strip() + "\n"


def process_session(session_dir: Path) -> list[dict[str, Any]]:
    raw_dir = session_dir / "Raw"
    processed_dir = session_dir / "Processed"
    if processed_dir.exists():
        shutil.rmtree(processed_dir)
    ensure_dir(processed_dir)

    manifests: list[dict[str, Any]] = []
    if not raw_dir.exists():
        return manifests

    for raw_path in sorted(raw_dir.iterdir()):
        if not raw_path.is_file():
            continue
        if raw_path.suffix.lower() == ".pdf":
            manifests.append(build_pdf_manifest(raw_path, processed_dir))
        elif raw_path.suffix.lower() in {".html", ".htm"}:
            manifests.append(parse_html_article(raw_path, processed_dir))

    session_summary = summarize_session(session_dir.name, manifests, processed_dir)
    (processed_dir / "_session_summary.md").write_text(session_summary, encoding="utf-8")
    write_json(
        processed_dir / "_manifest.json",
        {
            "session": session_dir.name,
            "processed_files": len(manifests),
            "items": manifests,
        },
    )
    return manifests


def process_weekend(weekend_dir: Path) -> dict[str, Any]:
    summary: dict[str, Any] = {"weekend": weekend_dir.name, "sessions": {}}
    for session_name in SESSION_DIRS:
        session_dir = weekend_dir / session_name
        if not session_dir.exists():
            continue
        manifests = process_session(session_dir)
        summary["sessions"][session_name] = {
            "raw_files": len(list((session_dir / "Raw").glob("*"))) if (session_dir / "Raw").exists() else 0,
            "processed_items": len(manifests),
        }

    write_json(weekend_dir / "processed_summary.json", summary)

    lines = [f"# {weekend_dir.name}", ""]
    for session_name, payload in summary["sessions"].items():
        lines.append(f"## {session_name}")
        lines.append(f"- Raw files: {payload['raw_files']}")
        lines.append(f"- Processed items: {payload['processed_items']}")
        lines.append("")
    (weekend_dir / "processed_summary.md").write_text("\n".join(lines).strip() + "\n", encoding="utf-8")
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="Process a weekend folder into structured outputs.")
    parser.add_argument("weekend_dir", type=Path, help="Path to a weekend folder under Sources/")
    args = parser.parse_args()
    process_weekend(args.weekend_dir.resolve())


if __name__ == "__main__":
    main()
