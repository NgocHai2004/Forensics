/**
 * Style MapLibre cho bản đồ đường phố (OSM).
 *
 * Tự viết thay vì lấy style có sẵn trên mạng vì mọi style công khai đều trỏ
 * `glyphs`/`sprite` về CDN của nhà cung cấp — bản đồ này phải chạy kín, không để
 * lộ ra ngoài việc đang xem khu vực nào, và phải hoạt động khi mất internet.
 *
 * Tile do planetiler sinh bằng profile **OpenMapTiles**, nên tên `source-layer`
 * dưới đây (`water`, `transportation`, `transportation_name`, `place`…) là theo
 * schema đó. Đổi profile khi build tile thì phải sửa lại cả file này.
 *
 * Thứ tự layer = thứ tự vẽ: nền → nước → công viên → toà nhà → đường → nhãn.
 * Nhãn phải ở cuối, nếu không đường vẽ sau sẽ che chữ.
 */
import type { StyleSpecification } from "maplibre-gl";

/** Hai bảng màu, khớp với hai nền của bản đồ số hiện có. */
const PALETTE = {
  dark: {
    bg: "#0b1622",
    water: "#12283d",
    park: "#13301f",
    building: "#1a2836",
    buildingOutline: "#243546",
    roadMinor: "#2a3a4c",
    roadMajor: "#3d5570",
    roadHighway: "#5b7fa6",
    roadCasing: "#0b1622",
    text: "#e6f1fb",
    textHalo: "#0b1622",
    boundary: "#3a5570",
    nationBorder: "#ff7a3c",
    provinceBorder: "rgba(223, 241, 255, 0.35)",
    island: "#2f4a63",
    islandLine: "#7fb2d8",
  },
  light: {
    bg: "#f4f1ea",
    water: "#cfe0ef",
    park: "#dcecd4",
    building: "#e6e1d6",
    buildingOutline: "#d4cec1",
    roadMinor: "#ffffff",
    roadMajor: "#fbe9b4",
    roadHighway: "#f4c97a",
    roadCasing: "#d8d2c6",
    text: "#1c1a24",
    textHalo: "#ffffff",
    boundary: "#b4aa99",
    nationBorder: "#b45309",
    provinceBorder: "rgba(70, 60, 45, 0.45)",
    island: "#d9cbb0",
    islandLine: "#8a6d3b",
  },
} as const;

/** Nhóm class đường của OpenMapTiles theo 3 mức để tô độ đậm và bề rộng. */
const HIGHWAY = ["motorway", "trunk"];
const MAJOR = ["primary", "secondary", "tertiary"];

/**
 * Bề rộng đường theo zoom. Một biểu thức dùng lại cho mọi mức đường, chỉ khác hệ
 * số: viết tay từng layer thì rất dễ lệch nhau và đường nhỏ trông to hơn đường to.
 */
function widthFor(scale: number): unknown {
  return [
    "interpolate",
    ["exponential", 1.5],
    ["zoom"],
    6, 0.4 * scale,
    10, 1.2 * scale,
    14, 3.5 * scale,
    16, 7 * scale,
    18, 14 * scale,
  ];
}

/**
 * Dựng style.
 *
 * @param tilesUrl URL tới file .pmtiles, dạng `pmtiles://…` (giao thức do thư
 *   viện `pmtiles` đăng ký vào maplibre lúc chạy).
 * @param glyphsUrl mẫu URL glyph, PHẢI chứa `{fontstack}` và `{range}`.
 */
