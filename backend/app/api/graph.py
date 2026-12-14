"""Entity relationship graph endpoints."""
import re

from fastapi import APIRouter, HTTPException

from data_pipeline.etl import indexer

from ..core.db import get_conn

router = APIRouter()

ENTITY_RE = {
    "phone": re.compile(r"(?<![\d.])(?:\+84|84|0)(?:[ .-]?\d){9}(?![\d])"),
    "email": re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+"),
    "plate": re.compile(r"\b\d{2}[A-Z]{1,2}\d?[- ]?\d{3}\.?\d{2}\b"),
    "imei": re.compile(r"IMEI\D{0,8}(\d{15})\b", re.I),
}
CONTACT_RE = re.compile(r'"name"\s*:\s*"([^"]{1,60})"\s*,\s*"phone"\s*:\s*"([^"]{6,20})"')
LOC_RE = re.compile(r"^(.{1,80}? dòng \d+):\s*")
CONTACT = "Lưu trong danh bạ"
RELS = [(n, re.compile(rx, re.I)) for n, rx in (
    (CONTACT, r"danh.?b[aạ]|contact"),
    ("Thông tin máy", r"th[oô]ng.?tin.?m[aá]y|thuê bao|\bsim\b|imei|tài khoản (icloud|google|zalo)"),
    ("Email", r"e-?mail|thư điện tử"),
    ("Tin nhắn", r"tin.?nh[aắ]n|\bsms\b|zalo|messenger"),
    ("Cuộc gọi", r"cu[oộ]c.?g[oọ]i|g[oọ]i (đi|đến|nhỡ)|\bcall"),
    ("Giao dịch", r"giao.?d[iị]ch|chuy[eể]n (kho[aả]n|ti[eề]n)|momo|s[oố] ti[eề]n"),
    ("Ghi hình", r"camera|ghi h[iì]nh"),
)]
RANK = {n: i for i, (n, _) in enumerate(RELS)}


def norm_entity(t: str, v: str) -> str:
    if t == "phone":
        d = re.sub(r"\D", "", v)
        return "0" + d[2:] if d.startswith("84") else d
    if t == "plate":
        return re.sub(r"[\s.-]", "", v).upper()
    return v.lower() if t == "email" else v


def line_links(fname: str, line: str):
    found = list(dict.fromkeys(
        (t, norm_entity(t, m.group(m.lastindex or 0)))
        for t, rx in ENTITY_RE.items()
        for m in rx.finditer(line)
    ))
    if not found:
        return None
    m = LOC_RE.match(line)
    text = line[m.end():] if m else line
    rel = next((n for n, rx in RELS if rx.search(fname + " " + line)), "Nhắc tới")
    names = {norm_entity("phone", p): n for n, p in CONTACT_RE.findall(line)}
    if rel == CONTACT and not names:
        name = next((c.strip() for c in text.split(" | ") if re.search(r"[^\W\d_]", c) and not re.search(r"[\d@]", c)), None)
        names = {v: name[:60] for _, v in found} if name else {}
    return found, rel, names, text[:300], m.group(1) if m else None


