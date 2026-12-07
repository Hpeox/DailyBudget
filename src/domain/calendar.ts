export function todayLocal(date = new Date()): string {
  return [
    String(date.getFullYear()).padStart(4, '0'),
    two(date.getMonth() + 1),
    two(date.getDate()),
  ].join('-')
}

function two(value: number): string {
  return String(value).padStart(2, '0')
}

export function validMonth(month: string): boolean {
  return /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month)
}

export function daysInMonth(month: string): number {
  if (!validMonth(month)) throw new RangeError('月份无效')
  const year = Number(month.slice(0, 4))
  const index = Number(month.slice(5))
  if (index === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28
  return [4, 6, 9, 11].includes(index) ? 30 : 31
}

export function validDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false
  const month = date.slice(0, 7)
  const day = Number(date.slice(8))
  return validMonth(month) && day >= 1 && day <= daysInMonth(month)
}

export function addMonths(month: string, offset: number): string {
  if (!validMonth(month) || !Number.isInteger(offset)) throw new RangeError('月份无效')
  const serial = Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1 + offset
  const year = Math.floor(serial / 12)
  if (year < 1000 || year > 9999) throw new RangeError('月份超出范围')
  return String(year) + '-' + two((serial % 12) + 1)
}

export function occurrenceDate(month: string, day: number | 'last'): string {
  const last = daysInMonth(month)
  if (day !== 'last' && (!Number.isInteger(day) || day < 1 || day > 31))
    throw new RangeError('执行日无效')
  return month + '-' + two(day === 'last' ? last : Math.min(day, last))
}
