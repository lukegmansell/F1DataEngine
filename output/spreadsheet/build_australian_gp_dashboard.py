import json
from pathlib import Path

from openpyxl import Workbook
from openpyxl.chart import BarChart, Reference
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter


ROOT = Path(__file__).resolve().parents[2]
OUT_DIR = ROOT / "output" / "spreadsheet"
OUT_DIR.mkdir(parents=True, exist_ok=True)

WEEKEND_DIR = ROOT / "Sources" / "01 - 2026 Australian GP"
RACE_DIR = WEEKEND_DIR / "Race" / "Processed"


def load_json(path: Path):
    return json.loads(path.read_text())


def clean_driver(name: str) -> str:
    parts = name.split()
    if len(parts) < 2:
        return name
    surname = parts[-1].capitalize()
    return f"{parts[0]} {surname}"


def parse_gap_seconds(gap: str):
    if not gap or "LAP" in gap:
        return None
    return float(gap)


def write_table(ws, start_row, start_col, headers, rows):
    header_fill = PatternFill("solid", fgColor="20364B")
    header_font = Font(color="FFFFFF", bold=True)
    thin_gray = Side(style="thin", color="3A5169")

    for offset, header in enumerate(headers):
        cell = ws.cell(start_row, start_col + offset, header)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center")
        cell.border = Border(bottom=thin_gray)

    for row_idx, row in enumerate(rows, start_row + 1):
        for col_idx, value in enumerate(row, start_col):
            ws.cell(row_idx, col_idx, value)


def set_widths(ws, widths):
    for column, width in widths.items():
        ws.column_dimensions[column].width = width