def build_graph(case: str, devs: list[dict], rows: list[tuple]) -> dict:
    known = {d["name"] for d in devs}
    ents, names, links = {}, {}, {}

    def link(a, b, rel, ev):
        e = links.setdefault((a, b) if a < b else (b, a), {"rels": {}, "ev": []})
        e["rels"][rel] = e["rels"].get(rel, 0) + 1
        if len(e["ev"]) < 30:
            e["ev"].append(ev)

    for fid, fname, device, loc, text in rows:
        src = f"d:{device}" if device in known else "c"
        for line in text.split("\n"):
            r = line_links(fname, line)
            if not r:
                continue
            found, rel, nm, quote, line_loc = r
            names.update(nm)
            ev = {"id": fid, "file": fname, "loc": line_loc or loc, "text": quote}
            for t, v in found:
                ents.setdefault((t, v), set()).add(fid)
                link(src, f"e:{t}:{v}", rel, ev)
            if 1 < len(found) <= 3 and not (rel == CONTACT and sum(t == "phone" for t, _ in found) > 1):
                for i, (t1, v1) in enumerate(found):
                    for t2, v2 in found[i + 1:]:
                        link(f"e:{t1}:{v1}", f"e:{t2}:{v2}", rel, ev)
    nodes = [{"id": "c", "type": "case", "label": case}]
    nodes += [{"id": f"d:{d['name']}", "type": "device", "dtype": d["type"], "label": d["name"], "files": d["count"]} for d in devs]
    nodes += [{"id": f"e:{t}:{v}", "type": t, "label": v, "name": names.get(v), "files": len(fs)} for (t, v), fs in ents.items()]
    edges = [{"from": "c", "to": f"d:{d['name']}", "rels": [["Thu giữ", 1]], "n": 1, "ev": []} for d in devs]
    edges += [
        {"from": a, "to": b, "rels": sorted(e["rels"].items(), key=lambda x: RANK.get(x[0], 99)), "n": sum(e["rels"].values()), "ev": e["ev"]}
        for (a, b), e in links.items()
    ]
    return {"nodes": nodes, "edges": edges}


@router.get("/api/graph")
def graph(case: str):
    with get_conn() as c:
        sig_row = c.execute("SELECT COUNT(*) AS n, COALESCE(MAX(id), 0) AS mx FROM files WHERE collection=%s", (case,)).fetchone()
        sig = (int(sig_row["n"]), int(sig_row["mx"]))
        ck = (case, "en" if en else "vi")
        cached = _forensic_cache.get(ck)
        if cached and cached[0] == sig:
            return cached[1]
        devs = indexer.devices(c, case)["items"]
        if not devs and not any(item["name"] == case for item in indexer.cases(c)):
            raise HTTPException(404, "không có vụ án")
        rows = c.execute(
            "SELECT f.id, f.name, f.device, c.loc, c.text FROM chunks c JOIN files f ON f.id = c.file_id "
            "WHERE f.collection = %s ORDER BY f.id, c.seq LIMIT 20000",
            (case,),
        ).fetchall()
    return build_graph(case, devs, [(r["id"], r["name"], r["device"], r["loc"], r["text"]) for r in rows])


@router.get("/api/graph/all")
def graph_all():
    nodes, edges, seen = {}, {}, {}
    with get_conn() as c:
        all_cases = indexer.cases(c)
    for item in all_cases:
        case = item["name"]

        def ren(i):
            return f"c:{case}" if i == "c" else f"d:{case}:{i[2:]}" if i.startswith("d:") else i

        g = graph(case)
        for n in g["nodes"]:
            i = ren(n["id"])
            if i in nodes:
                nodes[i]["files"] = (nodes[i].get("files") or 0) + (n.get("files") or 0)
                nodes[i]["name"] = nodes[i].get("name") or n.get("name")
            else:
                nodes[i] = {**n, "id": i}
            if i.startswith("e:"):
                seen.setdefault(i, set()).add(case)
        for e in g["edges"]:
            k = (ren(e["from"]), ren(e["to"]))
            old = edges.get(k)
            if old:
                rels = dict(old["rels"])
                for r, n in e["rels"]:
                    rels[r] = rels.get(r, 0) + n
                old.update(rels=sorted(rels.items(), key=lambda x: RANK.get(x[0], 99)), n=old["n"] + e["n"], ev=(old["ev"] + e["ev"])[:30])
            else:
                edges[k] = {**e, "from": k[0], "to": k[1]}
    for i, cs in seen.items():
        nodes[i]["cases"] = len(cs)
    return {"nodes": list(nodes.values()), "edges": list(edges.values())}


