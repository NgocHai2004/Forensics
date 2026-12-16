import { Suspense, lazy, type ComponentType } from 'react'

type DynamicOpts = {
  ssr?: boolean
  loading?: () => React.ReactNode
}

export default function dynamic<P extends Record<string, any> = Record<string, any>>(
  loader: () => Promise<{ default: ComponentType<P> } | ComponentType<P>>,
  opts?: DynamicOpts,
): ComponentType<P> {
  const Lazy = lazy(async () => {
    const mod = await loader()
    if (typeof mod === 'function') return { default: mod }
    return mod
  })
  return function DynamicWrapper(props: P) {
    const fallback = opts?.loading ? opts.loading() : null
    return (
      <Suspense fallback={fallback}>
        <Lazy {...props} />
      </Suspense>
    )
  }
}
