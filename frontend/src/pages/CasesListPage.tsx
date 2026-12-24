import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { FolderOpen, FolderPlus, MapPin, Network, Pencil, Search, SearchX, Sparkles, Trash2 } from 'lucide-react'
import { api, ApiError, isAbortError } from '../api'
import type { Case, Device, Subject, SyncState } from '../api'
import { CaseForm } from '../components/CaseForm'
import { CaseShell } from '../components/CaseRail'
import {
  BangMay, BangPhien, ROLE_META, useAnh, KhungThang, ChonMuc, ChuGiai, Dai, DsViec, Hoi, Khung, NhatKy, NhanThu, cung, ngay, nhomKieu, useL, useNhatKy, useStats, useViec,
} from '../components/chuan'
import { ForensicLoader } from '../components/ForensicLoader'
import { hint } from '../components/hint'

type Loc = 'all' | 'done' | 'pending'
type Xep = 'new' | 'name' | 'size'

export default function CasesListPage() {
  const navigate = useNavigate()
  const { vi, L, so, gb } = useL()
  const cached = api.peekCases()
  const [cases, setCases] = useState<Case[]>(() => cached ?? [])
  const [loading, setLoading] = useState(() => !cached)
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<Xep>('new')
  const [syncFilter, setSyncFilter] = useState<Loc>('all')
  const [chon, setChon] = useState('')
  const [form, setForm] = useState<{ hoSo?: Case } | null>(null)
  const [hoi, setHoi] = useState<{ xoa: Case } | { rac: true } | null>(null)
  const [ban, setBan] = useState(false)
  const [trash, setTrash] = useState(0)
  const stats = useStats()
  const { phien, nk } = useNhatKy()

  const load = async () => {
    try {
      api.trash().then(r => setTrash(r.size)).catch(() => {})
      setCases(await api.cases())
      setErr('')
    } catch (e) {
      if (isAbortError(e)) return
      setErr(e instanceof ApiError ? e.message : L('Không tải được danh sách vụ án', 'Failed to load cases'))
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => { load() }, [])

  // trạng thái đồng bộ CDS của mọi thiết bị, 3s/lần
  const [syncSt, setSyncSt] = useState<SyncState[]>([])
  useEffect(() => {
    let alive = true
    const tick = () => api.syncState().then(r => { if (alive) setSyncSt(r.items) }).catch(() => {})
    tick()
    const id = setInterval(tick, 3000)
    return () => { alive = false; clearInterval(id) }
  }, [])
  const xong = (c: Case) => syncSt.filter(s => s.case_name === c.name && s.state === 'done').length

  const ds = useMemo(() => {
    const s = q.trim().toLowerCase()
    return cases
      .filter(c => syncFilter === 'all' || (c.device_count > 0 && xong(c) >= c.device_count) === (syncFilter === 'done'))
      .filter(c => [c.name, c.code, c.note, c.officer, c.place].some(x => (x || '').toLowerCase().includes(s)))
      .sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name, 'vi') : sort === 'size' ? (b.total_bytes ?? 0) - (a.total_bytes ?? 0) : b.created_at.localeCompare(a.created_at))
  }, [cases, q, sort, syncFilter, syncSt])
  const h = ds.find(c => c.name === chon) ?? ds[0]

  // thiết bị, đối tượng của hồ sơ đang chọn
  const [ct, setCt] = useState<{ ten: string; may: Device[]; dt: Subject[] } | null>(null)
  useEffect(() => {
    if (!h) return
    let alive = true
    Promise.all([api.devices(h.name), api.subjects(h.name)]).then(([d, s]) => alive && setCt({ ten: h.name, may: d.items, dt: s.subjects })).catch(() => {})
    return () => { alive = false }
  }, [h?.name])
  const may = ct && ct.ten === h?.name ? ct.may : [], dt = ct && ct.ten === h?.name ? ct.dt : []
  const syncs = useMemo(() => Object.fromEntries(syncSt.filter(s => s.case_name === h?.name).map(s => [s.device, s])), [syncSt, h?.name])
  const mot = cases.length === 1 ? stats : null
  const [anh, boAnh] = useAnh(h?.name ?? '', !!h)
  const viec = useViec(dt, may, syncs, mot?.errors ?? 0)
  const thuCuoi = phien.find(p => p.case_name.toLowerCase() === h?.name.toLowerCase())

  const mo = (c: Case, trang = 'overview') => navigate(`/cases/${encodeURIComponent(c.name)}/${trang}`)
  const lam = async () => {
    if (!hoi) return
    setBan(true)
    try {
      if ('xoa' in hoi) { await api.deleteCase(hoi.xoa.name); await load() }
      else { await api.purgeTrash(); setTrash(0) }
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'xoa' in hoi ? L('Xóa thất bại', 'Delete failed') : L('Dọn thùng rác thất bại', 'Empty trash failed'))
    } finally {
      setBan(false)
      setHoi(null)
    }
  }
  const cong = (f: (c: Case) => number | undefined) => cases.reduce((a, c) => a + (f(c) ?? 0), 0)
  const kv: [string, string | number | null | undefined][] = h ? [
    [L('Cán bộ phụ trách', 'Officer in charge'), h.officer],
    [L('Đối tượng', 'Subjects'), ct?.ten !== h.name ? L('Đang tải', 'Loading') : dt.map(x => `${x.name} (${ROLE_META[x.role]?.[vi ? 'vi' : 'en'] ?? x.role}, ${may.filter(d => d.subject_id === x.id).length} ${L('máy', 'dev.')})`).join('; ')], [L('Địa điểm thu giữ', 'Place of seizure'), h.place], [L('Ngày thu giữ', 'Seized on'), ngay(h.seized_on)],
    [L('Ngày tạo hồ sơ', 'Created'), ngay(h.created_at)], [L('Lần thu gần nhất', 'Last acquisition'), thuCuoi && `${ngay(thuCuoi.started_at)} ${thuCuoi.started_at.slice(11, 16)}`],
    ...(mot ? [[L('Tệp có tọa độ', 'Files with location'), so(mot.with_gps)], [L('Tệp có mô tả AI', 'AI-captioned files'), so(mot.captioned)]] as [string, string][] : []),
    [L('Ghi chú', 'Note'), h.note],
  ] : []

  const trong = (chu: string) => <div className="trong"><p>{chu}</p></div>
  const chuaChon = trong(L('Chọn một hồ sơ để xem.', 'Select a case to view.'))
  const khungPhien = <Khung ten={L('Phiên thu gần đây', 'Recent acquisitions')} dem={phien.length}><BangPhien gon ds={phien} /></Khung>
  const khungNk = <Khung ten={L('Nhật ký', 'Activity log')}><NhatKy ds={nk} /></Khung>

  return (
    <CaseShell moi caseName="" active="cases" status={<>
      <span><b>{so(cases.length)}</b> {L('vụ án', cases.length === 1 ? 'case' : 'cases')}</span>
      <span><b>{so(cong(c => c.device_count))}</b> {L('thiết bị', 'devices')}</span>
      <span><b>{so(cong(c => c.count))}</b> {L('tệp', 'files')}</span>
      <span><b>{gb(cong(c => c.total_bytes))}</b></span>
    </>}>
      <div className="thanh">
        <h1>{L('Hồ sơ vụ án', 'Case files')}</h1><span className="nhan so">{cases.length}</span>
        <label className="o" style={{ width: 340, marginLeft: 8 }}><Search size={16} /><input value={q} onChange={e => setQ(e.target.value)} placeholder={L('Tìm theo tên, mã, cán bộ, địa điểm', 'Search name, code, officer, place')} aria-label={L('Tìm hồ sơ', 'Search cases')} /></label>
        <ChonMuc<Loc> nhan={L('Trạng thái đồng bộ', 'Sync status')} val={syncFilter} onChon={setSyncFilter} ds={[['all', L('Mọi trạng thái đồng bộ', 'Any sync status')], ['done', L('Đã đồng bộ', 'Synced')], ['pending', L('Chưa đồng bộ xong', 'Not fully synced')]]} />
        <ChonMuc<Xep> nhan={L('Sắp xếp', 'Sort')} val={sort} onChon={setSort} ds={[['new', L('Mới nhất', 'Newest')], ['name', L('Tên vụ án', 'Case name')], ['size', L('Dung lượng lớn nhất', 'Largest')]]} />
        <span className="day" />
        {trash > 0 && <button type="button" className="nut xoa" onClick={() => setHoi({ rac: true })} {...hint(L('Dọn thùng rác', 'Empty trash'))}><Trash2 size={16} />{gb(trash)}</button>}
        {([['/search', Search, L('Tìm mọi hồ sơ', 'Search all')], ['/devices?open=map', MapPin, L('Bản đồ', 'Map')], ['/devices?open=graph', Network, L('Quan hệ', 'Relations')], ['/assistant', Sparkles, L('Trợ lý AI', 'AI assistant')]] as const)
          .map(([url, Ic, ten]) => <button key={url} type="button" className="nut" onClick={() => navigate(url)} {...hint(ten)}><Ic size={16} /><span className="an-hep">{ten}</span></button>)}
        <button type="button" className="nut chinh" onClick={() => setForm({})}><FolderPlus size={16} />{L('Thêm hồ sơ', 'New case')}</button>
      </div>
      {err && <p role="alert" className="bl">{err}</p>}
      {loading ? <div className="flex-1 grid place-items-center"><ForensicLoader label={L('Đang tải hồ sơ…', 'Loading cases…')} /></div> : (
        <div className="trang">
          <div className="cot">
            <section className="khung cung" style={cung(255)} aria-label={L('Danh sách hồ sơ', 'Case list')}><div className="than"><table>
              <colgroup><col style={{ width: 72 }} /><col /><col className="an-hep" style={{ width: 138 }} /><col className="an-nho" style={{ width: 82 }} /><col style={{ width: 72 }} /><col className="an-hep" style={{ width: 170 }} /><col style={{ width: 80 }} /><col style={{ width: 92 }} /><col style={{ width: 96 }} /><col className="an-nho" style={{ width: 104 }} /><col style={{ width: 88 }} /></colgroup>
              <thead><tr><th>{L('Mã', 'Code')}</th><th>{L('Hồ sơ vụ án', 'Case')}</th><th className="an-hep">{L('Cán bộ', 'Officer')}</th><th className="p an-nho">{L('Đối tượng', 'Subjects')}</th><th className="p">{L('Thiết bị', 'Devices')}</th><th className="an-hep">{L('Thành phần dữ liệu', 'Data mix')}</th><th className="p">{L('Tệp', 'Files')}</th><th className="p">{L('Dung lượng', 'Size')}</th><th>{L('Đồng bộ', 'Synced')}</th><th className="an-nho">{L('Ngày tạo', 'Created')}</th><th className="p">{L('Thao tác', 'Actions')}</th></tr></thead>
              <tbody>{ds.map(c => (
                <tr key={c.name} data-chon="" tabIndex={0} aria-selected={c === h} onClick={() => setChon(c.name)} onDoubleClick={() => mo(c)} onKeyDown={e => { if (e.key === 'Enter' && e.target === e.currentTarget) mo(c) }}>
                  <td className="so">{c.code}</td>
                  <td><button type="button" className="ten-mo cat" title={c.name} onClick={e => { e.stopPropagation(); mo(c) }}>{c.name}</button><small>{c.place}</small></td>
                  <td className="an-hep">{c.officer}</td><td className="p so an-nho">{c.subject_count ?? 0}</td><td className="p so">{c.device_count}</td>
                  <td className="an-hep"><Dai o={nhomKieu(c)} /></td><td className="p so">{so(c.count)}</td><td className="p so">{gb(c.total_bytes ?? 0)}</td>
                  <td>{c.device_count > 0 ? <span className={`nhan ${xong(c) >= c.device_count ? 'tot' : 'cho'}`}>{xong(c)}/{c.device_count} {L('máy', 'dev.')}</span> : <span className="mo">{L('Chưa có máy', 'No device')}</span>}</td>
                  <td className="so an-nho">{ngay(c.created_at)}</td>
                  <td><div className="hd" onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}><button type="button" onClick={() => setForm({ hoSo: c })} {...hint(L('Sửa hồ sơ', 'Edit case'))}><Pencil size={16} /></button><button type="button" className="xoa" onClick={() => setHoi({ xoa: c })} {...hint(L('Xóa hồ sơ', 'Delete case'))}><Trash2 size={16} /></button></div></td>
                </tr>
              ))}{!cases.length ? <tr><td colSpan={11}><div className="trong" style={{ padding: '4px 0' }}><FolderPlus size={20} /><p>{L('Chưa có hồ sơ nào. Tạo hồ sơ để bắt đầu thu dữ liệu.', 'No cases yet. Create one to start acquiring data.')}</p><button type="button" className="nut" onClick={() => setForm({})}>{L('Thêm hồ sơ', 'New case')}</button></div></td></tr> : !ds.length && <tr><td colSpan={11}><div className="trong" style={{ padding: '4px 0' }}><SearchX size={20} /><p>{L('Không có hồ sơ nào khớp.', 'No matching cases.')}</p><button type="button" className="nut" onClick={() => { setQ(''); setSyncFilter('all') }}>{L('Bỏ lọc', 'Clear filters')}</button></div></td></tr>}</tbody>
            </table></div></section>
            <Khung ten={L('Thiết bị', 'Devices')} dem={h?.name} cao={295}>{!h ? chuaChon : ct?.ten !== h.name ? trong(L('Đang tải…', 'Loading…')) : !may.length ? trong(L('Hồ sơ này chưa có thiết bị.', 'No devices in this case yet.')) : <BangMay ds={may} syncs={syncs} trangThai={d => <NhanThu d={d} />}
              chu={d => dt.find(x => x.id === d.subject_id)?.name ?? <span className="mo">{L('Chưa gán', 'Unassigned')}</span>}
              onXem={d => navigate(`/cases/${encodeURIComponent(h.name)}?device=${encodeURIComponent(d.id ?? d.name)}`, { state: { fromDevices: true } })} />}</Khung>
            <div className="hang cung gian" style={{ gridTemplateColumns: '1.25fr 1.15fr 1fr', ...cung(272, 1.15) }}>
              <KhungThang by={stats?.by_month} k={6} dem={L('toàn hệ thống', 'system-wide')} trong={trong(L('Đang tải…', 'Loading…'))} />{khungPhien}{khungNk}
            </div>
          </div>
          <aside className="cot phai theo">{!h ? <Khung ten={L('Chi tiết hồ sơ', 'Case details')} c="gian">{chuaChon}</Khung> : <section className="khung gian" aria-label={h.name}>
            <div className="than ct">
              <div className="phan">
                {h.code && <span className="nhan so" style={{ marginBottom: 6 }}>{h.code}</span>}
                <h2 style={{ fontSize: 17, lineHeight: 1.3, marginBottom: 12, overflowWrap: 'anywhere' }}>{h.name}</h2>
                <dl className="kv">{kv.map(([a, b]) => <div key={a} style={{ display: 'contents' }}><dt>{a}</dt><dd className={b ? '' : 'mo'} style={b ? undefined : { fontWeight: 400 }}>{b || L('Chưa có', 'None')}</dd></div>)}</dl>
              </div>
              <div className="phan"><h3>{L('Thành phần dữ liệu', 'Data mix')}<span className="so" style={{ fontWeight: 400 }}>{so(h.count)} {L('tệp', 'files')}, {gb(h.total_bytes ?? 0)}</span></h3><Dai o={nhomKieu(h)} lon /><ChuGiai o={nhomKieu(h)} /></div>
              {ct?.ten === h.name && <div className="phan" style={{ padding: '12px 0 0' }}><h3 style={{ padding: '0 14px', marginBottom: 2 }}>{L('Cần xử lý', 'Needs attention')}<span className="so" style={{ fontWeight: 400 }}>{viec.length}</span></h3><DsViec ds={viec} /></div>}
              <div className="phan hs-anh"><h3>{L('Ảnh trong hồ sơ', 'Case photos')}{anh.length > 0 && <button type="button" className="lk" onClick={() => mo(h, 'search?kind=image')}>{L('Xem tất cả', 'View all')}</button>}</h3>
                {anh.length > 0
                  ? <div className="hs-cho"><button type="button" className="hs-luoi sensitive" aria-label={L('Mở ảnh của hồ sơ', 'Open case photos')} onClick={() => mo(h, 'search?kind=image')}>{anh.slice(0, 45).map(u => <img key={u} src={u} alt="" loading="lazy" onError={() => boAnh(u)} />)}</button></div>
                  : <p className="mo">{L('Hồ sơ chưa có ảnh.', 'No photos in this case yet.')}</p>}
              </div>
            </div>
            <footer className="chan"><button type="button" className="nut chinh" onClick={() => mo(h)}><FolderOpen size={16} />{L('Mở hồ sơ', 'Open case')}</button><button type="button" className="nut" onClick={() => mo(h, 'search')}><Search size={16} />{L('Tìm trong hồ sơ', 'Search in case')}</button></footer>
          </section>}</aside>
        </div>
      )}
      {form && <CaseForm hoSo={form.hoSo} onDong={() => setForm(null)} onXong={ten => {
        if (!form.hoSo) return navigate(`/cases/${encodeURIComponent(ten)}/overview`)
        setForm(null); setChon(ten); load()
      }} />}
      {hoi && ('xoa' in hoi
        ? <Hoi ten={L('Xóa vụ án', 'Delete case')} nut={L('Xóa', 'Delete')} xoa ban={ban} onOk={lam} onHuy={() => setHoi(null)}>{L(`Xóa vụ án "${hoi.xoa.name}" và toàn bộ dữ liệu liên quan? Dữ liệu được chuyển vào thùng rác, chỉ mất hẳn khi dọn thùng rác.`, `Delete case "${hoi.xoa.name}" and all related data? Data moves to trash and is only gone once trash is emptied.`)}</Hoi>
        : <Hoi ten={L('Dọn thùng rác', 'Empty trash')} nut={L('Xóa vĩnh viễn', 'Delete permanently')} xoa ban={ban} onOk={lam} onHuy={() => setHoi(null)}>{L(`Xóa vĩnh viễn ${gb(trash)} trong thùng rác? Không thể khôi phục.`, `Permanently delete ${gb(trash)} in trash? This cannot be undone.`)}</Hoi>)}
    </CaseShell>
  )
}
