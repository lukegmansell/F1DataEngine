#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from dataclasses import dataclass
from datetime import date, datetime
from pathlib import Path
from typing import Any
from urllib.parse import urljoin, urlparse
from urllib.request import Request, urlopen

from bs4 import BeautifulSoup, Tag


ROOT = Path(__file__).resolve().parents[1]
SOURCES_DIR = ROOT / "Sources"
FIA_BASE = "https://www.fia.com"
USER_AGENT = "Mozilla/5.0 (Codex F1 Weekend Sync)"
SEASON_PAGE = (
    "https://www.fia.com/events/fia-formula-one-world-championship/"
    "season-2026/2026-fia-formula-one-world-championship"
)
MONTHS = {
    "Jan": 1,
    "Feb": 2,
    "Mar": 3,
    "Apr": 4,
    "May": 5,
    "Jun": 6,
    "Jul": 7,
    "Aug": 8,
    "Sep": 9,
    "Oct": 10,
    "Nov": 11,
    "Dec": 12,
}
COUNTRY_CODES = {
    "AUS": "Australia",
    "AZE": "Azerbaijan",
    "AUT": "Austria",
    "BEL": "Belgium",
    "BRA": "Brazil",
    "BRN": "Bahrain",
    "CAN": "Canada",
    "CHN": "China",
    "ESP": "Spain",
    "GBR": "United Kingdom",
    "HUN": "Hungary",
    "ITA": "Italy",
    "JPN": "Japan",
    "KSA": "Saudi Arabia",
    "MEX": "Mexico",
    "MON": "Monaco",
    "NED": "Netherlands",
    "QAT": "Qatar",
    "SAU": "Saudi Arabia",
    "SGP": "Singapore",
    "UAE": "United Arab Emirates",
    "USA": "United States",
}
SECTION_TO_FOLDER = {
    "EVENT INFORMATION": "Weekend",
    "MEDIA KIT": "Weekend",
    "FIA COMMUNICATIONS": "FIA Communications",
    "PRESS CONFERENCE TRANSCRIPTS": "Press Conferences",
    "FIRST PRACTICE": "Free Practice 1",
    "SECOND PRACTICE": "Free Practice 2",
    "THIRD PRACTICE": "Free Practice 3",
    "SPRINT QUALIFYING": "Sprint Qualifying",
    "SPRINT SHOOTOUT": "Sprint Qualifying",
    "SPRINT": "Sprint",
    "SPRINT RACE": "Sprint",
    "QUALIFYING": "Qualifying",
    "RACE": "Race",
}
STANDARD_SESSIONS = [
    "Free Practice 1",
    "Free Practice 2",
    "Free Practice 3",
    "Qualifying",
    "Race",
]
SPRINT_SESSIONS = [
    "Free Practice 1",
    "Sprint Qualifying",
    "Sprint",
    "Qualifying",
    "Race",
]
SUPPORT_DIRS = ["Weekend", "FIA Communications", "Press Conferences"]


@dataclass
class EventItem:
    round_number: int
    title: str
    location: str
    country_code: str
    race_date: date
    state: str
    slug: str
    href: str | None


@dataclass
class DownloadItem:
    section: str
    title: str
    url: str
    folder: str
    filename: str


def fetch_bytes(url: str) -> bytes:
    request = Request(url, headers={"User-Agent": USER_AGENT})
    with urlopen(request) as response:
        return response.read()


def fetch_text(url: str) -> str:
    request = Request(url, headers={"User-Agent": USER_AGENT})
    with urlopen(request) as response:
        charset = response.headers.get_content_charset() or "utf-8"
        return response.read().decode(charset, errors="ignore")


def clean_text(value: str) -> str:
    return re.sub(r"\s+", " ", value or "").strip()


def selected_text(node: Tag, selector: str) -> str:
    target = node.select_one(selector)
    return clean_text(target.get_text(" ", strip=True)) if target is not None else ""


def slugify_event_name(value: str) -> str:
    value = value.lower()
    value = value.replace("grand prix of ", "grand prix ")
    value = value.replace("&", "and")
    value = re.sub(r"[^a-z0-9]+", "-", value)
    return value.strip("-")


def folder_label_from_event_name(event_name: str) -> str:
    return event_name.replace("Grand Prix", "GP").replace("  ", " ").strip()


