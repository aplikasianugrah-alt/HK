import { useEffect, useState } from 'react'
import {
  Activity, AlertTriangle, ArrowDownRight, ArrowUpRight, Bell, CalendarDays, Camera, Check, CheckCheck,
  ChevronRight, ClipboardList, Clock3, CloudSun, DoorOpen, House, LayoutDashboard, MapPin,
  Megaphone, MoreHorizontal, Plus, Search, Settings2, ShieldCheck, Sparkles, Upload as UploadIcon, Users, X, UserPlus,
  Image as ImageIcon, Pencil, SlidersHorizontal, Copy, KeyRound,
} from 'lucide-react'
import { API_BASE, api, apiBlob, compressAndWatermark } from './api.js'
import { mergeScheduleBlocks, normalizeName, parseScheduleWorkbook, SHIFT_DEFINITIONS, summarizeScheduleBlock } from './scheduleImport.js'

const navigation = [
  { label: 'Ringkasan', icon: LayoutDashboard },
  { label: 'Tugas harian', icon: ClipboardList, count: '3' },
  { label: 'Jadwal shift', icon: CalendarDays },
  { label: 'Monitoring', icon: Activity },
  { label: 'Laporan', icon: CheckCheck },
  { label: 'Pengaturan', icon: Settings2 },
]

const initialTasks = [
  { id: 1, title: 'Lobby & area resepsionis', area: 'Mini Plaza · Lantai 1', assignee: 'Nadia Putri', time: '08:00 – 10:00', status: 'Selesai', color: 'mint' },
  { id: 2, title: 'Toilet pengunjung', area: 'Mini Plaza · Lantai 1', assignee: 'Rizky Maulana', time: '10:00 – 11:30', status: 'Dikerjakan', color: 'blue' },
  { id: 3, title: 'Ruang keluarga', area: 'Rumah Dinas · Utama', assignee: 'Siti Aminah', time: '09:00 – 11:00', status: 'Belum mulai', color: 'gold' },
]

const notices = [
  { level: 'Mendesak', title: 'Persiapan kunjungan tamu VIP', text: 'Pastikan lobby dan ruang rapat siap sebelum pukul 10.30.', target: 'Mini Plaza', time: '08.12', tone: 'urgent' },
  { level: 'Hari ini', title: 'Pengecekan stok amenities', text: 'Lengkapi ulang pantry Rumah Dinas setelah istirahat.', target: 'Rumah Dinas', time: '07.45', tone: 'today' },
  { level: 'Info umum', title: 'Briefing sore dipindah', text: 'Briefing tim hari ini di area loading, pukul 15.30.', target: 'Semua tim', time: 'Kemarin', tone: 'info' },
]

const defaultPermissions = {
  owner: ['manage_accounts', 'manage_announcements', 'manage_schedule', 'view_monitoring', 'manage_monitoring', 'view_reports'],
  admin: ['manage_accounts', 'manage_announcements', 'manage_schedule', 'view_monitoring', 'manage_monitoring', 'view_reports'],
  petugas: ['view_reports'],
}
const permissionOptions = ['manage_accounts', 'manage_announcements', 'manage_schedule', 'view_monitoring', 'manage_monitoring', 'view_reports']
const demoAccounts = [
  { id: 'demo-owner', name: 'Nadia Putri', username: 'nadia.owner', role: 'owner', active: true },
  { id: 'demo-admin', name: 'Rizky Maulana', username: 'rizky.admin', role: 'admin', active: true },
  { id: 'demo-staff-1', name: 'Siti Aminah', username: 'siti.aminah', role: 'petugas', active: true },
  { id: 'demo-staff-2', name: 'Ahmad Fauzi', username: 'ahmad.fauzi', role: 'petugas', active: false },
]

function getCached(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) || fallback } catch { return fallback }
}

function breakStatus(group) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date())
  const current = Number(parts.find((part) => part.type === 'hour').value) * 60 + Number(parts.find((part) => part.type === 'minute').value)
  const start = group === 'A' ? 12 * 60 : 13 * 60
  return current >= start && current < start + 60 ? 'Istirahat' : 'Siaga'
}

