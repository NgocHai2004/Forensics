// Thống kê toàn hệ thống (/overview), cùng bộ khung với trang Hồ sơ vụ án và Tổng quan hồ sơ (chuan.tsx).
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type Case, type Device, type Subject, type SyncState } from '../api'
import { api as cdsApi, type CaseRow } from '../features/forensic/api'
import {
  BangMay, BangPhien, ChuGiai, Dai, DsViec, KhungThang, Khung, NhanThu, NhatKy, ROLE_META, SoSanh,
  congMay, cung, ngay, nhom, nhomKieu, useL, useNhatKy, useStats, useViec,
} from './chuan'
import { ForensicLoader } from './ForensicLoader'

type May = Device & { case_name?: string }
type Cds = { finished: number; files: number; faces: number }

export function LocalOverview() {
  const navigate = useNavigate()
  const { vi, L, so, gb } = useL()
  const [cases, setCases] = useState<Case[]>(() => api.peekCases() ?? [])
  const [may, setMay] = useState<May[]>([])
  const [dt, setDt] = useState<Subject[]>([])
  const [syncSt, setSyncSt] = useState<SyncState[]>([])
  const [cds, setCds] = useState<{ cases: CaseRow[]; so: Record<string, Cds> }>({ cases: [], so: {} })
  const [loading, setLoading] = useState(true)
  const stats = useStats()
  const { phien, nk } = useNhatKy()

  useEffect(() => {
    let alive = true
    ;(async () => {
      const [list, sync, cdsRes, sub, dev] = await Promise.all([
        api.cases().catch(() => [] as Case[]),
        api.syncState().catch(() => ({ items: [] as SyncState[] })),
        cdsApi<{ cases: CaseRow[] }>('/cases').catch(() => ({ cases: [] as CaseRow[] })),
        api.subjects('__all__').catch(() => null),
        api.devices('__all__').catch(() => null),
      ])
      if (!alive) return
      setCases(list)
      setSyncSt(sync.items)
      setDt(sub?.subjects ?? [])
      setMay(dev?.items ?? [])
      setLoading(false)
      const cdsList = cdsRes.cases ?? []
      const soLieu = await Promise.all(cdsList.map(async cc => {
        const [st, inv] = await Promise.all([
          cdsApi<any>(`/cases/${cc.id}/stats`).catch(() => null),
          cdsApi<any>(`/cases/${cc.id}/inventory`).catch(() => null),
        ])
        const finished = (st?.byStatus ?? [])
          .filter((b: any) => !['queued', 'processing', 'pending'].includes(b.status))
          .reduce((a: number, b: any) => a + Number(b.n || 0), 0)
        return [cc.id, { files: Number(st?.totals?.files ?? 0), finished, faces: Number(inv?.faces ?? 0) }] as const
      }))
      if (alive) setCds({ cases: cdsList, so: Object.fromEntries(soLieu) })
    })()
    return () => { alive = false }
  }, [])

  // hồ sơ trên máy này khớp hồ sơ CDS theo tên, không có thì theo mã
  const cdsCua = (c: Case) => {
    const thap = (s?: string | null) => (s ?? '').trim().toLowerCase()
    const cc = cds.cases.find(x => thap(x.name) === thap(c.name)) ?? (c.code ? cds.cases.find(x => thap(x.code) === thap(c.code)) : undefined)
    return cc ? cds.so[cc.id] : undefined
  }
  const hang = cases.map(c => {
    const s = cdsCua(c), tep = Math.max(c.count ?? 0, s?.files ?? 0), xong = s?.finished ?? 0
    return { c, s, tep, xong, chua: Math.max(0, tep - xong) }
  })
  const cong = (f: (h: (typeof hang)[number]) => number) => hang.reduce((a, h) => a + f(h), 0)
  const tep = cong(h => h.tep), daPt = cong(h => h.xong), daThu = may.filter(d => d.stage === 'done').length
  const nhieuMuc = useMemo(() => congMay(may), [may])
  const tongMuc = Object.values(nhieuMuc).reduce((a, b) => a + b, 0)
  // ponytail: BangMay tra trạng thái theo tên máy; hai hồ sơ trùng tên máy sẽ lấy chung một nhãn
  const syncs = useMemo(() => Object.fromEntries(syncSt.filter(s => may.some(d => d.name === s.device && d.case_name === s.case_name)).map(s => [s.device, s])), [syncSt, may])
  const viec = useViec(dt, may, syncs, stats?.errors ?? 0)
  const mo = (ten: string) => navigate(`/cases/${encodeURIComponent(ten)}/overview`)
  const trong = (chu: string) => <div className="trong"><p>{chu}</p></div>

  const o: [string, string, string][] = [
    [L('Hồ sơ trên máy này', 'Cases on this server'), so(cases.length), L(`${so(cds.cases.length)} hồ sơ trên CDS`, `${so(cds.cases.length)} cases on CDS`)],
    [L('Đối tượng', 'Subjects'), so(dt.length), L('trong mọi hồ sơ', 'across all cases')],
    [L('Thiết bị', 'Devices'), so(may.length), L(`${so(daThu)} máy đã thu xong`, `${so(daThu)} fully acquired`)],
    [L('Tệp đã thu', 'Acquired files'), so(tep), gb(cases.reduce((a, c) => a + (c.total_bytes ?? 0), 0))],
    [L('CDS đã phân tích', 'Analyzed by CDS'), so(daPt), L(`còn ${so(Math.max(0, tep - daPt))} tệp chưa`, `${so(Math.max(0, tep - daPt))} files left`)],
    [L('Khuôn mặt', 'Faces'), so(cong(h => h.s?.faces ?? 0)), L('CDS tìm được', 'found by CDS')],
    [L('Tệp có tọa độ', 'Files with location'), stats ? so(stats.with_gps) : '', L('trong dữ liệu đã thu', 'in acquired data')],
    [L('Tệp có mô tả AI', 'AI-captioned files'), stats ? so(stats.captioned) : '', L('tìm được theo nội dung', 'searchable by content')],
  ]

  return (
    <>
      <div className="thanh">
        <h1>{L('Thống kê hệ thống', 'System overview')}</h1>
        <span className="mo">{L('Dữ liệu đã thu và kết quả phân tích trên CDS', 'Acquired data and CDS analysis results')}</span>
        <span className="day" />
        <button type="button" className="nut" onClick={() => navigate('/cases')}>{L('Quản lý hồ sơ', 'Manage cases')}</button>
      </div>
      {loading ? <div className="flex-1 grid place-items-center"><ForensicLoader label={L('Đang tải số liệu…', 'Loading figures…')} /></div> : (
        <div className="trang">
          <div className="cot" style={{ overflowY: 'auto' }}>
            <section className="khung" aria-label={L('Số liệu chính', 'Key figures')} style={{ flex: 'none', flexDirection: 'row', flexWrap: 'wrap' }}>
              {o.map(([ten, gia, phu]) => (
                <div key={ten} style={{ flexGrow: 1, flexBasis: 'calc((1080px - 100%) * 999)', minWidth: '12.5%', maxWidth: '25%', padding: '9px var(--dem)', boxShadow: '-1px -1px 0 var(--vien-2)' }}>
                  <div className="mo" style={{ fontSize: 12.5 }}>{ten}</div>
                  <div className="so" style={{ fontSize: 20, fontWeight: 600, lineHeight: 1.45 }}>{gia || '–'}</div>
                  <div className="mo" style={{ fontSize: 12 }}>{phu}</div>
                </div>
              ))}
            </section>
            <Khung ten={L('Hồ sơ vụ án', 'Case files')} dem={cases.length} cao={312}>
              {!hang.length ? trong(L('Chưa có hồ sơ nào.', 'No cases yet.')) : <div className="than"><table style={{ minWidth: 1040 }}>
                <colgroup><col style={{ width: 70 }} /><col /><col style={{ width: 150 }} /><col style={{ width: 150 }} /><col style={{ width: 112 }} /><col className="an-hep" style={{ width: 116 }} /><col className="an-hep" style={{ width: 170 }} /><col style={{ width: 92 }} /><col style={{ width: 124 }} /><col style={{ width: 84 }} /><col style={{ width: 96 }} /></colgroup>
                <thead><tr><th>{L('Mã', 'Code')}</th><th>{L('Hồ sơ vụ án', 'Case')}</th><th>{L('Cán bộ, ngày thu giữ', 'Officer, seized on')}</th><th>{L('Đối tượng', 'Subjects')}</th><th className="p">{L('Thiết bị', 'Devices')}</th><th className="an-hep">{L('Thu gần nhất', 'Last acquisition')}</th><th className="an-hep">{L('Thành phần dữ liệu', 'Data mix')}</th><th className="p">{L('Tệp đã thu', 'Files')}</th><th className="p">{L('CDS đã xử lý', 'CDS done')}</th><th className="p">{L('Khuôn mặt', 'Faces')}</th><th>{L('Đồng bộ', 'Synced')}</th></tr></thead>
                <tbody>{hang.map(({ c, s, tep, xong, chua }) => {
                  const ph = phien.filter(p => p.case_name.toLowerCase() === c.name.toLowerCase())
                  const nguoi = dt.filter(x => x.case_name === c.name)
                  const vai = (x: Subject) => ROLE_META[x.role]?.[vi ? 'vi' : 'en'] ?? x.role
                  const gui = syncSt.filter(x => x.case_name === c.name && x.state === 'done').length
                  const chuaCo = <span className="mo" style={{ fontFamily: 'var(--font-sans)' }}>{L('Chưa có', 'None')}</span>
                  return (
                    <tr key={c.name} data-chon="" tabIndex={0} onClick={() => mo(c.name)} onKeyDown={e => { if (e.key === 'Enter') mo(c.name) }}>
                      <td className="so">{c.code}</td>
                      <td style={{ whiteSpace: 'normal' }}><b>{c.name}</b><small>{c.place}</small></td>
                      <td>{c.officer || chuaCo}<small>{ngay(c.seized_on)}</small></td>
                      <td title={nguoi.map(x => `${x.name} (${vai(x)})`).join('\n')}>{nguoi[0]?.name ?? chuaCo}<small>{nguoi.length > 1 ? L(`và ${nguoi.length - 1} người khác`, `+${nguoi.length - 1} more`) : nguoi[0] && vai(nguoi[0])}</small></td>
                      <td className="p so">{so(c.device_count)}<small style={{ whiteSpace: 'nowrap' }}>{L(`${so(ph.length)} phiên thu`, `${so(ph.length)} sessions`)}</small></td>
                      <td className="an-hep so">{ph[0] ? ngay(ph[0].started_at) : chuaCo}<small>{ph[0]?.started_at.slice(11, 16)}</small></td>
                      <td className="an-hep"><Dai o={nhomKieu(c)} /></td>
                      <td className="p so">{so(tep)}<small>{gb(c.total_bytes ?? 0)}</small></td>
                      <td className="p so">{so(xong)}{tep ? ` (${Math.floor((100 * xong) / tep)}%)` : ''}<small>{L(`còn ${so(chua)}`, `${so(chua)} left`)}</small></td>
                      <td className="p so">{s ? so(s.faces) : chuaCo}</td>
                      <td>{c.device_count > 0 ? <span className={`nhan ${gui >= c.device_count ? 'tot' : 'cho'}`}>{gui}/{c.device_count} {L('máy', 'dev.')}</span> : chuaCo}</td>
                    </tr>
                  )
                })}</tbody>
              </table></div>}
            </Khung>
            <div className="hang cung gian" style={{ gridTemplateColumns: 'minmax(0, 1fr)', minHeight: 204, ...cung(230, 1) }}>
            <Khung ten={L('Thiết bị', 'Devices')} dem={may.length} c="gian">
              {!may.length ? trong(L('Chưa có thiết bị nào.', 'No devices yet.')) : <BangMay ds={may} syncs={syncs} trangThai={d => <NhanThu d={d} />}
                chu={d => dt.find(s => s.id === d.subject_id)?.name ?? <span className="mo">{L('Chưa gán', 'Unassigned')}</span>}
                onXem={(d: May) => d.case_name && navigate(`/cases/${encodeURIComponent(d.case_name)}?device=${encodeURIComponent(d.id ?? d.name)}`, { state: { fromDevices: true } })} />}
            </Khung>
            </div>
            <div className="hang cung gian" style={{ gridTemplateColumns: '1.4fr 1fr', minHeight: 210, ...cung(240, 1) }}>
              <Khung ten={L('So sánh dữ liệu giữa các máy', 'Compare devices')} dem={L('thanh màu là tỷ lệ trong từng máy', 'bars are shares within each device')}><SoSanh ds={may} /></Khung>
              <KhungThang by={stats?.by_month} k={12} dem={L('toàn hệ thống', 'system-wide')} trong={trong(L('Đang tải…', 'Loading…'))} />
            </div>
          </div>
          <aside className="cot phai">
            <Khung ten={L('Dữ liệu theo loại', 'Data by type')} dem={tongMuc ? L(`${so(tongMuc)} mục`, `${so(tongMuc)} items`) : ''} cao={206}>
              <div className="than dem"><Dai o={nhom(nhieuMuc)} ct={nhieuMuc} lon /><ChuGiai o={nhom(nhieuMuc)} /></div>
            </Khung>
            <Khung ten={L('Cần xử lý', 'Needs attention')} dem={viec.length} cao={210}><DsViec ds={viec} /></Khung>
            <Khung ten={L('Phiên thu gần đây', 'Recent acquisitions')} dem={phien.length} c="gian" cao={240}><BangPhien gon ds={phien} /></Khung>
            <Khung ten={L('Nhật ký', 'Activity log')} c="gian" cao={240}><NhatKy ds={nk} /></Khung>
          </aside>
        </div>
      )}
    </>
  )
}
