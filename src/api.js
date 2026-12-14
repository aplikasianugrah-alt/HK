export const API_BASE = import.meta.env.VITE_API_BASE || '/api'

export async function api(path, options = {}) {
  const token = localStorage.getItem('hk-token')
  const headers = new Headers(options.headers || {})
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (!(options.body instanceof FormData) && options.body) headers.set('Content-Type', 'application/json')
  const response = await fetch(`${API_BASE}${path}`, { ...options, headers })
  if (!response.ok) {
    if (response.status === 401) {
      localStorage.removeItem('hk-token')
      localStorage.removeItem('hk-user')
      window.dispatchEvent(new CustomEvent('hk:session-expired'))
    }
    const body = await response.json().catch(() => ({}))
    throw new Error(body.error || `Permintaan gagal (${response.status})`)
  }
  return response.status === 204 ? null : response.json()
}

export function sha256(value) {
  return crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)).then((hash) =>
    [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join(''),
  )
}

export async function compressAndWatermark(file, details) {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const context = canvas.getContext('2d', { alpha: false })
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const lines = [
    `${details.date} ${details.time}  ·  ${details.name}`,
    `${details.shift}  ·  ${details.group}  ·  ${details.area}`,
    details.location || 'Lokasi GPS tidak tersedia',
  ]
  const fontSize = Math.max(14, Math.round(canvas.width * 0.018))
  const lineHeight = fontSize * 1.55
  const padding = fontSize * 0.8
  const blockHeight = lineHeight * lines.length + padding * 2
  context.fillStyle = 'rgba(7, 37, 39, .76)'
  context.fillRect(0, canvas.height - blockHeight, canvas.width, blockHeight)
  context.fillStyle = '#fff'
  context.font = `600 ${fontSize}px sans-serif`
  lines.forEach((line, index) => context.fillText(line, padding, canvas.height - blockHeight + padding + fontSize + index * lineHeight))
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.76))
  if (!blob) throw new Error('Foto tidak dapat diproses di perangkat ini')
  return new File([blob], `hk-${Date.now()}.jpg`, { type: 'image/jpeg' })
}

export async function apiBlob(path) {
  const headers = new Headers()
  const token = localStorage.getItem('hk-token')
  if (token) headers.set('Authorization', `Bearer ${token}`)
  const response = await fetch(`${API_BASE}${path}`, { headers })
  if (!response.ok) throw new Error(`Foto tidak dapat dimuat (${response.status})`)
  return response.blob()
}
