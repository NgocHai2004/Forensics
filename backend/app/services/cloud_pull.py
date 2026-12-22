"""Cloud forensic extractor (iCloud via pyicloud, Google/Meta/TikTok via OAuth/token)."""

from __future__ import annotations

import json
from pathlib import Path
import urllib.request

from .common import write_parts


def pull_icloud(username: str, password: str, dest: Path, twofa_code: str = "") -> dict:
    """Authenticate to iCloud via pyicloud and pull contacts, calendar, and drive metadata."""
    try:
        from pyicloud import PyiCloudService
    except ImportError as exc:
        return {"ok": False, "error": f"Thiếu pyicloud: {exc}"}

    api = PyiCloudService(username, password)
    if api.requires_2fa:
        if not twofa_code:
            return {"ok": False, "requires_2fa": True, "error": "Tài khoản bật 2FA, cần nhập mã xác thực 6 số"}
        if not api.validate_2fa_code(twofa_code):
            return {"ok": False, "error": "Mã 2FA không hợp lệ"}

    out = dest / "_records"
    out.mkdir(parents=True, exist_ok=True)
    total = 0

    try:
        contacts = list(api.contacts.all() or [])
        c_rows = [
            f"{c.get('firstName', '')} {c.get('lastName', '')} | {c.get('phones', '')} | {c.get('emailAddresses', '')}"
            for c in contacts[:2000]
        ]
        if c_rows:
            write_parts(out / "danh_ba_icloud", "Tên | Điện thoại | Email", c_rows)
            total += len(c_rows)
    except Exception:
        pass

    try:
        drive_items = api.drive.dir() or []
        d_rows = [f"iCloud Drive | {name}" for name in drive_items[:1000]]
        if d_rows:
            write_parts(out / "cloud_icloud_drive", "Nguồn | Tệp / Thư mục", d_rows)
            total += len(d_rows)
    except Exception:
        pass

    return {"ok": True, "count": total}


def pull_token_json(provider: str, token: str, dest: Path) -> dict:
    """Pull profile/activity JSON from token-based cloud APIs (Google / Meta / TikTok)."""
    urls = {
        "google": "https://www.googleapis.com/oauth2/v2/userinfo",
        "meta": "https://graph.facebook.com/me?fields=id,name,email",
    }
    url = urls.get(provider.lower())
    if not url:
        return {"ok": False, "error": f"Provider chưa hỗ trợ trực tiếp qua REST: {provider}"}
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(req, timeout=20) as resp:
        data = json.loads(resp.read().decode("utf-8", errors="replace"))
    cdir = dest / "_cloud"
    cdir.mkdir(parents=True, exist_ok=True)
    (cdir / f"{provider.lower()}_profile.json").write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    return {"ok": True, "data": data}
