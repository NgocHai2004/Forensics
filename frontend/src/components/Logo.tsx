// Logo thương hiệu (public/logo.png). big = bản 56px trên trang đăng nhập, mặc định 28px; mark = chỉ biểu tượng (thanh menu icon).
export default function Logo({ big = false, mark = false, size }: { big?: boolean; mark?: boolean; size?: number }) {
  const px = size ?? (big ? 56 : 28)
  return (
    <span className={`inline-flex items-center gap-2 font-display font-semibold leading-none ${big ? 'text-2xl' : 'text-sm'}`}>
      <img src="/logo.png" width={px} height={px} alt="" aria-hidden="true" className="shrink-0" />
      {!mark && <span>
        <span className="text-navy">Forensic</span> <span className="text-primary">Investigation</span>
      </span>}
    </span>
  )
}
