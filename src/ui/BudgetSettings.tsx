import { useState, type FormEvent } from 'react'
import { CalendarDays, Pencil, Plus, Trash2, X } from 'lucide-react'
import {
  addMonths,
  deleteRuleFromMonth,
  deletedSeries,
  entity,
  formatMoney,
  monthBudgetParts,
  nextTimestamp,
  parseMoney,
  ruleRevisionId,
  validMonth,
  type Ledger,
  type Entry,
  type Rule,
  type Entity,
} from '../domain'
import { EntryRow, Money } from './common'

export type Mutate = (fn: (current: Ledger) => Ledger) => Promise<unknown>
export type SettingsProps = {
  book: Ledger
  today: string
  save: Mutate
  notify: (message: string) => void
  onEdit: (entry: Entry) => void
}
function replace<T extends Entity>(all: T[], row: T) {
  return [...all.filter((r) => r.id !== row.id), row]
}
function DaySelect({ value, change }: { value: string; change: (v: string) => void }) {
  return (
    <select aria-label="每月执行日" value={value} onChange={(e) => change(e.target.value)}>
      {Array.from({ length: 31 }, (_, i) => (
        <option key={i} value={i + 1}>
          每月 {i + 1} 日
        </option>
      ))}
      <option value="last">每月最后一日</option>
    </select>
  )
}
function ConfigForm({ book, today, save, notify }: SettingsProps) {
  const config = book.configs.find((c) => !c.deleted),
    current = today.slice(0, 7)
  const [start, setStart] = useState(config?.startMonth ?? current),
    [opening, setOpening] = useState(config ? String(config.openingBalance / 100) : '0')
  const [amount, setAmount] = useState(''),
    [day, setDay] = useState('1'),
    [busy, setBusy] = useState(false)
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    const cents = parseMoney(opening, true),
      regular = parseMoney(amount || '0', true)
    if (
      cents === null ||
      regular === null ||
      regular < 0 ||
      !validMonth(start) ||
      start > current
    ) {
      notify('请检查起始月份和金额，金额最多两位小数。')
      return
    }
    setBusy(true)
    try {
      await save((b) => {
        const prev = b.configs.find((c) => !c.deleted)
        if (!config && prev) throw Error('预算已在其他窗口设置，请重新打开设置。')
        if (b.entries.some((e) => !e.deleted && e.date.slice(0, 7) < start))
          throw Error('起始月份须包含已有流水，请选择更早的月份。')
        if (b.plans.some(plan => !plan.deleted && (!plan.closedOn || plan.monthly) && plan.date.slice(0, 7) < start) ||
            b.wishes.some(wish => !wish.deleted && wish.date.slice(0, 7) < start))
          throw Error('起始月份须包含已有预算支出和愿望。')
        const stamp = nextTimestamp(b.configs.find((c) => c.id === 'budget')?.updatedAt)
        const row = {
          ...(prev ?? entity('budget', stamp)),
          startMonth: start,
          openingBalance: cents,
          updatedAt: stamp,
          deleted: false,
        }
        let rules = b.rules
        if (!prev && regular > 0) {
          const ruleId = crypto.randomUUID()
          rules = [
            ...rules,
            {
              ...entity(ruleRevisionId(ruleId, start), stamp),
              ruleId,
              effectiveMonth: start,
              enabled: true,
              type: 'income' as const,
              planned: true,
              amount: regular,
              day: day === 'last' ? ('last' as const) : Number(day),
              note: '常规收入',
              tagIds: [],
            },
          ]
        }
        const tags = prev
          ? b.tags
          : [
              ...b.tags,
              ...[
                ['daily', '日常消费'],
                ['extra', '额外消费'],
              ]
                .filter(([id]) => !b.tags.some((t) => t.id === id))
                .map(([id, name]) => ({ ...entity(id, stamp), name })),
            ]
        return { ...b, configs: replace(b.configs, row), rules, tags }
      })
      if (navigator.storage?.persist) void navigator.storage.persist().catch(() => {})
      notify('预算设置已保存')
    } catch (err) {
      notify((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="panel settings-block" onSubmit={submit}>
      <div className="section-head">
        <h2>
          <CalendarDays size={18} />
          {config ? '预算起点' : '设置第一个预算'}
        </h2>
      </div>
      <p>
        期初结转是起始月开始时的余额，只影响可消费额度。
        {config ? '修改月预算请使用下方的「单月预算调整」。' : '月底的盈余或超支会自动结转。'}
      </p>
      <div className="fields">
        <label>
          预算起始月份
          <input
            type="month"
            required
            max={current}
            value={start}
            onChange={(e) => setStart(e.target.value)}
          />
        </label>
        <label>
          期初结转（元）
          <input
            inputMode="decimal"
            required
            value={opening}
            onChange={(e) => setOpening(e.target.value)}
          />
        </label>
        {!config && (
          <>
            <label>
              每月常规收入（元）
              <input
                inputMode="decimal"
                placeholder="0.00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </label>
            <label>
              预算释放日
              <DaySelect value={day} change={setDay} />
            </label>
          </>
        )}
      </div>
      <button className="primary" disabled={busy}>
        保存预算设置
      </button>
    </form>
  )
}
function RuleForm({
  rule,
  today,
  book,
  save,
  notify,
  close,
}: SettingsProps & { rule?: Rule; close: () => void }) {
  const current = today.slice(0, 7),
    next = addMonths(current, 1),
    config = book.configs.find((c) => !c.deleted)!
  const minimum = rule ? current : config.startMonth
  const [month, setMonth] = useState(
    rule && rule.effectiveMonth > current
      ? rule.effectiveMonth
      : rule && !rule.planned
        ? next
        : current,
  )
  const [name, setName] = useState(rule?.note ?? ''),
    [amount, setAmount] = useState(rule ? String(rule.amount / 100) : '')
  const [kind, setKind] = useState(rule ? (rule.planned ? 'plan' : rule.type) : 'plan'),
    [day, setDay] = useState(String(rule?.day ?? 1))
  const [enabled, setEnabled] = useState(rule?.enabled ?? true),
    [busy, setBusy] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    const val = parseMoney(amount)
    if (!val || !validMonth(month) || month < minimum) {
      notify('请检查执行金额及生效月份。')
      return
    }
    setBusy(true)
    try {
      await save((b) => {
        const ruleId = rule?.ruleId ?? crypto.randomUUID(),
          id = ruleRevisionId(ruleId, month)
        if (rule && deletedSeries(b.rules).has(ruleId)) throw Error('这项规则已删除，请关闭编辑。')
        const occurrence = b.entries.find(
          (entry) => !entry.deleted && entry.ruleId === ruleId && entry.period === month,
        )
        if (
          occurrence &&
          (!!occurrence.planned !== (kind === 'plan') ||
            occurrence.type !== (kind === 'expense' ? 'expense' : 'income'))
        ) {
          throw Error('该月已有流水，变更规则类型请选择尚未生成流水的月份。')
        }
        const prev = b.rules.find((r) => r.id === id)
        const stamp = nextTimestamp(prev?.updatedAt)
        const revision: Rule = {
          ...(prev ?? entity(id, stamp)),
          updatedAt: stamp,
          deleted: false,
          ruleId,
          effectiveMonth: month,
          enabled,
          type: kind === 'expense' ? 'expense' : 'income',
          planned: kind === 'plan',
          amount: val,
          day: day === 'last' ? 'last' : Number(day),
          note: name.trim() || { plan: '常规收入', expense: '周期支出', income: '周期收入' }[kind]!,
          tagIds: rule?.tagIds ?? [],
        }
        const retained = b.rules.map((r) =>
          !enabled && r.ruleId === ruleId && r.effectiveMonth > month
            ? { ...r, enabled: false, updatedAt: nextTimestamp(r.updatedAt) }
            : r,
        )
        return { ...b, rules: replace(retained, revision) }
      })
      close()
      notify('规则已保存')
    } catch (err) {
      notify((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="subform" onSubmit={submit}>
      <div className="section-head">
        <h3>{rule ? '调整周期规则' : '新增周期规则'}</h3>
        <button className="icon-btn" type="button" aria-label="取消规则编辑" onClick={close}>
          <X size={17} />
        </button>
      </div>
      <div className="fields">
        <label>
          规则名称
          <input
            value={name}
            placeholder="例如：每月工资"
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          规则类型
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="plan">常规收入（计入月预算）</option>
            <option value="income">额外收入</option>
            <option value="expense">周期支出</option>
          </select>
        </label>
        <label>
          每期金额（元）
          <input
            required
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
        <label>
          {kind === 'plan' ? '预算释放日' : '执行日'}
          <DaySelect value={day} change={setDay} />
        </label>
        <label>
          生效月份
          <input
            required
            type="month"
            min={minimum}
            value={month}
            onChange={(e) => setMonth(e.target.value)}
          />
        </label>
        {rule && (
          <label>
            执行状态
            <select
              value={enabled ? 'on' : 'off'}
              onChange={(e) => setEnabled(e.target.value === 'on')}
            >
              <option value="on">启用</option>
              <option value="off">从生效月起停用</option>
            </select>
          </label>
        )}
      </div>
      {rule && <p>规则从所选月份起用于生成新流水。要修改已生成的这一期，请在历史账单中编辑。</p>}
      <button disabled={busy} className="primary">
        保存规则
      </button>
    </form>
  )
}
function AdjustmentForm({ book, today, save, notify, onEdit }: SettingsProps) {
  const [month, setMonth] = useState(today.slice(0, 7))
  const [draft, setDraft] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const parts = monthBudgetParts(book, month, today)
  const value = draft ?? (validMonth(month) ? formatMoney(parts.base).replaceAll(',', '') : '')
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || draft === null) return
    const target = parseMoney(draft, true)
    if (
      target === null ||
      !validMonth(month) ||
      month < book.configs.find((c) => !c.deleted)!.startMonth
    ) {
      notify('请检查月份和目标预算，金额最多两位小数。')
      return
    }
    setBusy(true)
    try {
      await save((b) => {
        const start = b.configs.find((c) => !c.deleted)?.startMonth
        if (!start || month < start) throw Error('所选月份早于预算起点。')
        const { released, adjustment } = monthBudgetParts(b, month, today)
        const amount = target - released
        if (!Number.isSafeInteger(amount)) throw Error('预算调整额超出可保存的范围。')
        if (amount === adjustment) return b
        const prev = b.adjustments.find((x) => x.id === month),
          stamp = nextTimestamp(prev?.updatedAt)
        return {
          ...b,
          adjustments: replace(b.adjustments, {
            ...(prev ?? entity(month, stamp)),
            updatedAt: stamp,
            deleted: false,
            month,
            amount,
          }),
        }
      })
      setDraft(null)
      notify('单月预算已保存')
    } catch (err) {
      notify((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="panel settings-block">
      <h2>单月预算调整</h2>
      <p>输入所选月份截至目前的目标预算。保存后，本月后续释放的常规收入仍会增加预算。</p>
      <form onSubmit={submit}>
        <div className="fields">
          <label>
            调整月份
            <input
              type="month"
              required
              value={month}
              min={book.configs.find((c) => !c.deleted)?.startMonth}
              onChange={(e) => {
                setMonth(e.target.value)
                setDraft(null)
              }}
            />
          </label>
          <label>
            目标月预算（元）
            <input
              required
              value={value}
              inputMode="decimal"
              onChange={(e) => setDraft(e.target.value)}
            />
          </label>
        </div>
        <div className="form-actions">
          <button className="secondary" disabled={busy || draft === null}>保存月预算</button>
          <small>
            {month === today.slice(0, 7) ? '当前月预算' : '所选月预算'} ¥
            {validMonth(month) ? formatMoney(parts.base) : '—'}
          </small>
        </div>
      </form>
      {validMonth(month) && (
        <details className="budget-sources">
          <summary>
            已入账常规收入 ¥{formatMoney(parts.released)} · 单月调整 ¥{formatMoney(parts.adjustment)}
          </summary>
          {parts.entries.length ? (
            parts.entries
              .sort((a, b) => b.date.localeCompare(a.date))
              .map((entry) => <EntryRow key={entry.id} book={book} entry={entry} open={onEdit} showDate />)
          ) : (
            <p>这个月还没有已入账的常规收入。</p>
          )}
        </details>
      )}
    </section>
  )
}
export function BudgetSettings(props: SettingsProps) {
  const { book } = props
  const [editing, setEditing] = useState<Rule | 'new' | null>(null)
  const deleted = deletedSeries(book.rules)
  const revisions = book.rules
    .filter((r) => !deleted.has(r.ruleId))
    .sort((a, b) => b.effectiveMonth.localeCompare(a.effectiveMonth))
  const latest = Array.from(new Set(revisions.map((r) => r.ruleId))).map((id) =>
    revisions.find((r) => r.ruleId === id)!,
  )
  async function remove(rule: Rule) {
    const month = props.today.slice(0, 7)
    if (
      !window.confirm(
        `删除“${rule.note || '周期规则'}”？从 ${month} 起取消尚未生成的期次，已生成的流水继续按其日期计入账本。`,
      )
    )
      return
    try {
      await props.save((current) => deleteRuleFromMonth(current, rule.ruleId, month))
      if (editing && editing !== 'new' && editing.ruleId === rule.ruleId) setEditing(null)
      props.notify('规则已删除')
    } catch (err) {
      props.notify((err as Error).message)
    }
  }
  return (
    <>
      <ConfigForm key={book.configs.find((c) => !c.deleted)?.updatedAt ?? 'new'} {...props} />
      {book.configs.some((c) => !c.deleted) && (
        <>
          <section className="panel settings-block">
            <div className="section-head">
              <h2>常规收入与周期账单</h2>
              <button className="text-btn" onClick={() => setEditing('new')}>
                <Plus size={15} />
                新增规则
              </button>
            </div>
            <p>
              常规收入在释放日生成流水，按该笔金额增加当月预算。周期支出和额外收入也在各自的执行日记账。
            </p>
            {latest.length === 0 && <p className="muted">还没有周期规则。</p>}
            {latest.map((r) => (
              <div className="rule-line" key={r.ruleId}>
                <div>
                  <strong>{r.note || '周期规则'}</strong>
                  <small>
                    {r.planned ? '计划收入' : r.type === 'income' ? '额外收入' : '周期支出'} ·{' '}
                    {r.effectiveMonth} 起
                    {r.enabled
                      ? ' · 每月' + (r.day === 'last' ? '最后一日' : r.day + '日')
                      : '停用'}
                  </small>
                </div>
                <Money value={r.amount} />
                <button
                  className="icon-btn"
                  aria-label={'调整' + r.note}
                  onClick={() => setEditing(r)}
                >
                  <Pencil size={16} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  title="删除规则"
                  aria-label={'删除规则：' + (r.note || '周期规则')}
                  onClick={() => void remove(r)}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
            {editing && (
              <RuleForm
                key={editing === 'new' ? 'new' : editing.id}
                {...props}
                rule={editing === 'new' ? undefined : editing}
                close={() => setEditing(null)}
              />
            )}
          </section>
          <AdjustmentForm {...props} />
        </>
      )}
    </>
  )
}
