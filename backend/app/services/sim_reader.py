"""Physical SIM card reader via PC/SC (pyscard)."""

from __future__ import annotations

from pathlib import Path
from .common import write_parts


def probe_sim_readers() -> dict:
    try:
        from smartcard.System import readers
        rlist = [str(r) for r in readers()]
        return {"available": True, "readers": rlist}
    except Exception as exc:
        return {"available": False, "readers": [], "error": str(exc)[:200]}


def _bcd_swap(data: list[int]) -> str:
    out = []
    for b in data:
        lo, hi = b & 0x0F, (b >> 4) & 0x0F
        if lo <= 9:
            out.append(str(lo))
        if hi <= 9:
            out.append(str(hi))
    return "".join(out)


def read_sim_to_records(dest: Path, reader_index: int = 0) -> dict:
    """Read ICCID (2FE2) and IMSI (6F07) from a physical SIM card via PC/SC."""
    from smartcard.System import readers

    rlist = readers()
    if not rlist or reader_index >= len(rlist):
        return {"ok": False, "error": "Không tìm thấy đầu đọc thẻ SIM PC/SC"}

    conn = rlist[reader_index].createConnection()
    conn.connect()
    rows: list[str] = [f"Reader | {rlist[reader_index]}"]

    def _select_read(fid_hi: int, fid_lo: int, length: int) -> list[int]:
        _, sw1, sw2 = conn.transmit([0xA0, 0xA4, 0x00, 0x00, 0x02, fid_hi, fid_lo])
        if sw1 not in (0x90, 0x9F):
            return []
        data, s1, _ = conn.transmit([0xA0, 0xB0, 0x00, 0x00, length])
        return data if s1 == 0x90 else []

    _select_read(0x3F, 0x00, 0)
    iccid_raw = _select_read(0x2F, 0xE2, 10)
    if iccid_raw:
        rows.append(f"ICCID | {_bcd_swap(iccid_raw)}")
    _select_read(0x7F, 0x20, 0)
    imsi_raw = _select_read(0x6F, 0x07, 9)
    if imsi_raw:
        rows.append(f"IMSI | {_bcd_swap(imsi_raw)[1:]}")

    out = dest / "_records"
    out.mkdir(parents=True, exist_ok=True)
    write_parts(out / "sim_vat_ly", "Trường | Giá trị", rows)
    return {"ok": True, "count": len(rows), "rows": rows}
