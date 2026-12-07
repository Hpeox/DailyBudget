const formatter = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 })

export function formatMoney(fen: number): string {
  // Round only for presentation. Prevent a negative zero after rounding.
  const rounded = Math.round(Math.abs(fen))
  const whole = formatter.format(Math.floor(rounded / 100))
  const fraction = String(rounded % 100).padStart(2, '0')
  return (fen < 0 && rounded > 0 ? '-' : '') + whole + '.' + fraction
}

/** Parse decimal text directly as minor units to avoid binary-float conversion errors. */
export function parseMoney(text: string, signed = false): number | null {
  const value = text.trim()
  const pattern = signed ? /^-?\d+(?:\.\d{1,2})?$/ : /^\d+(?:\.\d{1,2})?$/
  if (!pattern.test(value)) return null
  const [whole, fraction = ''] = value.replace(/^-/, '').split('.')
  const fen = Number(whole + fraction.padEnd(2, '0'))
  if (!Number.isSafeInteger(fen)) return null
  return value.startsWith('-') ? -fen : fen
}

/** All monetary arguments are integer fen, rounded once to the nearest fen (half up). */
export function aaShare(total: number, people: number, self = 0, others = 0): number {
  if (
    ![total, self, others].every((x) => Number.isSafeInteger(x) && x >= 0) ||
    total <= 0 ||
    self > total - others
  )
    throw new RangeError('专属金额须非负，合计不能超过总额')
  if (!Number.isSafeInteger(people) || people <= 0) throw new RangeError('人数须为正整数')
  const shared = total - self - others
  return self + Math.floor(shared / people) + ((shared % people) * 2 >= people ? 1 : 0)
}