function App() {
  const [active, setActive] = useState('Ringkasan')
  const [user, setUser] = useState(() => getCached('hk-user', { name: 'Nadia Putri', role: 'owner', initials: 'NP' }))
  const [tasks, setTasks] = useState(() => getCached('hk-tasks', initialTasks))
  const [announcements, setAnnouncements] = useState(() => getCached('hk-announcements', notices))
  const [announcementEditor, setAnnouncementEditor] = useState(undefined)
  const [reportTask, setReportTask] = useState(null)
  const [toast, setToast] = useState('')
  const [loading, setLoading] = useState(false)
  const [authOpen, setAuthOpen] = useState(Boolean(import.meta.env.VITE_API_BASE && !localStorage.getItem('hk-token')))
  const [monitoring, setMonitoring] = useState(null)
  const [inspectionOpen, setInspectionOpen] = useState(false)
  const [permissionData, setPermissionData] = useState(() => getCached('hk-permissions', { roles: defaultPermissions, options: permissionOptions }))
  const [settingsAccounts, setSettingsAccounts] = useState(() => getCached('hk-accounts', demoAccounts))
  const [accountCursor, setAccountCursor] = useState(null)
  const [accountsHasMore, setAccountsHasMore] = useState(false)
  const [settingsLoading, setSettingsLoading] = useState(false)
  const [accountEditor, setAccountEditor] = useState(undefined)
  const [issuedCode, setIssuedCode] = useState('')
  const [activationDemo, setActivationDemo] = useState(false)
  const [reports, setReports] = useState([])
  const [reportCursor, setReportCursor] = useState(null)
  const [reportsHasMore, setReportsHasMore] = useState(false)
  const [reportPickerOpen, setReportPickerOpen] = useState(false)
  const [showAllAnnouncements, setShowAllAnnouncements] = useState(false)
  const [scheduleData, setScheduleData] = useState(null)
  const [scheduleDate, setScheduleDate] = useState(() => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' }))
  const [scheduleLoading, setScheduleLoading] = useState(false)
  const [importedSchedule, setImportedSchedule] = useState(null)
  const [scheduleImportPreview, setScheduleImportPreview] = useState(null)
  const [scheduleImportBusy, setScheduleImportBusy] = useState(false)
  const [remindersEnabled, setRemindersEnabled] = useState(() => localStorage.getItem('hk-reminders') === '1')
  const todayLabel = new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' }).format(new Date())
  const todayShort = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', timeZone: 'Asia/Jakarta' }).format(new Date()).replace('.', '').toUpperCase()

  useEffect(() => {
    localStorage.setItem('hk-tasks', JSON.stringify(tasks))
    localStorage.setItem('hk-announcements', JSON.stringify(announcements))
  }, [tasks, announcements])

  useEffect(() => {
    localStorage.setItem('hk-accounts', JSON.stringify(settingsAccounts))
  }, [settingsAccounts])

  useEffect(() => {
    if (!localStorage.getItem('hk-token')) return undefined
    let alive = true
    Promise.all([api('/tasks').catch(() => null), api('/announcements').catch(() => null), api('/auth/me').catch(() => null), api('/settings/permissions').catch(() => null)])
      .then(([taskData, noticeData, profile, access]) => {
        if (!alive) return
        if (taskData?.items) setTasks(taskData.items)
        if (noticeData?.items) setAnnouncements(noticeData.items)
        if (profile?.user) setUser(profile.user)
        if (access) setPermissionData(access)
      })
    return () => { alive = false }
  }, [])

  useEffect(() => {
    const handleExpired = () => {
      setUser({ name: 'Pengguna', role: 'petugas', initials: 'PG' })
      setAuthOpen(true)
      showToast('Sesi berakhir. Silakan masuk kembali.')
    }
    window.addEventListener('hk:session-expired', handleExpired)
    return () => window.removeEventListener('hk:session-expired', handleExpired)
  }, [])

  useEffect(() => {
    if (!localStorage.getItem('hk-token')) return
    if (active === 'Pengaturan') {
      setSettingsLoading(true)
      Promise.all([api('/accounts?limit=50').catch(() => null), api('/settings/permissions').catch(() => null)])
        .then(([accountData, access]) => {
          if (accountData) { setSettingsAccounts(accountData.items); setAccountCursor(accountData.nextBefore); setAccountsHasMore(Boolean(accountData.nextBefore)) }
          if (access) setPermissionData(access)
        }).finally(() => setSettingsLoading(false))
    }
    if (active === 'Laporan') loadReports(true)
    if (active === 'Jadwal shift') {
      loadSchedule(scheduleDate)
      loadImportedSchedule(scheduleDate.slice(0, 7))
    }
  }, [active, scheduleDate])

  useEffect(() => {
    if (active !== 'Monitoring' || !localStorage.getItem('hk-token')) return
    api('/monitoring').then(setMonitoring).catch(() => setMonitoring(null))
  }, [active, tasks])

  useEffect(() => {
    if (!remindersEnabled || typeof window === 'undefined' || !('Notification' in window)) return undefined
    const checkReminders = () => {
      const now = new Date()
      const date = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' })
      const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now)
      const currentMinutes = Number(parts.find((part) => part.type === 'hour').value) * 60 + Number(parts.find((part) => part.type === 'minute').value)
      tasks.forEach((task) => {
        const start = String(task.time || '').split(/[–-]/)[0].trim()
        if (!/^\d{2}:\d{2}$/.test(start)) return
        const [hours, minutes] = start.split(':').map(Number)
        const taskMinutes = hours * 60 + minutes
        const key = `hk-reminder:${date}:${task.id}:${start}`
        if (currentMinutes < taskMinutes || currentMinutes > taskMinutes + 1 || localStorage.getItem(key)) return
        localStorage.setItem(key, '1')
        const title = `Tugas dimulai: ${task.title}`
        if (Notification.permission === 'granted') new Notification(title, { body: `${task.area} · ${task.time}`, tag: key, icon: '/favicon.svg' })
        playReminderTone()
      })
    }
    checkReminders()
    const timer = window.setInterval(checkReminders, 30_000)
    return () => window.clearInterval(timer)
  }, [remindersEnabled, tasks])

  const loadSchedule = async (date = scheduleDate) => {
    if (!localStorage.getItem('hk-token')) return
    setScheduleLoading(true)
    try {
      setScheduleData(await api(`/schedules?date=${encodeURIComponent(date)}`))
    } catch (error) {
      showToast(error.message || 'Jadwal tidak dapat dimuat')
      setScheduleData(null)
    } finally { setScheduleLoading(false) }
  }

  const loadImportedSchedule = async (month = scheduleDate.slice(0, 7)) => {
    if (!localStorage.getItem('hk-token')) return
    try { setImportedSchedule(await api(`/schedule-imports?month=${encodeURIComponent(month)}`)) } catch { setImportedSchedule(null) }
  }

  const prepareScheduleImport = async (file) => {
    if (!file) return
    setScheduleImportBusy(true)
    try {
      const parsed = parseScheduleWorkbook(await file.arrayBuffer(), file.name)
      const accounts = localStorage.getItem('hk-token')
        ? (await api('/accounts?limit=100')).items
        : settingsAccounts
      const selectedMonth = parsed.months[0] || ''
      const block = selectedMonth ? mergeScheduleBlocks(parsed, selectedMonth) : { month: '', people: [], entries: [] }
      setScheduleImportPreview({ ...parsed, accounts, selectedMonth, block })
    } catch (error) {
      showToast(error.message || 'File Excel tidak dapat dibaca')
    } finally { setScheduleImportBusy(false) }
  }

  const selectScheduleImportMonth = (month) => {
    if (!scheduleImportPreview) return
    setScheduleImportPreview((current) => ({ ...current, selectedMonth: month, block: mergeScheduleBlocks(current, month) }))
  }

  const publishScheduleImport = async () => {
    if (!scheduleImportPreview?.block?.month) return
    const { block, accounts, fileName } = scheduleImportPreview
    const accountMap = new Map(accounts.map((account) => [normalizeName(account.name), account]))
    const missing = block.people.filter((person) => !accountMap.has(normalizeName(person.name)))
    if (missing.length) { showToast(`Akun belum ditemukan: ${missing.slice(0, 2).map((person) => person.name).join(', ')}`); return }
    setScheduleImportBusy(true)
    try {
      const rows = block.entries.map((entry) => {
        const account = accountMap.get(entry.employeeKey)
        const shift = SHIFT_DEFINITIONS[entry.code]
        return { date: entry.date, accountId: account.id, position: entry.position, code: entry.code, shiftStart: shift.start, shiftEnd: shift.end, status: shift.status }
      })
      if (!localStorage.getItem('hk-token')) {
        setImportedSchedule({ import: { work_month: block.month, source_name: fileName, status: 'published' }, items: rows.map((row) => ({ ...row, name: accountMap.get(normalizeName(block.entries.find((entry) => entry.date === row.date)?.employeeName || ''))?.name || 'Demo' })) })
        showToast('Jadwal Excel berhasil dipratinjau')
      } else {
        const result = await api('/schedule-imports', { method: 'POST', body: JSON.stringify({ month: block.month, sourceName: fileName, rows }) })
        await loadImportedSchedule(block.month)
        await loadSchedule(scheduleDate)
        if (block.month === scheduleDate.slice(0, 7)) {
          const taskResult = await api('/tasks').catch(() => null)
          if (taskResult?.items) setTasks(taskResult.items)
        }
        showToast(`Jadwal dipublikasikan · ${result.tasksCreated || 0} tugas dibuat`)
      }
      setScheduleImportPreview(null)
    } catch (error) { showToast(error.message || 'Jadwal Excel gagal dipublikasikan') } finally { setScheduleImportBusy(false) }
  }

  const completeTask = async (task) => {
    await updateTaskStatus(task, 'Selesai')
  }

  const updateTaskStatus = async (task, status) => {
    const preview = !import.meta.env.VITE_API_BASE && !localStorage.getItem('hk-token')
    try {
      if (!preview) await api(`/tasks/${task.id}`, { method: 'PATCH', body: JSON.stringify({ status }) })
    } catch (error) {
      showToast(error.message || 'Status tugas gagal diperbarui')
      return
    }
    setTasks((current) => current.map((item) => item.id === task.id ? { ...item, status } : item))
    showToast(status === 'Selesai' ? 'Tugas ditandai selesai' : status === 'Dikerjakan' ? 'Tugas dimulai' : 'Tugas ditandai tidak dikerjakan')
  }

  const requestReport = (task = null) => {
    if (task) { setReportTask(task); return }
    const openTasks = tasks.filter((item) => item.status !== 'Selesai')
    if (openTasks.length === 1) setReportTask(openTasks[0])
    else if (openTasks.length) setReportPickerOpen(true)
    else showToast('Tidak ada tugas yang bisa dilaporkan')
  }

  const logout = () => {
    localStorage.removeItem('hk-token')
    localStorage.removeItem('hk-user')
    setUser({ name: 'Pengguna', role: 'petugas', initials: 'PG' })
    setAuthOpen(Boolean(import.meta.env.VITE_API_BASE))
    setScheduleData(null)
    setReports([])
    showToast('Anda sudah keluar')
  }

  const playReminderTone = () => {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext
    if (!AudioContextClass) return
    const context = new AudioContextClass()
    const oscillator = context.createOscillator()
    const gain = context.createGain()
    oscillator.type = 'sine'
    oscillator.frequency.value = 880
    gain.gain.setValueAtTime(0.0001, context.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.18, context.currentTime + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.42)
    oscillator.connect(gain).connect(context.destination)
    oscillator.start()
    oscillator.stop(context.currentTime + 0.45)
    oscillator.addEventListener('ended', () => context.close())
  }

  const enableReminders = async () => {
    if (!('Notification' in window)) { showToast('Browser ini belum mendukung notifikasi'); return }
    const permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission
    if (permission !== 'granted') { showToast('Izin notifikasi belum diberikan'); return }
    localStorage.setItem('hk-reminders', '1')
    setRemindersEnabled(true)
    playReminderTone()
    showToast('Pengingat tugas aktif')
  }

  const saveAnnouncement = async (values) => {
    const id = announcementEditor?.id
    try {
      const saved = await api(id ? `/announcements/${id}` : '/announcements', {
        method: id ? 'PUT' : 'POST', body: JSON.stringify(values),
      })
      setAnnouncements((current) => id ? current.map((item) => item.id === id ? { ...item, ...saved } : item) : [{ ...saved, time: 'Baru saja' }, ...current])
    } catch (error) {
      if (localStorage.getItem('hk-token')) { showToast(error.message || 'Pengumuman tidak dapat disimpan'); return }
      const local = { ...announcementEditor, ...values, id: id || `local-${Date.now()}`, time: 'Baru saja', level: ({ mendesak: 'Mendesak', utama: 'Utama', hari_ini: 'Hari ini', info_umum: 'Info umum' })[values.priority], text: values.body, target: values.target, tone: values.priority === 'mendesak' ? 'urgent' : values.priority === 'hari_ini' ? 'today' : 'info' }
      setAnnouncements((current) => id ? current.map((item) => item.id === id ? local : item) : [local, ...current])
    }
    setAnnouncementEditor(undefined)
    showToast('Pengumuman tersimpan')
  }

  const deactivateAnnouncement = async (item) => {
    if (item.id && !item.id.startsWith('local-')) {
      try { await api(`/announcements/${item.id}`, { method: 'DELETE' }) } catch { showToast('Gagal menonaktifkan pengumuman'); return }
    }
    setAnnouncements((current) => current.filter((entry) => entry.id !== item.id && entry.title !== item.title))
    showToast('Pengumuman dinonaktifkan')
  }

  const authenticateUser = async (mode, values) => {
    const data = await api(mode === 'login' ? '/auth/login' : '/auth/activate', { method: 'POST', body: JSON.stringify(values) })
    localStorage.setItem('hk-token', data.token)
    localStorage.setItem('hk-user', JSON.stringify(data.user))
    setUser({ ...data.user, initials: data.user.name.split(' ').map((part) => part[0]).slice(0, 2).join('').toUpperCase() })
    setAuthOpen(false)
    showToast(mode === 'login' ? 'Berhasil masuk' : 'Akun berhasil diaktifkan')
    const [taskData, noticeData, access] = await Promise.all([api('/tasks').catch(() => null), api('/announcements').catch(() => null), api('/settings/permissions').catch(() => null)])
    if (taskData?.items) setTasks(taskData.items)
    if (noticeData?.items) setAnnouncements(noticeData.items)
    if (access) setPermissionData(access)
  }

  const issueActivationCode = async (role) => {
    if (!localStorage.getItem('hk-token') && !import.meta.env.VITE_API_BASE) {
      const bytes = crypto.getRandomValues(new Uint8Array(8))
      const code = `HK-${[...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase()}`
      setIssuedCode(code)
      setActivationDemo(true)
      return { code, role }
    }
    const result = await api('/accounts/activation-codes', { method: 'POST', body: JSON.stringify({ role }) })
    setIssuedCode(result.code)
    setActivationDemo(false)
    setAccountEditor(undefined)
    return result
  }

  const createActivationCode = async () => {
    try {
      const role = user.role === 'owner' ? window.prompt('Role akun baru: petugas atau admin', 'petugas') : 'petugas'
      if (!['petugas', 'admin'].includes(role)) return
      await issueActivationCode(role)
    } catch (error) { showToast(error.message) }
  }

  const loadMoreAccounts = async () => {
    if (!accountCursor) return
    try {
      const result = await api(`/accounts?limit=50&before=${encodeURIComponent(accountCursor)}`)
      setSettingsAccounts((current) => [...current, ...result.items])
      setAccountCursor(result.nextBefore)
      setAccountsHasMore(Boolean(result.nextBefore))
    } catch (error) { showToast(error.message) }
  }

  const saveAccount = async (values) => {
    try {
      if (!localStorage.getItem('hk-token') && !import.meta.env.VITE_API_BASE) {
        if (accountEditor?.id) {
          setSettingsAccounts((current) => current.map((account) => account.id === accountEditor.id ? { ...account, ...values } : account))
          setAccountEditor(undefined)
          showToast('Akun demo diperbarui')
        } else {
          await issueActivationCode(values.role)
          setAccountEditor(undefined)
        }
        return
      }
      if (accountEditor?.id) {
        const account = await api(`/accounts/${accountEditor.id}`, { method: 'PATCH', body: JSON.stringify(values) })
        setSettingsAccounts((current) => current.map((item) => item.id === account.id ? { ...item, ...account } : item))
        showToast('Akun diperbarui')
      } else {
        await issueActivationCode(values.role)
      }
      setAccountEditor(undefined)
    } catch (error) { showToast(error.message || 'Pengaturan akun gagal disimpan') }
  }

  const saveRolePermissions = async (role, selected) => {
    try {
      if (!localStorage.getItem('hk-token') && !import.meta.env.VITE_API_BASE) {
        const next = { ...permissionData, roles: { ...permissionData.roles, [role]: selected } }
        setPermissionData(next)
        localStorage.setItem('hk-permissions', JSON.stringify(next))
        showToast(`Hak akses ${role} diperbarui`)
        return
      }
      const result = await api(`/settings/permissions/${role}`, { method: 'PUT', body: JSON.stringify({ permissions: selected }) })
      setPermissionData(result)
      showToast(`Hak akses ${role} diperbarui`)
    } catch (error) { showToast(error.message || 'Hak akses tidak dapat disimpan') }
  }

  const loadReports = async (reset = false) => {
    try {
      const query = reset ? '?limit=24' : `?limit=24&before=${encodeURIComponent(reportCursor || '')}`
      const result = await api(`/reports${query}`)
      setReports((current) => reset ? result.items : [...current, ...result.items])
      setReportCursor(result.nextBefore)
      setReportsHasMore(Boolean(result.nextBefore))
    } catch (error) { showToast(error.message || 'Riwayat foto tidak dapat dimuat') }
  }

  const saveInspection = async (values) => {
    try {
      await api('/area-checks', { method: 'POST', body: JSON.stringify(values) })
      setMonitoring(await api('/monitoring'))
      setInspectionOpen(false)
      showToast('Hasil inspeksi kebersihan tersimpan')
    } catch (error) { showToast(error.message || 'Inspeksi tidak dapat disimpan') }
  }

  const createSchedule = async ({ date = scheduleDate, shiftStart = '07:00', shiftEnd = '15:00' } = {}) => {
    try {
      const preview = !import.meta.env.VITE_API_BASE && !localStorage.getItem('hk-token')
      if (preview) {
        const staff = demoAccounts.filter((account) => account.role === 'petugas' && account.active)
        setScheduleData({ schedule: { date, shiftStart, shiftEnd, breaks: { A: '12:00', B: '13:00' } }, groups: staff.map((account, index) => ({ accountId: account.id, name: account.name, group: index % 2 ? 'B' : 'A', area: index ? 'rumah_dinas' : 'mini_plaza' })) })
        showToast('Jadwal demo tersimpan')
        return
      }
      const result = await api('/accounts')
      const staff = result.items.filter((account) => account.role === 'petugas' && account.active)
      if (!staff.length) { showToast('Aktifkan akun petugas sebelum menyusun jadwal'); return }
      const editing = Boolean(scheduleData?.schedule)
      await api(editing ? `/schedules/${encodeURIComponent(date)}` : '/schedules', { method: editing ? 'PUT' : 'POST', body: JSON.stringify({
        date, shiftStart, shiftEnd,
        assignments: staff.map((account, index) => ({ accountId: account.id, group: index % 2 ? 'B' : 'A', area: index < Math.ceil(staff.length * 0.75) ? 'mini_plaza' : 'rumah_dinas' })),
      }) })
      await loadSchedule(date)
      if (date === new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' })) {
        const taskResult = await api('/tasks')
        if (taskResult.items) setTasks(taskResult.items)
      }
      showToast('Jadwal tersimpan, tugas dibagikan otomatis')
    } catch (error) { showToast(error.message || 'Tidak dapat menyimpan jadwal') }
  }

  const showToast = (message) => {
    setToast(message)
    window.setTimeout(() => setToast(''), 2600)
  }

  const submitReport = async (file) => {
    if (!file || !reportTask) return
    setLoading(true)
    try {
      let location = ''
      if (navigator.geolocation) {
        const position = await new Promise((resolve) => navigator.geolocation.getCurrentPosition(resolve, () => resolve(null), { timeout: 3500, maximumAge: 30000 }))
        if (position) location = `${position.coords.latitude.toFixed(5)}, ${position.coords.longitude.toFixed(5)}`
      }
      const now = new Date()
      const image = await compressAndWatermark(file, {
        date: now.toLocaleDateString('id-ID'), time: now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
        name: user.name, shift: 'Pagi', group: reportTask.group ? `Grup ${reportTask.group} · ${reportTask.group === 'A' ? '12:00' : '13:00'}` : 'Grup A · 12:00', area: reportTask.area, location,
      })
      const form = new FormData()
      form.append('photo', image)
      form.append('taskId', reportTask.id)
      form.append('area', reportTask.area)
      form.append('location', location)
      await api('/reports', { method: 'POST', body: form })
      setTasks((current) => current.map((item) => item.id === reportTask.id ? { ...item, status: 'Selesai' } : item))
      setReportTask(null)
      showToast('Laporan foto berhasil dikirim')
    } catch (error) {
      showToast(error.message || 'Foto sudah diproses, tetapi belum tersambung ke server')
    } finally { setLoading(false) }
  }

  const previewManager = !import.meta.env.VITE_API_BASE && !localStorage.getItem('hk-token')
  const canManage = previewManager || (Boolean(localStorage.getItem('hk-token')) && ['owner', 'admin'].includes(user.role.toLowerCase()))
  const activePermissions = permissionData?.roles?.[user.role.toLowerCase()] || []
  const canManageAccounts = previewManager || user.role.toLowerCase() === 'owner' || activePermissions.includes('manage_accounts')
  const canManageAnnouncements = previewManager || user.role.toLowerCase() === 'owner' || activePermissions.includes('manage_announcements')
  const canManageSchedule = previewManager || user.role.toLowerCase() === 'owner' || activePermissions.includes('manage_schedule')
  const canViewMonitoring = previewManager || user.role.toLowerCase() === 'owner' || activePermissions.includes('view_monitoring')
  const view = active === 'Monitoring' ? <Monitoring tasks={tasks} data={monitoring} onInvite={createActivationCode} canManage={canManage} onInspect={() => setInspectionOpen(true)} />
    : active === 'Jadwal shift' ? <Schedule data={scheduleData} importedSchedule={importedSchedule} loading={scheduleLoading} date={scheduleDate} onDateChange={setScheduleDate} onCreate={createSchedule} canManage={canManageSchedule} onImportFile={prepareScheduleImport} importPreview={scheduleImportPreview} importBusy={scheduleImportBusy} onSelectImportMonth={selectScheduleImportMonth} onPublishImport={publishScheduleImport} />
      : active === 'Tugas harian' ? <Tasks tasks={tasks} onComplete={completeTask} onStatus={updateTaskStatus} onReport={requestReport} />
        : active === 'Laporan' ? <Reports reports={reports} tasks={tasks} onReport={() => requestReport()} onLoadMore={() => loadReports(false)} hasMore={reportsHasMore} />
          : active === 'Pengaturan' ? <AccountSettings user={user} accounts={settingsAccounts} loading={settingsLoading} canManage={canManageAccounts} isOwner={user.role.toLowerCase() === 'owner'} permissions={permissionData?.roles || {}} options={permissionData?.options || []} hasMore={accountsHasMore} onAdd={() => setAccountEditor(null)} onEdit={setAccountEditor} onMore={loadMoreAccounts} onSavePermissions={saveRolePermissions} onSaveAccount={saveAccount} />
            : <Dashboard tasks={tasks} announcements={announcements} monitoring={monitoring} showAllAnnouncements={showAllAnnouncements} onToggleAnnouncements={() => setShowAllAnnouncements((value) => !value)} onComplete={completeTask} onStatus={updateTaskStatus} onReport={requestReport} canManage={canManageAnnouncements} onAddAnnouncement={() => setAnnouncementEditor(null)} onEditAnnouncement={setAnnouncementEditor} onDeactivateAnnouncement={deactivateAnnouncement} />

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><img className="brand-logo" src="/logo-anugrah-grup.png" alt="Team Pembersih Anugrah Grup" /></div>
        <div className="property-switch"><div className="property-icon"><House size={17} /></div><div><small>LOKASI AKTIF</small><strong>Mini Plaza <ChevronRight size={14} /></strong></div><span className="online-dot" /></div>
        <p className="nav-caption">MENU UTAMA</p>
        <nav className="main-nav" aria-label="Navigasi utama">
          {navigation.filter(({ label }) => label !== 'Monitoring' || canViewMonitoring).map(({ label, icon: Icon, count }) => <button key={label} aria-label={label} title={label} className={`nav-item ${active === label ? 'selected' : ''}`} onClick={() => setActive(label)}>
            <Icon size={18} strokeWidth={1.8} /><span>{label}</span>{count && <b>{tasks.filter((task) => task.status !== 'Selesai').length || count}</b>}
          </button>)}
        </nav>
        <div className="sidebar-bottom">
          <div className="pattern-tile"><div className="pattern-art"><span /><span /><span /><span /><span /></div><p>RAPI, BERSIH,<br /><b>SIAP MENYAMBUT.</b></p></div>
          <button className={`nav-item settings-link ${active === 'Pengaturan' ? 'selected' : ''}`} onClick={() => localStorage.getItem('hk-token') || previewManager ? setActive('Pengaturan') : setAuthOpen(true)}><Settings2 size={18} /><span>Pengaturan</span></button>
          <div className="sidebar-footer"><span className="status-ring" />Sistem berjalan normal <span>v1.0</span></div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar"><div className="mobile-greeting"><strong>Halo, {user.name.split(' ')[0]}!</strong><span>Hari ini, {todayLabel}</span></div><div className="breadcrumbs"><span>Team Pembersih Anugrah Grup</span><ChevronRight size={14} /><strong>{active}</strong></div><div className="top-actions">
          <button className="icon-button search-button" aria-label="Cari" onClick={() => showToast('Pencarian segera tersedia')}><Search size={18} /></button>
          <button className={`icon-button notification-button ${remindersEnabled ? 'is-enabled' : ''}`} aria-label="Aktifkan pengingat tugas" title={remindersEnabled ? 'Pengingat tugas aktif' : 'Aktifkan pengingat tugas'} onClick={enableReminders}><Bell size={18} /><i /></button>
          <div className="top-divider" /><button className="profile-button" aria-label={`Selamat datang, ${user.name}. ${user.role}`} onClick={() => localStorage.getItem('hk-token') ? showToast(`Masuk sebagai ${user.role}`) : setAuthOpen(true)}><span className="avatar">{user.photoUrl ? <img src={user.photoUrl} alt="" /> : user.initials || user.name.slice(0, 2).toUpperCase()}</span><span className="profile-copy"><strong>Selamat datang, {user.name.split(' ')[0]}</strong><small>{user.role[0].toUpperCase() + user.role.slice(1)} · Shift pagi</small></span><ChevronRight size={15} /></button>{localStorage.getItem('hk-token') && <button className="logout-button" aria-label="Keluar" title="Keluar" onClick={logout}><DoorOpen size={17} /><span>Keluar</span></button>}
        </div></header>
        <div className="page-content">
          <div className="page-heading"><div><div className="eyebrow"><span /> {todayLabel.toUpperCase()}</div><h1>{active === 'Ringkasan' ? `Pagi yang produktif, ${user.name.split(' ')[0]}.` : active}</h1><p>{active === 'Ringkasan' ? 'Berikut ringkasan operasional housekeeping hari ini.' : 'Pantau operasional housekeeping Mini Plaza dan Rumah Dinas.'}</p></div><div className="weather-chip"><CloudSun size={18} /><span>28°<small>Palembang</small></span><span className="weather-divider" /><span className="date-square">{todayShort.split(' ')[0]}<br /><small>{todayShort.split(' ').at(-1)}</small></span></div></div>
          {(active === 'Ringkasan' || active === 'Jadwal shift') && <div className="break-status-bar"><span>STATUS ISTIRAHAT SEKARANG</span><strong className={breakStatus('A') === 'Istirahat' ? 'resting' : ''}>Grup A <i /> {breakStatus('A')} <small>12.00–13.00</small></strong><strong className={breakStatus('B') === 'Istirahat' ? 'resting' : ''}>Grup B <i /> {breakStatus('B')} <small>13.00–14.00</small></strong></div>}
          {view}
          {active === 'Monitoring' && monitoring && <section className="panel live-detail"><div className="panel-heading"><div><div className="section-kicker">SINKRON DENGAN D1</div><h2>Ringkasan staf dan kebersihan</h2></div><div className="live-actions">{canManage && <><button className="add-notice" onClick={() => setInspectionOpen(true)}><Sparkles size={14} /> Inspeksi area</button><button className="add-notice" onClick={createActivationCode}><UserPlus size={14} /> Undang petugas</button></>}</div></div><div className="live-metrics"><span><b>{monitoring.completed}/{monitoring.taskCount}</b> tugas selesai</span><span><b>{monitoring.cleanliness ?? '—'}{monitoring.cleanliness == null ? '' : '%'}</b> skor kebersihan</span><span><b>{monitoring.staffOnDuty.length}</b> petugas terjadwal</span></div><div className="live-staff">{monitoring.staffOnDuty.map((staff) => <span key={staff.id}><i>{staff.name.split(' ').map((part) => part[0]).slice(0, 2).join('')}</i>{staff.name}<small>Grup {staff.group_name} · {staff.area === 'mini_plaza' ? 'Mini Plaza' : 'Rumah Dinas'}</small></span>)}</div><div className="inspection-results">{monitoring.checks.map((check) => <span key={`${check.area}-${check.zone}`}><b>{check.zone}</b><small>{check.area === 'mini_plaza' ? 'Mini Plaza' : 'Rumah Dinas'} · {check.score}% · {check.status.replace('_', ' ')}</small></span>)}</div></section>}
          <footer className="page-footer"><span>Team Pembersih Anugrah Grup <b>·</b> Mini Plaza & Rumah Dinas</span><span>Data diperbarui saat halaman dimuat <i /></span></footer>
        </div>
      </main>
      <nav className="bottom-nav" aria-label="Navigasi mobile">{[{ label: 'Beranda', icon: House, page: 'Ringkasan' }, { label: 'Tugas', icon: ClipboardList, page: 'Tugas harian' }, { label: 'Jadwal', icon: CalendarDays, page: 'Jadwal shift' }, { label: 'Laporan', icon: CheckCheck, page: 'Laporan' }, { label: 'Profil', icon: UserPlus, page: 'Pengaturan' }].map(({ label, icon: Icon, page }) => <button key={label} className={active === page ? 'current' : ''} onClick={() => page === 'Pengaturan' && !localStorage.getItem('hk-token') && !previewManager ? setAuthOpen(true) : setActive(page)}><Icon size={19} /><span>{label}</span></button>)}</nav>
      {reportPickerOpen && <TaskPickerModal tasks={tasks} onClose={() => setReportPickerOpen(false)} onSelect={(task) => { setReportPickerOpen(false); setReportTask(task) }} />}
      {reportTask && <ReportModal task={reportTask} busy={loading} onClose={() => setReportTask(null)} onSubmit={submitReport} />}
      {announcementEditor !== undefined && <AnnouncementModal item={announcementEditor} onClose={() => setAnnouncementEditor(undefined)} onSubmit={saveAnnouncement} />}
      {authOpen && <AuthModal onClose={() => setAuthOpen(false)} onSubmit={authenticateUser} />}
      {inspectionOpen && <InspectionModal onClose={() => setInspectionOpen(false)} onSubmit={saveInspection} />}
      {accountEditor !== undefined && <AccountModal account={accountEditor} canChangeRole={user.role.toLowerCase() === 'owner'} onClose={() => setAccountEditor(undefined)} onSubmit={saveAccount} />}
      {issuedCode && <ActivationCodeModal code={issuedCode} demo={activationDemo} onClose={() => setIssuedCode('')} />}
      {toast && <div className="toast"><Check size={16} />{toast}</div>}
    </div>
  )
}

