/* Xuất sơ đồ Mối quan hệ ra SVG / PNG — bản in nền trắng, đủ biểu tượng loại nút, ảnh khuôn mặt nhúng sẵn,
   cạnh cong giống trên màn hình, nhãn chống đè, chú giải + dòng căn cứ.
   SVG là nguồn duy nhất; PNG = vẽ chính SVG đó lên canvas (nên hai bản luôn giống nhau). */

import { GRAPH_ICONS } from "./graphIcons";

export type XNode = {
  id: string; kind: string; label: string; sub?: string | null; cover_face_id?: string | null; verified?: boolean; weight: number; x: number; y: number;
};
export type XLink = { a: { id: string; x: number; y: number }; b: { id: string; x: number; y: number }; kind: string; basis: string; weight: number; __curv?: number; dormant_since?: string | null };
export type XOpts = {
  nodes: XNode[];
  links: XLink[];
  title: string;
  subtitle: string;
  radius: (n: XNode) => number;
  color: (n: XNode) => string;
  icon: (n: XNode) => string;
  kindLabel: Record<string, string>;
  edgeKinds: { k: string; label: string; color: string }[];
  legendNodes: { label: string; color: string; icon: string; square?: boolean }[];
  /** id khuôn mặt → data URL ảnh (đã tải sẵn). */
  faces: Map<string, string>;
  accent: string;
};

const FONT = "Montserrat, 'Segoe UI', Arial, sans-serif";
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const f = (v: number) => (Math.round(v * 10) / 10).toString();

/** Màu màn hình (sáng, cho nền tối) → màu in đủ tương phản trên nền trắng. */
export function ink(hex: string, k = 0.38): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const v = parseInt(m[1], 16);
  const c = [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((x) => Math.round(x * (1 - k)));
  return `#${c.map((x) => x.toString(16).padStart(2, "0")).join("")}`;
}
/** Pha màu với trắng: a = 1 giữ nguyên, a nhỏ → gần trắng. */
const tint = (hex: string, a: number) => {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return "#f1f5f9";
  const v = parseInt(m[1], 16);
  const c = [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((x) => Math.round(255 - (255 - x) * a));
  return `#${c.map((x) => x.toString(16).padStart(2, "0")).join("")}`;
};

/** Biểu tượng lucide nhúng thành <svg> con, canh giữa (cx, cy), cạnh `size`. */
function iconSvg(name: string, cx: number, cy: number, size: number, stroke: string): string {
  const node = GRAPH_ICONS[name];
  if (!node) return "";
  const body = node.map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).map(([k, v]) => `${k}="${esc(v)}"`).join(" ")}/>`).join("");
  return `<svg x="${f(cx - size / 2)}" y="${f(cy - size / 2)}" width="${f(size)}" height="${f(size)}" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
}

/** Điểm điều khiển cong — cùng công thức force-graph dùng trên màn hình. */
function ctrl(s: { x: number; y: number }, t: { x: number; y: number }, curv: number) {
  const dx = t.x - s.x;
  const dy = t.y - s.y;
  const l = Math.hypot(dx, dy);
  const a = Math.atan2(dy, dx);
  const d = l * curv;
  return { x: (s.x + t.x) / 2 + d * Math.cos(a - Math.PI / 2), y: (s.y + t.y) / 2 + d * Math.sin(a - Math.PI / 2) };
}

