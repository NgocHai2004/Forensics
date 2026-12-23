"""CDR parser: Call Detail Records from carrier source files (CSV/TXT/XLSX) -> _records/cdr_*.txt.
Oxy CDRTemplates (binary .cdt) > image's vendor-specific; .159 dùng generic CSV/TXT."""

from __future__ import annotations
import csv
import re
from pathlib import Path

_CDR_EXTS = (".csv", ".txt", ".tsv")
_KEY_FIELDS = ("date", "time", "from", "to", "number", "caller", "callee",
               "duration", "type", "direction", "imsi", "imei", "cell", "lat", "lon")


def _find_cdr_fields(header: list[str]) -> dict[str, int]:
    """Map header names -> index, tolerant to varying carrier column names."""
    m = {}
    for i, h in enumerate(header):
        hl = h.lower().strip().replace(" ", "_").replace("-", "_")
        for k in _KEY_FIELDS:
            if k in hl and hl.startswith(k) and k not in m:
                m[k] = i
    return m


def _parse_cdr_csv(path: Path) -> list[list[str]]:
    """Parse a CDR csv/tsv -> list of row dicts normalized."""
    rows = []
    for delim in (",", "\t", ";"):
        try:
            with path.open("r", encoding="utf-8", errors="replace") as f:
                rd = csv.reader(f, delimiter=delim)
                hdr = next(rd, None)
                if not hdr:
                    continue
                fields = _find_cdr_fields(hdr)
                if len(fields) < 2:
                    continue
                for r in rd:
                    if len(r) < 2:
                        continue
                    rec = {k: (r[i] if i < len(r) else "") for k, i in fields.items()}
                    rows.append(rec)
                if rows:
                    break
        except Exception:
            continue
    return rows


def export_cdr_records(dest: Path, out: Path) -> int:
    """Find .csv/.txt/.tsv files that look like CDRs -> write _records/cdr_*.txt."""
    cdsrcs = [f for f in dest.rglob("*") if f.is_file() and f.suffix in _CDR_EXTS and "_records" not in f.parts]
    total = 0
    for src in cdsrcs:
        try:
            rows = _parse_cdr_csv(src)
            if not rows:
                continue
            path = out / f"cdr_{src.stem}.txt"
            header = "Date | Time | From | To | Duration | Type"
            with path.open("w", encoding="utf-8") as f:
                f.write(header + "\n")
                for r in rows:
                    f.write(f"{r.get('date','')} | {r.get('time','')} | {r.get('from',r.get('caller',''))} | "
                            f"{r.get('to',r.get('callee',''))} | {r.get('duration','')} | {r.get('type','')}\n")
            total += len(rows)
        except Exception:
            pass
    return total