def main():
    metadata = load_json(WEEKEND_DIR / "Weekend" / "metadata.json")
    classification = load_json(
        RACE_DIR / "2026_01_aus_f1_r0_timing_raceprovisionalclassification_v01_normalized.json"
    )["rows"]
    fastest = load_json(
        RACE_DIR / "2026_01_aus_f1_r0_timing_racefastestlaps_v01_normalized.json"
    )["rows"]
    pits = load_json(
        RACE_DIR / "2026_01_aus_f1_r0_timing_racepitstopsummary_v01_normalized.json"
    )["rows"]
    stints = load_json(
        RACE_DIR / "2026_01_aus_f1_r0_timing_raceontrackanalysis_v01_normalized.json"
    )["rows"]
    speeds = load_json(
        RACE_DIR / "2026_01_aus_f1_r0_timing_racemaximumspeeds_v01_normalized.json"
    )["rows"]
    weather = load_json(
        RACE_DIR / "2026_01_aus_f1_r0_timing_raceweatherreport_v01_normalized.json"
    )

    wb = Workbook()
    dashboard = wb.active
    dashboard.title = "Dashboard"
    dashboard.sheet_view.showGridLines = False

    colors = {
        "bg": "08141F",
        "panel": "163046",
        "panel_alt": "1E415D",
        "teal": "16D4D1",
        "orange": "F59E0B",
        "red": "F87171",
        "text": "F4F7FA",
        "muted": "A5BDD0",
    }
    team_colors = {
        "Mercedes-AMG PETRONAS F1 Team": "00D2BE",
        "Scuderia Ferrari HP": "DC0000",
        "McLaren Mastercard F1 Team": "FF8700",
        "Oracle Red Bull Racing": "1E5BC6",
        "TGR Haas F1 Team": "B6BABD",
        "Visa Cash App Racing Bulls F1 Team": "6692FF",
        "Audi Revolut F1 Team": "7A7A7A",
    }

    for row in range(1, 40):
        for col in range(1, 17):
            dashboard.cell(row, col).fill = PatternFill("solid", fgColor=colors["bg"])

    set_widths(
        dashboard,
        {
            "A": 4,
            "B": 18,
            "C": 18,
            "D": 16,
            "E": 16,
            "F": 16,
            "G": 14,
            "H": 14,
            "I": 16,
            "J": 16,
            "K": 14,
            "L": 14,
            "M": 14,
            "N": 14,
            "O": 14,
            "P": 12,
        },
    )

    dashboard.row_dimensions[2].height = 26
    dashboard.row_dimensions[3].height = 38

    dashboard["B2"] = "2026 AUSTRALIAN GRAND PRIX"
    dashboard["B2"].font = Font(color=colors["teal"], bold=True, size=11)
    dashboard["B3"] = "Mercedes opens 2026 with a Melbourne one-two"
    dashboard["B3"].font = Font(color=colors["text"], bold=True, size=24)
    dashboard["B4"] = (
        f"{metadata['circuit']} | Round {metadata['round']} | Race distance 58 laps | Warm, dry race day"
    )
    dashboard["B4"].font = Font(color=colors["muted"], size=10)

    dashboard["J2"] = (
        "George Russell converted track position and a clean one-stop into victory. "
        "Mercedes locked out the top two, Ferrari finished P3-P4, and Max Verstappen "
        "set fastest lap despite finishing P6."
    )
    dashboard["J2"].font = Font(color=colors["text"], size=12)
    dashboard["J2"].alignment = Alignment(wrap_text=True, vertical="top")
    dashboard.merge_cells("J2:O4")

    card_specs = [
        ("Winner", "=Classification!B2", "=Classification!C2&\" | \"&Classification!F2", colors["teal"]),
        ("Fastest Lap", "=FastestLaps!B2", "=FastestLaps!D2&\" on lap \"&FastestLaps!E2", "2D7FF9"),
        ("Quickest Stop", "=PitStops!B2", "=TEXT(PitStops!E2,\"0.000\")&\"s on lap \"&PitStops!D2", colors["orange"]),
        ("Podium Spread", "=Classification!G4&\"s\"", "=\"P1 to P3 gap at flag\"", colors["red"]),
    ]

    for idx, (label, value_formula, detail_formula, border_color) in enumerate(card_specs):
        start_col = 2 + idx * 4
        for row in range(6, 9):
            for col in range(start_col, start_col + 3):
                cell = dashboard.cell(row, col)
                cell.fill = PatternFill("solid", fgColor=colors["panel_alt"])
                cell.border = Border(
            left=Side(style="medium", color=border_color),
            right=Side(style="medium", color=border_color),
            top=Side(style="medium", color=border_color),
            bottom=Side(style="medium", color=border_color),
        )
        dashboard.cell(6, start_col).value = label.upper()
        dashboard.cell(6, start_col).font = Font(color=border_color, bold=True, size=9)
        dashboard.cell(7, start_col).value = value_formula
        dashboard.cell(7, start_col).font = Font(color=colors["text"], bold=True, size=18)
        dashboard.cell(8, start_col).value = detail_formula
        dashboard.cell(8, start_col).font = Font(color=colors["muted"], size=9)

    dashboard["J10"] = "Race conditions"
    dashboard["J10"].font = Font(color=colors["text"], bold=True, size=18)
    dashboard["J11"] = "Air"
    dashboard["K11"] = f"{weather['air_temp_min_c']}-{weather['air_temp_max_c']} C"
    dashboard["J12"] = "Track"
    dashboard["K12"] = f"{weather['track_temp_min_c']}-{weather['track_temp_max_c']} C"
    dashboard["J13"] = "Humidity"
    dashboard["K13"] = f"{weather['humidity_min_pct']}-{weather['humidity_max_pct']}%"
    dashboard["J14"] = "Wind"
    dashboard["K14"] = f"{weather['wind_speed_min_ms']}-{weather['wind_speed_max_ms']} m/s"
    for cell in ["J11", "J12", "J13", "J14"]:
        dashboard[cell].font = Font(color=colors["muted"], bold=True, size=10)
    for cell in ["K11", "K12", "K13", "K14"]:
        dashboard[cell].font = Font(color=colors["text"], size=11)

    dashboard["J17"] = "What defined the race"
    dashboard["J17"].font = Font(color=colors["text"], bold=True, size=18)
    dashboard["J18"] = (
        "• Mercedes ran the cleanest front-running race: Russell and Antonelli both won from a 12 + 47 lap one-stop.\n"
        "• Ferrari stretched first stints longer: Leclerc to lap 25 and Hamilton to lap 28 before their only stops.\n"
        "• Norris and Verstappen were the lead-group two-stoppers, but neither recovered enough time to challenge the podium."
    )
    dashboard["J18"].font = Font(color=colors["text"], size=11)
    dashboard["J18"].alignment = Alignment(wrap_text=True, vertical="top")
    dashboard.merge_cells("J18:O22")

    dashboard["B24"] = "Source: FIA event timing documents processed in this repository"
    dashboard["B24"].font = Font(color=colors["muted"], size=9)

    classification_ws = wb.create_sheet("Classification")
    classification_rows = []
    for row in classification[:6]:
        classification_rows.append(
            [
                int(row["position"]),
                clean_driver(row["driver"]),
                row["team"],
                int(row["laps"]),
                row["race_time"],
                int(row["points"]),
                parse_gap_seconds(row["gap"]) if parse_gap_seconds(row["gap"]) is not None else 0,
            ]
        )
    write_table(
        classification_ws,
        1,
        1,
        ["Position", "Driver", "Team", "Laps", "Race Time", "Points", "Gap To Winner (s)"],
        classification_rows,
    )
    set_widths(classification_ws, {"A": 10, "B": 22, "C": 32, "D": 10, "E": 16, "F": 10, "G": 18})

    fastest_ws = wb.create_sheet("FastestLaps")
    fastest_rows = [
        [int(row["rank"]), clean_driver(row["driver"]), row["team"], row["lap_time"], int(row["on_lap"]), float(row["kmh"])]
        for row in fastest[:8]
    ]
    write_table(
        fastest_ws,
        1,
        1,
        ["Rank", "Driver", "Team", "Lap Time", "On Lap", "Speed (km/h)"],
        fastest_rows,
    )
    set_widths(fastest_ws, {"A": 10, "B": 22, "C": 30, "D": 14, "E": 10, "F": 14})

    valid_pits = [row for row in pits if ":" not in row["stop_duration"]]
    valid_pits.sort(key=lambda row: float(row["stop_duration"]))
    pit_ws = wb.create_sheet("PitStops")
    pit_rows = [
        [
            idx + 1,
            clean_driver(row["driver"]),
            row["team"],
            int(row["lap"]),
            float(row["stop_duration"]),
        ]
        for idx, row in enumerate(valid_pits[:10])
    ]
    write_table(pit_ws, 1, 1, ["Rank", "Driver", "Team", "Lap", "Stop Duration (s)"], pit_rows)
    set_widths(pit_ws, {"A": 10, "B": 22, "C": 30, "D": 10, "E": 18})

    stint_map = {}
    for row in stints:
        stint_map.setdefault(row["driver"], []).append(int(row["laps"]))

    strategy_ws = wb.create_sheet("Strategy")
    strategy_rows = []
    for finish_row in classification[:6]:
        driver = finish_row["driver"]
        laps = stint_map.get(driver, [])
        strategy_rows.append(
            [
                clean_driver(driver),
                finish_row["team"],
                laps[0] if len(laps) > 0 else 0,
                laps[1] if len(laps) > 1 else 0,
                laps[2] if len(laps) > 2 else 0,
                max(len(laps) - 1, 0),
            ]
        )
    write_table(
        strategy_ws,
        1,
        1,
        ["Driver", "Team", "Stint 1", "Stint 2", "Stint 3", "Stops"],
        strategy_rows,
    )
    set_widths(strategy_ws, {"A": 22, "B": 32, "C": 10, "D": 10, "E": 10, "F": 10})

    speed_ws = wb.create_sheet("SpeedLeaders")
    speed_points = ["speed_trap", "finish_line", "intermediate_1", "intermediate_2"]
    labels = {
        "speed_trap": "Trap",
        "finish_line": "Finish",
        "intermediate_1": "Int 1",
        "intermediate_2": "Int 2",
    }
    speed_rows = []
    for point in speed_points:
        row = next(item for item in speeds if item["measurement_point"] == point and item["rank"] == "1")
        speed_rows.append([labels[point], row["driver"], float(row["speed_kmh"])])
    write_table(speed_ws, 1, 1, ["Point", "Driver", "Speed (km/h)"], speed_rows)
    set_widths(speed_ws, {"A": 12, "B": 18, "C": 15})

    top_chart = BarChart()
    top_chart.type = "bar"
    top_chart.style = 10
    top_chart.title = "Top Six Finishers"
    top_chart.y_axis.title = "Driver"
    top_chart.x_axis.title = "Gap To Winner (s)"
    top_chart.height = 7
    top_chart.width = 10
    top_chart.legend = None
    data = Reference(classification_ws, min_col=7, min_row=1, max_row=7)
    cats = Reference(classification_ws, min_col=2, min_row=2, max_row=7)
    top_chart.add_data(data, titles_from_data=True)
    top_chart.set_categories(cats)
    dashboard.add_chart(top_chart, "B10")

    speed_chart = BarChart()
    speed_chart.type = "col"
    speed_chart.style = 11
    speed_chart.title = "Speed Leaders"
    speed_chart.y_axis.title = "km/h"
    speed_chart.height = 7
    speed_chart.width = 6
    speed_chart.legend = None
    data = Reference(speed_ws, min_col=3, min_row=1, max_row=5)
    cats = Reference(speed_ws, min_col=1, min_row=2, max_row=5)
    speed_chart.add_data(data, titles_from_data=True)
    speed_chart.set_categories(cats)
    dashboard.add_chart(speed_chart, "J6")

    strategy_chart = BarChart()
    strategy_chart.type = "bar"
    strategy_chart.grouping = "stacked"
    strategy_chart.overlap = 100
    strategy_chart.style = 12
    strategy_chart.title = "Strategy Shape"
    strategy_chart.y_axis.title = "Driver"
    strategy_chart.x_axis.title = "Laps"
    strategy_chart.height = 6
    strategy_chart.width = 10
    data = Reference(strategy_ws, min_col=3, max_col=5, min_row=1, max_row=7)
    cats = Reference(strategy_ws, min_col=1, min_row=2, max_row=7)
    strategy_chart.add_data(data, titles_from_data=True)
    strategy_chart.set_categories(cats)
    dashboard.add_chart(strategy_chart, "B25")

    for ws in wb.worksheets:
        for row in ws.iter_rows():
            for cell in row:
                if cell.coordinate.startswith("B") and ws.title == "Dashboard":
                    pass
        if ws.title != "Dashboard":
            ws.freeze_panes = "A2"

    dashboard.freeze_panes = "B6"

    # Source URLs as plain text, per spreadsheet skill guidance.
    sources_ws = wb.create_sheet("Sources")
    source_rows = [
        ["Source", "URL / Path"],
        ["Race classification", str((RACE_DIR / '2026_01_aus_f1_r0_timing_raceprovisionalclassification_v01_normalized.json').resolve())],
        ["Fastest laps", str((RACE_DIR / '2026_01_aus_f1_r0_timing_racefastestlaps_v01_normalized.json').resolve())],
        ["Pit stops", str((RACE_DIR / '2026_01_aus_f1_r0_timing_racepitstopsummary_v01_normalized.json').resolve())],
        ["On-track analysis", str((RACE_DIR / '2026_01_aus_f1_r0_timing_raceontrackanalysis_v01_normalized.json').resolve())],
        ["Maximum speeds", str((RACE_DIR / '2026_01_aus_f1_r0_timing_racemaximumspeeds_v01_normalized.json').resolve())],
        ["Weather", str((RACE_DIR / '2026_01_aus_f1_r0_timing_raceweatherreport_v01_normalized.json').resolve())],
    ]
    write_table(sources_ws, 1, 1, source_rows[0], source_rows[1:])
    set_widths(sources_ws, {"A": 20, "B": 120})

    out_path = OUT_DIR / "2026-australian-gp-dashboard.xlsx"
    wb.save(out_path)
    print(out_path)


if __name__ == "__main__":
    main()
