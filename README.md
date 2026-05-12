# College Explorer (EduRank Local Data)

This project fetches college ranking data from EduRank and stores it locally for a fast, filterable UI.

## What it does

- Pulls country pages from `https://edurank.org/geo/`
- Extracts university cards (name, ranks, location, profile URL, and visible stats)
- Saves local JSON to:
  - `data/colleges.json`
  - `web/data/colleges.json`
- Serves a local UI with live filters

## Setup

```bash
npm install
```

## Fetch data

```bash
npm run fetch:data
```

Optional flags:

- `--max-countries 20` fetch only first 20 countries (for quick tests)
- `--delay-ms 500` slow down requests

Example:

```bash
node scripts/fetch-edurank.mjs --max-countries 25 --delay-ms 500
```

## Start UI

```bash
npm run dev
```

Or:

```bash
npm start
```

Then open `http://localhost:4173`.

## Notes

- Dataset quality depends on EduRank page structure and availability.
- Check EduRank terms before redistributing large portions of copied content.
- This tool is intended for local exploration and analysis.
