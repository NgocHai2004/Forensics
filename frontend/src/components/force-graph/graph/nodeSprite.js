/**
 * Ảnh đại diện của node cho đồ thị 2D (canvas):
 * - Ảnh avatar được cache theo URL (Promise), nhiều node dùng chung 1 lần tải, tối đa 6 ảnh tải đồng thời.
 * - avatarTile(): canvas tròn nhỏ dựng sẵn (avatar mặc định theo loại, ảnh thật vẽ đè khi tải xong) → vẽ node chỉ là 1 drawImage.
 * - Ảnh lỗi / null / bị chặn CORS → giữ avatar mặc định.
 */


const imageCache = new Map(); // url -> Promise<HTMLImageElement | null>

const IMAGE_PROXY = import.meta.env.VITE_IMAGE_PROXY || '';
const MAX_CONCURRENT = 6;
let active = 0;
const queue = [];

function fetchImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous'; // bắt buộc để WebGL dùng được ảnh khác domain
    img.decoding = 'async';
    img.onload = () => resolve(img.naturalWidth > 0 ? img : null);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

// giới hạn số ảnh tải đồng thời để không nghẽn mạng/CPU khi đồ thị lớn
function throttled(task) {
  return new Promise((resolve) => {
    const run = () => {
      active++;
      task().then((r) => {
        active--;
        resolve(r);
        queue.shift()?.();
      });
    };
    if (active < MAX_CONCURRENT) run();
    else queue.push(run);
  });
}

export function loadImage(url) {
  if (!url) return Promise.resolve(null);
  if (imageCache.has(url)) return imageCache.get(url);
  const p = throttled(async () => {
    const img = await fetchImage(url);
    if (img) return img;
    // lỗi (thường do thiếu CORS) → thử lại qua proxy nếu có cấu hình
    const absolute = new URL(url, location.href);
    if (IMAGE_PROXY && absolute.origin !== location.origin) {
      return fetchImage(IMAGE_PROXY + encodeURIComponent(absolute.href));
    }
    return null;
  });
  imageCache.set(url, p);
  return p;
}

export const CROSS_RED = '#ff4d6d';

// Icon mặc định theo loại đối tượng (khi avatar null / ảnh lỗi).
// Nền tối xanh navy, glyph xanh sáng – giống giao diện VBT Forensic. Nền tảng MXH dùng màu thương hiệu.
const BRAND = {
  zalo: { bg: '#0068ff', draw: (ctx, cx, cy, r) => text(ctx, 'Zalo', cx, cy, r * 0.62, '#fff', 800) },
  tg: { bg: '#229ed9', draw: (ctx, cx, cy, r) => plane(ctx, cx, cy, r) },
  wa: { bg: '#25d366', draw: (ctx, cx, cy, r) => handset(ctx, cx, cy, r * 0.9, '#fff') },
  facebook: { bg: '#1877f2', draw: (ctx, cx, cy, r) => text(ctx, 'f', cx, cy + r * 0.08, r * 1.3, '#fff', 800) },
  instagram: { bg: '#d62976', draw: (ctx, cx, cy, r) => camera(ctx, cx, cy, r) },
  youtube: { bg: '#ff0033', draw: (ctx, cx, cy, r) => triangle(ctx, cx, cy, r) },
};

