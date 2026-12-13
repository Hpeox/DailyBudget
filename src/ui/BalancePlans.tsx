import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ChevronLeft, ChevronRight, Plus, Scale, X } from 'lucide-react'
import {
  addDays,
  balanceDeduction,
  balanceEnd,
  balanceThrough,
  changeBalance,
  dailyAllowanceAt,
  deductionAt,
  effectiveDays,
  entity,
  formatMoney,
  parseMoney,
  todayLocal,
  type BalanceDraft,
  type BalancePlan,
  type Ledger,
} from '../domain'
import { Money } from './common'
import './balance.css'

interface Props {
  book: Ledger
  today: string
  date: string
  save: (update: (latest: Ledger) => Ledger) => Promise<void>
  notify: (text: string) => void
}

function Preview({
  book,
  draft,
  original,
}: {
  book: Ledger
  draft: BalanceDraft
  original?: BalancePlan
}) {
  const [offset, setOffset] = useState(0)
  const count = effectiveDays(draft.start, draft.end, draft.weekdays)
  const size = 3
  // A draft supersedes only the edited plan's future deductions.
  const simulated = {
    ...book,
    balances: [
      ...book.balances.filter((row) => row.id !== original?.id),
      { ...entity('preview'), ...draft },
    ],
  }
  const rows = Array.from({ length: Math.min(size, count - offset) }, (_, i) => {
    const date = balanceEnd(draft.start, offset + i + 1, draft.weekdays)
    const deduction = balanceDeduction(draft, date)
    return { date, deduction, allowance: dailyAllowanceAt(simulated, date) }
  })
  return (
    <div className="balance-forecast" aria-label="平账预览" aria-live="polite">
      <div><span>有效日期</span><span>每日扣减</span><span>调整后额度</span></div>
      {rows.map((row) => (
        <div key={row.date}>
          <time>{row.date}</time>
          <Money value={row.deduction} />
          <Money value={row.allowance} />
        </div>
      ))}
      {count > size && (
        <footer>
          <button type="button" className="icon-btn" aria-label="上一组日期"
            disabled={!offset} onClick={() => setOffset(offset - size)}>
            <ChevronLeft size={17} />
          </button>
          {offset + 1}–{offset + rows.length} / {count} 天
          <button type="button" className="icon-btn" aria-label="下一组日期"
            disabled={offset + size >= count} onClick={() => setOffset(offset + size)}>
            <ChevronRight size={17} />
          </button>
        </footer>
      )}
      {rows.some((row) => row.allowance < 0) && (
        <p className="balance-warning">本组日期中有调整后额度为负的情况。</p>
      )}
      <small>按各日预算及全部平账计划预览，后续收入释放会更新额度。</small>
    </div>
  )
}

