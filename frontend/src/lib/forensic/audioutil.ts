/** Tiện ích âm thanh thuần (test được, không I/O). */

/** Đọc log `ffmpeg -af silencedetect` → các khoảng lặng [start, end] (giây). */
export function parseSilences(log: string): [number, number][] {
  const out: [number, number][] = [];
  let start: number | null = null;
  for (const m of log.matchAll(/silence_(start|end): (-?[\d.]+)/g)) {
    const t = Math.max(0, Number(m[2]));
    if (m[1] === "start") start = t;
    else if (start !== null) {
      out.push([start, t]);
      start = null;
    }
  }
  return out;
}

/**
 * Chia [0, duration] thành cửa sổ ≤ maxS giây, ưu tiên cắt ở GIỮA khoảng lặng nằm trong
 * (t + 0.4·max, t + max] để không cắt ngang câu; không có khoảng lặng thì cắt cứng ở max.
 */
export function planWindows(duration: number, silences: [number, number][], maxS = 30): [number, number][] {
  const out: [number, number][] = [];
  let t = 0;
  while (duration - t > 0.05) {
    if (duration - t <= maxS) {
      out.push([t, duration]);
      break;
    }
    const lo = t + 0.4 * maxS;
    const hi = t + maxS;
    let cut = hi;
    for (const [s, e] of silences) {
      const mid = (s + e) / 2;
      if (mid > lo && mid <= hi) cut = mid; // khoảng lặng muộn nhất trong vùng → cửa sổ dài nhất
    }
    out.push([t, cut]);
    t = cut;
  }
  return out;
}

/** 75.4 → "1:15", 3725 → "1:02:05". */
export function fmtClock(s: number): string {
  const x = Math.max(0, Math.floor(s));
  const h = Math.floor(x / 3600);
  const m = Math.floor((x % 3600) / 60);
  const ss = String(x % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}