function Dashboard({ tasks, announcements, monitoring, showAllAnnouncements, onToggleAnnouncements, onComplete, onStatus, onReport, canManage, onAddAnnouncement, onEditAnnouncement, onDeactivateAnnouncement }) {
  const finished = tasks.filter((task) => task.status === 'Selesai').length
  const inProgress = tasks.filter((task) => task.status === 'Dikerjakan').length
  const needsAttention = tasks.filter((task) => ['Belum mulai', 'Tidak dikerjakan'].includes(task.status)).length
  const staffCount = monitoring?.staffOnDuty?.length || new Set(tasks.map((task) => task.accountId || task.assignee)).size
  const readyAreas = monitoring?.checks?.filter((check) => check.status === 'bersih').length
  const totalAreas = monitoring?.checks?.length
  return <div className="dashboard-home">
    <section className="mobile-summary"><h2>Ringkasan Hari Ini</h2><div className="mobile-summary-grid"><article className="summary-complete"><CheckCheck className="summary-icon" /><span>Selesai</span><strong>{finished}</strong><small>dari {tasks.length} tugas</small></article><article className="summary-working"><Clock3 className="summary-icon" /><span>Berlangsung</span><strong>{inProgress}</strong><small>sedang dikerjakan</small></article><article className="summary-attention"><AlertTriangle className="summary-icon" /><span>Perlu perhatian</span><strong>{needsAttention}</strong><small>perlu ditindak</small></article></div></section>
    <section className="stats-grid">
      <article className="stat-card stat-progress"><div className="stat-head"><span>PROGRES HARI INI</span><span className="stat-icon"><Activity size={17} /></span></div><div className="stat-value">{finished}<small>/{tasks.length}</small><span className="stat-change neutral">hari ini</span></div><div className="progress-track"><i style={{ width: `${tasks.length ? finished / tasks.length * 100 : 0}%` }} /></div><div className="stat-foot">Tugas selesai <b>{tasks.length ? Math.round(finished / tasks.length * 100) : 0}%</b></div></article>
      <article className="stat-card"><div className="stat-head"><span>ANGGOTA BERTUGAS</span><span className="stat-icon peach"><Users size={17} /></span></div><div className="stat-value">{staffCount}<small> orang</small></div><div className="stat-foot">Jumlah petugas dari jadwal aktif</div></article>
      <article className="stat-card"><div className="stat-head"><span>AREA SIAP</span><span className="stat-icon gold"><Sparkles size={17} /></span></div><div className="stat-value">{readyAreas ?? '—'}<small>{totalAreas ? `/${totalAreas} area` : ' area'}</small><span className="stat-change neutral">inspeksi</span></div><div className="stat-foot">Data berdasarkan inspeksi terbaru</div></article>
    </section>
    <div className="dashboard-grid">
      <section className="panel task-panel"><div className="panel-heading"><div><div className="section-kicker">OPERASIONAL <span>·</span> HARI INI</div><h2>Tugas hari ini <em>{tasks.length}</em></h2></div><button className="text-action" onClick={() => document.querySelector('.nav-item:nth-child(2)')?.click()}>Lihat semua <ChevronRight size={15} /></button></div>
        <div className="task-list">{tasks.slice(0, 4).map((task) => <TaskRow key={task.id} task={task} onComplete={onComplete} onStatus={onStatus} onReport={onReport} />)}</div>
        <div className="shift-strip"><div className="shift-symbol"><Clock3 size={17} /></div><div><strong>Istirahat bergilir</strong><span>Grup A: 12.00 <b>·</b> Grup B: 13.00</span></div><div className="shift-live"><i /> Grup A siaga</div></div>
      </section>
      <section className="panel announcement-panel"><div className="panel-heading"><div><div className="section-kicker">PAPAN INFORMASI</div><h2>Pengumuman <span className="live-label">LIVE</span></h2></div>{canManage ? <button className="add-notice" onClick={onAddAnnouncement}><Plus size={14} /> Buat baru</button> : <button className="more-button" aria-label="Menu pengumuman"><MoreHorizontal size={19} /></button>}</div>
        <div className="announcement-list">{announcements.slice(0, showAllAnnouncements ? announcements.length : 3).map((item, index) => <article className="announcement" key={item.id || item.title}><div className={`notice-mark ${item.tone || 'info'}`}>{index === 0 ? <Megaphone size={15} /> : index === 1 ? <ClipboardList size={15} /> : <Bell size={15} />}</div><div className="notice-content"><div className="notice-meta"><span className={`priority ${item.tone || 'info'}`}>{item.level || item.priority}</span><time>{item.time || 'Aktif'}</time></div><h3>{item.title}</h3><p>{item.text || item.body}</p><div className="notice-target"><MapPin size={12} />{item.target}</div></div>{canManage && <div className="notice-admin-actions"><button onClick={() => onEditAnnouncement(item)} aria-label="Edit pengumuman">Edit</button><button onClick={() => onDeactivateAnnouncement(item)} aria-label="Nonaktifkan pengumuman">Nonaktifkan</button></div>}</article>)}</div>
        <button className="announcement-link" onClick={onToggleAnnouncements}>{showAllAnnouncements ? 'Ringkas pengumuman' : 'Semua pengumuman'} <ChevronRight size={15} /></button>
      </section>
    </div>
    <section className="quick-monitor"><div className="quick-icon"><ShieldCheck size={18} /></div><div><strong>{monitoring ? `${readyAreas || 0} area bersih` : 'Monitoring menunggu data'}</strong><span>{monitoring ? `${Math.max(0, (totalAreas || 0) - (readyAreas || 0))} area perlu pengecekan.` : 'Masuk untuk menyinkronkan data area.'}</span></div><div className="monitor-people"><small>{staffCount} petugas terjadwal</small></div><button aria-label="Buka monitoring" onClick={() => document.querySelector('.nav-item:nth-child(4)')?.click()}><ChevronRight size={18} /></button></section>
  </div>
}

