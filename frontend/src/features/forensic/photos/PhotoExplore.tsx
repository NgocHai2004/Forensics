"use client";

import { useState, type ReactNode } from "react";
import { FolderPlus, ImageOff, Sparkles, Star, Users } from "lucide-react";
import { GROUPS } from "@/lib/forensic/photo-labels";
import { fmtNum, thumbUrl, type OverviewItem, type PhotoOverview } from "../api";

/** Bộ lọc mà một thẻ Khám phá mở ra (tham số URL của tab Hình ảnh). */
export type ExploreTarget = Record<string, string | null>;

const CARD_MAX = 12;

function Card({ cover, title, n, ai, onClick, data, icon }: { cover: string | null; title: string; n: number; ai?: boolean; onClick: () => void; data?: string; icon?: ReactNode }) {
  return (
    <li>
      <button
        type="button"
        className={`fx-xp-card ${ai ? "is-ai" : ""}`}
        data-label={data}
        onClick={onClick}
        title={ai ? `${title} — có ảnh do AI gán nhãn, cần đối chiếu` : title}
      >
        <span className="fx-xp-cover">
          {cover ? (
            // eslint-disable-next-line @next/next/no-img-element -- thumbnail dẫn xuất, tải lười
            <img src={thumbUrl(cover)} alt="" loading="lazy" decoding="async" />
          ) : (
            (icon ?? <ImageOff size={18} aria-hidden />)
          )}
        </span>
        <span className="fx-xp-meta">
          <span className="fx-xp-title">
            {ai && <Sparkles size={11} className="fx-ai-ico" aria-label="AI" />}
            {title}
          </span>
          <span className="fx-xp-n">{fmtNum(n)} ảnh</span>
        </span>
      </button>
    </li>
  );
}

const None = ({ children = "Chưa có ảnh" }: { children?: ReactNode }) => <p className="fx-xp-empty">{children}</p>;

/** Thẻ nhãn của một nhóm (đếm > 0, nhiều nhất trước); quá 12 thẻ → "Xem thêm". */
function LabelCards({ items, onOpen }: { items: OverviewItem[]; onOpen: (t: ExploreTarget) => void }) {
  const [all, setAll] = useState(false);
  const list = items.filter((it) => it.count > 0).sort((a, b) => b.count - a.count || a.vi.localeCompare(b.vi, "vi"));
  if (!list.length) return null;
  const shown = all ? list : list.slice(0, CARD_MAX);
  return (
    <ul className="fx-xp-cards">
      {shown.map((it) => (
        <Card key={it.label} data={it.label} cover={it.cover} title={it.vi} n={it.count} ai={it.ai} onClick={() => onOpen({ col: it.label })} />
      ))}
      {list.length > CARD_MAX && (
        <li>
          <button type="button" className="fx-chip fx-xp-more" aria-expanded={all} onClick={() => setAll((v) => !v)}>
            {all ? "Thu gọn" : `Xem thêm ${fmtNum(list.length - CARD_MAX)}`}
          </button>
        </li>
      )}
    </ul>
  );
}

