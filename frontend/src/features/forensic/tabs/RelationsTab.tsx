"use client";

import dynamic from "next/dynamic";
import { useMemo } from "react";
import { useFx } from "../context";
import "./relgraph.css";

const CdsForceGraph = dynamic(() => import("../force-graph/CdsForceGraph"), {
  ssr: false,
  loading: () => <div className="fx-relg fx-relg-loading">Đang tải đồ thị quan hệ…</div>,
});

/** Tab "Mối quan hệ": đồ thị tràn hết vùng nội dung, không viền/bo góc, nền theo nền trang (xem relgraph.css). */
export function RelationsTab() {
  const { caseId, sources } = useFx();
  // Mảng id nguồn ỔN ĐỊNH (chỉ đổi khi danh sách nguồn đổi thật) — mảng mới mỗi lần vẽ làm đồ thị tải + sắp xếp lại.
  const idsKey = sources.map((s) => s.id).join(",");
  const sourceIds = useMemo(() => (idsKey ? idsKey.split(",") : []), [idsKey]);
  // Chưa chọn vụ án (Tất cả dự án) → đồ thị gộp mọi vụ án người dùng được xem.
  return (
    <div className="fx-relg">
      <CdsForceGraph caseId={caseId} sources={caseId ? sourceIds : []} allOnly={!caseId} />
    </div>
  );
}
