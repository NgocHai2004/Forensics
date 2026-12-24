"""Quy tắc duy nhất phân biệt dữ liệu trích xuất và khôi phục (dùng chung cho review và packaging).

Quy tắc là biểu thức chính quy chạy giống nhau trong Python và PostgreSQL, khớp trọn thành phần đường dẫn.
Ẩn tệp trùng SHA-256 không nằm ở đây: đó là việc của câu truy vấn trong review.browse.
"""
import re

LABELS = {
    "carve": "Carving",
    "deleted": "Tệp đã xoá",
    "sqlite": "SQLite Deleted",
    "trash": "Thùng rác",
}

# Phương thức nhập nguồn quyết định cả bản ghi phân tích (_derived) sinh ra từ nguồn đó.
METHODS = {"carve": "carve", "deleted": "deleted"}

# Xét theo thứ tự, lấy quy tắc khớp đầu tiên. kind=None: bản sao dữ liệu còn sống, là trích xuất.
RULES = (
    (r"(?:^|/)_records/(?:khoi_phuc_)?sqlite_deleted[^/]*\Z", "sqlite"),
    (r"(?:^|/)offset_[0-9a-f]{16}\.[^/]+\Z", "carve"),
    # carving.photorec_carve truyền đích "recup" -> recup.N; mặc định của PhotoRec là recup_dir.N.
    (r"(?:^|/)recup(?:_dir)?\.[0-9]+/", "carve"),
    (r"(?:^|/)(?:_block_raw/deleted_carved|\$orphanfiles)/", "deleted"),
    # Cùng tên thư mục với recovery_extras._TRASH_DIR_NAMES, trừ .thumbnails.
    (r"(?:^|/)(?:\.trashed-[^/]|(?:\.trash|\.trashes|\.trashbin|\.recyclebin|\$?recycle\.bin"
     r"|recentlydeleted|share/trash)/)", "trash"),
    # recovery_extras chép cả .thumbnails vào _recovered_trash dù ảnh thu nhỏ chưa bị xoá.
    (r"(?:^|/)_recovered_trash/(?:.*/)?\.thumbnails/", None),
    (r"(?:^|/)(?:_recovered_trash/|_records/thung_rac[^/]*\Z)", "trash"),
)

# Có thể lẫn dữ liệu còn sống: tệp SQLite gộp dòng WAL, carving quét cả ảnh đĩa.
UNVERIFIED = ("sqlite", "carve")

# tsk_recover -e ghi chung tệp còn sống và tệp đã xoá vào đây.
MIXED = r"(?:^|/)_disk_files/"

_FLAGS = re.IGNORECASE | re.ASCII | re.DOTALL
_RULES = tuple((re.compile(rx, _FLAGS), kind) for rx, kind in RULES)
_MIXED = re.compile(MIXED, _FLAGS)


def classify(rel: str, method: str | None = None) -> dict:
    """rel: đường dẫn tính từ gốc thiết bị. verified=False: có thể lẫn dữ liệu còn sống."""
    rel = rel.replace("\\", "/")
    kind = METHODS.get(method or "")
    if kind is None:
        kind = next((k for rx, k in _RULES if rx.search(rel)), None)
    verified = kind not in UNVERIFIED and not (kind in (None, "trash") and _MIXED.search(rel))
    return {"origin": "recovered" if kind else "extracted", "kind": kind, "verified": verified}


def sql_relative(path: str, collection: str, device: str) -> str:
    """Biểu thức SQL cắt đường dẫn về gốc thiết bị; không thấy gốc thì giữ nguyên. Đổi \\ thành / như classify."""
    root = f"('/'||{collection}||'/'||{device}||'/')"
    return (f"translate(CASE WHEN strpos({path},{root})>0 "
            f"THEN substr({path},strpos({path},{root})+length({root})) ELSE {path} END,'\\','/')")


def sql_kind(rel: str, method: str) -> str:
    """classify()['kind'] dưới dạng SQL. Biểu thức không chứa dấu phần trăm nên an toàn với psycopg."""
    whens = [f"WHEN {method}='{m}' THEN '{k}'" for m, k in METHODS.items()]
    whens += [f"WHEN ({rel}) ~* '{rx}' THEN " + (f"'{k}'" if k else "NULL") for rx, k in RULES]
    return "(CASE " + " ".join(whens) + " END)"


def sql_verified(rel: str, kind: str) -> str:
    """classify()['verified'] dưới dạng SQL, tính từ biểu thức kind."""
    kinds = ",".join(f"'{k}'" for k in UNVERIFIED)
    return (f"(COALESCE({kind},'') NOT IN ({kinds}) AND NOT "
            f"(COALESCE({kind},'trash')='trash' AND ({rel}) ~* '{MIXED}'))")


def sql_label(kind: str) -> str:
    return f"(CASE {kind} " + " ".join(f"WHEN '{k}' THEN '{v}'" for k, v in LABELS.items()) + " ELSE '' END)"
