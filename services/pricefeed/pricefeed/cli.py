"""python -m pricefeed samples/shops.json --out out"""

from __future__ import annotations

import argparse
import csv
import json
import os
import sys
from collections.abc import Iterable, Sequence
from datetime import datetime
from itertools import combinations
from pathlib import Path

from .feed import ConfigError, read_shop, share_barcodes
from .match import Match, match


def run(config_path: Path, out: Path, now: datetime | None = None, max_dropped: float = 0.2) -> dict:
    config = json.loads(config_path.read_text(encoding="utf-8"))
    shops = {shop: read_shop(shop, settings, config_path.parent, now) for shop, settings in config["shops"].items()}
    for s in shops.values():
        dropped = sum(n.dropped for n in s.notes)
        if not s.rows or dropped > s.read * max_dropped:
            # A half-empty feed would mark real products unavailable, so keep the last good files.
            raise ConfigError(f"{s.shop}: {dropped} of {s.read} rows could not be used, so nothing was written")

    matches: list[Match] = []
    for a, b in combinations(shops.values(), 2):
        matches += match(a.items.values(), b.items.values())
    shared = share_barcodes(shops, matches)

    out.mkdir(parents=True, exist_ok=True)
    for shop, s in shops.items():
        _write(out / f"{shop}.ndjson", "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in s.rows.values()))
    _write_csv(
        out / "matches.csv",
        ["decision", "kind", "score", "reason", "shop_a", "id_a", "name_a", "shop_b", "id_b", "name_b"],
        (["accept" if m.accepted else "review", m.kind, m.score, m.reason, m.a.shop, m.a.id, m.a.name, m.b.shop, m.b.id, m.b.name] for m in matches),
    )
    _write_csv(
        out / "problems.csv",
        ["shop", "line", "id", "row", "problem"],
        ([n.shop, n.line, n.id, "dropped" if n.dropped else "kept", n.problem] for s in shops.values() for n in s.notes),
    )
    return {
        "shops": {k: {"read": s.read, "written": len(s.rows), "dropped": sum(n.dropped for n in s.notes)} for k, s in shops.items()},
        "matched": sum(m.accepted for m in matches),
        "to_review": sum(not m.accepted for m in matches),
        "barcodes_shared": shared,
    }


def _write(path: Path, text: str) -> None:
    # The app may read the feed at any moment, so swap in a finished file.
    part = path.with_suffix(path.suffix + ".part")
    part.write_text(text, encoding="utf-8", newline="\n")
    os.replace(part, path)


def _write_csv(path: Path, header: Sequence[str], rows: Iterable[Sequence]) -> None:
    part = path.with_suffix(".csv.part")
    with open(part, "w", encoding="utf-8-sig", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(header)
        writer.writerows([_plain(v) for v in row] for row in rows)
    os.replace(part, path)


def _plain(value: object) -> object:
    """Stops a spreadsheet from running a cell that starts like a formula."""
    return f"'{value}" if isinstance(value, str) and value.startswith(("=", "+", "-", "@")) else value


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="pricefeed", description="Clean shop price files and match products across shops.")
    parser.add_argument("config", type=Path, help="JSON file that describes each shop's file")
    parser.add_argument("--out", type=Path, default=Path("out"), help="folder for the results (default: out)")
    parser.add_argument("--max-dropped", type=float, default=0.2, help="stop if more than this share of a file is unusable (default: 0.2)")
    args = parser.parse_args(argv)
    try:
        report = run(args.config, args.out, max_dropped=args.max_dropped)
    except KeyError as err:
        print(f"Stopped: {args.config} has no setting named {err}", file=sys.stderr)
        return 1
    except (ConfigError, OSError, UnicodeDecodeError, json.JSONDecodeError) as err:
        print(f"Stopped: {err}", file=sys.stderr)
        return 1
    for shop, s in report["shops"].items():
        print(f"{shop}: {s['read']} rows read, {s['written']} written, {s['dropped']} dropped")
    print(f"{report['matched']} products matched, {report['to_review']} to review, {report['barcodes_shared']} barcodes filled in")
    return 0
