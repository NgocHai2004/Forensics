import path from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Màu cam: mọi màu xanh nhấn trong CSS thành var(--ac-…, màu cũ). Chọn xanh thì y như cũ.
function toOrange(hex: string) {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2
  if (!d) return null
  let s = d / (1 - Math.abs(2 * l - 1))
  const h = 60 * (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4)
  if (h < 188 || h > 230 || s < 0.45 || l < 0.25) return null // xám xanh và xanh than giữ nguyên
  // cam đậm dễ ngả nâu: nâng sáng + bão hòa, vẫn giữ bậc đậm nhạt cho hover
  const v = l < 0.5 ? 0.18 + 0.6 * l : l
  if (l < 0.5) s = Math.max(s, 0.88)
  const f = (n: number) => {
    const k = (n + 22 / 30) % 12
    return Math.round(255 * (v - s * Math.min(v, 1 - v) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0')
  }
  return '#' + f(0) + f(8) + f(4)
}
const accentCss = {
  postcssPlugin: 'mf-accent',
  OnceExit(root: any, { postcss }: any) {
    if (/(login|chuan)\.css$/.test(root.source?.input.file ?? '')) return // hai tệp này tự lo màu
    const used = new Map<string, string>()
    root.walkDecls((decl: any) => {
      decl.value = decl.value.replace(/#([0-9a-f]{6})([0-9a-f]{2})?\b/gi, (m: string, rgb: string, alpha = '') => {
        const o = toOrange(rgb.toLowerCase())
        if (!o) return m
        const name = `--ac-${(rgb + alpha).toLowerCase()}`
        used.set(name, o + alpha)
        return `var(${name}, ${m})`
      })
    })
    if (used.size) root.append(postcss.parse(`:root[data-accent="orange"]{${[...used].map(([k, v]) => `${k}:${v}`).join(';')}}`))
  },
}

// Dev: Vite 5173 proxy sang FastAPI 8000. Build: xuất vào app/static/dist để FastAPI phục vụ.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      'next/navigation': path.resolve(__dirname, 'src/shims/next-navigation.ts'),
      'next/dynamic': path.resolve(__dirname, 'src/shims/next-dynamic.tsx'),
    },
  },
  css: { postcss: { plugins: [accentCss] } },
  server: {
    proxy: { '/api': 'http://127.0.0.1:8000', '/file': 'http://127.0.0.1:8000', '/thumb': 'http://127.0.0.1:8000' },
  },
  build: { outDir: '../app/static/dist', emptyOutDir: true },
})
