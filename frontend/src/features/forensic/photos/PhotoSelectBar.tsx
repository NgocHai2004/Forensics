"use client";

import { useEffect, useRef, useState } from "react";
import { FolderPlus, Star, X } from "lucide-react";
import { api, fmtNum, type PhotoCollection } from "../api";
import { useFx } from "../context";
import { AddToReport } from "../AddToReport";

const CHUNK = 500; // trần fileIds mỗi lần của route bộ sưu tập
const REPORT_MAX = 100; // khối dẫn chiếu tối đa mỗi lần đưa vào báo cáo (báo cáo trần 300 khối)

/** Thêm ảnh vào bộ sưu tập (chia lô 500), trả số ảnh sau thao tác. */
async function addToCollection(caseId: string, colId: string, ids: string[]) {
  let n = 0;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const r = await api<{ n: number }>(`/cases/${caseId}/photos/collections/${colId}/files`, { method: "POST", json: { fileIds: ids.slice(i, i + CHUNK) } });
    n = r.n;
  }
  return n;
}

/** Chọn bộ sưu tập có sẵn hoặc tạo mới rồi thêm ảnh đã chọn. */
function CollectionPicker({ ids, collections, onDone }: { ids: string[]; collections: PhotoCollection[]; onDone: (msg: string, ok: boolean) => void }) {
  const fx = useFx();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), setOpen(false));
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc, true);
    };
  }, [open]);
  const editable = collections.filter((c) => c.editable);

  const run = async (target: { id: string; name: string } | { create: string }) => {
    setBusy(true);
    try {
      let col = "id" in target ? target : null;
      if (!col) {
        const r = await api<{ collection: PhotoCollection }>(`/cases/${fx.caseId}/photos/collections`, { method: "POST", json: { name: (target as { create: string }).create } });
        col = r.collection;
      }
      const n = await addToCollection(fx.caseId!, col.id, ids);
      setOpen(false);
      setName("");
      onDone(`Đã thêm ${fmtNum(ids.length)} ảnh vào “${col.name}” (${fmtNum(n)} ảnh)`, true);
    } catch (e) {
      onDone(`Không thêm được vào bộ sưu tập: ${(e as Error).message}`, false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fx-sel-pick" ref={box}>
      <button type="button" className="setting-btn fx-btn-sm" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((v) => !v)}>
        <FolderPlus size={13} aria-hidden /> Thêm vào bộ sưu tập
      </button>
      {open && (
        <div className="fx-sel-pop" role="dialog" aria-label="Chọn bộ sưu tập">
          <p className="fx-addrep-sub">Bộ sưu tập vụ việc của hồ sơ</p>
          {editable.length ? (
            <ul className="fx-sel-cols">
              {editable.map((c) => (
                <li key={c.id}>
                  <button type="button" className="fx-link fx-sel-col" disabled={busy} onClick={() => void run(c)}>
                    <span className="fx-ellipsis">{c.name}</span> <span className="fx-muted">{fmtNum(c.n)}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="fx-muted">Chưa có bộ sưu tập.</p>
          )}
          <form
            className="fx-addrep-new"
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim()) void run({ create: name.trim() });
            }}
          >
            <input className="setting-input" aria-label="Tên bộ sưu tập mới" placeholder="Tên bộ sưu tập mới" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
            <button type="submit" className="setting-btn fx-btn-sm" disabled={busy || !name.trim()}>
              Tạo + thêm
            </button>
          </form>
        </div>
      )}
    </div>
  );
}

/** Thanh thao tác khi đã chọn ảnh: thêm vào bộ sưu tập / đánh dấu / đưa vào báo cáo / bỏ chọn. */
export function PhotoSelectBar({
  ids,
  collections,
  canWrite,
  onClear,
  onChanged,
}: {
  ids: string[];
  collections: PhotoCollection[];
  canWrite: boolean;
  onClear: () => void;
  onChanged: () => void;
}) {
  const fx = useFx();
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [marking, setMarking] = useState(false);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 6000);
    return () => clearTimeout(t);
  }, [msg]);
  if (!ids.length) return null;

  const mark = async () => {
    setMarking(true);
    let done = 0;
    try {
      const queue = [...ids];
      const worker = async () => {
        for (let id = queue.shift(); id; id = queue.shift()) {
          await api(`/cases/${fx.caseId}/bookmarks`, { method: "POST", json: { targetKind: "file", targetId: id } });
          done++;
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
      setMsg({ text: `Đã đánh dấu ${fmtNum(done)} ảnh`, ok: true });
    } catch (e) {
      setMsg({ text: `Đánh dấu dừng ở ${fmtNum(done)}/${fmtNum(ids.length)} ảnh: ${(e as Error).message}`, ok: false });
    } finally {
      setMarking(false);
      onChanged();
    }
  };

  return (
    <div className="fx-sel-bar" role="region" aria-label="Ảnh đã chọn">
      <span className="fx-sel-n">
        <b>{fmtNum(ids.length)}</b> ảnh đã chọn
      </span>
      {canWrite ? (
        <>
          <CollectionPicker
            ids={ids}
            collections={collections}
            onDone={(text, ok) => {
              setMsg({ text, ok });
              if (ok) onChanged();
            }}
          />
          <button type="button" className="setting-btn fx-btn-sm" disabled={marking} onClick={() => void mark()}>
            <Star size={13} aria-hidden /> Đánh dấu
          </button>
          <AddToReport
            label={ids.length > REPORT_MAX ? `Đưa ${REPORT_MAX} ảnh đầu vào báo cáo` : "Đưa vào báo cáo"}
            block={ids.slice(0, REPORT_MAX).map((id) => ({ type: "file", file_id: id }))}
          />
        </>
      ) : (
        <span className="fx-muted">Quyền xem — không thêm / đánh dấu được.</span>
      )}
      <button type="button" className="setting-btn fx-btn-sm" onClick={onClear}>
        <X size={13} aria-hidden /> Bỏ chọn
      </button>
      {msg && (
        <span className={`fx-sel-msg ${msg.ok ? "fx-muted" : "fx-text-yellow"}`} role="status">
          {msg.text}
        </span>
      )}
    </div>
  );
}
