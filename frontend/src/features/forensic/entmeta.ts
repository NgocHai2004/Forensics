import { Building2, Car, Container, CreditCard, IdCard, MapPin, Receipt, Sparkles, type LucideIcon } from "lucide-react";

/** Biểu tượng + màu theo loại thực thể (không dùng cam = hành động, tím = AI). */
export const ENT_TYPE: Record<string, { icon: LucideIcon; color: string }> = {
  plate: { icon: Car, color: "#fbbf24" },
  bank_account: { icon: CreditCard, color: "#34d399" },
  invoice: { icon: Receipt, color: "#60a5fa" },
  container: { icon: Container, color: "#94a3b8" },
  id_card: { icon: IdCard, color: "#f472b6" },
  place: { icon: MapPin, color: "#22d3ee" },
  org: { icon: Building2, color: "#a3e635" },
};
export const entMeta = (t: string) => ENT_TYPE[t] ?? { icon: Sparkles, color: "#94a3b8" };
/** Loại có giá trị dạng số / mã → hiển thị chữ đơn cách. */
export const ENT_MONO = new Set(["plate", "bank_account", "invoice", "container", "id_card"]);
