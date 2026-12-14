import * as XLSX from 'xlsx'

export const SHIFT_DEFINITIONS = {
  P: { label: 'Pagi', start: '09:00', end: '17:00', status: 'working' },
  S: { label: 'Siang', start: '13:00', end: '21:00', status: 'working' },
  M: { label: 'Middle', start: '11:00', end: '19:00', status: 'working' },
  X: { label: 'Libur', start: null, end: null, status: 'off' },
  AL: { label: 'Cuti', start: null, end: null, status: 'off' },
  PH: { label: 'Libur nasional', start: null, end: null, status: 'off' },
  EO: { label: 'Libur tambahan', start: null, end: null, status: 'off' },
  OL: { label: 'Libur pengganti', start: null, end: null, status: 'off' },
}

const MONTHS = {
  JANUARI: 1, FEBRUARI: 2, MARET: 3, APRIL: 4, MEI: 5, JUNI: 6,
  JULI: 7, AGUSTUS: 8, SEPTEMBER: 9, OKTOBER: 10, NOVEMBER: 11, DESEMBER: 12,
  JANUARY: 1, FEBRUARY: 2, MARCH: 3, MAY: 5, JUNE: 6, JULY: 7, AUGUST: 8,
  OCTOBER: 10, NOVEMBER: 11, DECEMBER: 12,
}

const text = (value) => String(value ?? '').replace(/\u00a0/g, ' ').trim()