function BalanceForm({
  original,
  book,
  today,
  save,
  notify,
  close,
}: Props & { original?: BalancePlan; close: () => void }) {
  const [id] = useState(() => original?.id ?? 'balance:' + crypto.randomUUID())
  const [openedDay] = useState(today)
  const tomorrow = addDays(today, 1)
  const started = original && balanceThrough(original, today) > 0
  const minimum = started || original?.history?.at(-1)?.stopAfter === today ? tomorrow : today
  const [start, setStart] = useState(original && !started ? original.start : tomorrow)
  const [end, setEnd] = useState(original?.end ?? balanceEnd(start, 7, false))
  const [weekdays, setWeekdays] = useState(original?.weekdays ?? false)
  const [note, setNote] = useState(original?.note ?? '')
  const [amountText, setAmount] = useState(() => original
    ? formatMoney(original.amount - balanceThrough(original, today)).replaceAll(',', '')
    : '')
  const [busy, setBusy] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    heading.current?.focus()
  }, [])
  const amount = parseMoney(amountText)
  const count = effectiveDays(start, end, weekdays)
  const dateError = openedDay !== today ? '日期已改变，请重新打开平账计划。'
    : !start || !end ? '请填写日期和有效天数。'
    : start < minimum ? '开始日期最早为 ' + minimum + '。'
    : start > end ? '结束日期不能早于开始日期。'
    : !count ? '所选区间没有工作日。' : ''
  const draft = amount && !dateError ? { start, end, weekdays, amount, note: note.trim() } : null
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!draft || busy) return
    setBusy(true)
    try {
      await save((latest) => {
        if (todayLocal() !== openedDay) throw Error('日期已改变，请重新打开平账计划。')
        return changeBalance(latest, today, id, draft, original)
      })
      close()
      notify('平账计划已保存')
    } catch (error) {
      notify((error as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="subform balance-form" onSubmit={submit}>
      <div className="section-head">
        <h3 tabIndex={-1} ref={heading}>{original ? '编辑平账' : '新增平账'}</h3>
        <button type="button" className="icon-btn" aria-label="取消平账编辑" onClick={close}>
          <X size={17} />
        </button>
      </div>
      {started && <p>保留截至今日的扣减，下方金额和日期仅用于剩余计划。</p>}
      <div className="fields">
        <label>
          待平账金额（元）
          <input required inputMode="decimal" placeholder="0.00" value={amountText}
            onChange={(e) => setAmount(e.target.value)} />
        </label>
        <label>
          备注
          <input placeholder="选填" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <label>
          开始日期
          <input type="date" required min={minimum} value={start}
            onChange={(e) => setStart(e.target.value)} />
        </label>
        <label>
          结束日期
          <input type="date" required min={start} value={end}
            onChange={(e) => setEnd(e.target.value)} />
        </label>
        <label>
          有效天数
          <input type="number" inputMode="numeric" min={1} required value={start && end ? count : ''}
            onChange={(e) => setEnd(balanceEnd(start, e.target.valueAsNumber, weekdays))} />
        </label>
        <div className="balance-mode" role="group" aria-label="平账日期模式">
          <button type="button" aria-pressed={!weekdays} onClick={() => setWeekdays(false)}>自然日</button>
          <button type="button" aria-pressed={weekdays} onClick={() => setWeekdays(true)}>工作日</button>
        </div>
      </div>
      {weekdays && <p>工作日按周一至周五计算。</p>}
      {dateError && <p role="alert" className="balance-warning">{dateError}</p>}
      {amountText && !amount && <p role="alert" className="balance-warning">请输入正数金额，最多两位小数。</p>}
      {draft && <Preview key={start + end + weekdays} book={book} draft={draft} original={original} />}
      <button type="submit" className="primary" disabled={busy || !draft}>保存平账</button>
    </form>
  )
}

export function BalancePlans(props: Props) {
  const { book, today, date, save, notify } = props
  const [editing, setEditing] = useState<BalancePlan | 'new' | null>(null)
  const current = date === today
  const deduction = deductionAt(book, date)
  const allowance = dailyAllowanceAt(book, date)
  const month = date.slice(0, 7)
  const rows = book.balances.filter((row) => !row.deleted).flatMap((plan) =>
    [...(plan.history ?? []), plan].filter((part) =>
      (part.stopAfter ?? part.end).slice(0, 7) >= month && (current || part.start <= date)
    ).map((part) => ({ plan, part })),
  ).sort((a, b) => b.part.start.localeCompare(a.part.start))
  async function stop(plan: BalancePlan) {
    if (!window.confirm('停止未来的平账扣减？截至今日的扣减将保留。')) return
    try {
      await save((latest) => {
        if (todayLocal() !== today) throw Error('日期已改变，请重新查看平账计划。')
        return changeBalance(latest, today, plan.id, null, plan)
      })
      notify('已停止未来的平账扣减')
    } catch (error) {
      notify((error as Error).message)
    }
  }
  return (
    <section className="panel settings-block balance-plans">
      <div className="section-head">
        <h2><Scale size={18} />主动平账</h2>
        {current && !editing && (
          <button className="text-btn" onClick={() => setEditing('new')}>
            <Plus size={15} />新增平账
          </button>
        )}
      </div>
      <p>把超支分摊到指定日期，调低每日额度。实际少花的钱会留在剩余预算中。</p>
      {deduction > 0 && (
        <p className={allowance < 0 ? 'balance-warning' : ''}>
          {current ? '今日' : date}扣减 <Money value={deduction} /> · 调整后额度 <Money value={allowance} />
          {allowance < 0 && '（额度为负）'}
        </p>
      )}
      {editing && current && (
        <BalanceForm {...props} original={editing === 'new' ? undefined : editing}
          close={() => setEditing(null)} />
      )}
      {!rows.length && (!current || !editing) && <p className="project-empty">暂无平账计划。</p>}
      {rows.map(({ plan, part }) => {
        const schedule = part.stopAfter && part.stopAfter > date ? { ...part, stopAfter: undefined } : part
        const until = schedule.stopAfter ?? part.end
        const total = balanceThrough(schedule, until)
        const days = effectiveDays(part.start, until, part.weekdays)
        const first = balanceDeduction(schedule, balanceEnd(part.start, 1, part.weekdays))
        const last = balanceDeduction(schedule, balanceEnd(part.start, days, part.weekdays))
        const status = schedule.stopAfter ? '已停止' : part.start > date ? '待开始' : until <= date ? '已结束' : '进行中'
        const canEdit = current && !editing && part === plan && !plan.stopAfter &&
          balanceThrough(plan, today) < plan.amount
        return (
          <article className="balance-line" key={plan.id + part.start}>
            <div className="section-head">
              <strong>{part.note || '平账计划'}</strong>
              <Money value={total} />
            </div>
            <small>
              {status} · {part.weekdays ? '工作日' : '自然日'} · {days} 天 · 每日扣减
              {' '}¥{formatMoney(first)}{last !== first && ' 至 ¥' + formatMoney(last)}
            </small>
            <small>{part.start} 至 {until}</small>
            {canEdit && (
              <div className="form-actions">
                <button className="text-btn" onClick={() => setEditing(plan)}>编辑平账</button>
                <button className="text-btn" onClick={() => void stop(plan)}>停止平账</button>
              </div>
            )}
          </article>
        )
      })}
    </section>
  )
}