def event_tokens(value: str) -> set[str]:
    cleaned = value.lower().replace("grand prix", "").replace("of", " ")
    return {token for token in re.split(r"[^a-z0-9]+", cleaned) if token}


def absolute_url(href: str) -> str:
    return urljoin(FIA_BASE, href)


def parse_filename(url: str) -> str:
    parsed = urlparse(url)
    filename = Path(parsed.path).name
    if filename:
        if "." not in filename:
            return f"{filename}.html"
        return filename
    slug = parsed.path.rstrip("/").split("/")[-1]
    return f"{slug or 'document'}.html"


def load_calendar_fallback() -> dict[str, dict[str, Any]]:
    calendar_path = SOURCES_DIR / "2026 Formula One Calendar" / "2026 Formula One Calendar.json"
    if not calendar_path.exists():
        return {}
    payload = json.loads(calendar_path.read_text(encoding="utf-8"))
    index: dict[str, dict[str, Any]] = {}
    for race in payload.get("races", []):
        key = slugify_event_name(str(race.get("gp", "")))
        index[key] = race
    return index


def parse_season_page(html: str) -> tuple[list[EventItem], list[tuple[str, str]]]:
    soup = BeautifulSoup(html, "html.parser")
    event_items: list[EventItem] = []
    event_nodes = soup.select(".event-item")
    for index, node in enumerate(event_nodes, start=1):
        title = selected_text(node, ".event-name")
        if not title:
            continue
        location = selected_text(node, ".event-location")
        country_code = selected_text(node, ".country-name")
        day = selected_text(node, ".day")
        month = selected_text(node, ".month")
        href_tag = node.select_one(".event a[href]")
        href = absolute_url(href_tag["href"]) if href_tag and href_tag.get("href") else None
        classes = set(node.get("class", []))
        state = "past" if "past" in classes else "upcoming" if "upcoming" in classes else "active"
        if not day or month not in MONTHS:
            continue
        event_items.append(
            EventItem(
                round_number=index,
                title=title,
                location=location,
                country_code=country_code,
                race_date=date(2026, MONTHS[month], int(day)),
                state=state,
                slug=slugify_event_name(title),
                href=href,
            )
        )

    event_timing_links: list[tuple[str, str]] = []
    seen: set[str] = set()
    for anchor in soup.find_all("a", href=True):
        href = absolute_url(anchor["href"])
        if "eventtiming-information" not in href:
            continue
        if not urlparse(href).path.endswith("/eventtiming-information"):
            continue
        text = clean_text(anchor.get_text(" ", strip=True))
        if href in seen:
            continue
        seen.add(href)
        event_timing_links.append((text, href))
    return event_items, event_timing_links


def pick_target_event(
    event_items: list[EventItem], event_timing_links: list[tuple[str, str]]
) -> tuple[EventItem, str, str]:
    if not event_timing_links:
        raise RuntimeError("No FIA Event & Timing Information link is currently listed on the 2026 F1 season page.")

    candidates: list[tuple[int, EventItem, str, str]] = []
    for link_text, href in event_timing_links:
        text_name = clean_text(re.sub(r"Event\s*&\s*Timing Information", "", link_text, flags=re.IGNORECASE)).strip(" -")
        slug_match = re.search(r"/(grand-prix-[^/]+)/eventtiming-information", href)
        href_slug = slug_match.group(1) if slug_match else ""
        text_tokens = event_tokens(text_name)
        for item in event_items:
            if href_slug and item.slug == href_slug:
                candidates.append((item.round_number, item, text_name or item.title, href))
                break
            if text_tokens and text_tokens == event_tokens(item.title):
                candidates.append((item.round_number, item, text_name or item.title, href))
                break

    if not candidates:
        latest = event_timing_links[0]
        placeholder = event_items[0] if event_items else EventItem(1, "Unknown Grand Prix", "", "", date(2026, 1, 1), "active", "unknown-grand-prix", None)
        return placeholder, clean_text(latest[0]), latest[1]

    candidates.sort(key=lambda entry: entry[0], reverse=True)
    _, event_item, event_name, href = candidates[0]
    return event_item, event_name, href