function TaskRow({ task, onComplete, onStatus, onReport }) {
  return <article className="task-row"><div className={`task-symbol ${task.color || 'mint'}`}>{task.area?.includes('Rumah') ? <House size={17} /> : <DoorOpen size={17} />}</div><div className="task-main"><h3>{task.title}</h3><p>{task.area}</p><div className="task-assignee"><span className="avatar tiny">{task.assignee.split(' ').map((part) => part[0]).slice(0, 2).join('')}</span>{task.assignee}<span className="task-time"><Clock3 size={12} />{task.time}</span></div></div><div className="task-side"><span className={`task-status ${task.status === 'Selesai' ? 'done' : task.status === 'Dikerjakan' ? 'working' : 'waiting'}`}><i />{task.status}</span>{task.status === 'Selesai' ? <button className="done-check" aria-label="Sudah selesai"><Check size={16} /></button> : <div className="task-actions"><button className="task-more" aria-label="Laporkan tugas" onClick={() => onReport(task)}><Camera size={16} /></button>{onStatus && task.status === 'Belum mulai' && <button className="task-state-button" onClick={() => onStatus(task, 'Dikerjakan')}>Mulai</button>}{onStatus && task.status !== 'Selesai' && <button className="task-state-button muted" onClick={() => onStatus(task, 'Tidak dikerjakan')}>Lewati</button>}</div>}{task.status !== 'Selesai' && <button className="complete-hidden" onClick={() => onComplete(task)}>Selesai</button>}</div></article>
}

