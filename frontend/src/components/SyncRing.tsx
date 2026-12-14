// Viền thẻ theo trạng thái đồng bộ CDS: đang truyền = xanh dương chạy theo %, đã xong = xanh lá, chưa truyền = vàng
export type SyncSt = 'sending' | 'done' | 'none'

export function SyncRing({ st, pct, pending, label }: { st: SyncSt; pct: number; pending?: boolean; label: string }) {
  if (st !== 'sending') {
    return (
      <div
        aria-hidden
        title={label}
        className={`pointer-events-none absolute -inset-px rounded-xl border-2 ${st === 'done' ? 'border-emerald-500/80' : 'border-amber-400/80'}`}
      />
    )
  }
  return (
    <>
      <div
        aria-hidden
        className={`pointer-events-none absolute -inset-px rounded-xl p-[2px] ${pending ? 'animate-pulse' : ''}`}
        style={{
          background: `conic-gradient(from 0deg, #0ea5e9 ${pct * 3.6}deg, rgb(14 165 233 / 0.18) ${pct * 3.6}deg)`,
          WebkitMask: 'linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)',
          WebkitMaskComposite: 'xor',
          maskComposite: 'exclude',
          transition: 'background 0.6s',
        }}
      />
      <span className="absolute -top-2.5 right-3 z-10 rounded-full bg-[#0284c7] px-2 py-0.5 text-xs font-semibold text-white shadow tabular-nums">
        {label}
      </span>
    </>
  )
}