_REL_MAP = {
    "Lưu trong danh bạ": ("contact", 1.0),
    "Tin nhắn": ("message", 0.95),
    "Cuộc gọi": ("call", 0.95),
    "Thông tin máy": ("device_info", 0.95),
    "Email": ("email", 0.85),
    "Giao dịch": ("tx", 0.85),
    "Ghi hình": ("camera", 0.8),
    "Nhắc tới": ("mention", 0.6),
}

_FORENSIC_ENTITIES = {
    "group": {"label": "Hồ sơ vụ án", "color": "#00b8ff", "icon": "group"},
    "subject": {"label": "Đối tượng", "color": "#fbbf24", "icon": "user"},
    "device": {"label": "Thiết bị", "color": "#38bdf8", "icon": "device"},
    "phone": {"label": "Số điện thoại", "color": "#22c55e", "icon": "phone"},
    "account": {"label": "Email / Tài khoản", "color": "#a78bfa", "icon": "account"},
    "organization": {"label": "Biển số / Định danh", "color": "#f59e0b", "icon": "organization"},
    "cluster": {"label": "Nhóm chat", "color": "#f59e0b", "icon": "cluster"},
    "person": {"label": "Người chung nhóm", "color": "#38bdf8", "icon": "user"},
}

_FORENSIC_RELATIONS = {
    "seized": {"label": "Thu giữ", "kind": "direct", "color": "#3d8bff"},
    "involved": {"label": "Đối tượng trong vụ", "kind": "direct", "color": "#fbbf24"},
    "owns": {"label": "Thiết bị của đối tượng", "kind": "direct", "color": "#fbbf24"},
    "contact": {"label": "Lưu trong danh bạ", "kind": "direct", "color": "#22c55e"},
    "message": {"label": "Tin nhắn", "kind": "direct", "color": "#38bdf8"},
    "call": {"label": "Cuộc gọi", "kind": "direct", "color": "#06b6d4"},
    "device_info": {"label": "Thông tin máy", "kind": "direct", "color": "#60a5fa"},
    "tx": {"label": "Giao dịch", "kind": "correlated", "color": "#c084fc"},
    "email": {"label": "Email", "kind": "correlated", "color": "#a78bfa"},
    "camera": {"label": "Ghi hình", "kind": "correlated", "color": "#f59e0b"},
    "mention": {"label": "Nhắc tới", "kind": "inferred", "color": "#ff5c8a"},
    "member": {"label": "Thành viên nhóm", "kind": "correlated", "color": "#f59e0b"},
}



_FORENSIC_ENTITIES_EN = {
    "group": {"label": "Case", "color": "#00b8ff", "icon": "case"},
    "subject": {"label": "Subject", "color": "#fbbf24", "icon": "user"},
    "device": {"label": "Device", "color": "#38bdf8", "icon": "device"},
    "phone": {"label": "Phone Number", "color": "#22c55e", "icon": "phone"},
    "account": {"label": "Email / Account", "color": "#a78bfa", "icon": "account"},
    "organization": {"label": "Plate / ID", "color": "#f59e0b", "icon": "organization"},
    "cluster": {"label": "Chat Group", "color": "#f59e0b", "icon": "cluster"},
    "person": {"label": "Shared Member", "color": "#38bdf8", "icon": "user"},
}

_FORENSIC_RELATIONS_EN = {
    "seized": {"label": "Seized", "kind": "direct", "color": "#3d8bff"},
    "involved": {"label": "Subject in case", "kind": "direct", "color": "#fbbf24"},
    "owns": {"label": "Subject's device", "kind": "direct", "color": "#fbbf24"},
    "contact": {"label": "Saved in Contacts", "kind": "direct", "color": "#22c55e"},
    "message": {"label": "Message", "kind": "direct", "color": "#38bdf8"},
    "call": {"label": "Call", "kind": "direct", "color": "#06b6d4"},
    "device_info": {"label": "Device Info", "kind": "direct", "color": "#60a5fa"},
    "tx": {"label": "Transaction", "kind": "correlated", "color": "#c084fc"},
    "email": {"label": "Email", "kind": "correlated", "color": "#a78bfa"},
    "camera": {"label": "Recording", "kind": "correlated", "color": "#f59e0b"},
    "mention": {"label": "Mention", "kind": "inferred", "color": "#ff5c8a"},
    "member": {"label": "Group Member", "kind": "correlated", "color": "#f59e0b"},
}