function Tasks({ tasks, onComplete, onStatus, onReport }) {
  const [filter, setFilter] = useState('semua')
  const [query, setQuery] = useState('')
  const visible = tasks.filter((task) => (filter === 'semua' || task.status === filter) && `${task.title} ${task.area} ${task.assignee}`.toLowerCase().includes(query.toLowerCase()))
  return <section className="panel full-panel"><div className="panel-heading"><div><div className="section-kicker">HARI INI <span>·</span> SHIFT AKTIF</div><h2>Daftar tugas <em>{visible.length}/{tasks.length}</em></h2></div><button className="primary-button" onClick={() => onReport()}><Camera size={16} /> Lapor foto</button></div><div className="task-filters"><input aria-label="Cari tugas" placeholder="Cari tugas, area, atau petugas" value={query} onChange={(event) => setQuery(event.target.value)} /><select aria-label="Filter status" value={filter} onChange={(event) => setFilter(event.target.value)}><option value="semua">Semua status</option><option value="Belum mulai">Belum mulai</option><option value="Dikerjakan">Dikerjakan</option><option value="Selesai">Selesai</option><option value="Tidak dikerjakan">Tidak dikerjakan</option></select></div><div className="task-list">{visible.length ? visible.map((task) => <TaskRow key={task.id} task={task} onComplete={onComplete} onStatus={onStatus} onReport={onReport} />) : <p className="empty-state">Tidak ada tugas yang cocok.</p>}</div></section>
}

