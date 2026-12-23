"""Cloud forensic extractor (iCloud via pyicloud, Google/Meta/TikTok via OAuth/token)."""

from __future__ import annotations

import json
from pathlib import Path
import urllib.error
import urllib.request

from .common import write_parts


def pull_icloud(username: str, password: str, dest: Path, twofa_code: str = "") -> dict:
    """Authenticate to iCloud via pyicloud and pull contacts, calendar, photos metadata, and Drive files."""
    try:
        from pyicloud import PyiCloudService
    except ImportError as exc:
        return {"ok": False, "error": f"Thiếu pyicloud: {exc}"}

    api = PyiCloudService(username, password)
    if api.requires_2fa:
        if not twofa_code:
            return {"ok": False, "requires_2fa": True, "error": "Tài khoản bật 2FA, cần nhập mã xác thực 6 số"}
        if not api.validate_2fa_code(twofa_code):
            return {"ok": False, "requires_2fa": True, "error": "Mã 2FA không hợp lệ"}

    out = dest / "_records"
    out.mkdir(parents=True, exist_ok=True)
    drive_dir = dest / "_cloud" / "icloud_drive"
    drive_dir.mkdir(parents=True, exist_ok=True)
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
        events = list(api.calendar.events() or [])
        ev_rows = [
            f"{e.get('startDate', '')} | {e.get('title', '')} | {e.get('location', '')}"
            for e in events[:1000]
        ]
        if ev_rows:
            write_parts(out / "lich_icloud", "Thời gian | Tiêu đề | Địa điểm", ev_rows)
            total += len(ev_rows)
    except Exception:
        pass

    try:
        drive_items = api.drive.dir() or []
        d_rows = []
        dl_bytes = 0
        dl_count = 0
        for name in drive_items[:1000]:
            d_rows.append(f"iCloud Drive | {name}")
            if dl_count < 40 and dl_bytes < (50 << 20):
                try:
                    node = api.drive[name]
                    if getattr(node, "type", "") == "file" and (getattr(node, "size", 0) or 0) <= (10 << 20):
                        with node.open(stream=True) as resp:
                            data = resp.raw.read()
                        safe = Path(name).name or f"drive_{dl_count}"
                        (drive_dir / safe).write_bytes(data)
                        dl_bytes += len(data)
                        dl_count += 1
                except Exception:
                    pass
        if d_rows:
            write_parts(out / "cloud_icloud_drive", "Nguồn | Tệp / Thư mục", d_rows)
            total += len(d_rows)
    except Exception:
        pass

    try:
        p_rows = []
        for i, ph in enumerate(api.photos.all):
            if i >= 200:
                break
            p_rows.append(f"{getattr(ph, 'created', '')} | {getattr(ph, 'filename', '')} | {getattr(ph, 'size', '')}")
        if p_rows:
            write_parts(out / "cloud_icloud_photos", "Ngày tạo | Tên ảnh | Kích thước", p_rows)
            total += len(p_rows)
    except Exception:
        pass

    return {"ok": True, "count": total}


def _fetch_json(url: str, token: str) -> dict:
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8", errors="replace"))


def pull_token_json(provider: str, token: str, dest: Path) -> dict:
    """Pull profile, Drive/posts, and activity JSON from token-based cloud APIs (Google / Meta / TikTok)."""
    prov = provider.lower().strip()
    urls = {
        "google": "https://www.googleapis.com/oauth2/v2/userinfo",
        "meta": "https://graph.facebook.com/me?fields=id,name,email",
        "tiktok": "https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url",
    }
    url = urls.get(prov)
    if not url:
        return {"ok": False, "error": f"Provider chưa hỗ trợ trực tiếp qua REST: {provider}"}
    if not token.strip():
        return {"ok": False, "error": "Cần nhập Access Token"}

    try:
        data = _fetch_json(url, token.strip())
    except urllib.error.HTTPError as exc:
        return {"ok": False, "error": f"HTTP {exc.code}: Token không hợp lệ hoặc thiếu quyền"}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}

    cdir = dest / "_cloud"
    cdir.mkdir(parents=True, exist_ok=True)
    out = dest / "_records"
    out.mkdir(parents=True, exist_ok=True)
    (cdir / f"{prov}_profile.json").write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")

    rows = [f"{prov} | Profile | {json.dumps(data, ensure_ascii=False)[:300]}"]
    if prov == "google":
        try:
            gdrv = _fetch_json("https://www.googleapis.com/drive/v3/files?pageSize=200&fields=files(id,name,mimeType,size,modifiedTime)", token.strip())
            (cdir / "google_drive.json").write_text(json.dumps(gdrv, ensure_ascii=False, indent=2), encoding="utf-8")
            for f in gdrv.get("files", []):
                rows.append(f"Google Drive | {f.get('modifiedTime', '')} | {f.get('name', '')} ({f.get('mimeType', '')})")
        except Exception:
            pass
    elif prov == "meta":
        try:
            posts = _fetch_json("https://graph.facebook.com/me/posts?limit=100&fields=created_time,message,story", token.strip())
            (cdir / "meta_posts.json").write_text(json.dumps(posts, ensure_ascii=False, indent=2), encoding="utf-8")
            for p in posts.get("data", []):
                rows.append(f"Meta Post | {p.get('created_time', '')} | {(p.get('message') or p.get('story') or '')[:200]}")
        except Exception:
            pass

    write_parts(out / f"cloud_{prov}", "Nguồn | Chi tiết | Nội dung", rows)
    return {"ok": True, "count": len(rows), "data": data}
