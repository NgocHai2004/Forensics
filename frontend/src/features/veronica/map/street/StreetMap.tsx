"use client";

import { useEffect, useRef, useState } from "react";
// CSS của MapLibre: cần cho nút zoom, thanh tỉ lệ và ô attribution. Thiếu nó thì
// các control vẫn render nhưng không có kích thước/nền → trông như bị vỡ.
import "maplibre-gl/dist/maplibre-gl.css";
import { buildStreetStyle } from "./style";
import type { MapTheme } from "../map2d/theme";

/** Instance MapLibre (kiểu đầy đủ) — để trang nhúng tự vẽ lớp riêng qua `onReady`. */
export type MlMapInstance = import("maplibre-gl").Map;

/**
 * Bản đồ đường phố (OSM) bằng MapLibre GL + PMTiles.
 *
 * Tách hẳn khỏi `VietnamMap2D` (Canvas 2D) vì hai bản đồ làm hai việc khác nhau:
 * bản 2D là dashboard choropleth cho cả nước, nghỉ hẳn khi rảnh; bản này là bản
 * đồ nền đường phố, cần WebGL và hàng nghìn ô tile. Nhồi chung thì mở dashboard
 * cũng phải tải MapLibre — mất đúng cái nhẹ vừa đổi từ three.js sang Canvas để có.
 *
 * `maplibre-gl` và `pmtiles` được import ĐỘNG trong effect, không import tĩnh ở
 * đầu file: cả hai chỉ chạy được ở trình duyệt (WebGL + fetch Range), và import
 * tĩnh sẽ kéo ~250KB vào bundle của mọi route dùng chung chunk.
 */

/** Khung nhìn mặc định: toàn Việt Nam, đủ để thấy hình đất nước. */
const HOME = { center: [107.5, 16.2] as [number, number], zoom: 4.6 };

/**
 * Đọc vị trí từ hash URL dạng `#16.2/107.5/12` (lat/lng/zoom) — cùng quy ước
 * OpenStreetMap dùng, nên link quen mắt với người đã dùng bản đồ khác.
 *
 * Có hai công dụng thật, không chỉ để tiện: chia sẻ được link tới đúng một ngã
 * tư, và mở lại đúng chỗ sau khi F5. Tâm mặc định nằm giữa Biển Đông (đúng tâm
 * hình học của Việt Nam), nên mở bản đồ lên chỉ thấy nước là bình thường — muốn
 * tới một thành phố thì dùng hash này.
 */
function viewFromHash(): { center: [number, number]; zoom: number } | null {
  if (typeof window === "undefined") return null;
  const m = /^#(-?[\d.]+)\/(-?[\d.]+)\/([\d.]+)$/.exec(window.location.hash);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  const zoom = Number(m[3]);
  // Chặn giá trị vô nghĩa: hash tới từ URL nên người dùng sửa tay được.
  if (!Number.isFinite(lat) || Math.abs(lat) > 90) return null;
  if (!Number.isFinite(lng) || Math.abs(lng) > 180) return null;
  if (!Number.isFinite(zoom) || zoom < 0 || zoom > 22) return null;
  return { center: [lng, lat], zoom };
}

type Props = {
  theme: MapTheme;
  /** Báo cho khung ngoài biết đang ở toạ độ/zoom nào (hiện trên thanh trạng thái). */
  onView?: (v: { lng: number; lat: number; zoom: number }) => void;
  /** Báo khi người dùng bấm một điểm — bước sau dùng để suy ra xã/phường. */
  onPick?: (p: { lng: number; lat: number }) => void;
  /**
   * Trang khác dùng lại bản đồ này rồi tự vẽ lớp riêng (điểm, tuyến…): nhận instance
   * MapLibre khi đã `load` xong, và `null` khi bản đồ bị gỡ. Lưu ý: đổi `theme`
   * (setStyle) xoá các source/layer tự thêm — trang dùng lớp riêng nên giữ theme cố định.
   */
  onReady?: (map: MlMapInstance | null) => void;
  /** Ghi/đọc khung nhìn ở hash URL (#lat/lng/zoom). Mặc định bật; tắt khi nhúng vào trang khác. */
  syncHash?: boolean;
  /** Khung nhìn ban đầu (khi không lấy từ hash). */
  initialView?: { center: [number, number]; zoom: number };
};