function Monitoring({ tasks, data }) {
  const unfinished = tasks.filter((task) => task.status !== 'Selesai')
  const checks = data?.checks || []
  const cleanliness = data?.cleanliness
  const ready = checks.filter((check) => check.status === 'bersih').length
  return <><section className="monitor-banner"><div className="monitor-banner-icon"><Activity size={21} /></div><div><span>STATUS OPERASIONAL LIVE</span><h2>{data ? 'Data monitoring tersinkron' : 'Monitoring belum tersambung'}</h2><p>{data ? `Pembaruan berdasarkan data ${data.date}` : 'Masuk dan hubungkan Worker untuk melihat data operasional.'}</p></div><span className="live-pill"><i /> {data ? 'LIVE' : 'DEMO'}</span></section>
    <section className="stats-grid monitor-stats"><article className="stat-card"><div className="stat-head"><span>PEKERJAAN BELUM SELESAI</span><span className="stat-icon peach"><ClipboardList size={17} /></span></div><div className="stat-value">{data ? data.unfinished : unfinished.length}<small> tugas</small></div><div className="stat-foot">{unfinished.length ? 'Perlu tindak lanjut hari ini' : 'Semua pekerjaan sudah selesai'}</div></article><article className="stat-card"><div className="stat-head"><span>SKOR KEBERSIHAN</span><span className="stat-icon"><Sparkles size={17} /></span></div><div className="stat-value">{cleanliness ?? '—'}<small>{cleanliness == null ? '' : '%'}</small>{cleanliness != null && <span className="quality-badge">{cleanliness >= 85 ? 'Baik' : cleanliness >= 50 ? 'Perlu cek' : 'Rendah'}</span>}</div><div className="stat-foot">{checks.length ? `${ready} dari ${checks.length} area bersih` : 'Belum ada inspeksi'}</div></article><article className="stat-card"><div className="stat-head"><span>STAF YANG BERTUGAS</span><span className="stat-icon gold"><Users size={17} /></span></div><div className="stat-value">{data?.staffOnDuty?.length ?? '—'}<small> orang</small></div><div className="stat-foot">Berdasarkan jadwal aktif hari ini</div></article></section>
    <div className="dashboard-grid monitoring-grid"><section className="panel"><div className="panel-heading"><div><div className="section-kicker">TINDAK LANJUT</div><h2>Pekerjaan belum dikerjakan <em>{unfinished.length}</em></h2></div><span className="priority urgent">Hari ini</span></div>{unfinished.length ? <div className="task-list">{unfinished.map((task) => <TaskRow key={task.id} task={task} onComplete={() => {}} onReport={() => {}} />)}</div> : <p className="empty-state">Tidak ada pekerjaan tertunda.</p>}</section>
      <section className="panel"><div className="panel-heading"><div><div className="section-kicker">KEBERSIHAN AREA</div><h2>Inspeksi terbaru</h2></div></div>{checks.length ? <div className="cleanliness-list">{checks.map((check) => <div className="clean-row" key={`${check.area}-${check.zone}`}><div><span>{check.zone}</span><b className={check.score < 50 ? 'warn-text' : ''}>{check.status.replace('_', ' ')}</b></div><div className="mini-progress"><i style={{ width: `${check.score}%` }} /></div></div>)}</div> : <p className="empty-state">Belum ada hasil inspeksi.</p>}</section></div>
  </>
}

function Schedule({ data, importedSchedule, loading, date, onDateChange, onCreate, canManage, onImportFile, importPreview, importBusy, onSelectImportMonth, onPublishImport }) {
  const [shiftStart, setShiftStart] = useState(data?.schedule?.shiftStart || '07:00')
  const [shiftEnd, setShiftEnd] = useState(data?.schedule?.shiftEnd || '15:00')
  useEffect(() => {
    setShiftStart(data?.schedule?.shiftStart || '07:00')
    setShiftEnd(data?.schedule?.shiftEnd || '15:00')
  }, [data])
  const groups = data?.groups || []
  const importSummary = importPreview?.block ? summarizeScheduleBlock(importPreview.block, importPreview.accounts) : null
  const currentImported = importedSchedule?.items?.filter((item) => item.work_date === date) || []
  return <>
    <section className="panel schedule-import-panel">
      <div className="panel-heading"><div><div className="section-kicker">JADWAL BULANAN</div><h2>Upload jadwal Excel</h2><p>SPV cukup mengunggah jadwal bulanan untuk membagikan shift dan membuat tugas harian.</p></div>{canManage && <label className="primary-button upload-schedule-button"><UploadIcon size={16} />{importBusy ? 'Memproses...' : 'Pilih file Excel'}<input type="file" accept=".xlsx,.xls" onChange={(event) => onImportFile(event.target.files?.[0])} disabled={importBusy} /></label>}</div>
      {importPreview && <div className="schedule-import-preview"><div className="import-preview-head"><div><strong>Pratinjau {importPreview.fileName}</strong><span>{importPreview.blocks.length} blok jadwal · pilih bulan sebelum dipublikasikan</span></div>{importPreview.months.length > 1 && <select value={importPreview.selectedMonth} onChange={(event) => onSelectImportMonth(event.target.value)}>{importPreview.months.map((month) => <option key={month} value={month}>{month}</option>)}</select>}</div>{importSummary && <div className="import-summary"><span><b>{importSummary.matched}</b> nama cocok</span><span><b>{importSummary.unmatched.length}</b> nama belum cocok</span><span><b>{importSummary.working}</b> hari kerja</span><span><b>{importSummary.off}</b> hari libur/cuti</span></div>}{importSummary?.unmatched.length ? <div className="import-error"><strong>Akun belum ditemukan:</strong> {importSummary.unmatched.slice(0, 6).join(', ')}{importSummary.unmatched.length > 6 ? ' dan lainnya' : ''}</div> : <div className="import-success">Semua nama pada blok ini cocok dengan akun aktif.</div>}{importPreview.block?.errors?.length > 0 && <div className="import-error"><strong>Perlu diperiksa:</strong> {importPreview.block.errors.slice(0, 3).join(' ')}</div>}{importPreview.block?.warnings?.length > 0 && <div className="import-warning">{importPreview.block.warnings.slice(0, 2).join(' ')}</div>}<div className="import-code-legend">{Object.entries(SHIFT_DEFINITIONS).map(([code, shift]) => <span key={code}><b>{code}</b>{shift.label}</span>)}</div><button className="primary-button" onClick={onPublishImport} disabled={importBusy || !importSummary || importSummary.unmatched.length > 0 || importPreview.block?.errors?.length > 0}>{importBusy ? 'Mempublikasikan...' : 'Publikasikan jadwal'}</button></div>}
      {importedSchedule?.import && <div className="import-current"><span className="status-dot" />Jadwal aktif {importedSchedule.import.work_month} · {importedSchedule.import.source_name}</div>}
    </section>
    <div className="dashboard-grid schedule-grid"><section className="panel"><div className="panel-heading"><div><div className="section-kicker">JADWAL HARIAN</div><h2>Roster petugas</h2></div><label className="date-filter">Tanggal<input type="date" value={date} onChange={(event) => onDateChange(event.target.value)} /></label></div>{currentImported.length ? <div className="imported-day-list">{currentImported.map((item) => <article className={`imported-day-row ${item.status === 'off' ? 'is-off' : ''}`} key={`${item.account_id}-${item.work_date}`}><span className="shift-code">{item.shift_code}</span><div><strong>{item.name}</strong><small>{item.position || 'Petugas'} · {item.shift_label}</small></div><span>{item.status === 'working' ? `${item.shift_start} – ${item.shift_end}` : 'Tidak bertugas'}</span></article>)}</div> : loading ? <p className="empty-state">Memuat jadwal...</p> : data?.schedule ? <div>{['A', 'B'].map((group) => { const members = groups.filter((entry) => entry.group === group); return <div className="shift-card" key={group}><div className="shift-header"><span className={`shift-group group-${group.toLowerCase()}`}>{group}</span><div><strong>Grup {group}</strong><small>{members.length} petugas</small></div><span className="shift-state active-state"><i /> Siaga</span></div><div className="shift-times"><span><small>SHIFT</small><b>{data.schedule.shiftStart} – {data.schedule.shiftEnd}</b></span><span><small>ISTIRAHAT</small><b>{data.schedule.breaks[group]} – {group === 'A' ? '13:00' : '14:00'}</b></span></div><div className="staff-chips">{members.length ? members.map((member) => <span key={member.accountId}>{member.name} · {member.area === 'mini_plaza' ? 'Mini Plaza' : 'Rumah Dinas'}</span>) : <span>Belum ada petugas</span>}</div></div> })}</div> : <p className="empty-state">Belum ada jadwal untuk tanggal ini.</p>}{canManage && !data?.schedule && !currentImported.length && <form className="schedule-editor" onSubmit={(event) => { event.preventDefault(); onCreate({ date, shiftStart, shiftEnd }) }}><strong>Buat jadwal manual sementara</strong><div><label>Mulai<input type="time" value={shiftStart} onChange={(event) => setShiftStart(event.target.value)} /></label><label>Selesai<input type="time" value={shiftEnd} onChange={(event) => setShiftEnd(event.target.value)} /></label><button className="primary-button" type="submit"><CalendarDays size={15} /> Simpan jadwal</button></div></form>}</section><section className="panel roster-panel"><div className="panel-heading"><div><div className="section-kicker">PEMBAGIAN TUGAS</div><h2>Tugas hari ini</h2></div><span className="auto-label"><Sparkles size={13} /> OTOMATIS</span></div><p>{currentImported.length ? 'Tugas dibuat dari petugas yang memiliki shift kerja pada tanggal terpilih.' : 'Tugas akan muncul setelah jadwal Excel dipublikasikan.'}</p>{currentImported.filter((item) => item.status === 'working').length ? <>{['P', 'M', 'S'].map((code) => { const count = currentImported.filter((item) => item.shift_code === code).length; return <div className="roster-stat" key={code}><span>Shift {code}</span><b>{count} petugas</b><div className="mini-progress"><i style={{ width: `${Math.min(100, count * 20)}%` }} /></div><small>{SHIFT_DEFINITIONS[code].start} – {SHIFT_DEFINITIONS[code].end}</small></div> })}</> : <p className="empty-state">Belum ada petugas kerja pada tanggal ini.</p>}</section></div>
  </>
}

