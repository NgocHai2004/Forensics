"""Trusted Python adapters shared by device acquisition and imported evidence."""

from dataclasses import dataclass
from pathlib import Path
from typing import Callable
import shutil
import tempfile
from . import records, ios


@dataclass(frozen=True)
class Parser:
    key: str
    label: str
    version: str
    enabled: Callable[[Path], bool]
    read: Callable[[Path], int]
    suffixes: tuple[str, ...] = ()


def apple(root):
    return (root / "_ios_files").is_dir()


def messenger(root):
    return apple(root) or (root / "_root_data").is_dir()


PLUGINS = (
    Parser("zalo", "Zalo", "1", apple, ios.export_zalo),
    Parser("imessage", "iMessage", "1", apple, ios.export_imessage),
    Parser("whatsapp", "WhatsApp", "1", apple, ios.export_whatsapp),
    Parser("wechat", "WeChat", "1", apple, ios.export_wechat),
    Parser("messenger", "Messenger", "1", messenger, ios.export_messenger),
)


def run(root: Path, plugins=None):
    results = []

    def capture(key, label, version, read):
        result = dict(key=key, label=label, version=version, count=0)
        try:
            result["count"] = read()
        except Exception as exc:
            result["error"] = f"{type(exc).__name__}: {exc}"[:240]
        results.append(result)

    for plugin in PLUGINS if plugins is None else plugins:

        def parse():
            if plugin.enabled(root):
                return plugin.read(root)
            return 0

        capture(plugin.key, plugin.label, plugin.version, parse)
    errors = []
    capture("records", "Bản ghi hệ thống và JSON", "1", lambda: records.export_records(root, errors))
    results.extend(errors)
    return results


def summary(results):
    errors = [r["key"] + ": " + r["error"] for r in results if r.get("error")]
    counts = [f"{r['label']} {r['count']}" for r in results if r["count"]]
    return " · ".join(counts + errors)[:1500], len(errors)


def imported(root: Path):
    """Parse isolated copies only. Never let a parser clean up imported _records or _chat."""
    from ..core.config import MIN_FREE

    extensions = {".json"}
    for plugin in PLUGINS:
        extensions.update(plugin.suffixes)
    with tempfile.TemporaryDirectory(dir=root.parent) as tmp:
        work = Path(tmp)
        entries = list(root.iterdir())
        if len(entries) == 1 and entries[0].is_dir() and not entries[0].name.startswith("_"):
            source = entries[0]
        else:
            source = root
        for file in source.rglob("*"):
            if file.is_symlink() or not file.is_file() or not file.resolve().is_relative_to(root.resolve()):
                continue
            rel = file.relative_to(source)
            if rel.parts[0] in {"_ios_files", "_root_data"} and not file.name.lower().endswith(
                (
                    ".sqlite",
                    ".sqlitedb",
                    ".storedata",
                    ".db",
                    ".plist",
                    "-wal",
                    "-shm",
                    "threads_db2",
                    *extensions,
                )
            ):
                continue
            if (
                rel.parts[0] not in {"_aqf", "_ios_files", "_root_data"}
                and file.suffix.lower() not in extensions
            ):
                continue
            if file.stat().st_size + MIN_FREE > shutil.disk_usage(work).free:
                raise ValueError("Không đủ chỗ cho bản sao phân tích")
            target = work / rel
            if rel.parts[0] in ("_records", "_chat"):
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(file, target)
        results = []
        if not (work / "_ios_files").exists():
            for manifest in source.rglob("Manifest.db"):
                if manifest.with_suffix(".plist").is_file():
                    try:
                        restore_plain_backup(manifest, work)
                    except Exception as exc:
                        results.append(dict(key="iOS", count=0, error=str(exc)[:200]))
                    break
        results.extend(run(work))
        output = root / "_derived"
        if output.exists():
            output = root / ("_derived_" + work.name)
        for key in ("_chat", "_records"):
            folder = work / key
            if folder.is_dir() and any(folder.rglob("*.txt")):
                output.mkdir(exist_ok=True)
                folder.rename(output / key)
        return results


def restore_plain_backup(manifest, work):
    """Map application databases from one unencrypted Apple backup into the scratch tree."""
    import plistlib
    import re
    import sqlite3
    from contextlib import closing
    from ..core.config import MIN_FREE

    with manifest.with_suffix(".plist").open("rb") as stream:
        if plistlib.load(stream).get("IsEncrypted"):
            raise ValueError("Cần bản sao lưu iOS đã giải mã")
    with closing(sqlite3.connect(manifest.as_uri() + "?immutable=1", uri=True)) as db:
        db.execute("PRAGMA trusted_schema=OFF")
        for fid, domain, name in db.execute("SELECT fileID,domain,relativePath FROM Files WHERE flags=1"):
            if not isinstance(fid, str) or not re.fullmatch("[a-fA-F0-9]{40}", fid) or not name or not domain:
                continue
            rel = Path(domain, name)
            if (
                rel.is_absolute()
                or ".." in rel.parts
                or not name.lower().endswith(
                    (".db", ".sqlite", ".sqlitedb", ".storedata", ".plist", "-wal", "-shm")
                )
            ):
                continue
            src = manifest.parent / fid[:2] / fid
            if not src.is_file() or not src.resolve().is_relative_to(manifest.parent.resolve()):
                continue
            if src.stat().st_size + MIN_FREE > shutil.disk_usage(work).free:
                raise ValueError("Không đủ chỗ cho bản sao phân tích")
            dest = work / "_ios_files" / rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            if not dest.exists():
                shutil.copy2(src, dest)
