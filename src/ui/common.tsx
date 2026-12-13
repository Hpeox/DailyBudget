import type { ReactNode } from 'react'
import {
  ArrowDownLeft,
  ArrowUpRight,
  RotateCcw,
  ChevronRight,
  BookOpen,
  CalendarDays,
} from 'lucide-react'
import { formatMoney, validMonth, type Ledger, type Entry } from '../domain'
export const typeName = { expense: '支出', income: '收入', refund: '退款' }
export function Logo() {
  return (
    <span className="logo" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  )
}
export function Money({ value }: { value: number }) {
  return (
    <span className={'money' + (value < 0 ? ' negative' : '')}>
      {value < 0 ? '−' : ''}
      <small>¥</small>
      {formatMoney(Math.abs(value))}
    </span>
  )
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <BookOpen size={20} />
      </span>
      <strong>{title}</strong>
      {children && <span>{children}</span>}
    </div>
  )
}
export function monthText(month: string) {
  return month.slice(0, 4) + ' 年 ' + Number(month.slice(5)) + ' 月'
}
export function MonthPicker({
  month,
  setMonth,
  min,
  max,
}: {
  month: string
  setMonth: (v: string) => void
  min?: string
  max?: string
}) {
  return (
    <label className="month-select">
      <CalendarDays size={16} />
      <span>{monthText(month)}</span>
      <input
        type="month"
        aria-label="查看月份"
        value={month}
        min={min}
        max={max}
        onChange={(e) => {
          const v = e.target.value
          if (validMonth(v) && (!min || v >= min) && (!max || v <= max)) setMonth(v)
        }}
      />
    </label>
  )
}
export function entryRows(book: Ledger, month: string) {
  return book.entries
    .filter((e) => !e.deleted && e.date.startsWith(month))
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        b.createdAt.localeCompare(a.createdAt) ||
        b.id.localeCompare(a.id),
    )
}
export function EntryRow({
  entry: e,
  book,
  open,
  showDate = false,
}: {
  entry: Entry
  book: Ledger
  open: (e: Entry) => void
  showDate?: boolean
}) {
  const Icon = e.type === 'expense' ? ArrowUpRight : e.type === 'income' ? ArrowDownLeft : RotateCcw
  const tags = e.tagIds
    .map((id) => book.tags.find((t) => t.id === id))
    .filter((t) => t && !t.deleted)
    .map((t) => t!.name)
  return (
    <button className="entry-row" onClick={() => open(e)}>
      <span className={'row-icon ' + e.type}>
        <Icon size={17} />
      </span>
      <span className="row-desc">
        <strong>{e.note || tags[0] || typeName[e.type]}</strong>
        <small>
          {[
            showDate ? e.date.slice(5).replace('-', '/') : typeName[e.type],
            e.planned ? '计划收入' : '',
            e.paymentFor && (e.paymentFor.startsWith('plan:') ? '预算支出' : '愿望单'),
            ...tags,
          ]
            .filter(Boolean)
            .join(' · ')}
        </small>
      </span>
      <span className="row-money">
        {e.type === 'expense' ? '−' : '+'}
        {formatMoney(e.amount)}
      </span>
      <ChevronRight size={14} className="dim" />
    </button>
  )
}