function text(ctx, t, cx, cy, size, color, weight = 700) {
  ctx.fillStyle = color;
  ctx.font = `${weight} ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(t, cx, cy);
}
function plane(ctx, cx, cy, r) {
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.55, cy - r * 0.02);
  ctx.lineTo(cx + r * 0.5, cy - r * 0.42);
  ctx.lineTo(cx + r * 0.32, cy + r * 0.45);
  ctx.lineTo(cx - r * 0.05, cy + r * 0.18);
  ctx.closePath();
  ctx.fill();
}
function handset(ctx, cx, cy, r, color) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-Math.PI / 4);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(-r * 0.16, -r * 0.5, r * 0.32, r * 1.0, r * 0.12);
  ctx.fill();
  ctx.fillRect(-r * 0.3, -r * 0.5, r * 0.6, r * 0.2);
  ctx.fillRect(-r * 0.3, r * 0.3, r * 0.6, r * 0.2);
  ctx.restore();
}
function camera(ctx, cx, cy, r) {
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = r * 0.13;
  ctx.beginPath();
  ctx.roundRect(cx - r * 0.5, cy - r * 0.5, r, r, r * 0.28);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.22, 0, Math.PI * 2);
  ctx.stroke();
}
function triangle(ctx, cx, cy, r) {
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.25, cy - r * 0.35);
  ctx.lineTo(cx + r * 0.4, cy);
  ctx.lineTo(cx - r * 0.25, cy + r * 0.35);
  ctx.closePath();
  ctx.fill();
}

function drawDefaultAvatar(ctx, cx, cy, r, type) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.closePath();
  const brand = BRAND[type];
  if (brand) {
    ctx.fillStyle = brand.bg;
    ctx.fill();
    ctx.clip();
    brand.draw(ctx, cx, cy, r);
    ctx.restore();
    return;
  }
  const g = ctx.createRadialGradient(cx, cy - r * 0.3, r * 0.1, cx, cy, r);
  g.addColorStop(0, '#16335c');
  g.addColorStop(1, '#0a1a33');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.clip();
  const ink = '#5fb4ff';
  ctx.fillStyle = ink;

  if (type === 'case') {
    // hồ sơ / cặp vụ án
    const w = r * 1.08, h = r * 0.82, x = cx - w / 2, y = cy - h / 2 + r * 0.08;
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.roundRect(cx - w * 0.24, y - h * 0.22, w * 0.48, h * 0.28, r * 0.08);
    ctx.fill();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r * 0.14);
    ctx.fill();
    ctx.fillStyle = '#0d2142';
    ctx.fillRect(x, y + h * 0.34, w, h * 0.1);
    ctx.fillStyle = '#fef3c7';
    ctx.beginPath();
    ctx.roundRect(cx - w * 0.1, y + h * 0.28, w * 0.2, h * 0.22, r * 0.04);
    ctx.fill();
  } else if (type === 'phone') {
    handset(ctx, cx, cy, r * 0.95, ink);
  } else if (type === 'device') {
    const w = r * 0.62, h = r * 1.08, x = cx - w / 2, y = cy - h / 2;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r * 0.12);
    ctx.fill();
    ctx.fillStyle = '#0d2142';
    ctx.fillRect(x + w * 0.12, y + h * 0.1, w * 0.76, h * 0.72);
    ctx.beginPath();
    ctx.arc(cx, y + h * 0.9, r * 0.06, 0, Math.PI * 2);
    ctx.fill();
  } else if (type === 'file') {
    const w = r * 0.78, h = r * 1.02, x = cx - w / 2, y = cy - h / 2;
    ctx.beginPath();
    ctx.moveTo(x, y); ctx.lineTo(x + w * 0.68, y); ctx.lineTo(x + w, y + h * 0.26); ctx.lineTo(x + w, y + h); ctx.lineTo(x, y + h);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#0d2142';
    for (let i = 0; i < 3; i++) ctx.fillRect(x + w * 0.18, y + h * (0.45 + i * 0.16), w * 0.64, h * 0.07);
  } else if (type === 'email' || type === 'account') {
    const w = r * 1.1, h = r * 0.76, x = cx - w / 2, y = cy - h / 2;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r * 0.08);
    ctx.fill();
    ctx.strokeStyle = '#0d2142';
    ctx.lineWidth = r * 0.1;
    ctx.beginPath();
    ctx.moveTo(x + w * 0.06, y + h * 0.12); ctx.lineTo(cx, cy + h * 0.08); ctx.lineTo(x + w * 0.94, y + h * 0.12);
    ctx.stroke();
  } else if (type === 'app') {
    const q = r * 0.34;
    for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      ctx.beginPath();
      ctx.roundRect(cx + dx * q * 0.6 - q / 2, cy + dy * q * 0.6 - q / 2, q, q, q * 0.25);
      ctx.fill();
    }
  } else if (type === 'network') {
    ctx.strokeStyle = ink;
    ctx.lineWidth = r * 0.12;
    ctx.lineCap = 'round';
    for (const k of [0.75, 0.5, 0.25]) {
      ctx.beginPath();
      ctx.arc(cx, cy + r * 0.35, r * k, Math.PI * 1.22, Math.PI * 1.78);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(cx, cy + r * 0.35, r * 0.09, 0, Math.PI * 2);
    ctx.fill();
  } else if (type === 'event') {
    const w = r * 1.0, h = r * 0.9, x = cx - w / 2, y = cy - h / 2 + r * 0.06;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r * 0.1);
    ctx.fill();
    ctx.fillStyle = '#0d2142';
    ctx.fillRect(x + w * 0.1, y + h * 0.3, w * 0.8, h * 0.58);
    ctx.fillStyle = ink;
    ctx.fillRect(x + w * 0.22, y - h * 0.12, w * 0.1, h * 0.24);
    ctx.fillRect(x + w * 0.68, y - h * 0.12, w * 0.1, h * 0.24);
  } else if (type === 'laptop') {
    const w = r * 1.0, h = r * 0.62, x = cx - w / 2, y = cy - h / 2 - r * 0.1;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r * 0.06);
    ctx.fill();
    ctx.fillStyle = '#0d2142';
    ctx.fillRect(x + w * 0.08, y + h * 0.1, w * 0.84, h * 0.78);
    ctx.fillStyle = ink;
    ctx.beginPath();
    ctx.roundRect(cx - r * 0.66, y + h + r * 0.05, r * 1.32, r * 0.12, r * 0.05);
    ctx.fill();
  } else if (type === 'organization') {
    const w = r * 0.9, h = r * 1.05, x = cx - w / 2, y = cy - h / 2 + r * 0.08;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#0d2142';
    const cw = w / 5;
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 2; col++) ctx.fillRect(x + cw * (1 + col * 2), y + h * 0.12 + row * h * 0.24, cw, h * 0.14);
    }
  } else if (type === 'location') {
    ctx.beginPath();
    ctx.arc(cx, cy - r * 0.15, r * 0.42, Math.PI, 0);
    ctx.lineTo(cx, cy + r * 0.6);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#0d2142';
    ctx.beginPath();
    ctx.arc(cx, cy - r * 0.15, r * 0.17, 0, Math.PI * 2);
    ctx.fill();
  } else if (type === 'group' || type === 'cluster') {
    for (const [dx, s] of [[-0.42, 0.7], [0.42, 0.7], [0, 1]]) {
      ctx.globalAlpha = s === 1 ? 1 : 0.75;
      ctx.beginPath();
      ctx.arc(cx + r * dx, cy - r * 0.2, r * 0.24 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(cx + r * dx, cy + r * 0.62, r * 0.42 * s, r * 0.42 * s, 0, Math.PI, 0);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  } else {
    // người (đầu + vai)
    ctx.beginPath();
    ctx.arc(cx, cy - r * 0.18, r * 0.34, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(cx, cy + r * 0.78, r * 0.66, r * 0.55, 0, Math.PI, 0);
    ctx.fill();
  }
  ctx.restore();
}

function drawImageCircle(ctx, img, cx, cy, r) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  // cover-fit: cắt hình vuông ở giữa ảnh
  const s = Math.min(img.naturalWidth, img.naturalHeight);
  const sx = (img.naturalWidth - s) / 2;
  const sy = (img.naturalHeight - s) / 2;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  ctx.drawImage(img, sx, sy, s, s, cx - r, cy - r, r * 2, r * 2);
  ctx.restore();
}

/** Ảnh avatar mặc định dạng data-URI để dùng trong panel HTML. */
const defaultAvatarUrlCache = {};
export function defaultAvatarDataUrl(type) {
  const key = type || 'person';
  if (!defaultAvatarUrlCache[key]) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    drawDefaultAvatar(c.getContext('2d'), 64, 64, 64, key);
    defaultAvatarUrlCache[key] = c.toDataURL('image/png');
  }
  return defaultAvatarUrlCache[key];
}

// ---------- ô avatar dựng sẵn cho đồ thị 2D ----------
const TILE = 64;
const tileCache = new Map(); // "url|type" -> canvas
let onTileReady = () => {};
/** Gọi lại khi có ảnh avatar tải xong (đồ thị vẽ lại). */
export function onAvatarLoaded(fn) {
  onTileReady = fn;
}

export function avatarTile(node) {
  const type = node.icon || node.type;
  const key = `${node.avatar ?? ''}|${type}`;
  let c = tileCache.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = c.height = TILE;
  drawDefaultAvatar(c.getContext('2d'), TILE / 2, TILE / 2, TILE / 2, type);
  tileCache.set(key, c);
  if (node.avatar) {
    loadImage(node.avatar).then((img) => {
      if (!img) return;
      try {
        const ctx = c.getContext('2d');
        ctx.clearRect(0, 0, TILE, TILE);
        drawImageCircle(ctx, img, TILE / 2, TILE / 2, TILE / 2);
        onTileReady();
      } catch {
        /* ảnh không hợp lệ → giữ avatar mặc định */
      }
    });
  }
  return c;
}
