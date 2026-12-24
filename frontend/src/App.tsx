import { Suspense, lazy, useRef } from 'react'
import type { ComponentType, ReactNode } from 'react'
import { Navigate, Route, Routes, useLocation, useSearchParams } from 'react-router-dom'
import { resetNavigationAbort } from './api'
import { getUser } from './auth'
import { NotificationProvider } from './notify'
import { ForensicLoader } from './components/ForensicLoader'
import Login from './pages/Login'

function lazyWithRetry<T extends ComponentType<any>>(factory: () => Promise<{ default: T }>) {
  return lazy(() =>
    factory().catch((err) => {
      const key = 'mf_chunk_reload'
      if (!sessionStorage.getItem(key)) {
        sessionStorage.setItem(key, '1')
        window.location.reload()
        return new Promise<{ default: T }>(() => {})
      }
      sessionStorage.removeItem(key)
      throw err
    })
  )
}

function NavigationAbortWatcher() {
  const { pathname } = useLocation()
  const prev = useRef(pathname)
  if (prev.current !== pathname) {
    prev.current = pathname
    resetNavigationAbort()
  }
  return null
}

const Review = lazyWithRetry(() => import('./pages/Review'))
const CaseDashboard = lazyWithRetry(() => import('./pages/CaseDashboard'))
const CaseSubjects = lazyWithRetry(() => import('./pages/CaseSubjects'))
const CaseDetail = lazyWithRetry(() => import('./pages/CaseDetail'))
const Devices = lazyWithRetry(() => import('./pages/Devices'))
const CasesListPage = lazyWithRetry(() => import('./pages/CasesListPage'))
const CaseForensicTab = lazyWithRetry(() => import('./pages/CaseForensicTab'))
const DeviceSignals = lazyWithRetry(() => import('./pages/DeviceSignals'))
const isViSaved = () => { try { return localStorage.getItem('mf_lang') === 'vi' } catch { return false } }
const Loading = <ForensicLoader variant="fullscreen" label={isViSaved() ? 'Đang khởi tạo không gian điều tra…' : 'Initializing workspace…'} />

function RequireAuth({ children }: { children: ReactNode }) {
  return getUser() ? children : <Navigate to="/login" replace />
}

// Trang Thiết bị đã gộp vào Đối tượng & thiết bị; /devices chỉ còn Bản đồ / Đồ thị mở từ rail vụ án
function DevicesRoute() {
  const [sp] = useSearchParams()
  const c = sp.get('case')
  if (sp.get('open') === 'map' || sp.get('open') === 'graph') return <Suspense fallback={Loading}><Devices /></Suspense>
  return <Navigate to={c ? `/cases/${encodeURIComponent(c)}/subjects` : '/'} replace />
}

export default function App() {
  return (
    <NotificationProvider>
    <NavigationAbortWatcher />
    <Routes>
      <Route path="/cases/:name/review" element={<RequireAuth><Suspense fallback={Loading}><Review /></Suspense></RequireAuth>} />
      <Route path="/cases/:name/signals" element={<RequireAuth><Suspense fallback={Loading}><DeviceSignals /></Suspense></RequireAuth>} />
      <Route path="/login" element={<Login />} />
      {/* Dashboard Vụ án */}
      <Route
        path="/overview"
        element={
          <RequireAuth>
            <Suspense fallback={Loading}><CaseDashboard /></Suspense>
          </RequireAuth>
        }
      />
      {/* Danh sách Đối tượng & Thiết bị trong 1 Vụ án */}
      <Route
        path="/cases/:name/subjects"
        element={
          <RequireAuth>
            <Suspense fallback={Loading}><CaseSubjects /></Suspense>
          </RequireAuth>
        }
      />
      {/* Bản đồ GPS / Đồ thị quan hệ của vụ án (thu thập thiết bị đã chuyển sang trang Đối tượng) */}
      <Route
        path="/devices"
        element={
          <RequireAuth>
            <DevicesRoute />
          </RequireAuth>
        }
      />
      {/* Trang điều tra vụ án Magnet AXIOM */}
      <Route
        path="/cases/:name"
        element={
          <RequireAuth>
            <Suspense
              fallback={
                <ForensicLoader
                  variant="fullscreen"
                  label={isViSaved() ? 'Đang nạp giao diện chứng cứ…' : 'Loading evidence workspace…'}
                />
              }
            >
              <CaseDetail />
            </Suspense>
          </RequireAuth>
        }
      />
      <Route
        path="/" element={<Navigate to="/cases" replace />} />
      <Route path="/cases"
        element={
          <RequireAuth>
            <Suspense fallback={Loading}><CasesListPage /></Suspense>
          </RequireAuth>
        }
      />
      {(['search', 'faces', 'entities', 'reports', 'assistant'] as const).map((t) => (
        <Route
          key={`g-${t}`}
          path={`/${t}`}
          element={
            <RequireAuth>
              <Suspense fallback={Loading}><CaseForensicTab tab={t} overrideCaseName="__all__" /></Suspense>
            </RequireAuth>
          }
        />
      ))}
      {(['overview', 'search', 'faces', 'entities', 'reports', 'assistant'] as const).map((t) => (
        <Route
          key={`c-${t}`}
          path={`/cases/:name/${t}`}
          element={
            <RequireAuth>
              <Suspense fallback={Loading}>{t === 'overview' ? <CaseSubjects overview /> : <CaseForensicTab tab={t} />}</Suspense>
            </RequireAuth>
          }
        />
      ))}
      <Route path="/forensic" element={<Navigate to="/" replace />} />
      <Route path="/forensic/:tab" element={<Navigate to="/" replace />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </NotificationProvider>
  )
}