function AuthModal({ onClose, onSubmit }) {
  const [mode, setMode] = useState('login')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async (event) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    const form = new FormData(event.currentTarget)
    const values = mode === 'login'
      ? { username: form.get('username'), password: form.get('password') }
      : { code: form.get('code'), name: form.get('name'), username: form.get('username'), password: form.get('password') }
    try { await onSubmit(mode, values) } catch (submitError) { setError(submitError.message) } finally { setBusy(false) }
  }
  return <div className="modal-backdrop"><section className="report-modal"><div className="modal-heading"><div><span className="section-kicker">ANUGRAH GRUP · AKUN</span><h2>{mode === 'login' ? 'Selamat datang kembali' : 'Aktifkan akun'}</h2></div><button className="icon-button" onClick={onClose} aria-label="Tutup"><X size={19} /></button></div><div className="auth-tabs"><button className={mode === 'login' ? 'active' : ''} onClick={() => setMode('login')}>Masuk</button><button className={mode === 'activate' ? 'active' : ''} onClick={() => setMode('activate')}>Aktivasi petugas</button></div><form className="auth-form" onSubmit={submit}>{mode === 'activate' && <><label>Nama lengkap<input name="name" autoComplete="name" required minLength="2" /></label><label>Kode aktivasi<input name="code" autoComplete="off" required /></label></>}<label>Username<input name="username" autoComplete="username" required minLength="3" maxLength="32" /></label><label>Password<input name="password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required minLength="5" maxLength="128" /></label>{error && <p className="form-error">{error}</p>}<button className="primary-button auth-submit" disabled={busy}>{busy ? 'Memproses...' : mode === 'login' ? 'Masuk' : 'Aktifkan akun'}</button></form></section></div>
}

function AnnouncementModal({ item, onClose, onSubmit }) {
  const [busy, setBusy] = useState(false)
  const priority = item?.priority || (item?.tone === 'urgent' ? 'mendesak' : item?.tone === 'today' ? 'hari_ini' : 'info_umum')
  const target = ({ 'Semua tim': 'semua', 'Mini Plaza': 'mini_plaza', 'Rumah Dinas': 'rumah_dinas', 'Grup A · 12:00': 'grup_a', 'Grup B · 13:00': 'grup_b' })[item?.target] || item?.target || 'semua'
  const submit = async (event) => {
    event.preventDefault()
    setBusy(true)
    const form = new FormData(event.currentTarget)
    await onSubmit({ title: form.get('title'), body: form.get('body'), priority: form.get('priority'), target: form.get('target') })
    setBusy(false)
  }
  return <div className="modal-backdrop"><section className="report-modal"><div className="modal-heading"><div><span className="section-kicker">PAPAN INFORMASI</span><h2>{item ? 'Edit pengumuman' : 'Pengumuman baru'}</h2></div><button className="icon-button" onClick={onClose} aria-label="Tutup"><X size={19} /></button></div><form className="auth-form" onSubmit={submit}><label>Judul<input name="title" defaultValue={item?.title || ''} maxLength="140" required /></label><label>Isi pengumuman<textarea name="body" defaultValue={item?.body || item?.text || ''} maxLength="2000" rows="3" required /></label><label>Prioritas<select name="priority" defaultValue={priority}><option value="mendesak">Mendesak</option><option value="utama">Utama</option><option value="hari_ini">Prioritas hari ini</option><option value="info_umum">Info umum</option></select></label><label>Target<select name="target" defaultValue={target}><option value="semua">Semua</option><option value="mini_plaza">Mini Plaza</option><option value="rumah_dinas">Rumah Dinas</option><option value="grup_a">Grup A · 12:00</option><option value="grup_b">Grup B · 13:00</option></select></label><button className="primary-button auth-submit" disabled={busy}>{busy ? 'Menyimpan...' : 'Simpan pengumuman'}</button></form></section></div>
}

function InspectionModal({ onClose, onSubmit }) {
  const [busy, setBusy] = useState(false)
  const submit = async (event) => {
    event.preventDefault()
    setBusy(true)
    const form = new FormData(event.currentTarget)
    await onSubmit({ area: form.get('area'), zone: form.get('zone'), score: Number(form.get('score')), notes: form.get('notes') })
    setBusy(false)
  }
  return <div className="modal-backdrop"><section className="report-modal"><div className="modal-heading"><div><span className="section-kicker">MONITORING KEBERSIHAN</span><h2>Inspeksi area</h2></div><button className="icon-button" onClick={onClose} aria-label="Tutup"><X size={19} /></button></div><form className="auth-form" onSubmit={submit}><label>Lokasi<select name="area"><option value="mini_plaza">Mini Plaza</option><option value="rumah_dinas">Rumah Dinas</option></select></label><label>Nama area<input name="zone" placeholder="Contoh: Lobby lantai 1" maxLength="100" required /></label><label>Skor kebersihan (0–100)<input name="score" type="number" min="0" max="100" defaultValue="90" required /></label><label>Catatan<textarea name="notes" rows="3" maxLength="1000" placeholder="Catatan temuan atau tindak lanjut" /></label><button className="primary-button auth-submit" disabled={busy}>{busy ? 'Menyimpan...' : 'Simpan inspeksi'}</button></form></section></div>
}

const permissionLabels = {
  manage_accounts: 'Kelola akun dan aktivasi',
  manage_announcements: 'Kelola pengumuman',
  manage_schedule: 'Kelola jadwal dan pembagian tugas',
  view_monitoring: 'Lihat monitoring operasional',
  manage_monitoring: 'Catat inspeksi kebersihan',
  view_reports: 'Lihat laporan foto',
}