/** GeoJSON điểm nóng do `/api/cds/map/hotspots` trả về. */
export type HotspotCollection = {
  type: "FeatureCollection";
  features: {
    type: "Feature";
    geometry: { type: "Point"; coordinates: [number, number] };
    properties: { code: string; name: string; full: string; province: string; paragraphs: number; reports: number };
  }[];
};

const HS_SRC = "cds-hotspots";
const HS_CIRCLE = "cds-hotspots-circle";
const HS_LABEL = "cds-hotspots-label";

type MlLike = {
  getSource: (id: string) => { setData?: (d: unknown) => void } | undefined;
  getLayer: (id: string) => unknown;
  addSource: (id: string, s: unknown) => void;
  addLayer: (l: unknown) => void;
  isStyleLoaded?: () => boolean;
};

/**
 * Vẽ/cập nhật lớp chấm điểm nóng. Gọi lại được nhiều lần: lần đầu thêm source +
 * layer, các lần sau chỉ setData. PHẢI gọi lại sau `setStyle` (đổi nền sáng/tối)
 * vì setStyle xoá mọi source/layer tự thêm.
 *
 * Bán kính theo CĂN BẬC HAI số đoạn nhắc để DIỆN TÍCH chấm tỉ lệ với số lượt —
 * bán kính tuyến tính làm một điểm 40 lượt to gấp 40 lần chiều ngang và đè hết
 * các điểm khác.
 */
function applyHotspots(map: MlLike, data: HotspotCollection | null) {
  const fc = data ?? { type: "FeatureCollection", features: [] };
  const src = map.getSource(HS_SRC);
  if (src?.setData) {
    src.setData(fc);
    return;
  }
  const max = Math.max(1, ...fc.features.map((f) => f.properties.paragraphs));
  map.addSource(HS_SRC, { type: "geojson", data: fc });
  map.addLayer({
    id: HS_CIRCLE,
    type: "circle",
    source: HS_SRC,
    paint: {
      "circle-radius": [
        "interpolate", ["linear"], ["sqrt", ["get", "paragraphs"]],
        1, 7,
        Math.max(2, Math.sqrt(max)), 34,
      ],
      "circle-color": [
        "interpolate", ["linear"], ["get", "paragraphs"],
        1, "#f59e0b",
        Math.max(2, max), "#ef4444",
      ],
      "circle-opacity": 0.55,
      "circle-stroke-color": "#fff5eb",
      "circle-stroke-width": 1.5,
      "circle-stroke-opacity": 0.9,
    },
  });
  map.addLayer({
    id: HS_LABEL,
    type: "symbol",
    source: HS_SRC,
    layout: {
      "text-field": ["concat", ["get", "name"], " · ", ["to-string", ["get", "paragraphs"]]],
      "text-font": ["Klokantech Noto Sans Bold"],
      "text-size": 12,
      "text-offset": [0, 1.6],
      "text-anchor": "top",
      "text-allow-overlap": false,
    },
    paint: { "text-color": "#fff1e6", "text-halo-color": "#1a0f08", "text-halo-width": 1.4 },
  });
}