_forensic_cache: dict[tuple[str, str], tuple[tuple[int, int], dict]] = {}


@router.get("/api/graph/forensic")
def forensic_graph(case: str, lang: str = "vi", device: str | None = None):
    en = lang.lower().startswith("en")
    from .files import list_locations

    with get_conn() as c:
        is_all = (case == "__all__")
        sig_row = c.execute(
            "SELECT COUNT(*) AS n, COALESCE(MAX(id), 0) AS mx FROM files" + ("" if is_all else " WHERE collection=%s"),
            () if is_all else (case,),
        ).fetchone()
        subj = c.execute(
            "SELECT id, name, role FROM subjects" + ("" if is_all else " WHERE case_name=%s") + " ORDER BY id",
            () if is_all else (case,),
        ).fetchall()
        owner = {
            r["name"]: r["subject_id"]
            for r in c.execute(
                "SELECT name, subject_id FROM devices" + ("" if is_all else " WHERE case_name=%s"),
                () if is_all else (case,),
            ).fetchall()
        }
        sig = (int(sig_row["n"]), int(sig_row["mx"]), tuple((r["id"], r["name"], r["role"]) for r in subj), tuple(sorted(owner.items(), key=lambda x: x[0])))
        ck = (case, "en" if en else "vi", device or "")
        cached = _forensic_cache.get(ck)
        if cached and cached[0] == sig:
            return cached[1]
        if is_all:
            devs = []
            for item in indexer.cases(c):
                devs.extend(indexer.devices(c, item["name"])["items"])
        else:
            devs = indexer.devices(c, case)["items"]
            if not devs and not any(item["name"] == case for item in indexer.cases(c)):
                raise HTTPException(404, "không có vụ án")
        if device:
            devs = [d for d in devs if d["name"] == device]
            subj = [r for r in subj if r["id"] == owner.get(device)]
            rows = c.execute(
                "SELECT f.id, f.name, f.device, c.loc, c.text, COALESCE(f.taken_at, f.mtime, f.indexed_at) AS ts "
                "FROM chunks c JOIN files f ON f.id = c.file_id "
                "WHERE " + ("1=1" if is_all else "f.collection = %s") + " AND f.device = %s ORDER BY f.id, c.seq LIMIT 20000",
                (device,) if is_all else (case, device),
            ).fetchall()
        else:
            rows = c.execute(
                "SELECT f.id, f.name, f.device, c.loc, c.text, COALESCE(f.taken_at, f.mtime, f.indexed_at) AS ts "
                "FROM chunks c JOIN files f ON f.id = c.file_id "
                + ("" if is_all else "WHERE f.collection = %s ")
                + "ORDER BY f.id, c.seq LIMIT 20000",
                () if is_all else (case,),
            ).fetchall()

    known = {d["name"] for d in devs}
    ents: dict[tuple[str, str], set[int]] = {}
    names: dict[str, str] = {}
    links: dict[tuple[str, str, str], dict] = {}

    def add_link(src: str, dst: str, rel_key: str, conf: float, ts_val: str | None, ev: dict | None):
        k = (src, dst, rel_key)
        e = links.setdefault(k, {"source": src, "target": dst, "relation": rel_key, "strength": 0, "confidence": conf, "ts": ts_val, "evidence": []})
        e["strength"] += 1
        if conf > e["confidence"]:
            e["confidence"] = conf
        if ts_val and (not e["ts"] or ts_val > e["ts"]):
            e["ts"] = ts_val
        if ev and len(e["evidence"]) < 10:
            e["evidence"].append(ev)

    _JUNK_EMAIL_SUFFIXES = (".messenger", ".whatsapp.net", "@bp2a.", "android", "localhost", ".local", "example.com")

    for r in rows:
        fid, fname, device, loc, text = r["id"], r["name"], r["device"], r["loc"], r["text"]
        ts_iso = r["ts"].isoformat() if hasattr(r["ts"], "isoformat") else (str(r["ts"]) if r["ts"] else None)
        src = f"d:{device}" if device in known else "c"
        for line in text.split("\n"):
            parsed = line_links(fname, line)
            if not parsed:
                continue
            found, rel_vi, nm, quote, line_loc = parsed
            names.update(nm)
            rel_key, conf = _REL_MAP.get(rel_vi, ("mention", 0.6))
            # Bỏ qua "Nhắc tới" (nhiễu regex từ log/hệ thống) để giữ đồ thị sạch
            if rel_key == "mention":
                continue
            ev = {"file": fname, "loc": line_loc or loc or "", "text": quote}
            clean_found = []
            for t, v in found:
                if t == "email" and (v[0].isdigit() and "@org." in v or any(s in v for s in _JUNK_EMAIL_SUFFIXES)):
                    continue
                if t == "imei":
                    continue
                clean_found.append((t, v))
            for t, v in clean_found:
                ents.setdefault((t, v), set()).add(fid)
                add_link(src, f"e:{t}:{v}", rel_key, conf, ts_iso, ev)

    loc_nodes = {}

    # Chọn thực thể vòng ngoài theo đúng 2 tiêu chí:
    # 1. Giao nhau đa thiết bị (>= 2 thiết bị)
    # 2. Top liên hệ thật (Danh bạ, hoặc Tin nhắn / Cuộc gọi / Giao dịch có tần suất cao)
    ent_devs: dict[str, set[str]] = {}
    ent_rels: dict[str, set[str]] = {}
    ent_dev_score: dict[tuple[str, str], int] = {}
    for (src, dst, rel_key), e in links.items():
        if src.startswith("d:") and not dst.startswith("d:") and dst != "c":
            ent_devs.setdefault(dst, set()).add(src)
            ent_rels.setdefault(dst, set()).add(rel_key)
            ent_dev_score[(src, dst)] = ent_dev_score.get((src, dst), 0) + e["strength"]

    keep_entities: set[str] = {eid for eid, ds in ent_devs.items() if len(ds) >= 2}

    # Top tối đa 15 liên hệ thật mỗi thiết bị (tổng vòng ngoài ~30-60 node)
    per_dev_limit = max(8, min(15, 45 // max(1, len(devs))))
    for d in devs:
        d_id = f"d:{d['name']}"
        cands = []
        for (src, dst), sc in ent_dev_score.items():
            if src != d_id or dst in keep_entities or dst.startswith("loc:"):
                continue
            rs = ent_rels.get(dst, set())
            has_name = False
            if dst.startswith("e:"):
                _, _, v = dst.split(":", 2)
                has_name = bool(names.get(v))
            if "contact" in rs or (("message" in rs or "call" in rs or "tx" in rs) and (has_name or sc >= 2)):
                score = (1000 if "contact" in rs or has_name else 0) + sc
                cands.append((score, dst))
        cands.sort(reverse=True)
        for _, eid in cands[:per_dev_limit]:
            keep_entities.add(eid)

    # Dựng danh sách nodes (Vụ án -> Thiết bị -> Thực thể đã lọc)
    nodes = [
        {"id": "c", "type": "group", "icon": "case", "name": f"Case: {case}" if en else f"Vụ án: {case}", "level": 0, "info": ({"Case": case, "Devices": len(devs)} if en else {"Hồ sơ": case, "Số thiết bị": len(devs)})},
    ]
    role_vi = {"suspect": "Nghi phạm", "related": "Liên quan", "victim": "Bị hại", "witness": "Nhân chứng"}
    subj_ids = {r["id"] for r in subj}
    for r in subj:
        n_dev = sum(1 for d in devs if owner.get(d["name"]) == r["id"])
        nodes.append({
            "id": f"s:{r['id']}",
            "type": "subject",
            "name": r["name"],
            "level": 1,
            "info": ({"Role": r["role"], "Devices": n_dev} if en else {"Vai trò": role_vi.get(r["role"], r["role"]), "Số thiết bị": n_dev}),
        })
        add_link("c", f"s:{r['id']}", "involved", 1.0, None, None)
    for d in devs:
        sid = owner.get(d["name"])
        nodes.append({
            "id": f"d:{d['name']}",
            "type": "device",
            "name": d["name"],
            "level": 2,
            "info": ({"Device Type": d.get("type") or "phone", "Files": d.get("count") or 0} if en else {"Loại thiết bị": d.get("type") or "phone", "Số tệp": d.get("count") or 0}),
        })
        if sid in subj_ids:
            add_link(f"s:{sid}", f"d:{d['name']}", "owns", 1.0, None, None)
        else:
            add_link("c", f"d:{d['name']}", "seized", 1.0, None, None)

    type_map = {"phone": "phone", "email": "account", "plate": "organization"}
    for (t, v), fids in ents.items():
        eid = f"e:{t}:{v}"
        if eid not in keep_entities:
            continue
        nm = names.get(v)
        lbl = f"{nm} ({v})" if nm and t == "phone" else (nm or v)
        info = {"Value": v, "Files": len(fids)} if en else {"Giá trị": v, "Số tệp": len(fids)}
        if nm:
            info["Contact Name" if en else "Tên danh bạ"] = nm
        if len(ent_devs.get(eid, set())) >= 2:
            info["Cross-Device" if en else "Giao nhau"] = f"{len(ent_devs[eid])} devices" if en else f"{len(ent_devs[eid])} thiết bị"
        nodes.append({
            "id": eid,
            "type": type_map.get(t, "phone"),
            "name": lbl,
            "level": 3,
            "info": info,
        })

    for g in loc_nodes.values():
        if g["id"] not in keep_entities:
            continue
        nodes.append({
            "id": g["id"],
            "type": "location",
            "name": g["name"],
            "level": 3,
            "info": {
                "Tọa độ": f"{g['lat']:.5f}, {g['lon']:.5f}",
                "Nguồn": ", ".join(sorted(g["sources"])),
                "Giao nhau": f"{len(g['devs'])} thiết bị",
                "Số lần ghi nhận": len(g["times"]),
            },
        })


    # Thêm tất cả các nhóm chat có chung thành viên (cùng nhau có người)
    try:
        with get_conn() as c2:
            chat_rows = c2.execute(
                "SELECT device, name, text_content FROM files "
                "WHERE collection = %s AND path LIKE '%%/_chat/%%' "
                "AND (name LIKE '%%_group_%%' OR name LIKE 'wechat_%%' OR name LIKE 'whatsapp_%%' OR name LIKE 'messenger_%%' OR name LIKE 'telegram_%%') "
                "AND text_content IS NOT NULL",
                (case,),
            ).fetchall()
        chat_groups: dict[str, dict] = {}
        for cr in chat_rows:
            dev = cr["device"] or ""
            is_grp_file = "_group_" in (cr["name"] or "")
            for ln in (cr["text_content"] or "").splitlines()[1:]:
                pts = [pt.strip() for pt in ln.split(" | ")]
                if len(pts) < 4:
                    continue
                ts_raw, frm, to = pts[0], pts[1], pts[2]
                if frm in ("Chủ máy", "") or frm.startswith("ID ") or "@lid" in frm or len(frm) < 2:
                    continue
                if not is_grp_file and to == frm:
                    continue
                if to in ("Chủ máy", "") or len(to) < 2:
                    continue
                g = chat_groups.setdefault(to, {"devs": set(), "members": {}, "ts": None})
                g["devs"].add(dev)
                g["members"][frm] = g["members"].get(frm, 0) + 1
                ts_c = ts_raw.replace(" ", "T") if len(ts_raw) >= 10 and ts_raw[0].isdigit() else None
                if ts_c and (not g["ts"] or ts_c > g["ts"]):
                    g["ts"] = ts_c

        mem_to_groups: dict[str, set[str]] = {}
        for gname, ginfo in chat_groups.items():
            for mname in ginfo["members"]:
                mem_to_groups.setdefault(mname, set()).add(gname)

        shared_mems = {m: gs for m, gs in mem_to_groups.items() if len(gs) >= 2}
        shared_groups = {g for gs in shared_mems.values() for g in gs}

        for gname in sorted(shared_groups):
            ginfo = chat_groups[gname]
            gid = f"grp:{gname}"
            nodes.append({
                "id": gid,
                "type": "cluster",
                "name": gname,
                "level": 3,
                "info": {
                    "Members" if en else "Số thành viên": len(ginfo["members"]),
                    "Shared Members" if en else "Thành viên chung": sum(1 for m in ginfo["members"] if m in shared_mems),
                    "Devices" if en else "Thiết bị": ", ".join(sorted(d for d in ginfo["devs"] if d)),
                },
            })
            for dev in ginfo["devs"]:
                src = f"d:{dev}" if dev in known else "c"
                add_link(src, gid, "message", 0.9, ginfo["ts"], {"file": "Group Chat" if en else "Chat nhóm", "loc": gname, "text": f"{len(ginfo['members'])} members" if en else f"{len(ginfo['members'])} thành viên"})

        for mname, gs in sorted(shared_mems.items()):
            pid = f"person:{mname}"
            nodes.append({
                "id": pid,
                "type": "person",
                "name": mname,
                "level": 4,
                "info": {
                    "Groups Joined" if en else "Số nhóm tham gia": len(gs),
                    "Groups" if en else "Các nhóm": ", ".join(sorted(gs)[:8]),
                },
            })
            for gname in gs:
                cnt = chat_groups[gname]["members"].get(mname, 1)
                add_link(f"grp:{gname}", pid, "member", 0.9, chat_groups[gname]["ts"], {"file": gname, "loc": mname, "text": f"{cnt} messages in group" if en else f"{cnt} tin nhắn trong nhóm"})
    except Exception:
        pass

    valid_ids = {n["id"] for n in nodes}
    out_links = []
    for e in links.values():
        if e["source"] not in valid_ids or e["target"] not in valid_ids:
            continue
        rel_dict = _FORENSIC_RELATIONS_EN if en else _FORENSIC_RELATIONS
        rel_info = rel_dict.get(e["relation"], {})
        out_links.append({
            "source": e["source"],
            "target": e["target"],
            "relation": e["relation"],
            "label": f"{rel_info.get('label', e['relation'])} ({e['strength']})" if e["strength"] > 1 else rel_info.get("label", e["relation"]),
            "strength": e["strength"],
            "confidence": e["confidence"],
            "ts": e["ts"],
            "info": ({"Occurrences" if en else "Số lần xuất hiện": e["strength"], "Evidence" if en else "Bằng chứng": " | ".join(f"[{ev['file']}] {ev['text'][:80]}" for ev in e["evidence"][:3])}) if e["evidence"] else None,
        })

    res = {
        "root": "c",
        "case": {"name": case, "devices": len(devs)},
        "entityTypes": _FORENSIC_ENTITIES_EN if en else _FORENSIC_ENTITIES,
        "relationTypes": _FORENSIC_RELATIONS_EN if en else _FORENSIC_RELATIONS,
        "nodes": nodes,
        "links": out_links,
    }
    _forensic_cache[ck] = (sig, res)
    return res
