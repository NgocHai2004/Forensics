import { ForensicView } from '../features/forensic/ForensicView'

export default function ForensicPage() {
  return (
    <div
      className="veronica-os in-console"
      style={{ height: '100vh', width: '100vw', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}
    >
      <div
        className="hud hud--no-top"
        style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}
      >
        <ForensicView />
      </div>
    </div>
  )
}