def extract_event_sections(html: str) -> list[DownloadItem]:
    soup = BeautifulSoup(html, "html.parser")
    heading = soup.find(lambda tag: tag.name in {"h1", "h2", "h3"} and "Event&Timing Information" in clean_text(tag.get_text(" ", strip=True)))
    if heading is None or heading.parent is None:
        raise RuntimeError("Unable to locate the FIA event timing content block.")

    items: list[DownloadItem] = []
    current_section = ""
    for child in heading.parent.children:
        if not isinstance(child, Tag):
            continue
        text = clean_text(child.get_text(" ", strip=True))
        if child.name == "p":
            if text in SECTION_TO_FOLDER or text in {"TIMING INFORMATION"}:
                current_section = text
                continue
            link = child.find("a", href=True)
            if current_section and link is not None:
                title = clean_text(link.get_text(" ", strip=True))
                href = absolute_url(link["href"])
                folder = SECTION_TO_FOLDER.get(current_section)
                if folder:
                    items.append(
                        DownloadItem(
                            section=current_section,
                            title=title,
                            url=href,
                            folder=folder,
                            filename=parse_filename(href),
                        )
                    )
        elif child.name == "div" and "for-documents" in (child.get("class") or []) and current_section:
            link = child.find("a", href=True)
            folder = SECTION_TO_FOLDER.get(current_section)
            if link is None or folder is None:
                continue
            title = clean_text(link.get_text(" ", strip=True))
            href = absolute_url(link["href"])
            items.append(
                DownloadItem(
                    section=current_section,
                    title=title,
                    url=href,
                    folder=folder,
                    filename=parse_filename(href),
                )
            )
    return items


def infer_weekend_format(section_items: list[DownloadItem], calendar_hint: dict[str, Any] | None) -> str:
    section_names = {item.section for item in section_items}
    if any(section.startswith("SPRINT") for section in section_names):
        return "sprint"
    if "SECOND PRACTICE" in section_names or "THIRD PRACTICE" in section_names:
        return "standard"
    if calendar_hint is not None:
        return "sprint" if bool(calendar_hint.get("sprint")) else "standard"
    return "standard"


def session_dirs_for_format(weekend_format: str) -> list[str]:
    if weekend_format == "sprint":
        return SUPPORT_DIRS + SPRINT_SESSIONS
    return SUPPORT_DIRS + STANDARD_SESSIONS


def ensure_weekend_dirs(weekend_dir: Path, weekend_format: str) -> None:
    for folder in session_dirs_for_format(weekend_format):
        (weekend_dir / folder / "Raw").mkdir(parents=True, exist_ok=True)
        (weekend_dir / folder / "Processed").mkdir(parents=True, exist_ok=True)


def download_documents(
    weekend_dir: Path,
    items: list[DownloadItem],
    dry_run: bool,
) -> list[dict[str, str]]:
    results: list[dict[str, str]] = []
    for item in items:
        target = weekend_dir / item.folder / "Raw" / item.filename
        if dry_run:
            status = "present" if target.exists() else "planned"
            results.append(
                {
                    "status": status,
                    "folder": item.folder,
                    "filename": item.filename,
                    "url": item.url,
                    "title": item.title,
                }
            )
            continue

        payload = fetch_bytes(item.url)
        status = "downloaded"
        if target.exists():
            existing = target.read_bytes()
            if existing == payload:
                status = "unchanged"
            else:
                status = "updated"
        if status != "unchanged":
            target.write_bytes(payload)
        results.append(
            {
                "status": status,
                "folder": item.folder,
                "filename": item.filename,
                "url": item.url,
                "title": item.title,
            }
        )
    return results