export function normalizeName(value) {
  return text(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
}

function monthFromText(value) {
  const source = text(value).toUpperCase()
  const match = source.match(/(JANUARI|FEBRUARI|MARET|APRIL|MEI|JUNI|JULI|AGUSTUS|SEPTEMBER|OKTOBER|NOVEMBER|DESEMBER|JANUARY|FEBRUARY|MARCH|MAY|JUNE|JULY|AUGUST|OCTOBER|DECEMBER)\s+(20\d{2})/)
  return match ? `${match[2]}-${String(MONTHS[match[1]]).padStart(2, '0')}` : null
}

function cell(row, index) { return text(row?.[index]) }

function isHeader(row) {
  const values = row.map((value) => text(value).toUpperCase())
  return values.includes('NAME') && values.includes('POSITION') && values.includes('NO')
}

function findDayColumns(row, positionIndex) {
  const columns = []
  for (let index = positionIndex + 1; index < row.length; index += 1) {
    const value = Number(row[index])
    if (Number.isInteger(value) && value >= 1 && value <= 31) columns.push({ index, day: value })
    else if (columns.length) break
  }
  return columns
}

function findMonth(rows, titleRow, sheetName, fileName) {
  for (let index = titleRow; index <= Math.min(rows.length - 1, titleRow + 4); index += 1) {
    const result = monthFromText(rows[index].map(text).join(' '))
    if (result) return result
  }
  for (let index = titleRow; index >= Math.max(0, titleRow - 4); index -= 1) {
    const result = monthFromText(rows[index].map(text).join(' '))
    if (result) return result
  }
  return monthFromText(`${sheetName} ${fileName}`)
}

function daysInMonth(month) {
  const [year, value] = month.split('-').map(Number)
  return new Date(Date.UTC(year, value, 0)).getUTCDate()
}

export function parseScheduleWorkbook(arrayBuffer, fileName = '') {
  const workbook = XLSX.read(arrayBuffer, { type: 'array', cellDates: false, raw: false })
  const blocks = []
  const errors = []
  const warnings = []

  workbook.SheetNames.forEach((sheetName) => {
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, defval: '' })
    for (let titleRow = 0; titleRow < rows.length; titleRow += 1) {
      const title = rows[titleRow].map(text).join(' ')
      if (!/SCHEDULE/i.test(title)) continue
      const blockErrors = []
      const blockWarnings = []
      const headerRow = rows.slice(titleRow + 1, titleRow + 10).findIndex(isHeader)
      if (headerRow < 0) {
        warnings.push(`Judul jadwal pada sheet ${sheetName} tidak memiliki header NAME/POSITION.`)
        continue
      }
      const headerIndex = titleRow + 1 + headerRow
      const header = rows[headerIndex]
      const nameIndex = header.findIndex((value) => text(value).toUpperCase() === 'NAME')
      const positionIndex = header.findIndex((value) => text(value).toUpperCase() === 'POSITION')
      const dayColumns = findDayColumns(header, positionIndex)
      const month = findMonth(rows, titleRow, sheetName, fileName)
      if (!month) {
        errors.push(`Bulan/tahun tidak ditemukan untuk blok pada sheet ${sheetName}.`)
        continue
      }
      const maxDay = daysInMonth(month)
      const entries = []
      const people = []
      const seenPeople = new Set()
      for (let rowIndex = headerIndex + 1; rowIndex < rows.length; rowIndex += 1) {
        const row = rows[rowIndex]
        const rowText = row.map(text).join(' ').trim()
        if (/SCHEDULE/i.test(rowText) || isHeader(row) || /^ACTIVITY/i.test(rowText) || /^SHIFT\s*:/i.test(rowText)) break
        const employeeName = cell(row, nameIndex)
        if (!employeeName) continue
        const codes = dayColumns.map(({ index }) => cell(row, index).toUpperCase())
        if (!codes.some((code) => code)) continue
        const personKey = normalizeName(employeeName)
        if (!seenPeople.has(personKey)) {
          seenPeople.add(personKey)
          people.push({ name: employeeName, position: cell(row, positionIndex) })
        }
        dayColumns.forEach(({ index, day }) => {
          const rawCode = cell(row, index).toUpperCase()
          const code = rawCode === 'C' ? 'AL' : rawCode
          if (!code) return
          if (!SHIFT_DEFINITIONS[code]) {
            blockErrors.push(`${employeeName}: kode ${rawCode} pada tanggal ${day} tidak dikenali.`)
            return
          }
          if (day > maxDay) {
            blockWarnings.push(`${employeeName}: tanggal ${day} diabaikan karena tidak ada pada ${month}.`)
            return
          }
          const definition = SHIFT_DEFINITIONS[code]
          entries.push({
            employeeName,
            employeeKey: personKey,
            position: cell(row, positionIndex),
            date: `${month}-${String(day).padStart(2, '0')}`,
            day,
            code,
            shiftLabel: definition.label,
            shiftStart: definition.start,
            shiftEnd: definition.end,
            status: definition.status,
          })
        })
      }
      if (!entries.length) blockWarnings.push(`Tidak ada data petugas pada blok ${month} di sheet ${sheetName}.`)
      errors.push(...blockErrors)
      warnings.push(...blockWarnings)
      blocks.push({ sheetName, title, month, people, entries, errors: blockErrors, warnings: blockWarnings })
    }
  })

  const months = [...new Set(blocks.map((block) => block.month))].sort()
  return { fileName, sheets: workbook.SheetNames, blocks, months, errors, warnings }
}

export function summarizeScheduleBlock(block, accounts = []) {
  const accountMap = new Map(accounts.map((account) => [normalizeName(account.name), account]))
  const matched = new Set()
  const unmatched = new Set()
  block.people.forEach((person) => {
    const account = accountMap.get(normalizeName(person.name))
    if (account) matched.add(person.name)
    else unmatched.add(person.name)
  })
  const working = block.entries.filter((entry) => entry.status === 'working').length
  const off = block.entries.filter((entry) => entry.status === 'off').length
  return { matched: matched.size, unmatched: [...unmatched], working, off, total: block.entries.length }
}

export function mergeScheduleBlocks(parsed, month) {
  const selected = parsed.blocks.filter((block) => block.month === month)
  const peopleMap = new Map()
  const entryMap = new Map()
  selected.forEach((block) => {
    block.people.forEach((person) => peopleMap.set(normalizeName(person.name), person))
    block.entries.forEach((entry) => entryMap.set(`${entry.employeeKey}:${entry.date}`, entry))
  })
  return {
    month,
    people: [...peopleMap.values()],
    entries: [...entryMap.values()].sort((left, right) => left.date.localeCompare(right.date) || left.employeeName.localeCompare(right.employeeName)),
    errors: selected.flatMap((block) => block.errors || []),
    warnings: selected.flatMap((block) => block.warnings || []),
  }
}
