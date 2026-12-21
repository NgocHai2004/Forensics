"use client";

/**
 * Album ảnh — giống app Ảnh của iPhone: "Album của tôi" (lưới ảnh bìa), "Loại phương tiện" và "Tiện ích" (danh sách),
 * bấm vào album → lưới ảnh, bấm ảnh → trình xem. Đọc từ thư viện Ảnh (Photos.sqlite) của từng nguồn iPhone.
 */
import { useEffect, useState } from "react";
import { Album, Aperture, ChevronLeft, ChevronRight, EyeOff, GalleryHorizontal, Heart, Images, Smartphone, Trash2, Video, type LucideIcon } from "lucide-react";
import { api, fmtNum, fmtTime, thumbUrl } from "../api";
import { useFx } from "../context";
import { Empty, ErrorBox, InfoTip, PageHead } from "../ui";
import { Gallery, SxLoading, type MediaLite } from "./BrowseAll";
import "./albums.css";

type AlbumRow = { id: string; title: string; group: "mine" | "media" | "util"; count: number; have: number; cover: string | null };
type Lib = { source: { id: string; code: string; name: string }; albums: AlbumRow[] };
type Item = { fileId: string | null; thumb: boolean; path: string; name: string; category: string; taken_at: string | null; video: boolean };
type Detail = { album: { id: string; title: string; source: Lib["source"] }; items: Item[] };

const ICON: Record<string, LucideIcon> = {
  recents: Images,
  favorites: Heart,
  videos: Video,
  live: Aperture,
  screenshots: Smartphone,
  panoramas: GalleryHorizontal,
  hidden: EyeOff,
  deleted: Trash2,
};
const iconOf = (id: string) => ICON[id.slice(id.indexOf(":") + 1)] ?? Album;

export function AlbumsTab() {
  const fx = useFx();
  const open = fx.param("album");
  return open ? <AlbumView key={open} id={open} /> : <AlbumList />;
}