def write_metadata(
    weekend_dir: Path,
    event_item: EventItem,
    event_name: str,
    weekend_format: str,
    section_items: list[DownloadItem],
    calendar_hint: dict[str, Any] | None,
    timing_url: str,
    dry_run: bool,
) -> dict[str, Any]:
    metadata_path = weekend_dir / "Weekend" / "metadata.json"
    existing: dict[str, Any] = {}
    if metadata_path.exists():
        existing = json.loads(metadata_path.read_text(encoding="utf-8"))

    circuit = event_item.location.title() if event_item.location else ""
    country = COUNTRY_CODES.get(event_item.country_code, "")
    if calendar_hint is not None:
        circuit = str(calendar_hint.get("venue") or circuit)
    if not country and "of " in event_item.title:
        country = event_item.title.split("of ", 1)[1].strip()
    if existing.get("circuit") and len(str(existing["circuit"])) > len(circuit):
        circuit = str(existing["circuit"])
    if existing.get("country"):
        country = str(existing["country"])

    supporting_material: list[str] = []
    for item in section_items:
        if item.folder in {"Weekend", "FIA Communications", "Press Conferences"} and item.title not in supporting_material:
            supporting_material.append(item.title)
    if existing.get("supporting_material"):
        supporting_material = list(existing["supporting_material"])

    payload = {
        "season": 2026,
        "round": event_item.round_number,
        "event_name": event_name,
        "folder_name": weekend_dir.name,
        "circuit": circuit,
        "country": country,
        "weekend_format": weekend_format,
        "sessions_run": SPRINT_SESSIONS if weekend_format == "sprint" else STANDARD_SESSIONS,
        "supporting_material": supporting_material,
        "notes": existing.get("notes")
        or (
            "Synced from the FIA Event & Timing Information page. "
            f"Source: {timing_url}"
        ),
    }
    if not dry_run:
        metadata_path.write_text(json.dumps(payload, indent=2, ensure_ascii=True) + "\n", encoding="utf-8")
    return payload


def run_processor(weekend_dir: Path) -> None:
    subprocess.run(
        [sys.executable, str(ROOT / "scripts" / "process_weekend.py"), str(weekend_dir)],
        check=True,
        cwd=ROOT,
    )


def sync_latest_weekend(dry_run: bool) -> dict[str, Any]:
    calendar_hint_index = load_calendar_fallback()
    season_html = fetch_text(SEASON_PAGE)
    event_items, timing_links = parse_season_page(season_html)
    event_item, event_name, timing_url = pick_target_event(event_items, timing_links)
    hint_key = slugify_event_name(event_name)
    calendar_hint = calendar_hint_index.get(hint_key) or calendar_hint_index.get(event_item.slug)
    event_html = fetch_text(timing_url)
    section_items = extract_event_sections(event_html)
    weekend_format = infer_weekend_format(section_items, calendar_hint)
    folder_name = f"{event_item.round_number:02d} - 2026 {folder_label_from_event_name(event_name)}"
    weekend_dir = SOURCES_DIR / folder_name
    ensure_weekend_dirs(weekend_dir, weekend_format)
    metadata = write_metadata(
        weekend_dir=weekend_dir,
        event_item=event_item,
        event_name=event_name,
        weekend_format=weekend_format,
        section_items=section_items,
        calendar_hint=calendar_hint,
        timing_url=timing_url,
        dry_run=dry_run,
    )
    download_results = download_documents(weekend_dir, section_items, dry_run=dry_run)
    if not dry_run:
        run_processor(weekend_dir)

    counts = {
        "downloaded": sum(1 for item in download_results if item["status"] == "downloaded"),
        "updated": sum(1 for item in download_results if item["status"] == "updated"),
        "unchanged": sum(1 for item in download_results if item["status"] == "unchanged"),
        "planned": sum(1 for item in download_results if item["status"] == "planned"),
        "present": sum(1 for item in download_results if item["status"] == "present"),
    }
    return {
        "synced_at": datetime.utcnow().isoformat(timespec="seconds") + "Z",
        "dry_run": dry_run,
        "timing_url": timing_url,
        "target_weekend": {
            "folder": str(weekend_dir.relative_to(ROOT)),
            "event_name": event_name,
            "round": event_item.round_number,
            "race_date": event_item.race_date.isoformat(),
            "weekend_format": weekend_format,
        },
        "metadata": metadata,
        "document_counts": counts,
        "documents": download_results,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Sync the latest FIA F1 Event & Timing weekend into the repo.")
    parser.add_argument("--dry-run", action="store_true", help="Inspect the latest FIA weekend without writing files.")
    parser.add_argument("--json", action="store_true", help="Print a JSON summary.")
    args = parser.parse_args()

    result = sync_latest_weekend(dry_run=args.dry_run)
    if args.json:
        print(json.dumps(result, indent=2, ensure_ascii=True))
        return

    target = result["target_weekend"]
    counts = result["document_counts"]
    print(f"Weekend: {target['event_name']} ({target['folder']})")
    print(f"FIA page: {result['timing_url']}")
    print(
        "Documents:"
        f" downloaded={counts['downloaded']}"
        f" updated={counts['updated']}"
        f" unchanged={counts['unchanged']}"
        f" planned={counts['planned']}"
        f" present={counts['present']}"
    )


if __name__ == "__main__":
    main()
