import { ShieldCheck } from 'lucide-react'

/** Nhãn niêm phong chứng cứ: mã SHA-256 rút gọn, chữ mono, dùng thống nhất ở mọi chỗ có mã băm. */
export function Seal({ hash, className = '' }: { hash: string; className?: string }) {
  const short = hash.length > 16 ? `${hash.slice(0, 8)}…${hash.slice(-6)}` : hash
  return (
    <span
      title={`SHA-256 ${hash}`}
      className={`inline-flex items-center gap-1.5 rounded-md border border-[#16a34a]/25 bg-[#16a34a]/5 px-2 py-0.5 font-mono text-xs text-[#15803d] tabular-nums ${className}`}
    >
      <ShieldCheck size={14} strokeWidth={1.5} aria-hidden="true" />
      <span>{short}</span>
    </span>
  )
}
