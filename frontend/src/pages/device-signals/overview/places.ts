import type { MapsAction, Tr } from '../types'
import type { MapPoint } from './types'

const same = (x: { ts: string; lat: number | null; lon: number | null }, p: MapPoint) => x.ts === p.loc.ts && x.lat === p.loc.lat && x.lon === p.loc.lon
const startsAt = (item: MapsAction, p: MapPoint) => p.loc.kind === 'device' && item.start !== null && same(item.start, p)
const opened = (item: MapsAction, p: MapPoint) => p.loc.kind === 'place' && item.action === 'place' && same(item, p)
/** Điểm này sinh ra từ thao tác nào trong Apple Maps. start: điểm là chỗ máy đứng khi xin chỉ đường. */
export function mapsOf(p: MapPoint): { item: MapsAction; start: boolean } | null {
  if (!p.loc.source.startsWith('Apple Maps')) return null
  for (const item of p.view.full.maps ?? []) {
    if (startsAt(item, p)) return { item, start: true }
    if (opened(item, p)) return { item, start: false }
  }
  return null
}
/** Điểm trên bản đồ của một thao tác; null = không có hoặc ngoài khoảng ngày đang xem. */
export const pointOf = (item: MapsAction, of: MapPoint, all: MapPoint[]): MapPoint | null =>
  all.find(p => p.view.device === of.view.device && p.loc.source.startsWith('Apple Maps') && (startsAt(item, p) || opened(item, p))) ?? null

const EARTH = 6371
export function kmBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const r = Math.PI / 180, s = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lon - a.lon) * r / 2) ** 2
  return 2 * EARTH * Math.asin(Math.min(1, Math.sqrt(s)))
}
/** Bắc–nam × đông–tây, km. */
export const extent = ([s, w, n, e]: [number, number, number, number]) =>
  [kmBetween({ lat: s, lon: w }, { lat: n, lon: w }), kmBetween({ lat: (s + n) / 2, lon: w }, { lat: (s + n) / 2, lon: e })] as const

const LEVEL: Record<string, [string, string]> = {
  countries: ['Quốc gia', 'Country'], states: ['Tỉnh, thành phố', 'Province or city'], counties: ['Quận, huyện', 'District'],
  localities: ['Thành phố, thị trấn', 'City or town'], neighborhoods: ['Phường, xã, khu vực', 'Ward or neighbourhood'],
}
/** Cả một vùng hành chính, không phải một địa chỉ. */
export const isRegion = (item: MapsAction) => item.level in LEVEL
export const levelText = (item: MapsAction, L: Tr) => { const l = LEVEL[item.level]; return l ? L(...l) : item.type && L(item.type, `${item.type} (as recorded)`) }

/** Tối đa n thao tác gần thao tác đang xem nhất, vẫn theo thứ tự thời gian. */
export function around(all: MapsAction[], item: MapsAction, n: number): MapsAction[] {
  const i = all.indexOf(item), from = Math.max(0, Math.min(i - Math.floor(n / 2), all.length - n))
  return all.slice(from, from + n)
}
