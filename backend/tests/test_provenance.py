"""Bảng quy tắc trích xuất/khôi phục. Mọi đường dẫn ở đây là dữ liệu giả.

Phần đối chiếu SQL chỉ chạy khi có MF_TEST_PSQL (lệnh psql đọc SQL từ stdin). Câu lệnh nằm trong
READ ONLY và dùng CTE che tên bảng thật, nên không đọc hay ghi bảng nào.
"""
import json
import os
import shlex
import subprocess
from contextlib import contextmanager

import pytest

from app.api import review
from app.services import packaging, provenance

IMP = "import_" + "a" * 32

# (đường dẫn, phương thức nhập, origin, kind, verified)
CASES = [
    # SQLite: tệp gộp cả dòng WAL nên chưa xác minh
    ("_records/khoi_phuc_sqlite_deleted.txt", None, "recovered", "sqlite", False),
    ("_records/khoi_phuc_sqlite_deleted_p2.txt", None, "recovered", "sqlite", False),
    ("_records/sqlite_deleted.txt", None, "recovered", "sqlite", False),
    (IMP + "/_derived/_records/khoi_phuc_sqlite_deleted.txt", None, "recovered", "sqlite", False),
    ("sdcard/Documents/khoi_phuc_sqlite_deleted.txt", None, "extracted", None, True),
    ("my_records/khoi_phuc_sqlite_deleted.txt", None, "extracted", None, True),
    ("_records/ghi_chu/sqlite_deleted.txt", None, "extracted", None, True),
    # Carving quét cả ảnh đĩa nên có thể trúng tệp còn sống: chưa xác minh
    ("offset_00000000000001ff.jpg", None, "recovered", "carve", False),
    (IMP + "/offset_00000000000001ff.png", None, "recovered", "carve", False),
    ("recup.1/f0001.jpg", None, "recovered", "carve", False),
    ("recup_dir.12/f0001.jpg", None, "recovered", "carve", False),
    ("offset_1ff.jpg", None, "extracted", None, True),
    ("offset_00000000000001fg.jpg", None, "extracted", None, True),
    ("offset_00000000000001ff0.jpg", None, "extracted", None, True),
    ("offset_00000000000001ff", None, "extracted", None, True),
    ("my_offset_00000000000001ff.jpg", None, "extracted", None, True),
    ("offset_00000000000001ff.d/a.jpg", None, "extracted", None, True),
    ("sdcard/recuperation/a.jpg", None, "extracted", None, True),
    ("sdcard/recup_photos/a.jpg", None, "extracted", None, True),
    # photorec /d <đích>/recup tạo recup.1, recup.2…; tên mặc định của PhotoRec là recup_dir.N
    ("sdcard/Recup/a.jpg", None, "extracted", None, True),
    ("sdcard/recup_dir/a.jpg", None, "extracted", None, True),
    ("sdcard/recup.old/a.jpg", None, "extracted", None, True),
    ("sdcard/recup.1", None, "extracted", None, True),
    # Sleuthkit
    ("_block_raw/deleted_carved/12-128-1_a.jpg", None, "recovered", "deleted", True),
    ("_disk_files/p0/$OrphanFiles/a.jpg", None, "recovered", "deleted", True),
    ("_disk_files/p0/$orphanfiles/a.jpg", None, "recovered", "deleted", True),
    ("_block_raw/sdb.raw", None, "extracted", None, True),
    ("_block_raw/sleuthkit_deleted_list.txt", None, "extracted", None, True),
    ("sdcard/deleted_carved/a.jpg", None, "extracted", None, True),
    ("_disk_files/p0/OrphanFiles/a.jpg", None, "extracted", None, False),
    ("sdcard/$OrphanFiles.txt", None, "extracted", None, True),
    # Nguồn nhập: bản ghi phân tích đi theo nguồn
    (IMP + "/DCIM/a.jpg", "deleted", "recovered", "deleted", True),
    (IMP + "/_derived/_records/tin_nhan_sms.txt", "deleted", "recovered", "deleted", True),
    (IMP + "/a.jpg", "carve", "recovered", "carve", False),
    (IMP + "/DCIM/a.jpg", "allocated", "extracted", None, True),
    (IMP + "/DCIM/a.jpg", "folder", "extracted", None, True),
    # Thùng rác
    ("sdcard/DCIM/.trashed-1700000000-a.jpg", None, "recovered", "trash", True),
    ("sdcard/DCIM/.TRASHED-1700000000-a.jpg", None, "recovered", "trash", True),
    (".trashed-1700000000-a.jpg", None, "recovered", "trash", True),
    ("sdcard/.Trash/a.jpg", None, "recovered", "trash", True),
    (".Trashes/501/a.jpg", None, "recovered", "trash", True),
    ("C/$RECYCLE.BIN/S-1/a.jpg", None, "recovered", "trash", True),
    ("_disk_files/p1/$RECYCLE.BIN/a.jpg", None, "recovered", "trash", False),
    ("_recovered_trash/sdcard/.Trash/a.jpg", None, "recovered", "trash", True),
    ("_recovered_trash/sdcard/RecentlyDeleted/a.jpg", None, "recovered", "trash", True),
    ("_records/thung_rac_khoi_phuc.txt", None, "recovered", "trash", True),
    ("_records/thung_rac_khoi_phuc_p1.txt", None, "recovered", "trash", True),
    ("home/u/.local/share/Trash/files/a.jpg", None, "recovered", "trash", True),
    ("share/trash/a.jpg", None, "recovered", "trash", True),
    ("sdcard/.RecycleBin/a.jpg", None, "recovered", "trash", True),
    ("C\\$Recycle.Bin\\a.jpg", None, "recovered", "trash", True),
    ("sdcard/a\\.trashed-1-b.jpg", None, "recovered", "trash", True),
    ("sdcard/my\\folder\\a.jpg", None, "extracted", None, True),
    ("sdcard/Trash/a.jpg", None, "extracted", None, True),
    ("sdcard/myshare/Trash/a.jpg", None, "extracted", None, True),
    ("sdcard/share/Trashed/a.jpg", None, "extracted", None, True),
    ("sdcard/share/Trash", None, "extracted", None, True),
    ("sdcard/x.recyclebin/a.jpg", None, "extracted", None, True),
    ("D/Recycle.Bin/a.jpg", None, "recovered", "trash", True),
    ("sdcard/.trashbin/a.jpg", None, "recovered", "trash", True),
    ("Media/PhotoData/RecentlyDeleted/a.jpg", None, "recovered", "trash", True),
    ("sdcard/myrecycle.bin/a.jpg", None, "extracted", None, True),
    ("sdcard/recycleXbin/a.jpg", None, "extracted", None, True),
    ("sdcard/trashbin/a.jpg", None, "extracted", None, True),
    ("sdcard/RecentlyDeletedNotes/a.jpg", None, "extracted", None, True),
    ("sdcard/RecentlyDeleted", None, "extracted", None, True),
    ("sdcard/.recyclebin_old/a.jpg", None, "extracted", None, True),
    ("sdcard/.trash", None, "extracted", None, True),
    ("sdcard/my.trash/a.jpg", None, "extracted", None, True),
    ("sdcard/.trash_notes/a.jpg", None, "extracted", None, True),
    ("sdcard/trashed-1.jpg", None, "extracted", None, True),
    ("sdcard/a.trashed-1.jpg", None, "extracted", None, True),
    ("sdcard/recycle.bin.txt", None, "extracted", None, True),
    ("sdcard/x$recycle.bin/a.jpg", None, "extracted", None, True),
    ("sdcard/thung_rac/a.jpg", None, "extracted", None, True),
    ("sdcard/my_recovered_trash/a.jpg", None, "extracted", None, True),
    # Bản sao dữ liệu còn sống
    ("_recovered_ott_cache/zalo/0001_a.jpg", None, "extracted", None, True),
    ("_records/cache_app_ott_p1.txt", None, "extracted", None, True),
    ("sdcard/DCIM/.thumbnails/1.jpg", None, "extracted", None, True),
    ("_recovered_trash/sdcard/DCIM/.thumbnails/1.jpg", None, "extracted", None, True),
    ("_recovered_trash/sdcard/.Trash/.thumbnails/1.jpg", None, "recovered", "trash", True),
    # Còn lại
    ("_disk_files/p0/DCIM/a.jpg", None, "extracted", None, False),
    ("sdcard/_disk_files.txt", None, "extracted", None, True),
    ("sdcard/Ảnh/ký ức.jpg", None, "extracted", None, True),
    ("sdcard/.trashes\n", None, "extracted", None, True),
    ("_records/tin_nhan_sms.txt", None, "extracted", None, True),
]


