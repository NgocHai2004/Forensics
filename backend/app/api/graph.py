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