function AccountSettings({ user, accounts, loading, canManage, isOwner, permissions, options, hasMore, onAdd, onEdit, onMore, onSavePermissions }) {
  const [drafts, setDrafts] = useState(permissions)
  useEffect(() => setDrafts(permissions), [permissions])
  const toggle = (role, permission) => {
    const current = drafts[role] || []
    const next = current.includes(permission) ? current.filter((entry) => entry !== permission) : [...current, permission]
    setDrafts((value) => ({ ...value, [role]: next }))
    onSavePermissions(role, next)
  }
  return <div className="settings-page">
    <section className="settings-intro"><div className="settings-intro-icon"><Settings2 size={22} /></div><div><span className="section-kicker">PENGATURAN OPERASIONAL</span><h2>Akun dan akses</h2><p>Kelola aktivasi, data akun, dan hak akses tim dari satu tempat.</p></div><span className="settings-role">{user.role}</span></section>
    {!canManage ? <section className="panel access-denied"><ShieldCheck size={23} /><strong>Akses pengelolaan akun belum diaktifkan</strong><span>Minta Owner mengaktifkan permission untuk akun Anda.</span></section> : <>
      <section className="panel account-panel"><div className="panel-heading"><div><div className="section-kicker">DIREKTORI PENGGUNA</div><h2>Akun terdaftar <em>{accounts.length}</em></h2></div><button className="primary-button" onClick={onAdd}><UserPlus size={16} /> Tambah / aktivasi</button></div>
        {loading ? <p className="empty-state">Memuat daftar akun...</p> : accounts.length ? <div className="account-list">{accounts.map((account) => <article className="account-row" key={account.id}><span className="account-avatar">{account.photoUrl ? <img src={account.photoUrl} alt="" /> : account.name.split(' ').map((part) => part[0]).slice(0, 2).join('').toUpperCase()}</span><div className="account-copy"><strong>{account.name}</strong><span>@{account.username}</span></div><span className={`role-label role-${account.role}`}>{account.role}</span><span className={`account-active ${account.active ? 'is-active' : ''}`}><i />{account.active ? 'Aktif' : 'Nonaktif'}</span><button className="account-edit" onClick={() => onEdit(account)} aria-label={`Edit ${account.name}`}><Pencil size={16} /></button></article>)}</div> : <p className="empty-state">Belum ada akun selain akun Anda.</p>}
        {hasMore && <button className="load-more-accounts" onClick={onMore}>Muat 50 akun berikutnya <ChevronRight size={15} /></button>}
      </section>
      <section className="panel permission-panel"><div className="panel-heading"><div><div className="section-kicker">KONTROL AKSES</div><h2>Hak akses per role</h2></div><span className="permission-hint"><SlidersHorizontal size={14} /> Klik centang untuk mengatur</span></div>
        <div className="permission-matrix"><div className="permission-header"><span>IZIN OPERASIONAL</span><span>OWNER</span><span>ADMIN</span><span>PETUGAS</span></div>{options.map((permission) => <div className="permission-row" key={permission}><span>{permissionLabels[permission] || permission}</span>{['owner', 'admin', 'petugas'].map((role) => <label className={`permission-cell ${role === 'owner' ? 'fixed' : ''}`} key={role} aria-label={`${permissionLabels[permission]} untuk ${role}`}><input type="checkbox" checked={role === 'owner' || (drafts[role] || []).includes(permission)} disabled={role === 'owner' || !isOwner} onChange={() => toggle(role, permission)} /><span /></label>)}</div>)}</div>
      </section>
    </>}
  </div>
}

function AccountModal({ account, canChangeRole, onClose, onSubmit }) {
  const [busy, setBusy] = useState(false)
  const submit = async (event) => {
    event.preventDefault()
    setBusy(true)
    const form = new FormData(event.currentTarget)
    await onSubmit({ name: form.get('name'), username: form.get('username'), role: form.get('role') || account?.role || 'petugas', active: form.get('active') === 'on', password: form.get('password') || undefined })
    setBusy(false)
  }
  return <div className="modal-backdrop"><section className="report-modal"><div className="modal-heading"><div><span className="section-kicker">AKUN & AKTIVASI</span><h2>{account ? 'Edit akun' : 'Tambah akun baru'}</h2></div><button className="icon-button" onClick={onClose} aria-label="Tutup"><X size={19} /></button></div><form className="auth-form" onSubmit={submit}><label>Nama lengkap<input name="name" defaultValue={account?.name || ''} minLength="2" maxLength="100" required /></label><label>Username<input name="username" defaultValue={account?.username || ''} minLength="3" maxLength="32" required /></label><label>Role<select name="role" defaultValue={account?.role || 'petugas'} disabled={!canChangeRole || account?.role === 'owner'}><option value="petugas">Petugas</option><option value="admin">Admin</option></select></label>{account && <label>Password baru (opsional)<input name="password" type="password" minLength="5" maxLength="128" placeholder="Kosongkan jika tidak diubah" /></label>}{account && <label className="account-active-toggle"><input type="checkbox" name="active" defaultChecked={account.active} /> Akun aktif</label>}<button className="primary-button auth-submit" disabled={busy}>{busy ? 'Menyimpan...' : account ? 'Simpan perubahan' : 'Buat kode aktivasi'}</button></form></section></div>
}

function ActivationCodeModal({ code, demo, onClose }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => { await navigator.clipboard.writeText(code); setCopied(true) }
  return <div className="modal-backdrop"><section className="report-modal activation-modal"><div className="modal-heading"><div><span className="section-kicker">AKTIVASI SEKALI PAKAI</span><h2>Kode siap dibagikan</h2></div><button className="icon-button" onClick={onClose} aria-label="Tutup"><X size={19} /></button></div><p className="activation-description">{demo ? 'Kode simulasi untuk preview lokal. Hubungkan Worker untuk membuat kode yang dapat mengaktifkan akun.' : 'Berikan kode ini langsung kepada pemilik akun. Kode hanya dapat dipakai sekali dan kedaluwarsa dalam 24 jam.'}</p><code className="activation-code">{code}</code><button className="primary-button auth-submit" onClick={copy}><Copy size={15} />{copied ? 'Kode disalin' : 'Salin kode aktivasi'}</button></section></div>
}

function TaskPickerModal({ tasks, onClose, onSelect }) {
  const openTasks = tasks.filter((task) => task.status !== 'Selesai')
  return <div className="modal-backdrop" onClick={(event) => event.target === event.currentTarget && onClose()}><section className="report-modal"><div className="modal-heading"><div><span className="section-kicker">BUKTI PEKERJAAN</span><h2>Pilih tugas</h2></div><button className="icon-button" onClick={onClose} aria-label="Tutup"><X size={19} /></button></div><div className="task-picker-list">{openTasks.map((task) => <button className="task-picker-item" key={task.id} onClick={() => onSelect(task)}><strong>{task.title}</strong><span>{task.area} · {task.time}</span><small>{task.status}</small></button>)}</div></section></div>
}

function Reports({ reports, tasks, onReport, onLoadMore, hasMore }) {
  const [selected, setSelected] = useState(null)
  return <><section className="full-panel reports-page"><div className="reports-heading"><div><div className="section-kicker">BUKTI PEKERJAAN</div><h2>Riwayat foto</h2><p>{reports.length} foto termuat · klik foto untuk melihat ukuran penuh</p></div><button className="primary-button" onClick={() => tasks[0] && onReport(tasks[0])}><Camera size={16} /> Laporan baru</button></div>{reports.length ? <div className="photo-gallery">{reports.map((report) => <article className="photo-card" key={report.id}><button className="photo-open" onClick={() => setSelected(report)} aria-label={`Lihat foto ${report.title}`}><ProtectedPhoto id={report.id} alt={`${report.title} · ${report.area}`} /><span><ImageIcon size={16} /> Lihat foto</span></button><div className="photo-meta"><strong>{report.title}</strong><span>{report.area} · {report.staff_name}</span><small>{new Date(report.captured_at * 1000).toLocaleString('id-ID')}</small></div></article>)}</div> : <div className="reports-empty"><div><ImageIcon size={27} /></div><strong>Belum ada foto laporan</strong><span>Foto yang dikirim petugas akan tersusun di sini dalam ukuran yang lebih besar.</span></div>}{hasMore && <button className="load-more-accounts" onClick={onLoadMore}>Muat foto berikutnya <ChevronRight size={15} /></button>}</section>{selected && <div className="photo-viewer" onClick={(event) => event.target === event.currentTarget && setSelected(null)}><button className="photo-viewer-close" onClick={() => setSelected(null)} aria-label="Tutup"><X size={20} /></button><ProtectedPhoto id={selected.id} alt={`${selected.title} · ${selected.area}`} /><div className="photo-viewer-caption"><strong>{selected.title}</strong><span>{selected.area} · {selected.staff_name} · {new Date(selected.captured_at * 1000).toLocaleString('id-ID')}</span></div></div>}</>
}

function ProtectedPhoto({ id, alt }) {
  const [source, setSource] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    let objectUrl = ''
    apiBlob(`/reports/${id}/photo`).then((blob) => {
      objectUrl = URL.createObjectURL(blob)
      if (active) setSource(objectUrl)
      else URL.revokeObjectURL(objectUrl)
    }).catch(() => { if (active) setFailed(true) })
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [id])
  if (source) return <img src={source} alt={alt} />
  return <span className="photo-loading">{failed ? 'Foto gagal dimuat' : 'Memuat foto...'}</span>
}

function ReportModal({ task, busy, onClose, onSubmit }) {
  return <div className="modal-backdrop" onClick={(event) => event.target === event.currentTarget && onClose()}><section className="report-modal"><div className="modal-heading"><div><span className="section-kicker">BUKTI PEKERJAAN</span><h2>Lapor tugas</h2></div><button className="icon-button" onClick={onClose} aria-label="Tutup"><X size={19} /></button></div><div className="capture-target"><div className="task-symbol mint"><Camera size={18} /></div><div><strong>{task.title}</strong><span>{task.area}</span></div></div><label className="camera-drop"><Camera size={24} /><strong>Ambil foto kondisi area</strong><span>Foto akan dikompres dan diberi watermark otomatis.</span><input type="file" accept="image/*" capture="environment" onChange={(event) => onSubmit(event.target.files?.[0])} disabled={busy} /></label>{busy && <div className="uploading"><i /> Memproses foto dan mengirim laporan...</div>}<div className="modal-note"><MapPin size={14} /> Waktu dan lokasi GPS disertakan bila tersedia.</div></section></div>
}

export default App
