import { emptyLedger, periodId, ruleRevisionId, validDate, validMonth } from '../domain'
import type { Entity, Ledger } from '../domain'

const keys = ['entries', 'rules', 'tags', 'configs', 'adjustments'] as const
type Collection = (typeof keys)[number]

const baseFields = ['id', 'deleted', 'createdAt', 'updatedAt']
const fields: Record<Collection, string[]> = {
  entries: ['type', 'amount', 'date', 'note', 'tagIds', 'ruleId', 'period', 'planned'],
  rules: [
    'ruleId',
    'effectiveMonth',
    'enabled',
    'type',
    'planned',
    'amount',
    'day',
    'note',
    'tagIds',
  ],
  tags: ['name'],
  configs: ['startMonth', 'openingBalance'],
  adjustments: ['month', 'amount'],
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function id(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim()
}
function iso(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value))
    return false
  const time = Date.parse(value)
  return Number.isFinite(time) && new Date(time).toISOString() === value
}
function month(value: unknown): value is string {
  return typeof value === 'string' && validMonth(value)
}
function cents(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value)
}

function validRecord(key: Collection, r: Record<string, unknown>): boolean {
  if (!id(r.id) || !iso(r.createdAt) || !iso(r.updatedAt) || typeof r.deleted !== 'boolean')
    return false
  if (Object.keys(r).some((k) => !baseFields.includes(k) && !fields[key].includes(k))) return false
  switch (key) {
    case 'tags':
      return id(r.name)
    case 'configs':
      return r.id === 'budget' && month(r.startMonth) && cents(r.openingBalance)
    case 'adjustments':
      return month(r.month) && r.id === r.month && cents(r.amount)
  }
  if (
    !cents(r.amount) ||
    r.amount <= 0 ||
    typeof r.note !== 'string' ||
    !Array.isArray(r.tagIds) ||
    !r.tagIds.every(id)
  )
    return false
  if (key === 'entries') {
    const linked = r.ruleId !== undefined || r.period !== undefined
    if (linked && !(id(r.ruleId) && month(r.period) && r.id === periodId(r.ruleId, r.period)))
      return false
    if (r.planned !== undefined && typeof r.planned !== 'boolean') return false
    if (r.planned && (!linked || r.type !== 'income')) return false
    return (
      (r.type === 'expense' || r.type === 'income' || r.type === 'refund') &&
      typeof r.date === 'string' &&
      validDate(r.date)
    )
  }
  return (
    id(r.ruleId) &&
    month(r.effectiveMonth) &&
    r.id === ruleRevisionId(r.ruleId, r.effectiveMonth) &&
    typeof r.enabled === 'boolean' &&
    typeof r.planned === 'boolean' &&
    (r.type === 'income' || (r.type === 'expense' && !r.planned)) &&
    (r.day === 'last' || (cents(r.day) && r.day >= 1 && r.day <= 31))
  )
}

/** Validate the entire document before letting it enter an IndexedDB transaction. */
export function validateLedger(value: unknown): asserts value is Ledger {
  if (!object(value) || value.schemaVersion !== 1)
    throw new Error('账本版本不受支持，请检查文件或更新应用。')
  if (Object.keys(value).some((k) => k !== 'schemaVersion' && !keys.some((key) => key === k))) {
    throw new Error('账本包含无法识别的数据字段。')
  }
  for (const key of keys) {
    const rows = value[key]
    if (!Array.isArray(rows)) throw new Error(`账本缺少 ${key} 数据。`)
    const seen = new Set<string>()
    for (const row of rows) {
      if (!object(row) || !validRecord(key, row) || seen.has(row.id as string)) {
        throw new Error(`账本中的 ${key} 记录无效或 ID 重复。`)
      }
      seen.add(row.id as string)
    }
  }
}

export function parseLedger(text: string): Ledger {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('文件不是有效的 JSON 账本。')
  }
  validateLedger(data)
  return data
}

/** Ignore insertion order of object properties; use code-unit comparison on every device. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (object(value))
    return (
      '{' +
      Object.keys(value)
        .sort()
        .filter((k) => value[k] !== undefined)
        .map((k) => JSON.stringify(k) + ':' + canonical(value[k]))
        .join(',') +
      '}'
    )
  return JSON.stringify(value)
}

function mergeRows<T extends Entity>(left: T[], right: T[]): T[] {
  const rows = new Map<string, T>()
  for (const next of [...left, ...right]) {
    const prev = rows.get(next.id)
    if (
      !prev ||
      next.updatedAt > prev.updatedAt ||
      (next.updatedAt === prev.updatedAt &&
        (next.deleted !== prev.deleted ? next.deleted : canonical(next) > canonical(prev)))
    ) {
      rows.set(next.id, next)
    }
  }
  return [...rows.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

export function mergeLedgers(left: Ledger, right: Ledger): Ledger {
  return {
    schemaVersion: 1,
    entries: mergeRows(left.entries, right.entries),
    tags: mergeRows(left.tags, right.tags),
    rules: mergeRows(left.rules, right.rules),
    configs: mergeRows(left.configs, right.configs),
    adjustments: mergeRows(left.adjustments, right.adjustments),
  }
}

export function fingerprint(ledger: Ledger): string {
  return canonical(mergeLedgers(emptyLedger(), ledger))
}
