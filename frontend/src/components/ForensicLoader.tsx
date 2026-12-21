interface ForensicLoaderProps {
  label?: string
  sublabel?: string
  progress?: number | null
  variant?: 'fullscreen' | 'panel' | 'compact'
  className?: string
}

export function ForensicLoader({
  label = 'Đang tải dữ liệu…',
  sublabel,
  progress = null,
  variant = 'panel',
  className = '',
}: ForensicLoaderProps) {
  const hasProgress = typeof progress === 'number' && Number.isFinite(progress)
  const pct = hasProgress ? Math.max(0, Math.min(100, Math.round(progress))) : 0
  const ringSize = variant === 'compact' ? 32 : variant === 'fullscreen' ? 56 : 44

  const core = (
    <div
      role="status"
      aria-live="polite"
      className={`flex flex-col items-center justify-center text-center select-none ${
        variant === 'compact' ? 'gap-2 py-4' : 'gap-3.5 py-8'
      } ${className}`}
    >
      {/* Precision orbital ring + breathing core */}
      <div
        className="relative flex items-center justify-center"
        style={{ width: ringSize, height: ringSize }}
        aria-hidden="true"
      >
        <div className="mf-loader-halo absolute inset-0 rounded-full" />
        <svg
          viewBox="0 0 48 48"
          width={ringSize}
          height={ringSize}
          className="mf-loader-orbit-cw absolute inset-0"
          fill="none"
        >
          <circle
            cx="24"
            cy="24"
            r="20"
            stroke="currentColor"
            className="text-slate-200"
            strokeWidth="2"
          />
          <circle
            cx="24"
            cy="24"
            r="20"
            stroke="#0284c7"
            strokeWidth="2.25"
            strokeLinecap="round"
            strokeDasharray="42 84"
          />
        </svg>
        <svg
          viewBox="0 0 48 48"
          width={ringSize}
          height={ringSize}
          className="mf-loader-orbit-ccw absolute inset-0"
          fill="none"
        >
          <circle
            cx="24"
            cy="24"
            r="13.5"
            stroke="#64748b"
            strokeOpacity="0.45"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeDasharray="20 65"
          />
        </svg>
        <span className="mf-loader-core h-2 w-2 rounded-full bg-[#0284c7]" />
      </div>

      {/* Status text + progress bar */}
      <div className="flex flex-col items-center gap-1.5 min-w-[160px] max-w-xs px-4">
        <div className="flex items-center gap-2 text-xs sm:text-sm font-medium text-slate-700">
          <span>{label}</span>
          {hasProgress && (
            <span className="font-mono text-xs font-semibold text-[#0284c7] tabular-nums">
              {pct}%
            </span>
          )}
        </div>

        {variant !== 'compact' && (
          <div className="relative h-0.5 w-36 overflow-hidden rounded-full bg-slate-200/90">
            {hasProgress ? (
              <div
                className="h-full rounded-full bg-[#0284c7] transition-[width] duration-300 ease-out"
                style={{ width: `${pct}%` }}
              />
            ) : (
              <div className="mf-loader-scan h-full w-1/2 rounded-full" />
            )}
          </div>
        )}

        {sublabel && (
          <p className="text-[11px] text-slate-400 leading-tight">{sublabel}</p>
        )}
      </div>
    </div>
  )

  if (variant === 'fullscreen') {
    return (
      <div className="app-bg-light h-dvh w-screen flex items-center justify-center p-6">
        <div className="rounded-2xl border border-slate-200/90 bg-white/95 px-10 py-8 shadow-sm">
          {core}
        </div>
      </div>
    )
  }

  return core
}