export function buildStreetStyle(
  tilesUrl: string,
  glyphsUrl: string,
  theme: "dark" | "light"
): StyleSpecification {
  const c = PALETTE[theme];
  const font = ["Klokantech Noto Sans Regular"];
  const fontBold = ["Klokantech Noto Sans Bold"];

  return {
    version: 8,
    name: `CDS Street (${theme})`,
    glyphs: glyphsUrl,
    sources: {
      osm: {
        type: "vector",
        url: tilesUrl,
        attribution: "© OpenStreetMap contributors",
      },
      /**
       * Hoàng Sa + Trường Sa, vẽ từ dữ liệu ranh giới Việt Nam.
       *
       * BẮT BUỘC phải có lớp này: tile OSM (bản trích Việt Nam của Geofabrik)
       * gần như KHÔNG có dữ liệu hai quần đảo — đo được 56–476 byte mỗi ô ở
       * z7–z11, cỡ một ô trống, so với 48–79KB ở Đà Nẵng đất liền. Bounds của
       * tile cũng dừng ở 114.64°E còn Trường Sa vươn tới 117.81°E, nên phần đông
       * bị cắt hẳn. Nguồn ở đây là `province-shapes.ts` — cùng nguồn bản đồ số
       * CDS dùng, nơi Hoàng Sa thuộc Đà Nẵng và Trường Sa thuộc Khánh Hòa — nên
       * hai bản đồ không bao giờ lệch nhau về chủ quyền.
       * Sinh bằng `scripts/build-islands-overlay.mjs`.
       */
      islands: {
        type: "geojson",
        data: "/data/islands-vn.geojson",
      },
      /**
       * MỌI đảo ven bờ Việt Nam (1.783 đảo, từ ranh giới 3.321 xã), vẽ như ĐẤT.
       *
       * Tile OSM tô Phú Quốc (560 km²) thành BIỂN ở zoom 9 — polygon biển của OSM
       * có vòng đảo sai nên MapLibre tô đè lên đảo — và coi thêm 19 đảo ≥0,5 km²
       * (Vân Đồn, cụm Móng Cái…) là nước. Sinh bằng
       * `scripts/build-vn-islands-land.py`; không gồm Hoàng Sa/Trường Sa (có lớp
       * `islands` riêng).
       */
      vnland: {
        type: "geojson",
        data: "/data/vn-islands-land.geojson",
      },
      /**
       * Biên giới quốc gia + ranh giới 34 tỉnh/thành, dựng từ ranh giới 3.321 xã
       * (cùng nguồn bản đồ số CDS) — THAY cho layer `boundary` của OSM, xem ghi
       * chú "KHÔNG vẽ layer boundary" bên dưới. Sinh bằng
       * `scripts/build-vn-border.py`.
       */
      vnborder: {
        type: "geojson",
        data: "/data/vn-border.geojson",
      },
      /**
       * Điểm đặt nhãn địa danh hành chính VN: 34 tỉnh/thành (sau sáp nhập 01/07/2025) + 3.321
       * xã/phường — cùng nguồn bản đồ số CDS (`province-shapes.ts`, `communes/*.geojson`).
       * Cần vì tile OSM ở zoom thấp không có nhãn địa danh, và tên OSM chưa theo danh mục ĐVHC mới.
       * Sinh bằng `scripts/build-vn-admin-labels.mjs`.
       */
      vnlabels: {
        type: "geojson",
        data: "/data/vn-admin-labels.geojson",
      },
    },
    layers: [
      { id: "bg", type: "background", paint: { "background-color": c.bg } },
      {
        id: "water",
        type: "fill",
        source: "osm",
        "source-layer": "water",
        paint: { "fill-color": c.water },
      },
      {
        id: "vn-islands-land",
        type: "fill",
        source: "vnland",
        filter: ["==", ["geometry-type"], "Polygon"],
        paint: { "fill-color": c.bg },
      },
      {
        // Hồ, sông trên đảo bị lớp đất ở trên che mất — vẽ lại riêng phần nước
        // NỘI ĐỊA (không vẽ lại biển, vì chính biển là thứ đang tô nhầm lên đảo).
        id: "water-inland",
        type: "fill",
        source: "osm",
        "source-layer": "water",
        filter: ["!=", ["get", "class"], "ocean"],
        paint: { "fill-color": c.water },
      },
      {
        id: "park",
        type: "fill",
        source: "osm",
        "source-layer": "park",
        paint: { "fill-color": c.park, "fill-opacity": 0.7 },
      },
      {
        id: "waterway",
        type: "line",
        source: "osm",
        "source-layer": "waterway",
        paint: { "line-color": c.water, "line-width": widthFor(0.6) as number },
      },
      {
        // Toà nhà chỉ xuất hiện từ z14 trong schema OpenMapTiles; hiện sớm hơn thì
        // vô nghĩa mà vẫn tốn tile.
        id: "building",
        type: "fill",
        source: "osm",
        "source-layer": "building",
        minzoom: 14,
        paint: {
          "fill-color": c.building,
          "fill-outline-color": c.buildingOutline,
        },
      },
      // Viền đường (casing) vẽ TRƯỚC thân đường để tạo đường bao, giống cách các
      // style OSM làm — không có nó thì đường nhỏ dính vào nhau ở zoom cao.
      {
        id: "road-casing",
        type: "line",
        source: "osm",
        "source-layer": "transportation",
        minzoom: 13,
        paint: {
          "line-color": c.roadCasing,
          "line-width": widthFor(1.5) as number,
        },
        layout: { "line-cap": "round", "line-join": "round" },
      },
      {
        id: "road-minor",
        type: "line",
        source: "osm",
        "source-layer": "transportation",
        filter: ["!", ["in", ["get", "class"], ["literal", [...HIGHWAY, ...MAJOR]]]],
        paint: { "line-color": c.roadMinor, "line-width": widthFor(0.8) as number },
        layout: { "line-cap": "round", "line-join": "round" },
      },
      {
        id: "road-major",
        type: "line",
        source: "osm",
        "source-layer": "transportation",
        filter: ["in", ["get", "class"], ["literal", MAJOR]],
        paint: { "line-color": c.roadMajor, "line-width": widthFor(1.1) as number },
        layout: { "line-cap": "round", "line-join": "round" },
      },
      {
        id: "road-highway",
        type: "line",
        source: "osm",
        "source-layer": "transportation",
        filter: ["in", ["get", "class"], ["literal", HIGHWAY]],
        paint: { "line-color": c.roadHighway, "line-width": widthFor(1.4) as number },
        layout: { "line-cap": "round", "line-join": "round" },
      },
      /**
       * ⚠️ KHÔNG vẽ layer `boundary` của OSM. CỐ Ý BỎ HẲN, đừng thêm lại.
       *
       * Dữ liệu OSM chứa các đường tuyên bố trên Biển Đông, trong đó có đường
       * chín đoạn ("đường lưỡi bò") mà Trung Quốc tự vẽ — Việt Nam không công
       * nhận, và Toà Trọng tài Thường trực năm 2016 đã tuyên nó không có cơ sở
       * pháp lý. Vẽ `boundary` ra là in đường đó lên bản đồ của cơ quan nhà nước
       * Việt Nam.
       *
       * Lọc theo tag KHÔNG đủ: đã thử `maritime != 1` + `disputed != 1` và layer
       * vẫn render — OSM không bảo đảm gắn tag nhất quán cho các đường này, nên
       * bất kỳ bộ lọc nào cũng chỉ là phỏng đoán về dữ liệu của người khác. Bỏ
       * hẳn layer là cách duy nhất chắc chắn.
       *
       * Không mất gì về chức năng: bản đồ này để định vị địa chỉ trên đường phố,
       * không phải để phân định lãnh thổ. Ranh giới hành chính Việt Nam đã có ở
       * bản đồ số CDS, dựng từ `province-shapes.ts` — nguồn của Việt Nam.
       */
      // ── Ranh giới Việt Nam (nguồn Việt Nam, không phải OSM) ─────────────
      {
        id: "vn-province-border",
        type: "line",
        source: "vnborder",
        filter: ["==", ["get", "kind"], "province"],
        paint: {
          "line-color": c.provinceBorder,
          "line-width": ["interpolate", ["linear"], ["zoom"], 4, 0.6, 10, 1.2, 14, 1.8],
          "line-dasharray": [3, 2],
        },
        layout: { "line-join": "round" },
      },
      {
        id: "vn-nation-border",
        type: "line",
        source: "vnborder",
        filter: ["==", ["get", "kind"], "nation"],
        paint: {
          "line-color": c.nationBorder,
          "line-width": ["interpolate", ["linear"], ["zoom"], 4, 1.4, 8, 2.2, 12, 3, 16, 4],
          "line-opacity": 0.9,
        },
        layout: { "line-join": "round", "line-cap": "round" },
      },
      // ── Quần đảo Việt Nam ───────────────────────────────────────────────
      // Vẽ SAU đường/toà nhà nhưng TRƯỚC nhãn, để nhãn không bị khối tô che.
      {
        id: "islands-fill",
        type: "fill",
        source: "islands",
        filter: ["==", ["geometry-type"], "Polygon"],
        paint: { "fill-color": c.island, "fill-opacity": 0.85 },
      },
      {
        id: "islands-outline",
        type: "line",
        source: "islands",
        filter: ["==", ["geometry-type"], "Polygon"],
        paint: {
          "line-color": c.islandLine,
          // Các đảo/đá rất nhỏ (có cái chỉ vài trăm mét): ở zoom thấp khối tô
          // mảnh gần như vô hình, nên viền phải đủ dày để vẫn thấy được vị trí.
          "line-width": ["interpolate", ["linear"], ["zoom"], 3, 1.2, 8, 2, 14, 2.5],
        },
      },
      // ── Nhãn ────────────────────────────────────────────────────────────
      {
        // TÊN ĐƯỜNG PHỐ — thứ anh cần nhìn thấy. `symbol-placement: line` cho chữ
        // chạy dọc theo đường thay vì đặt một nhãn ở giữa.
        id: "road-name",
        type: "symbol",
        source: "osm",
        "source-layer": "transportation_name",
        minzoom: 13,
        layout: {
          "symbol-placement": "line",
          "text-field": ["coalesce", ["get", "name:vi"], ["get", "name"]],
          "text-font": font,
          "text-size": 11,
          "symbol-spacing": 260,
        },
        paint: {
          "text-color": c.text,
          "text-halo-color": c.textHalo,
          "text-halo-width": 1.4,
        },
      },
      {
        // Địa danh: thành phố/huyện/xã. Cỡ chữ theo hạng để tỉnh không bị át bởi
        // tên thôn khi zoom ra.
        id: "place-label",
        type: "symbol",
        source: "osm",
        "source-layer": "place",
        // ⚠️ CHỦ QUYỀN: bỏ mọi nhãn OSM trong vùng biển Hoàng Sa + Trường Sa.
        // OSM có địa danh tiếng Trung ở đây (đo được "闲潭海台", "江畔海山"… trong
        // tile). Khung 110.8–118.6°E không chạm đất liền Việt Nam (cực đông đất
        // liền ~109.5°E). Nhãn của hai quần đảo đến từ lớp `islands`, dữ liệu VN.
        filter: [
          "!",
          [
            "within",
            {
              type: "Polygon",
              coordinates: [[[110.8, 5.5], [118.6, 5.5], [118.6, 17.6], [110.8, 17.6], [110.8, 5.5]]],
            },
          ],
        ],
        layout: {
          "text-field": ["coalesce", ["get", "name:vi"], ["get", "name"]],
          "text-font": fontBold,
          "text-size": [
            "match",
            ["get", "class"],
            "city", 16,
            "town", 13,
            "village", 11,
            10,
          ],
          "text-max-width": 8,
        },
        paint: {
          "text-color": c.text,
          "text-halo-color": c.textHalo,
          "text-halo-width": 1.6,
        },
      },
      {
        // Tên 34 tỉnh/thành (ĐVHC mới) — hiện khi nhìn cả nước/vùng; zoom sâu thì nhường cho tên xã
        // và nhãn OSM. Tỉnh đông dân được ưu tiên giữ chỗ khi chữ chồng nhau.
        id: "vn-province-label",
        type: "symbol",
        source: "vnlabels",
        filter: ["==", ["get", "kind"], "province"],
        minzoom: 4,
        maxzoom: 10,
        layout: {
          "text-field": ["get", "name"],
          "text-font": fontBold,
          "text-size": ["interpolate", ["linear"], ["zoom"], 4, 10, 6, 12.5, 9, 15],
          "text-transform": "uppercase",
          "text-letter-spacing": 0.06,
          "text-max-width": 7,
          "symbol-sort-key": ["-", 0, ["get", "rank"]],
        },
        paint: {
          "text-color": c.text,
          "text-opacity": ["interpolate", ["linear"], ["zoom"], 4, 0.75, 8, 0.9],
          "text-halo-color": c.textHalo,
          "text-halo-width": 1.6,
        },
      },
      {
        // Tên 3.321 xã/phường/đặc khu (sau sắp xếp ĐVHC 2025). Từ z10; xã rộng được ưu tiên giữ chỗ.
        id: "vn-commune-label",
        type: "symbol",
        source: "vnlabels",
        filter: ["==", ["get", "kind"], "commune"],
        minzoom: 10,
        layout: {
          "text-field": ["step", ["zoom"], ["get", "name"], 12.5, ["get", "full"]],
          "text-font": font,
          "text-size": ["interpolate", ["linear"], ["zoom"], 10, 10.5, 14, 13],
          "text-max-width": 8,
          "symbol-sort-key": ["-", 0, ["get", "area"]],
        },
        paint: {
          "text-color": c.text,
          "text-opacity": 0.85,
          "text-halo-color": c.textHalo,
          "text-halo-width": 1.4,
        },
      },
      {
        // Nhãn các đặc khu đảo: Phú Quốc, Côn Đảo, Cô Tô, Vân Đồn, Cát Hải, Bạch
        // Long Vĩ, Cồn Cỏ, Lý Sơn, Phú Quý, Kiên Hải, Thổ Châu. Cùng 2 quần đảo
        // là đủ 13 đặc khu của Việt Nam.
        id: "vn-islands-label",
        type: "symbol",
        source: "vnland",
        filter: ["==", ["geometry-type"], "Point"],
        minzoom: 5,
        layout: {
          "text-field": ["get", "label"],
          "text-font": fontBold,
          "text-size": ["interpolate", ["linear"], ["zoom"], 5, 10, 9, 13, 12, 14],
          "text-max-width": 10,
          "text-allow-overlap": true,
        },
        paint: {
          "text-color": c.text,
          "text-halo-color": c.textHalo,
          "text-halo-width": 1.8,
        },
      },
      {
        /**
         * Nhãn "Quần đảo Hoàng Sa / Trường Sa" kèm cấp hành chính quản lý.
         *
         * Hiện từ zoom 0 và KHÔNG cho phép né nhau hay bị nhãn khác chiếm chỗ
         * (`text-allow-overlap`): đây là thông tin chủ quyền, không được biến
         * mất chỉ vì trùng chỗ với một nhãn địa danh nào đó.
         */
        id: "islands-label",
        type: "symbol",
        source: "islands",
        filter: ["==", ["geometry-type"], "Point"],
        layout: {
          "text-field": ["concat", ["get", "name"], "\n(", ["get", "admin"], ")"],
          "text-font": fontBold,
          "text-size": ["interpolate", ["linear"], ["zoom"], 3, 10, 6, 13, 10, 15],
          "text-allow-overlap": true,
          "text-ignore-placement": true,
          "text-max-width": 14,
          "text-line-height": 1.25,
        },
        paint: {
          "text-color": c.text,
          "text-halo-color": c.textHalo,
          "text-halo-width": 2,
        },
      },
    ],
  } as StyleSpecification;
}

export type StreetTheme = keyof typeof PALETTE;
