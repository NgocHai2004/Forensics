"use client";

import { useState } from "react";
import { Search, X } from "lucide-react";

/** Ô tìm ảnh bằng câu (tiếng Việt). Giá trị nằm trên URL (`q`) — ô chỉ giữ bản nháp đang gõ. */
export function PhotoSearchBar({ q, searching, onSubmit, onClear }: { q: string; searching: boolean; onSubmit: (v: string) => void; onClear: () => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const v = draft ?? q;
  return (
    <form
      className="fx-filters fx-photo-q"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        setDraft(null);
        onSubmit(v.trim());
      }}
    >
      <input
        className="setting-input"
        type="search"
        aria-label="Tìm ảnh bằng câu"
        placeholder="Tìm ảnh bằng câu, ví dụ: xe máy ban đêm, ảnh chuyển khoản, giấy tờ có ảnh thẻ"
        maxLength={300}
        value={v}
        onChange={(e) => setDraft(e.target.value)}
      />
      <button type="submit" className="setting-btn" disabled={!v.trim()}>
        <Search size={14} aria-hidden /> Tìm
      </button>
      {searching && (
        <button
          type="button"
          className="setting-btn"
          onClick={() => {
            setDraft(null);
            onClear();
          }}
        >
          <X size={14} aria-hidden /> Bỏ tìm
        </button>
      )}
    </form>
  );
}
