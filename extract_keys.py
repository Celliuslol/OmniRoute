#!/usr/bin/env python3
"""
Extract API keys and metadata from the free-llm-api-keys README.

Features:
- Downloads the README from GitHub.
- Parses each markdown table row under its section heading.
- Ignores placeholder values like `sk-xxx`.
- Outputs:
    - keys.txt            (keys only, one per line)
    - keys.json          (full metadata records)
    - keys_by_model.json (grouped by model)
    - summary.json       (counts per model/section)

Usage:
    python extract_keys.py
    python extract_keys.py --print
    python extract_keys.py --output-dir extracted_keys
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections import defaultdict
from pathlib import Path
from urllib.request import urlopen


README_URL = (
    "https://raw.githubusercontent.com/alistaitsacle/"
    "free-llm-api-keys/refs/heads/main/README.md"
)

# Matches markdown headings like:
# ### GPT-5.5 `05-17 08:07`
SECTION_RE = re.compile(
    r"^###\s+(?P<section>.+?)(?:\s+`(?P<timestamp>[^`]+)`)?\s*$"
)

# Matches markdown table rows with 7 columns.
ROW_RE = re.compile(
    r"^\|\s*`(?P<key>[^`]+)`\s*"
    r"\|\s*(?P<model>.*?)\s*"
    r"\|\s*(?P<status>.*?)\s*"
    r"\|\s*(?P<budget>.*?)\s*"
    r"\|\s*(?P<rate_limit>.*?)\s*"
    r"\|\s*(?P<expires>.*?)\s*"
    r"\|\s*(?P<description>.*?)\s*\|\s*$"
)

PLACEHOLDER_KEYS = {
    "sk-xxx",
    "sk-your-key",
    "sk-your-api-key",
    "sk-your-omniroute-key",
}

KEY_RE = re.compile(r"^sk-[A-Za-z0-9_-]+$")


def download_text(url: str) -> str:
    with urlopen(url, timeout=30) as response:
        return response.read().decode("utf-8")


def is_valid_key(key: str) -> bool:
    if not KEY_RE.fullmatch(key):
        return False

    lowered = key.lower()
    if lowered in PLACEHOLDER_KEYS:
        return False

    # Filter generic placeholder patterns:
    if lowered.startswith("sk-") and any(
        token in lowered
        for token in (
            "xxx",
            "example",
            "placeholder",
            "your-",
            "your_",
            "<",
            ">",
        )
    ):
        return False

    return True


def parse_markdown(markdown: str) -> list[dict]:
    records = []
    current_section = None
    current_timestamp = None

    for line in markdown.splitlines():
        line = line.rstrip()

        # Detect section heading.
        match = SECTION_RE.match(line)
        if match:
            current_section = match.group("section").strip()
            current_timestamp = match.group("timestamp")
            continue

        # Skip header rows.
        if line.startswith("| Key | Model |"):
            continue
        if line.startswith("|-----"):
            continue

        # Parse data row.
        match = ROW_RE.match(line)
        if not match:
            continue

        key = match.group("key").strip()

        if not is_valid_key(key):
            continue

        record = {
            "key": key,
            "section": current_section,
            "section_timestamp": current_timestamp,
            "model": match.group("model").strip(),
            "status": match.group("status").strip(),
            "budget": match.group("budget").strip(),
            "rate_limit": match.group("rate_limit").strip(),
            "expires": match.group("expires").strip(),
            "description": match.group("description").strip(),
        }

        records.append(record)

    return records


def deduplicate(records: list[dict]) -> list[dict]:
    seen = set()
    result = []

    for record in records:
        key = record["key"]
        if key in seen:
            continue
        seen.add(key)
        result.append(record)

    return result


def save_json(data, path: Path) -> None:
    path.write_text(
        json.dumps(data, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )


def save_keys_txt(records: list[dict], path: Path) -> None:
    keys = [record["key"] for record in records]
    path.write_text("\n".join(keys) + "\n", encoding="utf-8")


def build_grouped_by_model(records: list[dict]) -> dict:
    grouped = defaultdict(list)

    for record in records:
        grouped[record["model"]].append(record)

    return dict(grouped)


def build_summary(records: list[dict]) -> dict:
    by_model = defaultdict(int)
    by_section = defaultdict(int)

    for record in records:
        by_model[record["model"]] += 1
        by_section[record["section"]] += 1

    return {
        "total_keys": len(records),
        "models": dict(sorted(by_model.items())),
        "sections": dict(sorted(by_section.items())),
    }


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Extract API keys and metadata from free-llm-api-keys."
    )

    parser.add_argument(
        "--url",
        default=README_URL,
        help="README URL to parse.",
    )

    parser.add_argument(
        "--output-dir",
        type=Path,
        default=Path("extracted_keys"),
        help="Directory to save outputs.",
    )

    parser.add_argument(
        "--print",
        dest="print_records",
        action="store_true",
        help="Print summary to stdout.",
    )

    return parser.parse_args()


def main() -> int:
    args = parse_args()

    try:
        markdown = download_text(args.url)
    except Exception as exc:
        print(f"Failed to download README: {exc}", file=sys.stderr)
        return 1

    records = parse_markdown(markdown)
    records = deduplicate(records)

    if not records:
        print("No valid keys found.")
        return 0

    output_dir = args.output_dir
    output_dir.mkdir(parents=True, exist_ok=True)

    save_keys_txt(records, output_dir / "keys.txt")
    save_json(records, output_dir / "keys.json")
    save_json(build_grouped_by_model(records), output_dir / "keys_by_model.json")
    save_json(build_summary(records), output_dir / "summary.json")

    print(f"Extracted {len(records)} keys to: {output_dir}")

    if args.print_records:
        summary = build_summary(records)
        print(json.dumps(summary, indent=2, ensure_ascii=False))

    return 0


if __name__ == "__main__":
    raise SystemExit(main())