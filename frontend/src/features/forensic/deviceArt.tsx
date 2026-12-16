/* Hình thiết bị vẽ tay (SVG nét, theo màu loại) + tách tên hiển thị từ tên nguồn.
   Dùng cho thẻ nguồn dữ liệu: nhìn hình là biết điện thoại / laptop / máy bàn / ổ cứng / USB / đầu ghi. */

import { Cctv, Database, HardDrive, Laptop, Monitor, Smartphone, Usb, type LucideIcon } from "lucide-react";
import { siAndroid, siApple, type SimpleIcon } from "simple-icons";

export type DevKind = "android" | "ios" | "laptop" | "desktop" | "disk" | "usb" | "camera" | "other";

const LAPTOP_RE = /laptop|notebook|macbook|latitude|thinkpad|vivobook|zenbook|ideapad|xps|elitebook|probook|surface/i;
const CAMERA_RE = /camera|đầu ghi|dvr|nvr|cctv/i;

export function devKind(type: string, name: string): DevKind {
  if (type === "android") return "android";
  if (type === "ios") return "ios";
  if (type === "windows" || type === "macos" || type === "linux") return LAPTOP_RE.test(name) || type === "macos" ? "laptop" : "desktop";
  if (type === "hdd_ssd") return "disk";
  if (type === "usb_sdcard") return "usb";
  return CAMERA_RE.test(name) ? "camera" : "other";
}

export const DEV_COLOR: Record<DevKind, string> = {
  android: "#3ddc84",
  ios: "#d1d5db",
  laptop: "#818cf8",
  desktop: "#818cf8",
  disk: "#fbbf24",
  usb: "#fbbf24",
  camera: "#2dd4bf",
  other: "#94a3b8",
};

/**
 * "Điện thoại F — iPhone 14 Pro của Vũ Đức Long (demo)" → { title: "iPhone 14 Pro", owner: "Vũ Đức Long" }
 * "realme SDM665-IDP _SN_3F42B779" (Mobile Forensic) → { title: "realme SDM665-IDP", serial: "3F42B779" }
 */
export function devTitle(name: string): { title: string; owner: string | null; serial: string | null } {
  let s = name.replace(/\s*\((demo|thử)\)\s*$/i, "").trim();
  let serial: string | null = null;
  const sn = /\s*_?SN_([A-Za-z0-9]+)\s*$/.exec(s);
  if (sn) {
    serial = sn[1];
    s = s.slice(0, sn.index).trim();
  }
  const dash = s.split(/\s+[—–-]\s+/);
  if (dash.length > 1) s = dash.slice(1).join(" — ");
  let owner: string | null = null;
  const of = /\s+của\s+(.+)$/i.exec(s);
  if (of) {
    owner = of[1].trim();
    s = s.slice(0, of.index).trim();
  }
  const t = s.replace(/,\s*$/, "") || name;
  // "camera kho…", "văn phòng…" → viết hoa đầu câu; giữ nguyên tên hãng viết thường có chủ ý (iPhone, realme…)
  const keep = /^(i[A-Z]|realme|vivo|redmi\b)/.test(t) || /^[^a-zà-ỹđ]/.test(t);
  return { title: keep ? t : t.charAt(0).toLocaleUpperCase("vi") + t.slice(1), owner, serial };
}

/** Hình thiết bị 64×56. Nét theo màu loại; màn hình phủ cùng màu nhạt. */
/** Icon thiết bị — bộ lucide nét mảnh (07/12/2026), màu theo loại (DEV_COLOR). Giữ nguyên props cũ. */
const DEV_ICON: Record<DevKind, LucideIcon> = {
  android: Smartphone,
  ios: Smartphone,
  laptop: Laptop,
  desktop: Monitor,
  disk: HardDrive,
  usb: Usb,
  camera: Cctv,
  other: Database,
};

/** Tên loại thiết bị (tooltip, nhãn đếm). */
export const DEV_LABEL: Record<DevKind, string> = {
  android: "Điện thoại Android",
  ios: "iPhone / iPad (iOS)",
  laptop: "Máy tính xách tay",
  desktop: "Máy tính để bàn",
  disk: "Ổ cứng",
  usb: "USB / thẻ nhớ",
  camera: "Camera / đầu ghi",
  other: "Khác",
};

/** Điện thoại: vẽ logo hệ điều hành (Apple / Android) để phân biệt iOS và Android ngay khi nhìn. */
const OS_LOGO: Partial<Record<DevKind, SimpleIcon>> = { android: siAndroid, ios: siApple };

export function DeviceArt({ kind, size = 56 }: { kind: DevKind; size?: number }) {
  const logo = OS_LOGO[kind];
  if (logo)
    return (
      <svg viewBox="-2 -2 28 28" width={size} height={size} fill={DEV_COLOR[kind]} aria-hidden>
        <path d={logo.path} />
      </svg>
    );
  const Ico = DEV_ICON[kind];
  // Nét cố định theo px (absoluteStrokeWidth) để icon to vẫn mảnh; icon nhỏ (≤26px) nét dày hơn chút cho rõ.
  return <Ico size={size} color={DEV_COLOR[kind]} strokeWidth={size <= 26 ? 1.6 : 1.4} absoluteStrokeWidth aria-hidden />;
}