@pytest.mark.parametrize("rel,method,origin,kind,verified", CASES)
def test_classify(rel, method, origin, kind, verified):
    assert provenance.classify(rel, method) == {"origin": origin, "kind": kind, "verified": verified}


def test_every_kind_has_a_label():
    assert provenance.LABELS["trash"] == "Thùng rác"
    assert {c[3] for c in CASES if c[3]} == set(provenance.LABELS)


@pytest.mark.parametrize("rel,method,origin,kind,verified", [c for c in CASES if c[1] is None])
def test_old_manifest_fallback_uses_same_rule(rel, method, origin, kind, verified):
    assert packaging._is_recovered_rel(rel) is (origin == "recovered")


class FakeDb:
    """Chỉ trả nguồn nhập và mã gói; ghi lại lệnh để kiểm tra không có lệnh ghi mới."""

    def __init__(self, sources):
        self.sources, self.sql = sources, []

    def execute(self, sql, args=()):
        self.sql.append(sql)
        self.last = sql
        return self

    def fetchone(self):
        return {"id": 1}

    def fetchall(self):
        assert "review_sources" in self.last
        return self.sources


@pytest.mark.parametrize("whole_case", [False, True])
def test_package_counts(tmp_path, monkeypatch, whole_case):
    uploads = tmp_path / "uploads"
    # Tên thiết bị trùng mẫu không được làm cả thiết bị thành khôi phục
    device = uploads / "case" / "recup.1"
    names = ["sdcard/a.jpg", "sdcard/.Trash/b.jpg", "recup.2/f1.jpg", "_recovered_ott_cache/zalo/c.jpg",
             IMP + "/d.jpg", IMP + "/_derived/_records/e.txt", "_disk_files/p0/f.jpg"]
    for name in names:
        p = device / name
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(name)
    db = FakeDb([{"root": str(device / IMP), "method": "deleted"}])

    @contextmanager
    def conn():
        yield db

    monkeypatch.setattr(packaging, "get_conn", conn)
    monkeypatch.setattr(packaging, "UPLOADS", uploads)
    _, arc, man = packaging.create_package("case", device.parent if whole_case else device, tmp_path / "out")
    data = json.loads(man.read_text(encoding="utf-8"))
    assert (data["extracted_count"], data["recovered_count"], data["trash_count"]) == (3, 4, 1)
    got = {x["rel"].removeprefix("recup.1/") if whole_case else x["rel"]: x for x in data["files"]}
    assert {n for n in names if got[n]["origin"] == "recovered"} == {names[1], names[2], names[4], names[5]}
    assert got[names[6]]["verified"] is False
    assert packaging.verify_package(arc, man)[0]
    writes = [s for s in db.sql if not s.lstrip().upper().startswith("SELECT")]
    assert all("packages" in s for s in writes)


