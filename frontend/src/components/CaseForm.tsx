// Hộp tạo / sửa hồ sơ, dùng ở danh sách hồ sơ và trang tổng quan
import { useEffect, useRef, useState } from 'react'
import type { FormEvent, HTMLInputTypeAttribute } from 'react'
import { api, ApiError } from '../api'
import type { Case } from '../api'
import { useL } from './chuan'

export function CaseForm({ hoSo, onXong, onDong }: { hoSo?: Case; onXong: (ten: string) => void; onDong: () => void }) {
  const { L } = useL()
  const ref = useRef<HTMLDialogElement>(null)
  const [f, setF] = useState({
    name: hoSo?.name ?? '', code: hoSo?.code ?? '', officer: hoSo?.officer ?? '', place: hoSo?.place ?? '', note: hoSo?.note ?? '',
    seized_on: hoSo ? hoSo.seized_on ?? '' : new Date().toISOString().slice(0, 10),
  })
  const [ban, setBan] = useState(false)
  const [loi, setLoi] = useState('')
  useEffect(() => { ref.current?.showModal() }, [])
  const luu = async (e: FormEvent) => {
    e.preventDefault()
    const ten = f.name.trim()
    if (!ten) return setLoi(L('Nhập tên vụ án', 'Enter case name'))
    setBan(true)
    setLoi('')
    const them = { officer: f.officer, place: f.place, seized_on: f.seized_on }
    try {
      if (hoSo) await api.updateCase(hoSo.name, ten, f.note.trim(), f.code.trim() || undefined, them)
      else await api.createCase(ten, f.note.trim() || undefined, f.code.trim() || undefined, them)
      onXong(ten)
    } catch (e) {
      setLoi(e instanceof ApiError ? e.message : L('Thao tác thất bại', 'Action failed'))
      setBan(false)
    }
  }
  const o = (k: keyof typeof f, nhan: string, vd = '', type: HTMLInputTypeAttribute = 'text') => (
    <label>{nhan}<input type={type} autoFocus={k === 'name'} value={f[k]} placeholder={vd} onChange={e => setF({ ...f, [k]: e.target.value })} /></label>
  )
  const ten = hoSo ? L('Sửa vụ án', 'Edit case') : L('Tạo vụ án mới', 'New case')
  return (
    <dialog ref={ref} className="hop" aria-label={ten} onCancel={e => { e.preventDefault(); if (!ban) onDong() }}>
      <form onSubmit={luu}>
        <h2>{ten}</h2>
        {o('name', L('Tên vụ án (bắt buộc)', 'Case name (required)'))}
        <div className="hai">{o('code', L('Mã hồ sơ', 'Case code'))}{o('seized_on', L('Ngày thu giữ', 'Seized on'), '', 'date')}</div>
        {o('officer', L('Cán bộ phụ trách', 'Officer in charge'))}
        {o('place', L('Địa điểm thu giữ', 'Place of seizure'))}
        <label>{L('Ghi chú', 'Note')}<textarea rows={2} value={f.note} onChange={e => setF({ ...f, note: e.target.value })} /></label>
        {loi && <p role="alert" style={{ color: 'var(--loi)' }}>{loi}</p>}
        <footer><button type="button" className="nut" disabled={ban} onClick={onDong}>{L('Hủy', 'Cancel')}</button><button className="nut chinh" disabled={ban}>{ban ? L('Đang lưu…', 'Saving…') : L('Lưu', 'Save')}</button></footer>
      </form>
    </dialog>
  )
}
