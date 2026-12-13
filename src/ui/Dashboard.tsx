import {
  Activity,
  ArrowRight,
  CalendarRange,
  CornerDownRight,
  Plus,
  Wallet,
  MoveUpRight,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { budgetAt, trendFor, daysInMonth, formatMoney, type Entry, type Ledger } from '../domain'
import { Money, Empty, EntryRow, entryRows, monthText } from './common'
const axisMoney = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 2 })

// Use equally spaced ticks in fen, with zero always on a tick (including a flat series).
function surplusTicks(values: number[]) {
  const low = Math.min(0, ...values)
  const high = Math.max(0, ...values)
  if (high === low) return [100, 0, -100]
  const target = Math.max(1, (high - low) / 2)
  const magnitude = 10 ** Math.floor(Math.log10(target))
  const step = [1, 2, 5, 10].find((factor) => factor * magnitude >= target)! * magnitude
  const top = Math.ceil(high / step)
  const bottom = Math.floor(low / step)
  return Array.from({ length: top - bottom + 1 }, (_, i) => (top - i) * step)
}

function Trend({ book, date, hasPlans }: { book: Ledger; date: string; hasPlans: boolean }) {
  const rows = trendFor(book, date)
  const last = rows[rows.length - 1]
  const days = daysInMonth(date.slice(0, 7))
  const ticks = surplusTicks(rows.map((row) => row.surplus))
  const top = ticks[0],
    bottom = ticks[ticks.length - 1]
  const x = (day: number) => 5 + ((day - 1) * 490) / (days - 1)
  const y = (fen: number) => 10 + ((top - fen) * 125) / (top - bottom)
  const path = rows.map((row, i) => (i ? 'L' : 'M') + x(row.day) + ' ' + y(row.surplus)).join(' ')
  const displayed = Math.sign(last.surplus) * Math.round(Math.abs(last.surplus))
  const sign = displayed > 0 ? '+' : displayed < 0 ? '−' : ''
  const amount = sign + '¥' + formatMoney(Math.abs(displayed))
  const state = displayed > 0 ? 'saving' : displayed < 0 ? 'overspent' : 'even'

  return (
    <section className="panel trend">
      <div className="section-head">
        <h2>
          <Activity size={18} />
          累计消费盈余
        </h2>
        <strong className={'surplus-amount ' + state}>{amount}</strong>
      </div>
      <dl className="chart-totals">
        <div>
          <dt>{hasPlans ? '日常净支出' : '累计净支出'}</dt>
          <dd>
            {last.netSpent < 0 ? '−¥' : '¥'}
            {formatMoney(Math.abs(last.netSpent))}
          </dd>
        </div>
        <div>
          <dt>参考累计预算</dt>
          <dd>¥{formatMoney(last.reference)}</dd>
        </div>
      </dl>
      <div className="plot">
        <div className="ticks" aria-hidden="true">
          {ticks.map((tick) => (
            <span key={tick} style={{ top: (y(tick) / 145) * 100 + '%' }}>
              {axisMoney.format(tick / 100)}
            </span>
          ))}
        </div>
        <svg
          viewBox="0 0 500 145"
          preserveAspectRatio="none"
          role="img"
          aria-label={`累计消费盈余（元），截至 ${date} 为 ${amount}。虚线表示零盈余。`}
        >
          {ticks.map((tick) => (
            <line
              key={tick}
              x1="0"
              x2="500"
              y1={y(tick)}
              y2={y(tick)}
              className={tick === 0 ? 'zero-line' : 'grid-line'}
            />
          ))}
          <path d={path} className="actual-line" />
          <circle
            cx={x(last.day)}
            cy={y(last.surplus)}
            r="0.1"
            vectorEffect="non-scaling-stroke"
            strokeWidth="6"
            stroke={displayed < 0 ? 'var(--danger)' : 'var(--accent)'}
          >
            <title>
              {date} · {amount}
            </title>
          </circle>
        </svg>
        <div className="x-ticks">
          {[1, Math.round(days / 2), days].map((day) => (
            <span key={day}>{day} 日</span>
          ))}
        </div>
      </div>
    </section>
  )
}
export function Dashboard({
  header,
  book,
  date,
  today,
  onSetup,
  onAdd,
  onHistory,
  onEdit,
}: {
  header: ReactNode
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
  const paid = m.regularBase - m.base - m.reserved
  const breakdown: [string, number][] = [['已生效月预算', m.regularBase]]
  if (m.reserved) breakdown.push(['预算支出 | 待付', m.reserved])
  if (paid) breakdown.push(['预算支出 | 已付', paid])
  if (m.base !== m.regularBase) breakdown.push(['日常月基准', m.base])
  if (m.deduction) breakdown.push(['当日平账扣减', m.deduction])
  if (m.earmarked) breakdown.push(['愿望单专项', m.earmarked])
  breakdown.push(
    ['原始期初结转', m.carry],
    ['额外收入', m.extraIncome],
    ['本月退款（已抵支出）', m.refunds],
    ['收入流水合计', m.actualIncome],
  )
  const stats: [[string, number], [string, number], [string, number], [string, number]] = [
    ['基准日均预算', m.dailyBase],
    [m.deduction ? '平账后当日剩余' : past ? '月末当日基准剩余' : '今日基准剩余额度', m.todayRemaining],
    [past ? '期末余额' : '当月剩余总预算', m.remaining],
    ['额外收入', m.extraIncome],
  ]
  return (
    <>
      <div className="dashboard-grid">
        <div className="dashboard-lead">
          {header}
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
                {(m.base < 0 || m.available < 0) && (
                  <span className={'balance-status ' + (m.available < 0 ? 'negative' : '')}>
                    <i />
                    {m.base < 0 ? '日常预算为负' : '累计超支'}
                  </span>
                )}
              </div>
              <div className="suggested">
                <h3>
                  剩余日均建议 <small>含{past ? '当' : '今'}日</small>
                </h3>
                <div className="suggest-num">
                  <Money value={m.dailySuggested} />
                </div>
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
          <Trend book={book} date={date} hasPlans={m.base !== m.regularBase} />
        </div>
        <section className={'panel breakdown' + (breakdown.length > 5 ? ' compact' : '')}>
          <div className="section-head">
            <h2>
              <CornerDownRight size={18} />
              预算构成
            </h2>
            <span className="caption">{monthText(month)}</span>
          </div>
          <dl>
            {breakdown.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>
                  <Money value={v} />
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
