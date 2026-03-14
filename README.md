# F1 2026 Data Analysis

This workspace stores source data for the full 2026 Formula 1 season in a consistent structure so it can be analyzed, transformed, and modeled later.

## Folder layout

Each race weekend gets its own folder inside `Sources/`:

```text
Sources/
  01 - 2026 Australian GP/
    Weekend/
      metadata.json
      Raw/
      Processed/
    Free Practice 1/
      Raw/
      Processed/
    Free Practice 2/
      Raw/
      Processed/
    Free Practice 3/
      Raw/
      Processed/
    Sprint Qualifying/
      Raw/
      Processed/
    Sprint/
      Raw/
      Processed/
    Qualifying/
      Raw/
      Processed/
    Race/
      Raw/
      Processed/
    FIA Communications/
      Raw/
      Processed/
    Press Conferences/
      Raw/
      Processed/
```

Use only the session folders that actually apply to that weekend. Standard weekends will usually only need `Free Practice 1`, `Free Practice 2`, `Free Practice 3`, `Qualifying`, and `Race`.

## Naming rules

- Weekend folders: `NN - 2026 Grand Prix Name`
- Session folders: full session name in title case
- Non-session folders: `Weekend`, `FIA Communications`, and `Press Conferences` for supporting material
- `Raw/`: original files exactly as downloaded
- `Processed/`: cleaned tables, extracted text, merged datasets, and features

## Weekend metadata

Each weekend should include `Weekend/metadata.json` with core information such as:

- round number
- official event name
- circuit
- country
- start date
- end date
- weekend format
- sessions run

## Project intent

This structure is intended to support:

- season-long storage of official timing and supporting documents
- reproducible extraction of raw PDFs into structured data
- feature engineering for race analysis and prediction models
- comparison across sessions, weekends, teams, and drivers

## Processing

Use [`scripts/process_weekend.py`](/Users/lukemansell/Codex%20Projects/Codex%20-%20F1%202026%20Data%20Analysis/scripts/process_weekend.py) to convert a weekend's raw files into processed outputs.

Example:

```bash
python3 scripts/process_weekend.py "Sources/01 - 2026 Australian GP"
```

The processor currently writes:

- `.txt` extracts for every raw PDF or HTML file
- per-table `.csv` files for PDF tables
- a combined `_tables_combined.csv` when tables are found
- per-file `.json` manifests
- session-level `_manifest.json`
- weekend-level `processed_summary.json`