/** Hàng Địa điểm: tỉnh → xã (danh sách có số ảnh). Bấm tỉnh/xã → lưới lọc theo địa điểm. Không GPS = "Không rõ" (không lọc). */
function PlaceTree({ places, onOpen }: { places: PhotoOverview["places"]; onOpen: (t: ExploreTarget) => void }) {
  const byProv = new Map<string, { n: number; wards: PhotoOverview["places"] }>();
  for (const p of places) {
    const e = byProv.get(p.province) ?? { n: 0, wards: [] };
    e.n += p.n;
    e.wards.push(p);
    byProv.set(p.province, e);
  }
  const provs = [...byProv].sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0], "vi"));
  return (
    <ul className="fx-xp-places-tree" aria-label="Địa điểm theo tỉnh và xã">
      {provs.slice(0, 12).map(([prov, v]) => (
        <li key={prov || "_"} className="fx-xp-prov">
          <button type="button" className="fx-chip fx-xp-place" onClick={() => onOpen(prov ? { province: prov } : { noPlace: "1" })}>
            {prov || "Chưa rõ tỉnh"} <span className="fx-lbl-n">{fmtNum(v.n)}</span>
          </button>
          {v.wards.length > 0 && (
            <ul className="fx-xp-wards">
              {v.wards
                .filter((w) => w.ward)
                .sort((a, b) => b.n - a.n)
                .slice(0, 8)
                .map((w) => (
                  <li key={w.ward}>
                    <button type="button" className="fx-link fx-xp-ward" onClick={() => onOpen({ province: w.province || null, ward: w.ward })}>
                      {w.ward} <span className="fx-lbl-n">{fmtNum(w.n)}</span>
                    </button>
                  </li>
                ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * Hàng Trùng lặp / tương tự: số nhóm + "bớt N ảnh phải xem"; bấm → lưới các ảnh cùng nhóm (lưới có thể chọn để so sánh).
 * Chưa có nhóm → trạng thái trống rõ ràng.
 */
function DupRows({ dup, similar, onOpen }: { dup: PhotoOverview["dup"]; similar: PhotoOverview["similar"]; onOpen: (t: ExploreTarget) => void }) {
  if (!dup.groups && !similar.groups) return <None>Chưa có nhóm trùng hay tương tự trong các nguồn anh/chị được xem.</None>;
  return (
    <div className="fx-xp-dups">
      {dup.groups > 0 && (
        <p className="fx-xp-text">
          <button type="button" className="fx-link" onClick={() => onOpen({ group: "dup" })}>
            {fmtNum(dup.groups)} nhóm trùng
          </button>{" "}
          · <span className="fx-xp-save">bớt {fmtNum(dup.saved)} ảnh phải xem</span>
        </p>
      )}
      {similar.groups > 0 && (
        <p className="fx-xp-text">
          <button type="button" className="fx-link" onClick={() => onOpen({ group: "similar" })}>
            {fmtNum(similar.groups)} nhóm tương tự
          </button>
        </p>
      )}
    </div>
  );
}

const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Biểu đồ cột theo tháng (nhiều hơn 36 tháng → theo năm); bấm cột = lọc khoảng thời gian chụp. */
function TimeHist({ time, noTime, onOpen }: { time: PhotoOverview["time"]; noTime: number; onOpen: (t: ExploreTarget) => void }) {
  const byYear = time.length > 36;
  const bars = byYear
    ? [...time.reduce((m, t) => m.set(t.month.slice(0, 4), (m.get(t.month.slice(0, 4)) ?? 0) + t.n), new Map<string, number>())].map(([y, n]) => ({
        key: y,
        label: `Năm ${y}`,
        n,
        from: `${y}-01-01`,
        to: `${y}-12-31`,
      }))
    : time.map((t) => {
        const [y, m] = t.month.split("-").map(Number);
        return { key: t.month, label: `Tháng ${String(m).padStart(2, "0")}/${y}`, n: t.n, from: `${t.month}-01`, to: `${t.month}-${lastDay(y, m)}` };
      });
  const max = Math.max(1, ...bars.map((b) => b.n));
  if (!bars.length && !noTime) return <None />;
  return (
    <div className="fx-xp-time">
      {bars.length > 0 && (
        <>
          <div className="fx-xp-hist" role="group" aria-label="Số ảnh theo thời gian chụp — bấm cột để lọc">
            {bars.map((b) => (
              <button
                key={b.key}
                type="button"
                className="fx-xp-bar"
                aria-label={`${b.label}: ${fmtNum(b.n)} ảnh`}
                title={`${b.label}: ${fmtNum(b.n)} ảnh`}
                onClick={() => onOpen({ from: b.from, to: b.to })}
              >
                <span style={{ height: `${Math.max(6, (b.n / max) * 100)}%` }} />
              </button>
            ))}
          </div>
          <div className="fx-xp-axis">
            <span>{bars[0].label}</span>
            {bars.length > 1 && <span>{bars[bars.length - 1].label}</span>}
          </div>
        </>
      )}
      {noTime > 0 && (
        <button type="button" className="fx-chip fx-xp-notime" onClick={() => onOpen({ noTime: "1" })}>
          Không rõ thời gian chụp <span className="fx-lbl-n">{fmtNum(noTime)}</span>
        </button>
      )}
    </div>
  );
}

function NewCollection({ onCreate }: { onCreate: (name: string) => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!open)
    return (
      <button type="button" className="setting-btn fx-btn-sm fx-xp-newcol" onClick={() => setOpen(true)}>
        <FolderPlus size={13} aria-hidden /> Bộ sưu tập mới
      </button>
    );
  return (
    <form
      className="fx-xp-newform"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim()) return;
        setBusy(true);
        setErr(null);
        try {
          await onCreate(name.trim());
          setName("");
          setOpen(false);
        } catch (x) {
          setErr((x as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <input className="setting-input" aria-label="Tên bộ sưu tập mới" placeholder="Tên bộ sưu tập" maxLength={120} value={name} autoFocus onChange={(e) => setName(e.target.value)} />
      <button type="submit" className="setting-btn setting-btn--primary fx-btn-sm" disabled={busy || !name.trim()}>
        Tạo
      </button>
      <button type="button" className="setting-btn fx-btn-sm" onClick={() => (setOpen(false), setErr(null))}>
        Huỷ
      </button>
      {err && (
        <span className="fx-text-yellow fx-xp-err" role="alert">
          {err}
        </span>
      )}
    </form>
  );
}

/**
 * Trang Khám phá (spec §6.8): 12 hàng theo 12 nhóm. Thẻ = ảnh bìa + tên + số ảnh (+ dấu AI tím nếu có ảnh mang nhãn do AI gán).
 * Bấm thẻ → `onOpen(tham số URL)` mở lưới đã lọc.
 */
export function PhotoExplore({
  ov,
  canWrite,
  onOpen,
  onCreateCollection,
  onPersons,
}: {
  ov: PhotoOverview | null;
  canWrite: boolean;
  onOpen: (t: ExploreTarget) => void;
  onCreateCollection: (name: string) => Promise<unknown>;
  onPersons: () => void;
}) {
  const g = (id: number) => ov?.groups.find((x) => x.id === id)?.items ?? [];
  const has = (id: number) => g(id).some((it) => it.count > 0);

  const body = (id: number): ReactNode => {
    if (!ov)
      return (
        <div className="fx-xp-cards fx-xp-skel" aria-hidden>
          <span />
          <span />
          <span />
          <span />
        </div>
      );
    switch (id) {
      case 1:
        return (
          <>
            {ov.collections.length ? (
              <ul className="fx-xp-cards">
                {ov.collections.map((c) => (
                  <Card key={c.id} data={`collection:${c.id}`} cover={c.cover} title={c.name} n={c.n} onClick={() => onOpen({ collection: c.id })} />
                ))}
              </ul>
            ) : (
              <None>Chưa có bộ sưu tập — chọn ảnh trong lưới rồi “Thêm vào bộ sưu tập”.</None>
            )}
            {canWrite && <NewCollection onCreate={onCreateCollection} />}
          </>
        );
      case 6:
        return (
          <>
            {ov.persons.length > 0 && (
              <ul className="fx-xp-persons" aria-label="Nhân vật">
                {ov.persons.map((p) => {
                  const name = p.label || `Nhân vật #${p.seq}`;
                  return (
                    <li key={p.id}>
                      <button type="button" className="fx-xp-person" title={`${name} · ${fmtNum(p.n)} ảnh`} onClick={() => onOpen({ person: p.id })}>
                        {/* eslint-disable-next-line @next/next/no-img-element -- ảnh cắt khuôn mặt dẫn xuất */}
                        <img src={`/api/cds/forensic/faces/${p.cover_face}?img=1`} alt="" loading="lazy" />
                        <span className="fx-xp-pname">{name}</span>
                        <span className="fx-xp-n">{fmtNum(p.n)}</span>
                      </button>
                    </li>
                  );
                })}
                <li>
                  <button type="button" className="fx-link fx-xp-plink" onClick={onPersons}>
                    <Users size={13} aria-hidden /> Nhân vật
                  </button>
                </li>
              </ul>
            )}
            <LabelCards items={g(6)} onOpen={onOpen} />
            {!ov.persons.length && !has(6) && <None />}
          </>
        );
      case 7:
        return (
          <>
            {ov.places.length > 0 && <PlaceTree places={ov.places} onOpen={onOpen} />}
            <LabelCards items={g(7)} onOpen={onOpen} />
            {!ov.places.length && !has(7) && <None />}
          </>
        );
      case 8:
        return <TimeHist time={ov.time} noTime={ov.noTime} onOpen={onOpen} />;
      case 10:
        return <DupRows dup={ov.dup} similar={ov.similar} onOpen={onOpen} />;
      case 12:
        return ov.bookmarked ? (
          <ul className="fx-xp-cards">
            <Card data="bookmarked" cover={null} icon={<Star size={18} aria-hidden />} title="Đã đánh dấu" n={ov.bookmarked} onClick={() => onOpen({ bookmarked: "1" })} />
          </ul>
        ) : (
          <None />
        );
      default:
        return has(id) ? <LabelCards items={g(id)} onOpen={onOpen} /> : <None />;
    }
  };

  return (
    <div className="fx-xp" aria-busy={!ov}>
      <h3 className="fx-xp-kicker">Khám phá</h3>
      {GROUPS.map((gr) => (
        <section key={gr.id} className="fx-xp-row" data-group={gr.id} aria-label={gr.vi}>
          <h4 className="fx-xp-name">{gr.vi}</h4>
          <div className="fx-xp-body">{body(gr.id)}</div>
        </section>
      ))}
    </div>
  );
}
