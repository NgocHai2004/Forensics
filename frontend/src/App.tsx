import { Suspense, lazy } from 'react'
import type { ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { getUser } from './auth'
import { NotificationProvider } from './notify'
import Login from './pages/Login'

const CaseDashboard = lazy(() => import('./pages/CaseDashboard'))
const CaseSubjects = lazy(() => import('./pages/CaseSubjects'))
const CaseDetail = lazy(() => import('./pages/CaseDetail'))
const Devices = lazy(() => import('./pages/Devices'))
const Loading = <div className="h-screen w-screen bg-[#15110a] flex items-center justify-center text-white text-sm">Đang tải...</div>

function RequireAuth({ children }: { children: ReactNode }) {
  return getUser() ? children : <Navigate to="/login" replace />
}

export default function App() {
  return (
    <NotificationProvider>
    <Routes>
      <Route path="/login" element={<Login />} />
      {/* Dashboard Vụ án */}
      <Route
        path="/"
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
      {/* Màn hình Thiết bị USB / Trích xuất */}
      <Route
        path="/devices"
        element={
          <RequireAuth>
            <Suspense fallback={Loading}><Devices /></Suspense>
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
                <div className="h-screen w-screen bg-[#15110a] flex items-center justify-center text-white text-sm">
                  Đang nạp giao diện điều tra Magnet AXIOM...
                </div>
              }
            >
              <CaseDetail />
            </Suspense>
          </RequireAuth>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </NotificationProvider>
  )
}