export function buildGraphSvg(o: XOpts): { svg: string; width: number; height: number } {
  const PAD = 48;
  const HEAD = 74;
  const xs = o.nodes.flatMap((n) => [n.x - o.radius(n), n.x + o.radius(n)]);
  const ys = o.nodes.flatMap((n) => [n.y - o.radius(n), n.y + o.radius(n) + 24]);
  const gx0 = Math.min(...xs) - PAD;
  const gy0 = Math.min(...ys) - PAD;
  const gw = Math.max(...xs) + PAD - gx0;
  const gh = Math.max(...ys) + PAD - gy0;
  const width = Math.max(960, Math.ceil(gw));
  const ox = (width - gw) / 2 - gx0; // canh giữa đồ thị theo chiều ngang
  const oy = HEAD - gy0;
  const X = (x: number) => x + ox;
  const Y = (y: number) => y + oy;
  const byId = new Map(o.nodes.map((n) => [n.id, n]));

  // ---- cạnh (AI đề xuất vẽ trước, ghi nhận đè lên)
  const edges: string[] = [];
  const order = [...o.links].sort((p, q) => Number(p.basis === "recorded") - Number(q.basis === "recorded") || p.weight - q.weight);
  for (const l of order) {
    const s = { x: X(l.a.x), y: Y(l.a.y) };
    const t = { x: X(l.b.x), y: Y(l.b.y) };
    const curv = l.__curv ?? 0;
    const col = ink(o.edgeKinds.find((k) => k.k === l.kind)?.color ?? "#94a3b8", 0.25);
    const w = Math.min(4.5, 0.7 + Math.log2(1 + l.weight) * 0.75);
    const dash = l.basis === "ai_suggested" ? ` stroke-dasharray="5 4"` : l.basis === "user" ? ` stroke-dasharray="1 4"` : "";
    const op = l.dormant_since ? 0.3 : l.basis === "recorded" ? 0.8 : 0.6;
    const c = curv ? ctrl(s, t, curv) : null;
    const d = c ? `M${f(s.x)},${f(s.y)} Q${f(c.x)},${f(c.y)} ${f(t.x)},${f(t.y)}` : `M${f(s.x)},${f(s.y)} L${f(t.x)},${f(t.y)}`;
    edges.push(`<path d="${d}" fill="none" stroke="${col}" stroke-width="${f(w)}" stroke-linecap="round" opacity="${op}"${dash}/>`);
    if (l.kind === "email") {
      // mũi tên tại mép nút đích, theo tiếp tuyến cuối đường
      const tn = byId.get(l.b.id);
      const r = tn ? o.radius(tn) : 8;
      const from = c ?? s;
      const ang = Math.atan2(t.y - from.y, t.x - from.x);
      const tip = { x: t.x - Math.cos(ang) * (r + 1.5), y: t.y - Math.sin(ang) * (r + 1.5) };
      const L = 8;
      const p1 = { x: tip.x - L * Math.cos(ang - 0.42), y: tip.y - L * Math.sin(ang - 0.42) };
      const p2 = { x: tip.x - L * Math.cos(ang + 0.42), y: tip.y - L * Math.sin(ang + 0.42) };
      edges.push(`<path d="M${f(tip.x)},${f(tip.y)} L${f(p1.x)},${f(p1.y)} L${f(p2.x)},${f(p2.y)} Z" fill="${col}" opacity="${op}"/>`);
    }
  }

  // ---- nút (quan trọng vẽ sau để nằm trên)
  const rank = (n: XNode) => (n.kind === "subject" ? 3 : n.kind === "source" ? 2 : 0) * 1e6 + n.weight;
  const defs: string[] = [];
  const nodes: string[] = [];
  [...o.nodes]
    .sort((p, q) => rank(p) - rank(q))
    .forEach((n, i) => {
      const r = o.radius(n);
      const cx = X(n.x);
      const cy = Y(n.y);
      const col = o.color(n);
      const strong = ink(col, n.kind === "subject" ? 0.12 : 0.35);
      const shape = (attrs: string) =>
        n.kind === "source"
          ? `<rect x="${f(cx - r)}" y="${f(cy - r)}" width="${f(2 * r)}" height="${f(2 * r)}" rx="${f(r * 0.38)}" ${attrs}/>`
          : `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}" ${attrs}/>`;
      const parts: string[] = [];
      if (n.kind === "subject") parts.push(`<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r + 4)}" fill="none" stroke="${o.accent}" stroke-width="1.2" opacity="0.55"/>`);
      parts.push(shape(`fill="${n.kind === "subject" ? o.accent : tint(col, 0.16)}"`));
      const face = n.cover_face_id ? o.faces.get(n.cover_face_id) : undefined;
      if (face) {
        const id = `fc${i}`;
        defs.push(`<clipPath id="${id}">${shape("")}</clipPath>`);
        parts.push(`<image href="${face}" xlink:href="${face}" x="${f(cx - r)}" y="${f(cy - r)}" width="${f(2 * r)}" height="${f(2 * r)}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${id})"/>`);
      } else parts.push(iconSvg(o.icon(n), cx, cy, r * 1.12, n.kind === "subject" ? "#ffffff" : strong));
      parts.push(shape(`fill="none" stroke="${n.kind === "subject" ? ink(o.accent, 0.2) : strong}" stroke-width="${n.kind === "subject" ? 2 : 1.4}"`));
      if (n.kind === "person" && n.verified) {
        const bx = cx + r * 0.72;
        const by = cy - r * 0.72;
        const br = Math.max(3.4, r * 0.3);
        parts.push(
          `<circle cx="${f(bx)}" cy="${f(by)}" r="${f(br)}" fill="#16a34a" stroke="#fff" stroke-width="1"/><path d="M${f(bx - br * 0.45)},${f(by)} L${f(bx - br * 0.1)},${f(by + br * 0.38)} L${f(bx + br * 0.5)},${f(by - br * 0.35)}" fill="none" stroke="#fff" stroke-width="${f(br * 0.3)}" stroke-linecap="round" stroke-linejoin="round"/>`
        );
      }
      nodes.push(`<g><title>${esc(`${n.label} — ${o.kindLabel[n.kind] ?? n.kind}${n.sub && n.sub !== n.label ? ` · ${n.sub}` : ""}`)}</title>${parts.join("")}</g>`);
    });

  // ---- nhãn: ưu tiên nút quan trọng, bỏ nhãn đè nhau
  const boxes: [number, number, number, number][] = [];
  const labels: string[] = [];
  for (const n of [...o.nodes].sort((p, q) => rank(q) - rank(p))) {
    const short = n.kind === "source" ? n.label.split(" — ")[0] : n.label;
    const text = short.length > 30 ? short.slice(0, 29) + "…" : short;
    const fs = n.kind === "subject" ? 11.5 : 10.5;
    const tw = text.length * fs * 0.56 + 12;
    const ph = fs + 7;
    const cx = X(n.x);
    const ly = Y(n.y) + o.radius(n) + 4 + ph / 2;
    const b: [number, number, number, number] = [cx - tw / 2, ly - ph / 2, cx + tw / 2, ly + ph / 2];
    if (boxes.some((q) => b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1])) continue;
    boxes.push(b);
    labels.push(
      `<rect x="${f(b[0])}" y="${f(b[1])}" width="${f(tw)}" height="${f(ph)}" rx="${f(ph / 2)}" fill="#ffffff" fill-opacity="0.92" stroke="${n.kind === "subject" ? o.accent : tint(o.color(n), 0.55)}" stroke-width="0.9"/>` +
        `<text x="${f(cx)}" y="${f(ly + fs * 0.35)}" font-size="${fs}" font-weight="${n.kind === "subject" ? 700 : 600}" text-anchor="middle" fill="#1e293b">${esc(text)}</text>`
    );
  }

  // ---- chú giải
  const usedKinds = o.edgeKinds.filter((k) => o.links.some((l) => l.kind === k.k));
  const LEG_Y = Math.ceil(oy + gy0 + gh) + 10;
  const leg: string[] = [];
  let lx = PAD;
  let ly = LEG_Y + 22;
  const place = (w: number) => {
    if (lx + w > width - PAD) {
      lx = PAD;
      ly += 24;
    }
    const at = lx;
    lx += w;
    return at;
  };
  leg.push(`<text x="${PAD}" y="${LEG_Y + 4}" font-size="11" font-weight="700" fill="#334155">Chú giải</text>`);
  for (const n of o.legendNodes) {
    const x = place(n.label.length * 6.2 + 42);
    const c = ink(n.color, 0.35);
    leg.push(
      (n.square ? `<rect x="${x}" y="${ly - 9}" width="18" height="18" rx="5"` : `<circle cx="${x + 9}" cy="${ly}" r="9"`) +
        ` fill="${tint(n.color, 0.16)}" stroke="${c}" stroke-width="1.2"/>` +
        iconSvg(n.icon, x + 9, ly, 11, c) +
        `<text x="${x + 24}" y="${ly + 3.8}" font-size="10.5" fill="#334155">${esc(n.label)}</text>`
    );
  }
  lx = width; // xuống dòng cho nhóm kiểu cạnh
  for (const k of usedKinds) {
    const x = place(k.label.length * 6.2 + 46);
    leg.push(`<line x1="${x}" y1="${ly}" x2="${x + 22}" y2="${ly}" stroke="${ink(k.color, 0.25)}" stroke-width="2.4" stroke-linecap="round"/><text x="${x + 28}" y="${ly + 3.8}" font-size="10.5" fill="#334155">${esc(k.label)}</text>`);
  }
  for (const [label, dash] of [["Ghi nhận", ""], ["AI đề xuất", "5 4"], ["Người vẽ", "1 4"]] as const) {
    const x = place(label.length * 6.2 + 46);
    leg.push(`<line x1="${x}" y1="${ly}" x2="${x + 22}" y2="${ly}" stroke="#475569" stroke-width="2" stroke-linecap="round"${dash ? ` stroke-dasharray="${dash}"` : ""}/><text x="${x + 28}" y="${ly + 3.8}" font-size="10.5" fill="#334155">${label}</text>`);
  }
  const noteY = ly + 26;
  leg.push(`<text x="${PAD}" y="${noteY}" font-size="10" fill="#64748b">Sơ đồ KHÔNG tự chứng minh quan hệ ngoài đời — nét đứt là AI đề xuất, cần đối chiếu bản ghi căn cứ trong hồ sơ trước khi sử dụng.</text>`);
  const height = Math.ceil(noteY + 22);

  const head =
    `<rect x="0" y="0" width="${width}" height="${HEAD - 18}" fill="#f8fafc"/><line x1="0" y1="${HEAD - 18}" x2="${width}" y2="${HEAD - 18}" stroke="#e2e8f0"/>` +
    `<rect x="${PAD - 12}" y="16" width="4" height="26" rx="2" fill="${o.accent}"/>` +
    `<text x="${PAD}" y="30" font-size="16" font-weight="700" fill="#0f172a">${esc(o.title)}</text>` +
    `<text x="${PAD}" y="47" font-size="11" fill="#64748b">${esc(o.subtitle)}</text>`;

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${FONT}">` +
    `<defs>${defs.join("")}</defs><rect width="100%" height="100%" fill="#ffffff"/>${head}` +
    `<g>${edges.join("")}</g><g>${nodes.join("")}</g><g>${labels.join("")}</g>` +
    `<line x1="${PAD}" y1="${LEG_Y - 12}" x2="${width - PAD}" y2="${LEG_Y - 12}" stroke="#e2e8f0"/>${leg.join("")}</svg>`;
  return { svg, width, height };
}

