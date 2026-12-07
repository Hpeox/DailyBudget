import {
  Activity,
  ArrowRight,
  CalendarRange,
  CornerDownRight,
  Plus,
  Wallet,
  MoveUpRight,
} from 'lucide-react'
import { budgetAt, trendFor, daysInMonth, formatMoney, type Entry, type Ledger } from '../domain'
import { Money, Empty, EntryRow, entryRows, monthText } from './common'
function Trend({ book, date }: { book: Ledger; date: string }) {
  const rows = trendFor(book, date)
  const n = daysInMonth(date.slice(0, 7)),
    base = rows[0]?.reference ?? 0
  const values = rows.map((r) => r.netSpent)
  const min = Math.min(0, ...values, base * n),
    max = Math.max(100, ...values, base * n)
  const unit = Math.pow(10, Math.floor(Math.log10((max - min) / 100 || 1)))
  const ceil = Math.ceil(max / 100 / unit) * unit,
    floor = Math.floor(min / 100 / unit) * unit
  const x = (day: number) => 5 + ((day - 1) * 490) / (n - 1)
  const y = (amount: number) => 10 + ((ceil - amount / 100) * 125) / (ceil - floor)
  const path = rows.map((r, i) => (i ? 'L' : 'M') + x(r.day) + ' ' + y(r.netSpent)).join(' ')
  const last = rows.at(-1)!
  const label = (v: number) =>
    Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 }).format(v)
  return (
    <section className="panel trend">
      <div className="section-head">
        <h2>
          <Activity size={18} />
          收支趋势
        </h2>
        <span className="caption">人民币 · 元</span>
      </div>
      <div className="chart-legend">
        <span>
          <i />
          累计净支出
        </span>
        <span>
          <i className="reference" />
          预算参考线
        </span>
      </div>
      <div className="plot">
        <div className="ticks">
          {[ceil, (ceil + floor) / 2, floor].map((v, i) => (
            <span key={i}>{label(v)}</span>
          ))}
        </div>
        <div className="plot-body">
          <svg
            viewBox="0 0 500 145"
            preserveAspectRatio="none"
            role="img"
            aria-label="累计净支出与当月预算参考线，单位元"
          >
            {[10, 72.5, 135].map((y) => (
              <line key={y} x1="0" x2="500" y1={y} y2={y} className="grid-line" />
            ))}
            <path d={'M5 ' + y(base) + ' L495 ' + y(base * n)} className="ref-line" />
            <path d={path} className="actual-line" />
            <circle cx={x(last.day)} cy={y(last.netSpent)} r="3" fill="var(--accent)" />
          </svg>
          <div className="x-ticks">
            {[1, Math.round(n / 2), n].map((d) => (
              <span key={d}>{d} 日</span>
            ))}
          </div>
        </div>
      </div>
      <p className="chart-note">净支出扣除额外收入与退款，参考线按当月预算均摊，不含结转。</p>
    </section>
  )
}
export function Dashboard({
  book,
  date,
  today,
  onSetup,
  onAdd,
  onHistory,
  onEdit,
}: {
  book: Ledger
  date: string
  today: string
  onSetup: () => void
  onAdd: () => void
  onHistory: () => void
  onEdit: (e: Entry) => void
}) {
  const m = budgetAt(book, date),
    month = date.slice(0, 7),
    recent = entryRows(book, month)
      .filter((e) => e.date <= date)
      .slice(0, 4)
  const past = date !== today
  const stats: [[string, number], [string, number], [string, number], [string, number]] = [
    ['基准日均预算', m.dailyBase],
    [past ? '月末当日基准剩余' : '今日基准剩余额度', m.todayRemaining],
    [past ? '期末余额' : '当月剩余总预算', m.remaining],
    ['当月累计支出', m.spent],
  ]
  return (
    <>
      {!book.configs.some((c) => !c.deleted) && (
        <button className="setup-banner" onClick={onSetup}>
          <Wallet size={20} />
          <span>
            <b>设置你的第一个预算</b>
            <small>选择起始月份，填入每月的常规收入。</small>
          </span>
          <ArrowRight size={18} />
        </button>
      )}
      <section className="balance panel">
        <div className="section-head">
          <h2>
            <CalendarRange size={17} />
            预算周期
          </h2>
          <span className="cycle">
            {month.slice(5)}.01 — {month.slice(5)}.{String(m.days).padStart(2, '0')}
          </span>
        </div>
        <div className="balance-main">
          <div>
            <h3>{past ? '月末累计可用额度' : '今日累计可用额度'}</h3>
            <div className="hero-num">
              <Money value={m.available} />
            </div>
            <span className={'balance-status ' + (m.available < 0 ? 'negative' : '')}>
              <i />
              {m.available < 0 ? '累计超支' : '含当日基准额度'}
            </span>
          </div>
          <div className="suggested">
            <h3>
              剩余日均建议 <small>含{past ? '当' : '今'}日</small>
            </h3>
            <div className="suggest-num">
              <Money value={m.dailySuggested} />
            </div>
            <span className="caption">剩余预算按 {m.days - m.day + 1} 天均摊</span>
          </div>
        </div>
        <div className="month-progress" aria-hidden="true">
          <span style={{ width: (m.day / m.days) * 100 + '%' }} />
        </div>
        <div className="progress-label">
          <span>本月进度</span>
          <span>
            第 <b>{m.day}</b> 天 / 共 {m.days} 天
          </span>
        </div>
        <div className="metric-grid">
          {stats.map(([name, v]) => (
            <div key={name}>
              <h3>{name}</h3>
              <Money value={v} />
            </div>
          ))}
        </div>
      </section>
      <div className="dashboard-secondary">
        <Trend book={book} date={date} />
        <section className="panel breakdown">
          <div className="section-head">
            <h2>
              <CornerDownRight size={18} />
              预算构成
            </h2>
            <span className="caption">{monthText(month)}</span>
          </div>
          <dl>
            {[
              ['月度常规预算', m.base],
              ['期初结转', m.carry],
              ['额外收入', m.extraIncome],
              ['本月退款', m.refunds],
              ['实际收入合计', m.actualIncome],
            ].map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>
                  <Money value={Number(v)} />
                </dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
      <section className="panel recent">
        <div className="section-head">
          <h2>
            <MoveUpRight size={18} />
            最近流水
          </h2>
          <button className="text-btn" onClick={onHistory}>
            全部账单 <ArrowRight size={14} />
          </button>
        </div>
        {recent.length ? (
          recent.map((e) => <EntryRow key={e.id} entry={e} book={book} open={onEdit} showDate />)
        ) : (
          <Empty title="本月暂无流水">
            <button className="text-btn" onClick={onAdd}>
              <Plus size={14} />
              记下第一笔
            </button>
          </Empty>
        )}
      </section>
    </>
  )
}