function AlbumList() {
  const fx = useFx();
  const [libs, setLibs] = useState<Lib[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!fx.caseId) return;
    let alive = true;
    api<{ libraries: Lib[] }>(`/cases/${fx.caseId}/albums`)
      .then((r) => alive && setLibs(r.libraries))
      .catch((e) => alive && setErr((e as Error).message));
    return () => {
      alive = false;
    };
  }, [fx.caseId]);
  const shown = (libs ?? []).filter((l) => !fx.sourceFilter || l.source.id === fx.sourceFilter);
  const go = (id: string) => fx.go("albums", { album: id });

  return (
    <div className="fx-page fx-alb">
      <PageHead
        title="Album"
        info={
          <InfoTip>
            Đọc từ thư viện Ảnh của iPhone (Photos.sqlite): album người dùng tạo và các album hệ thống (Mục ưa thích, Video, Ảnh màn hình, Bị ẩn, Đã xoá gần đây). Ảnh chỉ xem được khi bản
            gốc có trong dữ liệu trích xuất — ảnh lưu trên iCloud thường không có.
          </InfoTip>
        }
      />
      <ErrorBox error={err} />
      {!libs && !err ? (
        <SxLoading row text="Đang tải album…" />
      ) : libs && !shown.length ? (
        <Empty>Chưa có thư viện Ảnh iPhone nào được đọc. Album xuất hiện ở đây sau khi hồ sơ nạp bản trích xuất iPhone có tệp Photos.sqlite.</Empty>
      ) : (
        shown.map((l) => {
          const mine = l.albums.filter((a) => a.group === "mine");
          const lists: [string, AlbumRow[]][] = [
            ["Loại phương tiện", l.albums.filter((a) => a.group === "media")],
            ["Tiện ích", l.albums.filter((a) => a.group === "util")],
          ];
          return (
            <section key={l.source.id} className="fx-alb-lib" aria-label={`Thư viện ảnh ${l.source.code}`}>
              {shown.length > 1 && (
                <h3 className="fx-alb-lib-h">
                  {l.source.code} · {l.source.name}
                </h3>
              )}
              <h4 className="fx-alb-h">Album của tôi</h4>
              <ul className="fx-alb-grid">
                {mine.map((a) => {
                  const Ico = iconOf(a.id);
                  return (
                    <li key={a.id}>
                      <button type="button" className="fx-alb-card" onClick={() => go(a.id)}>
                        <span className="fx-alb-cover">
                          {a.cover ? (
                            // eslint-disable-next-line @next/next/no-img-element -- ảnh thu nhỏ từ API
                            <img src={thumbUrl(a.cover)} alt="" loading="lazy" decoding="async" />
                          ) : (
                            <Ico size={30} aria-hidden />
                          )}
                        </span>
                        <span className="fx-alb-t">{a.title}</span>
                        <Count a={a} />
                      </button>
                    </li>
                  );
                })}
              </ul>
              {lists.map(([h, list]) =>
                list.length ? (
                  <div key={h}>
                    <h4 className="fx-alb-h">{h}</h4>
                    <ul className="fx-alb-rows">
                      {list.map((a) => {
                        const Ico = iconOf(a.id);
                        return (
                          <li key={a.id}>
                            <button type="button" onClick={() => go(a.id)}>
                              <Ico size={18} aria-hidden className="fx-alb-ico" />
                              <span className="fx-alb-t">{a.title}</span>
                              <Count a={a} />
                              <ChevronRight size={15} aria-hidden className="fx-alb-chev" />
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ) : null
              )}
            </section>
          );
        })
      )}
    </div>
  );
}

function Count({ a }: { a: AlbumRow }) {
  return (
    <span className="fx-alb-n" title={a.have < a.count ? `${fmtNum(a.have)} / ${fmtNum(a.count)} có bản gốc; còn lại chỉ có ảnh thu nhỏ của iPhone` : undefined}>
      {fmtNum(a.count)}
    </span>
  );
}

function AlbumView({ id }: { id: string }) {
  const fx = useFx();
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!fx.caseId) return;
    let alive = true;
    api<Detail>(`/cases/${fx.caseId}/albums?album=${encodeURIComponent(id)}`)
      .then((r) => alive && setD(r))
      .catch((e) => alive && setErr((e as Error).message));
    return () => {
      alive = false;
    };
  }, [fx.caseId, id]);
  const sid = d?.album.source.id ?? "";
  const have: MediaLite[] = (d?.items ?? []).flatMap((x) =>
    x.fileId ? [{ id: x.fileId, name: x.name, path: x.path, category: x.category, source_id: sid, taken_at: x.taken_at }] : []
  );
  const missing = (d?.items ?? []).filter((x) => !x.fileId);
  const thumbs = (d?.items ?? []).filter((x) => x.thumb).length;

  return (
    <div className="fx-page fx-alb">
      <div className="fx-alb-top">
        <button type="button" className="fx-alb-back" onClick={() => fx.go("albums", { album: null })}>
          <ChevronLeft size={16} aria-hidden /> Album
        </button>
        {d && (
          <div className="fx-alb-title">
            <h2 className="fx-h2">{d.album.title}</h2>
            <span className="fx-muted">
              {fmtNum(d.items.length)} ảnh / video</span>
          </div>
        )}
        {d && thumbs > 0 && (
          <p className="fx-alb-note">
            {fmtNum(thumbs)} / {fmtNum(d.items.length)} mục không có bản gốc trong dữ liệu trích xuất (thường do lưu trên iCloud) — đang hiện ảnh thu nhỏ iPhone lưu sẵn, độ phân giải thấp; video chỉ có
            khung hình đại diện.
          </p>
        )}
      </div>
      <ErrorBox error={err} />
      {!d && !err && <SxLoading row text="Đang tải ảnh trong album…" />}
      {d && (have.length ? <Gallery items={have} /> : <Empty>Không có bản gốc nào của album này trong dữ liệu trích xuất.</Empty>)}
      {missing.length > 0 && (
        <details className="fx-alb-missing">
          <summary>{fmtNum(missing.length)} ảnh / video không có bản gốc trong dữ liệu trích xuất (thường là ảnh lưu trên iCloud hoặc thư mục chưa được trích xuất)</summary>
          <ul>
            {missing.slice(0, 2000).map((x, i) => (
              <li key={`${x.path}#${i}`}>
                <span className="mono">{x.path}</span>
                <span className="fx-muted">{x.taken_at ? fmtTime(x.taken_at) : "—"}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
