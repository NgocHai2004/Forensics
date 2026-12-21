"use client";

import { createContext, useContext } from "react";
import type { CaseRow, SourceRow } from "./api";

export type Selection = { kind: "file"; id: string; page?: number; highlight?: string; time?: number } | null;

export type ForensicCtx = {
  me: { id: string; role: string } | null;
  cases: CaseRow[];
  casesLoaded: boolean;
  reloadCases: () => Promise<void>;
  caseId: string | null;
  current: CaseRow | null;
  sources: SourceRow[];
  reloadSources: () => Promise<void>;
  sourceFilter: string | null;
  /** Điều hướng trong module, giữ ngữ cảnh hồ sơ. */
  go: (tab: string, params?: Record<string, string | null>) => void;
  param: (k: string) => string | null;
  selection: Selection;
  select: (s: Selection) => void;
  /** Số tác vụ đang chạy/chờ của hồ sơ (thanh trạng thái xử lý). */
  busyJobs: number;
};

export const Ctx = createContext<ForensicCtx | null>(null);

export function useFx(): ForensicCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useFx ngoài ForensicView");
  return c;
}