export function StreetMap({ theme, onView, onPick, onReady, syncHash = true, initialView }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  /** Giữ instance map để effect đổi nền không phải dựng lại từ đầu. */
  const mapRef = useRef<unknown>(null);
  const onViewRef = useRef(onView);
  const onPickRef = useRef(onPick);
  const onReadyRef = useRef(onReady);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errMsg, setErrMsg] = useState("");

  useEffect(() => {
    onViewRef.current = onView;
    onPickRef.current = onPick;
    onReadyRef.current = onReady;
  }, [onView, onPick, onReady]);

  // Dựng map MỘT lần. Đổi nền xử lý ở effect riêng bên dưới bằng setStyle, vì
  // dựng lại map mỗi lần đổi nền sẽ mất khung nhìn người dùng đang xem.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    let map: { remove: () => void } | null = null;

    (async () => {
      try {
        const [{ Map: MlMap, NavigationControl, ScaleControl, addProtocol }, { PMTiles }] =
          await Promise.all([import("maplibre-gl"), import("pmtiles")]);
        if (disposed) return;

        // Đăng ký giao thức pmtiles:// để MapLibre biết đọc tile từ một file duy
        // nhất qua HTTP Range, thay vì gọi /z/x/y.pbf như tile server thường.
        const url = `${window.location.origin}/api/cds/map/tiles`;
        const archive = new PMTiles(url);
        addProtocol("pmtiles", async (params, abortController) => {
          // Lấy z/x/y là BA SỐ CUỐI của URL. Đừng cố khớp phần host: URL đầy đủ
          // là `pmtiles://http://host:port/api/cds/map/tiles/16/51/29`, nên một mẫu
          // kiểu `pmtiles://[^/]*/(\d+)/...` sẽ ăn "http:" vào `[^/]*` rồi đòi số
          // ngay sau dấu gạch — gặp "127.0.0.1" là trượt. Khi trượt, MỌI yêu cầu ô
          // tile rơi xuống nhánh metadata và nhận TileJSON thay vì dữ liệu tile:
          // bản đồ im lặng không vẽ gì, không một lỗi nào trong console.
          const m = /\/(\d+)\/(\d+)\/(\d+)(?:\.[a-z]+)?$/.exec(params.url || "");
          if (!m) {
            // Không phải yêu cầu ô tile → là yêu cầu metadata (TileJSON).
            const header = await archive.getHeader();
            const meta = (await archive.getMetadata()) as Record<string, unknown>;
            return {
              data: {
                tiles: [`pmtiles://${url}/{z}/{x}/{y}`],
                minzoom: header.minZoom,
                maxzoom: header.maxZoom,
                bounds: [header.minLon, header.minLat, header.maxLon, header.maxLat],
                vector_layers: (meta.vector_layers as unknown[]) ?? [],
              },
            };
          }
          const tile = await archive.getZxy(+m[1], +m[2], +m[3], abortController.signal);
          // Ô rỗng (biển, vùng không có dữ liệu) là BÌNH THƯỜNG — trả mảng rỗng,
          // đừng ném lỗi, nếu không console đầy lỗi đỏ khi kéo ra biển.
          return { data: tile?.data ? new Uint8Array(tile.data) : new Uint8Array(0) };
        });

        const glyphs = `${window.location.origin}/api/cds/map/glyphs/{fontstack}/{range}.pbf`;
        const start = (syncHash ? viewFromHash() : null) ?? initialView ?? HOME;
        const instance = new MlMap({
          container: host,
          style: buildStreetStyle(`pmtiles://${url}`, glyphs, theme === "light" ? "light" : "dark"),
          center: start.center,
          zoom: start.zoom,
          // Tắt la bàn xoay: bản đồ hành chính xoay nghiêng chỉ gây mất phương
          // hướng, và bắc-ở-trên là điều người xem bản đồ Việt Nam mong đợi.
          pitchWithRotate: false,
          dragRotate: false,
          attributionControl: { compact: true },
        });
        map = instance;
        mapRef.current = instance;

        instance.addControl(new NavigationControl({ showCompass: false }), "top-left");
        instance.addControl(new ScaleControl({ unit: "metric" }), "bottom-left");

        const report = () => {
          const c = instance.getCenter();
          const z = instance.getZoom();
          onViewRef.current?.({ lng: c.lng, lat: c.lat, zoom: z });
          // replaceState chứ không pushState: mỗi lần kéo bản đồ mà thêm một mục
          // vào history thì nút Back của trình duyệt thành vô dụng.
          if (!syncHash) return;
          try {
            const hash = `#${c.lat.toFixed(5)}/${c.lng.toFixed(5)}/${z.toFixed(1)}`;
            window.history.replaceState(null, "", hash);
          } catch {
            // Trình duyệt chặn thay đổi history (iframe hạn chế) → bỏ qua, bản đồ
            // vẫn dùng được bình thường.
          }
        };

        instance.on("load", () => {
          if (disposed) return;
          setStatus("ready");
          onReadyRef.current?.(instance);
          // Báo vị trí NGAY khi dựng xong. `report` chỉ gắn vào moveend/zoomend,
          // nên nếu không gọi ở đây thì thanh trạng thái đứng ở câu hướng dẫn cho
          // tới khi người dùng kéo bản đồ lần đầu — trông như nó bị hỏng.
          report();
        });
        instance.on("error", (e: { error?: { message?: string } }) => {
          // MapLibre bắn "error" cho cả những chuyện vô hại (một ô tile lỗi lẻ).
          // Chỉ coi là lỗi thật khi map chưa bao giờ load được.
          const msg = e?.error?.message || "";
          if (msg) console.warn("[street-map]", msg);
        });
        /**
         * Công bố số liệu render ra `data-map-stats` mỗi khi bản đồ vẽ xong.
         *
         * Cần vì KHÔNG đo được nội dung canvas từ bên ngoài: MapLibre dựng WebGL
         * với `preserveDrawingBuffer: false` (mặc định, vì bật lên thì tốn bộ
         * nhớ và chậm), nên `readPixels` sau khi frame đã hiện lên luôn trả về
         * buffer rỗng — QC đọc được "một màu duy nhất" dù bản đồ vẽ đủ. Một
         * data-attr là cách bản đồ 2D đã dùng và đủ nhẹ để để lại trong bản chạy
         * thật.
         */
        const publishStats = () => {
          try {
            const feats = instance.queryRenderedFeatures();
            const layers = new Set<string>();
            for (const f of feats) if (f.layer?.id) layers.add(f.layer.id);
            // Các lớp tại TÂM khung nhìn: cho biết điểm đó được vẽ là đất hay biển
            // (QC dùng để kiểm Phú Quốc không bị tô thành nước).
            const mid = instance.project(instance.getCenter());
            const atCenter = instance
              .queryRenderedFeatures(mid)
              .map((f) => f.layer?.id)
              .filter(Boolean);
            // Nhãn chữ Hán đang hiện (địa danh OSM tiếng Trung ở Biển Đông). QC
            // yêu cầu chuỗi này RỖNG — xem memory cds-map-sovereignty.
            const han = new Set<string>();
            for (const f of feats) {
              if (f.layer?.type !== "symbol") continue;
              const n = String(f.properties?.name ?? "");
              if (/[\u4e00-\u9fff]/.test(n)) han.add(n);
            }
            host.dataset.hanLabels = [...han].slice(0, 10).join(" | ");
            host.dataset.mapStats = JSON.stringify({
              features: feats.length,
              layers: [...layers].sort(),
              center: [...new Set(atCenter)],
              zoom: Number(instance.getZoom().toFixed(2)),
            });
          } catch {
            // queryRenderedFeatures ném nếu style chưa sẵn sàng — bỏ qua, lần
            // "idle" sau sẽ ghi lại.
          }
        };
        instance.on("idle", publishStats);
        instance.on("moveend", report);
        instance.on("zoomend", report);
        instance.on("click", (e: { lngLat: { lng: number; lat: number } }) => {
          onPickRef.current?.({ lng: e.lngLat.lng, lat: e.lngLat.lat });
        });
      } catch (err) {
        if (disposed) return;
        setStatus("error");
        setErrMsg(err instanceof Error ? err.message : "không dựng được bản đồ");
      }
    })();

    return () => {
      disposed = true;
      if (map) onReadyRef.current?.(null);
      map?.remove();
      mapRef.current = null;
    };
    // theme cố tình KHÔNG có trong deps: đổi nền đi qua effect dưới (setStyle),
    // để không dựng lại map và mất khung nhìn đang xem.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Đổi nền: thay style, giữ nguyên tâm/zoom.
  useEffect(() => {
    const m = mapRef.current as {
      setStyle: (s: unknown, o?: { diff?: boolean }) => void;
      isStyleLoaded?: () => boolean;
    } | null;
    if (!m) return;
    const url = `${window.location.origin}/api/cds/map/tiles`;
    const glyphs = `${window.location.origin}/api/cds/map/glyphs/{fontstack}/{range}.pbf`;
    // diff:false — nạp lại style trọn vẹn để luôn bắn "style.load": trang nhúng (onReady) nghe sự kiện này
    // để vẽ lại lớp riêng; chế độ diff có thể không bắn "style.load".
    m.setStyle(buildStreetStyle(`pmtiles://${url}`, glyphs, theme === "light" ? "light" : "dark"), { diff: false });
  }, [theme]);

  return (
    <div className="stmap">
      <div ref={hostRef} className="stmap-canvas" />
      {status === "loading" ? <div className="stmap-note">Đang tải bản đồ đường phố…</div> : null}
      {status === "error" ? (
        <div className="stmap-note stmap-note--err">
          Không tải được bản đồ đường phố. {errMsg}
        </div>
      ) : null}
    </div>
  );
}