def test_review_uses_shared_sql():
    assert provenance.sql_kind(provenance.sql_relative("f.path", "f.collection", "f.device"), "s.method") in review.BASE
    assert "LIKE '%%/_recovered_ott_cache/%%'" not in review._RECOVERED_SQL


def _lit(v):
    return "NULL" if v is None else "'" + str(v).replace("'", "''") + "'"


@pytest.mark.skipif(not os.getenv("MF_TEST_PSQL"), reason="cần MF_TEST_PSQL để đối chiếu với PostgreSQL thật")
def test_sql_matches_python():
    """Chạy đúng BASE và FIELDS của review trên bảng giả rồi so từng dòng với classify."""
    files, sources = [], []
    for i, (rel, method, *_rest) in enumerate(CASES, 1):
        # Mỗi dòng một thiết bị; tên thiết bị trùng mẫu để thử việc cắt gốc thiết bị
        root = f"/data/uploads/.trash/recup.{i}"
        files.append((i, f"{root}/{rel}", f"recup.{i}"))
        if method:
            sources.append(f"({i},1,{_lit(root + '/' + IMP)},{_lit(method)})")
    values = ",".join(f"({i},{_lit(p)},{_lit(d)})" for i, p, d in files)
    body = "SELECT " + review.FIELDS + review.BASE
    assert body.count("%s") == 2
    body = body.replace("%s", "1", 1).replace("%s", "'.trash'", 1).replace("%%", "%")
    sql = f"""BEGIN READ ONLY;
WITH v(id,path,device) AS (VALUES {values}),
files AS (SELECT id,path,device,'.trash'::text AS collection,'n'::text AS name,'x'::text AS kind,1 AS size,''::text AS sha256,
 ''::text AS mtime,''::text AS taken_at,''::text AS indexed_at,0 AS lat,0 AS lon,''::text AS text_content,
 ''::text AS ocr_text,''::text AS caption FROM v),
review_notes AS (SELECT 0 AS file_id,''::text AS digest,false AS starred,''::text AS note,''::text AS tag),
review_sources AS (SELECT id,case_id,root,method,''::text AS origin,''::text AS sha256,''::text AS actor,''::text AS started
 FROM (VALUES {','.join(sources)}) s(id,case_id,root,method)),
r AS ({body})
SELECT json_agg(json_build_object('id',id,'rec',is_recovered,'kind',recovery_kind,'verified',recovery_verified,
 'label',recovery_label,'source',recovery_source)) FROM r;
ROLLBACK;"""
    out = subprocess.run(shlex.split(os.environ["MF_TEST_PSQL"]) + ["-XqAt", "-v", "ON_ERROR_STOP=1"],
                         input=sql, capture_output=True, text=True, timeout=60)
    assert out.returncode == 0, out.stderr
    got = {r["id"]: r for r in json.loads(out.stdout)}
    assert len(got) == len(CASES)
    for i, (rel, method, *_rest) in enumerate(CASES, 1):
        want = provenance.classify(rel, method)
        row = got[i]
        assert (row["rec"], row["kind"], row["verified"]) == (
            want["origin"] == "recovered", want["kind"], want["verified"]), rel
        assert row["label"] == provenance.LABELS.get(want["kind"], ""), rel
        # Đã khôi phục thì luôn có nhãn nguồn
        assert not row["rec"] or row["source"], rel
