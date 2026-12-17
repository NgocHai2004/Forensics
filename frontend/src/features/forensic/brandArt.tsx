/* Logo hãng thiết bị cho nguồn dữ liệu (07/12/2026): nhận hãng từ tên nguồn / model / nhà sản xuất.
   Có logo (simple-icons) → vẽ logo + huy hiệu loại thiết bị ở góc; hãng chưa có logo → chữ tên hãng;
   không nhận ra hãng → giữ icon thiết bị (DeviceArt). */
import {
  siAcer, siApple, siAsus, siDell, siGoogle, siHonor, siHp, siHuawei, siKingstontechnology, siLenovo, siLg, siMotorola,
  siMsi, siNokia, siOneplus, siOppo, siSamsung, siSandisk, siSeagate, siSony, siToshiba, siVivo, siWesterndigital, siXiaomi,
  type SimpleIcon,
} from "simple-icons";
import { DEV_COLOR, DeviceArt, type DevKind } from "./deviceArt";

type Brand = { name: string; icon?: SimpleIcon; re: RegExp };

const BRANDS: Brand[] = [
  { name: "Samsung", icon: siSamsung, re: /samsung|galaxy|\bSM-[A-Z]\d/i },
  { name: "Apple", icon: siApple, re: /apple|iphone|ipad|macbook|imac|mac mini/i },
  { name: "Xiaomi", icon: siXiaomi, re: /xiaomi|redmi|\bpoco\b|\bmi \d/i },
  { name: "OPPO", icon: siOppo, re: /\boppo\b/i },
  { name: "vivo", icon: siVivo, re: /\bvivo\b/i },
  { name: "Huawei", icon: siHuawei, re: /huawei/i },
  { name: "Honor", icon: siHonor, re: /\bhonor\b/i },
  { name: "OnePlus", icon: siOneplus, re: /oneplus/i },
  { name: "Google", icon: siGoogle, re: /\bpixel\b|google/i },
  { name: "Nokia", icon: siNokia, re: /nokia/i },
  { name: "Motorola", icon: siMotorola, re: /motorola|\bmoto [a-z]/i },
  { name: "Sony", icon: siSony, re: /\bsony\b|xperia/i },
  { name: "LG", icon: siLg, re: /\bLG\b/ },
  { name: "realme", re: /realme/i },
  { name: "Tecno", re: /\btecno\b/i },
  { name: "Infinix", re: /infinix/i },
  { name: "Dell", icon: siDell, re: /\bdell\b|latitude|inspiron|optiplex|vostro|precision \d/i },
  { name: "Lenovo", icon: siLenovo, re: /lenovo|thinkpad|ideapad|thinkcentre|legion/i },
  { name: "HP", icon: siHp, re: /\bhp\b|hewlett|elitebook|probook|pavilion|elitedesk/i },
  { name: "ASUS", icon: siAsus, re: /\basus\b|vivobook|zenbook|\brog\b/i },
  { name: "Acer", icon: siAcer, re: /\bacer\b|aspire|predator/i },
  { name: "MSI", icon: siMsi, re: /\bmsi\b/i },
  { name: "Microsoft", re: /microsoft|surface/i },
  { name: "WD", icon: siWesterndigital, re: /western digital|\bwd\b/i },
  { name: "Seagate", icon: siSeagate, re: /seagate/i },
  { name: "Toshiba", icon: siToshiba, re: /toshiba/i },
  { name: "SanDisk", icon: siSandisk, re: /sandisk/i },
  { name: "Kingston", icon: siKingstontechnology, re: /kingston/i },
  { name: "Transcend", re: /transcend/i },
  { name: "Hikvision", re: /hikvision/i },
  { name: "Dahua", re: /dahua/i },
];

export function brandOf(text: string): Brand | null {
  return BRANDS.find((b) => b.re.test(text)) ?? null;
}

/** Màu hãng; hãng màu tối (Apple đen, Samsung xanh đậm…) → chữ sáng để đọc được trên nền tối. */
function inkFor(hex: string): string {
  const n = parseInt(hex, 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.12 ? "#e7eef8" : `#${hex}`;
}

export function BrandArt({ kind, text, size = 56, light = false }: { kind: DevKind; text: string; size?: number; light?: boolean }) {
  const brand = brandOf(text);
  if (!brand) return <DeviceArt kind={kind} size={size} />;
  const badge = Math.max(14, Math.round(size * 0.34));
  return (
    <span className="fx-brand" style={{ width: size, height: size, ["--dv" as string]: DEV_COLOR[kind] }} title={brand.name}>
      {brand.icon ? (
        <svg viewBox="0 0 24 24" width={Math.round(size * 0.72)} height={Math.round(size * 0.72)} fill={light && inkFor(brand.icon.hex) === '#e7eef8' ? '#0f172a' : inkFor(brand.icon.hex)} aria-hidden>
          <path d={brand.icon.path} />
        </svg>
      ) : (
        <span className="fx-brand-word" style={{ fontSize: Math.max(9, Math.round(size * 0.24)) }}>
          {brand.name}
        </span>
      )}
      {size >= 40 && (
        <span className="fx-brand-kind" style={{ width: badge, height: badge }} aria-hidden>
          <DeviceArt kind={kind} size={Math.round(badge * 0.62)} />
        </span>
      )}
    </span>
  );
}
