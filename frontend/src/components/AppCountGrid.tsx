import { useId, useState } from 'react'

// màu thanh tỉ lệ = màu nền icon
const COLORS: Record<string, string> = {
  zalo: '#0068FF',
  messenger: '#A033FF',
  facebook: '#1877F2',
  telegram: '#26A5E4',
  sms: '#22C55E',
  photo: '#0EA5E9',
  video: '#F97316',
  audio: '#A855F7',
  call: '#16A34A',
  doc: '#6366F1',
  wechat: '#07C160',
  viber: '#7360F2',
  whatsapp: '#25D366',
  instagram: '#E1306C',
  tiktok: '#111827',
  line: '#00B900',
  map: '#0284C7',
  email: '#EA4335',
  browser: '#3B82F6',
  archive: '#EC4899',
  youtube: '#FF0000',
  x: '#111827',
  snapchat: '#FFFC00',
  threads: '#18181B',
  skype: '#00AFF0',
  notes: '#F59E0B',
  calendar: '#EF4444',
  wifi: '#0EA5E9',
  wallet: '#10B981',
  apk: '#6366F1',
}

export function AppCountGrid({ counts, lang = 'vi', layout = 'grid', onlyActive = false, onPick, picked, tiles = false, hide = [], phone = false }: { counts?: Record<string, number>; theme?: string; lang?: string; layout?: 'grid' | 'row'; onlyActive?: boolean; onPick?: (key: string, label: string) => void; picked?: string; tiles?: boolean; hide?: string[]; phone?: boolean }) {
  const uid = useId().replace(/:/g, '')
  const [hov, setHov] = useState<string | null>(null)
  const L = (vi: string, en: string) => (lang === 'vi' ? vi : en)
  const items = [
                    {
                      key: 'zalo',
                      label: 'Zalo',
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#0068FF" />
                          <path d="M12 4.5c-4.42 0-8 3.1-8 6.92 0 2.13 1.12 4.04 2.88 5.31-.12.92-.52 2.02-1.15 2.77 1.35-.14 2.75-.64 3.68-1.26.82.22 1.69.34 2.59.34 4.42 0 8-3.1 8-6.92S16.42 4.5 12 4.5z" fill="#fff" />
                          <path d="M7.6 10.1h3.2l-3.1 3.5h3.2" fill="none" stroke="#0068FF" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
                          <circle cx="13.1" cy="12.3" r="1.25" fill="none" stroke="#0068FF" strokeWidth="1.2" />
                          <path d="M16.2 9.8v3.7" stroke="#0068FF" strokeWidth="1.25" strokeLinecap="round" />
                        </svg>
                      ),
                    },
                    {
                      key: 'messenger',
                      label: 'Messenger',
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <defs>
                            <linearGradient id={`msgG-${uid}`} x1="0%" y1="100%" x2="100%" y2="0%">
                              <stop offset="0%" stopColor="#0099FF" />
                              <stop offset="55%" stopColor="#A033FF" />
                              <stop offset="100%" stopColor="#FF5280" />
                            </linearGradient>
                          </defs>
                          <rect width="24" height="24" rx="6" fill="#0d1b36" />
                          <path d="M12 4C7.3 4 3.5 7.45 3.5 11.7c0 2.42 1.24 4.58 3.18 5.99V20.5l2.84-1.56c.79.22 1.62.34 2.48.34 4.7 0 8.5-3.45 8.5-7.58C20.5 7.45 16.7 4 12 4z" fill={`url(#msgG-${uid})`} />
                          <path d="M12.85 13.75 10.68 11.44 6.5 13.75l4.6-4.88 2.22 2.31 4.13-2.31-4.6 4.88z" fill="#fff" />
                        </svg>
                      ),
                    },
                    {
                      key: 'facebook',
                      label: 'Facebook',
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#1877F2" />
                          <path d="M15.7 13.3l.55-3.55h-3.4V7.45c0-.97.48-1.92 2-1.92h1.55V2.5s-1.4-.24-2.75-.24c-2.8 0-4.63 1.7-4.63 4.77v2.72H5.9v3.55h3.12V22h3.83v-8.7h2.85z" fill="#fff" />
                        </svg>
                      ),
                    },
                    {
                      key: 'telegram',
                      label: 'Telegram',
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#26A5E4" />
                          <path d="M18.9 6.2 4.8 11.65c-.96.38-.95.92-.18 1.16l3.62 1.13 8.38-5.28c.4-.24.76-.11.46.16l-6.79 6.13-.26 3.74c.38 0 .55-.17.76-.38l1.82-1.77 3.78 2.79c.7.39 1.2.19 1.37-.64l2.48-11.68c.25-1.02-.39-1.48-1.34-1.01z" fill="#fff" />
                        </svg>
                      ),
                    },
                    {
                      key: 'sms',
                      label: L('Tin nhắn', 'Messages'),
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#22C55E" />
                          <path d="M12 5.2c-4.14 0-7.5 2.78-7.5 6.2 0 1.88 1.02 3.56 2.63 4.7l-.72 2.7 2.96-1.47c.82.22 1.7.34 2.63.34 4.14 0 7.5-2.78 7.5-6.2s-3.36-6.27-7.5-6.27z" fill="#fff" />
                          <circle cx="9.2" cy="11.4" r="1" fill="#22C55E" />
                          <circle cx="12" cy="11.4" r="1" fill="#22C55E" />
                          <circle cx="14.8" cy="11.4" r="1" fill="#22C55E" />
                        </svg>
                      ),
                    },
                    {
                      key: 'photo',
                      label: L('Ảnh', 'Photos'),
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#0EA5E9" />
                          <circle cx="8.5" cy="8.5" r="2" fill="#FDE047" />
                          <path d="M4.5 18.5 9.8 12.2l3.4 3.9 2.5-2.8 3.8 5.2H4.5z" fill="#fff" />
                        </svg>
                      ),
                    },
                    {
                      key: 'video',
                      label: 'Video',
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#F97316" />
                          <rect x="4" y="7.5" width="10.5" height="9" rx="2" fill="#fff" />
                          <path d="M15.5 10.7 20 8.2v7.6l-4.5-2.5z" fill="#fff" />
                        </svg>
                      ),
                    },
                    {
                      key: 'audio',
                      label: L('Âm thanh', 'Audio'),
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <defs>
                            <linearGradient id={`audG-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
                              <stop offset="0%" stopColor="#EC4899" />
                              <stop offset="100%" stopColor="#8B5CF6" />
                            </linearGradient>
                          </defs>
                          <rect width="24" height="24" rx="6" fill={`url(#audG-${uid})`} />
                          <path d="M15.8 6v8.2a2.6 2.6 0 1 1-1.6-2.4V8.5l-4.6 1.1v5.8a2.6 2.6 0 1 1-1.6-2.4V8.1l7.8-2.1z" fill="#fff" />
                        </svg>
                      ),
                    },
                    {
                      key: 'call',
                      label: L('Cuộc gọi & Danh bạ', 'Calls & Contacts'),
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#16A34A" />
                          <path d="M17.2 14.7c-.85 0-1.68-.14-2.45-.4a.82.82 0 0 0-.82.2l-1.52 1.52a11.7 11.7 0 0 1-5.13-5.13l1.52-1.52c.24-.23.31-.56.2-.86-.26-.77-.4-1.6-.4-2.45a.83.83 0 0 0-.83-.83H5.5a.83.83 0 0 0-.83.83C4.67 13.7 10.3 19.33 17.2 19.33a.83.83 0 0 0 .83-.83v-2.97a.83.83 0 0 0-.83-.83z" fill="#fff" />
                        </svg>
                      ),
                    },
                    {
                      key: 'doc',
                      label: L('Tài liệu', 'Documents'),
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#6366F1" />
                          <path d="M7.5 5h6.2L17 8.3V19H7.5V5z" fill="#fff" />
                          <path d="M13.5 5v3.5H17" fill="#C7D2FE" />
                          <path d="M9.5 11.5h5M9.5 14h5M9.5 16.5h3.2" stroke="#6366F1" strokeWidth="1.2" strokeLinecap="round" />
                        </svg>
                      ),
                    },
                    {
                      key: 'wechat',
                      label: 'WeChat',
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#07C160" />
                          <ellipse cx="9.8" cy="10.5" rx="5.2" ry="4.2" fill="#fff" />
                          <ellipse cx="14.8" cy="13.8" rx="4.4" ry="3.6" fill="#E6F9EE" stroke="#07C160" strokeWidth="0.6" />
                          <circle cx="8.1" cy="10" r="0.8" fill="#07C160" />
                          <circle cx="11.4" cy="10" r="0.8" fill="#07C160" />
                          <circle cx="13.5" cy="13.5" r="0.7" fill="#07C160" />
                          <circle cx="16.1" cy="13.5" r="0.7" fill="#07C160" />
                        </svg>
                      ),
                    },
                    {
                      key: 'viber',
                      label: 'Viber',
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#7360F2" />
                          <path d="M12 4.5c-4.2 0-7.2 2.7-7.2 6.5 0 2.1 1 3.9 2.6 5.1v2.8l2.5-1.4c.7.2 1.4.3 2.1.3 4.2 0 7.2-2.7 7.2-6.8S16.2 4.5 12 4.5z" fill="#fff" />
                          <path d="M10.1 8.5c-.3-.4-.6-.4-.9-.2l-.7.6c-.3.3-.4.8-.1 1.4.7 1.4 2.1 2.8 3.5 3.5.6.3 1.1.2 1.4-.1l.6-.7c.2-.3.2-.6-.2-.9l-1-.7c-.3-.2-.6-.1-.8.1l-.3.4c-.8-.4-1.5-1.1-1.9-1.9l.4-.3c.2-.2.3-.5.1-.8l-.1-.4z" fill="#7360F2" />
                        </svg>
                      ),
                    },
                    {
                      key: 'whatsapp',
                      label: 'WhatsApp',
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#25D366" />
                          <path d="M12 4.8a7 7 0 0 0-6.1 10.4L5 19l3.9-.9A7 7 0 1 0 12 4.8z" fill="#fff" />
                          <path d="M9.8 9.1c-.2-.4-.4-.4-.6-.4h-.5c-.2 0-.5.1-.7.4-.2.3-.9.9-.9 2.1s.9 2.4 1 2.6c.1.2 1.8 2.8 4.4 3.8 2.1.8 2.6.7 3 .6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.1-1.2-.1-.1-.3-.2-.6-.4l-1.5-.7c-.2-.1-.4-.1-.6.1l-.6.8c-.1.2-.3.2-.6.1-.3-.1-1.3-.5-2.4-1.5-.9-.8-1.5-1.8-1.7-2.1-.1-.3 0-.4.1-.6l.5-.6c.1-.2.2-.4.1-.6l-.7-1.6z" fill="#25D366" />
                        </svg>
                      ),
                    },
                    {
                      key: 'instagram',
                      label: 'Instagram',
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <defs>
                            <linearGradient id={`igG-${uid}`} x1="0%" y1="100%" x2="100%" y2="0%">
                              <stop offset="0%" stopColor="#F58529" />
                              <stop offset="50%" stopColor="#DD2A7B" />
                              <stop offset="100%" stopColor="#8134AF" />
                            </linearGradient>
                          </defs>
                          <rect width="24" height="24" rx="6" fill={`url(#igG-${uid})`} />
                          <rect x="5.5" y="5.5" width="13" height="13" rx="3.8" fill="none" stroke="#fff" strokeWidth="1.7" />
                          <circle cx="12" cy="12" r="3.1" fill="none" stroke="#fff" strokeWidth="1.7" />
                          <circle cx="15.7" cy="8.3" r="0.9" fill="#fff" />
                        </svg>
                      ),
                    },
                    {
                      key: 'tiktok',
                      label: 'TikTok',
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#111827" />
                          <path d="M14.2 6.2c.6 1.1 1.6 1.8 2.8 2v2.1a5 5 0 0 1-2.8-.9v4.5a4.2 4.2 0 1 1-3.6-4.2v2.2a2.1 2.1 0 1 0 1.5 2V6.2h2.1z" fill="#fff" />
                        </svg>
                      ),
                    },
                    {
                      key: 'line',
                      label: 'LINE',
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#00B900" />
                          <path d="M12 5.2c-4.1 0-7.5 2.7-7.5 6 0 2.9 2.6 5.4 6.1 5.9.2.1.6.2.7.5.1.2 0 .6 0 .8l-.2 1c0 .2-.1.6.5.3.6-.3 3.4-2 4.6-3.4 1.9-1.5 3.3-3.2 3.3-5.1 0-3.3-3.4-6-7.5-6z" fill="#fff" />
                        </svg>
                      ),
                    },
                    {
                      key: 'map',
                      label: L('Bản đồ / GPS', 'Map / GPS'),
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#0284C7" />
                          <path d="M12 5a4.8 4.8 0 0 0-4.8 4.8c0 3.6 4.8 9.2 4.8 9.2s4.8-5.6 4.8-9.2A4.8 4.8 0 0 0 12 5z" fill="#fff" />
                          <circle cx="12" cy="9.8" r="1.8" fill="#0284C7" />
                        </svg>
                      ),
                    },
                    {
                      key: 'email',
                      label: 'Email',
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#EA4335" />
                          <rect x="4.8" y="7" width="14.4" height="10" rx="1.8" fill="#fff" />
                          <path d="M5.4 7.6 12 12.6l6.6-5" fill="none" stroke="#EA4335" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      ),
                    },
                    {
                      key: 'browser',
                      label: L('Trình duyệt', 'Browser'),
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#3B82F6" />
                          <circle cx="12" cy="12" r="6.2" fill="none" stroke="#fff" strokeWidth="1.5" />
                          <path d="M14.8 9.2 13 13l-3.8 1.8L11 11l3.8-1.8z" fill="#fff" />
                        </svg>
                      ),
                    },
                    {
                      key: 'archive',
                      label: L('Tệp nén', 'Archives'),
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#EC4899" />
                          <rect x="6" y="6.5" width="12" height="11" rx="1.8" fill="#fff" />
                          <path d="M10.5 6.5h3v4.5h-3z" fill="#EC4899" />
                          <path d="M9.5 14h5" stroke="#EC4899" strokeWidth="1.4" strokeLinecap="round" />
                        </svg>
                      ),
                    },
                
    {
      key: 'youtube',
      label: 'YouTube',
      icon: (
        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#FF0000" />
          <path d="M18.6 9.1c-.16-.6-.63-1.07-1.23-1.23C16.28 7.58 12 7.58 12 7.58s-4.28 0-5.37.29c-.6.16-1.07.63-1.23 1.23C5.1 10.19 5.1 12 5.1 12s0 1.81.3 2.9c.16.6.63 1.07 1.23 1.23 1.09.29 5.37.29 5.37.29s4.28 0 5.37-.29c.6-.16 1.07-.63 1.23-1.23.3-1.09.3-2.9.3-2.9s0-1.81-.3-2.9z" fill="#fff" />
          <path d="M10.5 14.1V9.9l3.8 2.1-3.8 2.1z" fill="#FF0000" />
        </svg>
      ),
    },
    {
      key: 'x',
      label: 'X / Twitter',
      icon: (
        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#111827" />
          <path d="M16.8 6h2.2l-4.8 5.5L19.8 18h-4.4l-3.4-4.5L8 18H5.8l5.1-5.8L5.5 6H10l3.1 4.1L16.8 6z" fill="#fff" />
        </svg>
      ),
    },
    {
      key: 'snapchat',
      label: 'Snapchat',
      icon: (
        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#FFFC00" />
          <path d="M12 5.5c-2.2 0-3.7 1.5-3.7 3.7v1.1c-.4.2-.8.1-1.1.3-.3.3-.1.7.3.9.4.2.8.4.7.9-.3.9-1.1 1.7-2.1 2.1-.3.1-.4.5-.1.7.5.3 1.2.4 1.6.9.2.3.1.8.4 1 .4.2 1-.1 1.6.1.8.3 1.4.8 2.4.8s1.6-.5 2.4-.8c.6-.2 1.2.1 1.6-.1.3-.2.2-.7.4-1 .4-.5 1.1-.6 1.6-.9.3-.2.2-.6-.1-.7-1-.4-1.8-1.2-2.1-2.1-.1-.5.3-.7.7-.9.4-.2.6-.6.3-.9-.3-.2-.7-.1-1.1-.3V9.2c0-2.2-1.5-3.7-3.7-3.7z" fill="#fff" stroke="#111" strokeWidth="1" />
        </svg>
      ),
    },
    {
      key: 'threads',
      label: 'Threads',
      icon: (
        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#18181B" />
          <path d="M15.4 11.4c-.3-2.3-1.6-3.7-3.7-3.7-1.6 0-2.9.8-3.5 2l1.4.8c.4-.8 1.2-1.3 2.1-1.3 1.2 0 2 .8 2.2 2.1-.9-.3-1.9-.3-2.8-.1-1.7.4-2.7 1.4-2.6 2.9.1 1.5 1.3 2.5 2.9 2.5 1.3 0 2.3-.6 2.8-1.6.3.9.9 1.5 1.8 1.5 1.4 0 2.4-1.4 2.4-3.7 0-3.4-2.3-5.8-5.9-5.8-3.7 0-6.2 2.5-6.2 6.1s2.5 6.1 6.2 6.1c1.6 0 3-.4 4.1-1.2" fill="none" stroke="#fff" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      ),
    },
    {
      key: 'skype',
      label: 'Skype / Teams',
      icon: (
        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#00AFF0" />
          <circle cx="12" cy="12" r="5.5" fill="#fff" />
          <text x="12" y="15.2" textAnchor="middle" fill="#00AFF0" fontSize="9.5" fontWeight="800" fontFamily="sans-serif">S</text>
        </svg>
      ),
    },
    {
      key: 'notes',
      label: L('Ghi chú', 'Notes'),
      icon: (
        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#F59E0B" />
          <rect x="6.5" y="5.5" width="11" height="13" rx="1.8" fill="#fff" />
          <path d="M8.5 9.5h7M8.5 12.5h7M8.5 15.5h4.5" stroke="#F59E0B" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
      ),
    },
    {
      key: 'calendar',
      label: L('Lịch', 'Calendar'),
      icon: (
        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#EF4444" />
          <rect x="5.5" y="7" width="13" height="11.5" rx="2" fill="#fff" />
          <path d="M8.5 5.5v3M15.5 5.5v3M5.5 10.5h13" stroke="#EF4444" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      ),
    },
    {
      key: 'wifi',
      label: 'Wi-Fi',
      icon: (
        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#0EA5E9" />
          <path d="M5.5 10.2a9.5 9.5 0 0 1 13 0M8.2 13a5.8 5.8 0 0 1 7.6 0M10.8 15.8a2.2 2.2 0 0 1 2.4 0" fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
          <circle cx="12" cy="18" r="1.1" fill="#fff" />
        </svg>
      ),
    },
    {
      key: 'wallet',
      label: L('Ví / Ngân hàng', 'Wallet / Bank'),
      icon: (
        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#10B981" />
          <rect x="5.5" y="7" width="13" height="10" rx="2" fill="#fff" />
          <circle cx="15" cy="12" r="1.4" fill="#10B981" />
        </svg>
      ),
    },
    {
      key: 'apk',
      label: L('Ứng dụng / Cài đặt', 'Apps / Settings'),
      icon: (
        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#6366F1" />
          <circle cx="12" cy="12" r="3.2" fill="none" stroke="#fff" strokeWidth="1.8" />
          <path d="M12 5.5v2M12 16.5v2M5.5 12h2M16.5 12h2M7.4 7.4l1.4 1.4M15.2 15.2l1.4 1.4M16.6 7.4l-1.4 1.4M8.8 15.2l-1.4 1.4" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      ),
    },
  ]
  // onlyActive: Ä‘Ãºng 3 hÃ ng cao cá»‘ Ä‘á»‹nh (nhiá»u app thÃ¬ hiá»‡n 18 + "+N", khÃ´ng app thÃ¬ dÃ²ng chá»¯) -> tháº» khÃ´ng Ä‘á»•i chiá»u cao
  if (tiles) {
    // dòng gọn cùng kiểu cột Danh mục: icon app 16px, tên, số đếm mono bên phải
    const shown = items.filter(p => (counts?.[p.key] ?? 0) > 0 && !hide.includes(p.key))
    return (
      <>
        {shown.length > 0 && <div className="px-2 pb-1 pt-4 text-xs font-medium text-slate-500">{L('Ứng dụng', 'Apps')}</div>}
        {shown.map(p => {
          const cnt = counts?.[p.key] ?? 0
          const on = picked === p.key
          return (
            <button
              key={p.key}
              type="button"
              title={`${p.label}: ${cnt.toLocaleString('vi')}`}
              onClick={() => onPick?.(p.key, p.label)}
              aria-current={on ? 'true' : undefined}
              className={`flex h-8 w-full items-center gap-2.5 rounded-lg px-2 text-left text-sm transition-colors cursor-pointer ${on ? 'bg-[#eceff4] font-medium text-[#111827] shadow-[inset_0_0_0_1px_rgb(17_24_39/0.08)]' : 'text-slate-700 hover:bg-slate-50'}`}
            >
              <span className="flex h-4 w-4 shrink-0 items-center justify-center [&>svg]:h-4 [&>svg]:w-4">{p.icon}</span>
              <span className="min-w-0 flex-1 truncate">{p.label}</span>
              <span className="shrink-0 font-mono text-xs tabular-nums text-slate-500">{cnt.toLocaleString('vi')}</span>
            </button>
          )
        })}
      </>
    )
  }
  const MAX = phone ? 20 : 18
  const active = onlyActive ? items.filter(p => (counts?.[p.key] ?? 0) > 0) : items
  const visible = onlyActive ? (onPick ? active : active.slice(0, MAX)) : items
  const more = active.length - visible.length
  const total = active.reduce((n, p) => n + (counts?.[p.key] ?? 0), 0)
  const pct = (c: number) => (total ? (c * 100) / total : 0)
  // onlyActive: 1 thanh ngang chia màu theo tỉ lệ số mục của từng loại dữ liệu (rê chuột xem số + %)
  // nhãn nổi (absolute) trên đoạn đang rê chuột: tên loại + số + %, không đẩy layout
  let acc = 0
  const segs = active.map(p => {
    const c = counts?.[p.key] ?? 0
    const seg = { p, c, start: acc, w: pct(c) }
    acc += seg.w
    return seg
  })
  const h = segs.find(x => x.p.key === hov)
  const bar = (
    <div className="relative" onMouseLeave={() => setHov(null)}>
      <div className="flex h-2 w-full overflow-hidden rounded-full bg-current/10">
        {segs.map(({ p, c, w }) => (
          <span
            key={p.key}
            onMouseEnter={() => setHov(p.key)}
            aria-label={`${p.label}: ${c.toLocaleString('vi')} (${w.toFixed(1)}%)`}
            className={`h-full min-w-[2px] border-r border-white/60 last:border-r-0 transition-opacity ${hov && hov !== p.key ? 'opacity-40' : ''}`}
            style={{ width: `${w}%`, background: COLORS[p.key] ?? '#94a3b8' }}
          />
        ))}
      </div>
      {h && (
        <div
          className="pointer-events-none absolute bottom-full z-50 mb-1.5 flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-md bg-black/90 px-2 py-1 text-xs font-medium text-white shadow-lg"
          style={{ left: `${Math.min(80, Math.max(20, h.start + h.w / 2))}%` }}
        >
          <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: COLORS[h.p.key] ?? '#94a3b8' }} />
          {h.p.label}: <b className="tabular-nums">{h.c.toLocaleString('vi')}</b>
          <span className="tabular-nums opacity-70">({h.w.toFixed(1)}%)</span>
        </div>
      )}
    </div>
  )
  if (phone) {
    const hasMore = active.length > MAX
    const shown = hasMore ? active.slice(0, MAX - 1) : active.slice(0, MAX)
    const phoneMore = hasMore ? active.length - shown.length : 0
    const emptyCount = Math.max(0, MAX - shown.length - (phoneMore > 0 ? 1 : 0))
    return (
      <div className="flex flex-col gap-1">
        {bar}
        <div className="grid grid-cols-4 grid-rows-5 gap-x-1 gap-y-1.5 pt-0.5 justify-items-center">
          {shown.map(p => {
            const cnt = counts?.[p.key] ?? 0
            const fmt = cnt >= 1000 ? `${(cnt / 1000).toFixed(cnt >= 10000 ? 0 : 1)}k` : String(cnt)
            return (
              <div
                key={p.key}
                title={`${p.label}: ${cnt.toLocaleString('vi')} (${pct(cnt).toFixed(1)}%)`}
                className="relative flex h-6 w-6 items-center justify-center rounded-[6px] shadow-xs [&>svg]:h-6 [&>svg]:w-6"
              >
                {p.icon}
                {cnt > 0 && (
                  <span className="absolute -right-1 -top-1 rounded-full bg-slate-900/90 px-1 text-[8px] font-bold leading-[11px] text-white ring-1 ring-white/80 tabular-nums">
                    {fmt}
                  </span>
                )}
              </div>
            )
          })}
          {phoneMore > 0 && (
            <div
              title={active.slice(MAX - 1).map(p => `${p.label}: ${(counts?.[p.key] ?? 0).toLocaleString('vi')}`).join(', ')}
              className="flex h-6 w-6 items-center justify-center rounded-[6px] bg-current/10 text-[9px] font-bold opacity-80"
            >
              +{phoneMore}
            </div>
          )}
          {Array.from({ length: emptyCount }).map((_, idx) => (
            <div
              key={`empty-${idx}`}
              aria-hidden="true"
              className="h-6 w-6 rounded-[6px] border border-slate-200/70 bg-white/80 dark:border-white/10 dark:bg-white/10"
            />
          ))}
        </div>
      </div>
    )
  }
  if (onlyActive && visible.length === 0) {
    return (
      <div className="flex flex-col gap-1.5">
        {bar}
      <div className="flex h-7 items-center border-t border-current/10 pt-2 text-xs opacity-45">
        {L('Chưa có dữ liệu ứng dụng', 'No app data')}
      </div>
      </div>
    )
  }
  const grid = (
    <div
      className={
        onlyActive || layout === 'row'
          ? `flex items-center gap-2 border-t border-current/10 pt-2 ${onlyActive && !onPick ? 'flex-wrap gap-y-1.5' : 'flex-wrap gap-y-2.5'}`
          : 'grid gap-x-1 gap-y-1.5 justify-items-center border-t border-current/10 pt-2'
      }
      style={onlyActive || layout === 'row' ? undefined : { gridTemplateColumns: 'repeat(15, minmax(0, 1fr))' }}
    >
      {visible.map(p => {
        const cnt = counts?.[p.key] ?? 0
        const fmt = cnt >= 1000 ? `${(cnt / 1000).toFixed(cnt >= 10000 ? 0 : 1)}k` : String(cnt)
        return (
          <span
            key={p.key}
            title={`${p.label}: ${cnt.toLocaleString('vi')}${onlyActive ? ` (${pct(cnt).toFixed(1)}%)` : ''}`}
            {...(onPick ? { role: 'button', tabIndex: 0, onClick: () => onPick(p.key, p.label), onKeyDown: (e: { key: string; preventDefault: () => void }) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(p.key, p.label) } } } : {})}
            className={`inline-flex shrink-0 items-center gap-1 rounded ${onPick ? 'cursor-pointer' : ''} ${picked === p.key ? 'ring-2 ring-[#0284c7] ring-offset-1' : ''} ${
              cnt === 0 ? 'opacity-40 grayscale-[40%]' : ''
            }`}
          >
            <span className="flex h-4 w-4 items-center justify-center [&>svg]:h-4 [&>svg]:w-4">{p.icon}</span>
            {cnt > 0 && <span className="font-mono text-xs tabular-nums text-slate-500">{fmt}</span>}
          </span>
        )
      })}
      {more > 0 && (
        <span title={active.slice(MAX).map(p => `${p.label}: ${(counts?.[p.key] ?? 0).toLocaleString('vi')}`).join(', ')}
          className="shrink-0 rounded px-1 text-xs font-semibold opacity-70">+{more}</span>
      )}
    </div>
  )
  return onlyActive ? (
    <div className="flex flex-col gap-1.5">
      {bar}
      {grid}
    </div>
  ) : grid
}
