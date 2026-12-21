// Vỏ desktop cho Forensic Investigation: mở web app (mặc định http://localhost:8000) trong cửa sổ riêng, không lộ địa chỉ.
// Đổi máy chủ: biến FORENSIC_URL hoặc file ~/.config/forensic-investigation/server.txt (một dòng, vd http://192.168.40.159:8000)
const { app, BrowserWindow, Menu, shell } = require('electron')
const { spawn } = require('child_process')

function openExternalUrl(u) {
  try { fs.appendFileSync('/tmp/mf-desktop.log', `${new Date().toISOString()} openExternal ${u}\n`) } catch {}
  if (process.platform === 'linux') {
    const env = { ...process.env }
    delete env.LD_LIBRARY_PATH
    delete env.LD_PRELOAD
    if (!env.DISPLAY) env.DISPLAY = ':0'
    if (!env.DBUS_SESSION_BUS_ADDRESS && process.getuid) {
      env.DBUS_SESSION_BUS_ADDRESS = `unix:path=/run/user/${process.getuid()}/bus`
    }
    for (const bin of ['/usr/bin/firefox', '/usr/bin/google-chrome', '/usr/bin/chromium-browser', '/usr/bin/xdg-open']) {
      if (fs.existsSync(bin)) {
        const ch = spawn(bin, [u], { detached: true, stdio: 'ignore', env })
        ch.on('error', () => {})
        ch.unref()
        return
      }
    }
  } else {
    shell.openExternal(u).catch(() => {})
  }
}

const fs = require('fs')
const path = require('path')

function serverUrl() {
  if (process.env.FORENSIC_URL) return process.env.FORENSIC_URL.trim()
  try {
    const s = fs.readFileSync(path.join(app.getPath('appData'), 'forensic-investigation', 'server.txt'), 'utf8').trim()
    if (s) return s
  } catch { /* chưa có file: dùng mặc định */ }
  return 'http://localhost:8000'
}

if (!app.requestSingleInstanceLock()) app.quit()

function bindChromeShortcuts(bw) {
  bw.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return
    const ctrl = input.control || input.meta
    if (input.key === 'F11') {
      e.preventDefault()
      bw.setFullScreen(!bw.isFullScreen())
    } else if (input.key === 'F5' || (ctrl && (input.key === 'r' || input.key === 'R'))) {
      e.preventDefault()
      bw.webContents.reload()
    } else if (ctrl && (input.key === '=' || input.key === '+')) {
      e.preventDefault()
      bw.webContents.setZoomLevel(Math.min(3, bw.webContents.getZoomLevel() + 0.5))
    } else if (ctrl && input.key === '-') {
      e.preventDefault()
      bw.webContents.setZoomLevel(Math.max(-3, bw.webContents.getZoomLevel() - 0.5))
    } else if (ctrl && input.key === '0') {
      e.preventDefault()
      bw.webContents.setZoomLevel(0)
    }
  })
}

let win
function create() {
  const url = serverUrl()
  const origin = new URL(url).origin
  Menu.setApplicationMenu(null)
  win = new BrowserWindow({
    width: 1280, height: 800, show: false, title: 'Forensic Investigation',
    icon: path.join(__dirname, 'icon.png'), backgroundColor: '#071530',
    webPreferences: { contextIsolation: true, sandbox: true },
  })
  win.maximize()
  bindChromeShortcuts(win)
  win.webContents.on('did-create-window', (child) => bindChromeShortcuts(child))
  win.once('ready-to-show', () => win.show())
  // giữ tiêu đề cố định, không hiện địa chỉ trang
  win.on('page-title-updated', e => e.preventDefault())
  // link ra ngoài (vd cds.vibotics.vn) mở bằng trình duyệt mặc định; trang trong app mở cửa sổ con của app
  win.webContents.setWindowOpenHandler(({ url: u }) => {
    if (u.startsWith(origin)) return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, icon: path.join(__dirname, 'icon.png') } }
    openExternalUrl(u)
    return { action: 'deny' }
  })
  // máy chủ chưa lên (máy vừa bật): hiện trang chờ, tự thử lại
  win.webContents.on('did-fail-load', (_e, code, _d, _u, isMain) => {
    if (!isMain || code === -3) return
    win.loadFile(path.join(__dirname, 'offline.html'), { query: { u: url } })
  })
  win.webContents.on('will-navigate', (e, u) => {
    if (u.startsWith('http') && !u.startsWith(origin)) {
      e.preventDefault()
      openExternalUrl(u)
    }
  })
  win.webContents.session.clearCache().catch(() => {}).finally(() => win.loadURL(url))
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus() } })
app.whenReady().then(create)
app.on('window-all-closed', () => app.quit())