const faceData = new Map<string, Promise<string | null>>();
/** Tải ảnh khuôn mặt → data URL (cache), để nhúng thẳng vào SVG — tệp xuất mở ở đâu cũng thấy ảnh. */
export async function loadFaces(ids: string[], url: (id: string) => string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  await Promise.all(
    [...new Set(ids)].map(async (id) => {
      let p = faceData.get(id);
      if (!p) {
        p = fetch(url(id), { credentials: "include" })
          .then((r) => (r.ok ? r.blob() : null))
          .then((b) =>
            b
              ? new Promise<string>((res) => {
                  const fr = new FileReader();
                  fr.onload = () => res(String(fr.result));
                  fr.readAsDataURL(b);
                })
              : null
          )
          .catch(() => null);
        faceData.set(id, p);
      }
      const d = await p;
      if (d) out.set(id, d);
    })
  );
  return out;
}

/** Vẽ SVG lên canvas ở `scale` → PNG data URL. */
export async function svgToPng(svg: string, width: number, height: number, scale: number): Promise<string> {
  const img = new Image();
  await new Promise<void>((res, rej) => {
    img.onload = () => res();
    img.onerror = () => rej(new Error("Không dựng được ảnh sơ đồ"));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
  const c = document.createElement("canvas");
  c.width = Math.round(width * scale);
  c.height = Math.round(height * scale);
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/png");
}
