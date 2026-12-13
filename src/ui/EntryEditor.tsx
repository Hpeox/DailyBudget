import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Calculator, CalendarDays, Check, ChevronDown, Plus, Trash2, X } from 'lucide-react'
import {
  activeRules,
  budgetAt,
  dueEntries,
  entity,
  formatMoney,
  nextTimestamp,
  parseMoney,
  periodId,
  previewBudget,
  ruleRevisionId,
  todayLocal,
  validDate,
} from '../domain'
import type { Entry, EntryType, ExpensePlan, Ledger, Rule, Tag } from '../domain'
import { checkPayment, findTarget, paymentDateError } from '../domain/targets'
import { EntrySplit } from './EntrySplit'
import './editor.css'

export interface EntryEditorProps {
  ledger: Ledger
  today: string
  entry?: Entry
  payment?: ExpensePlan
  initialDate?: string
  onSave: (update: (latest: Ledger) => Ledger) => Promise<unknown>
  onClose: () => void
}

const typeLabels = { expense: '支出', income: '收入', refund: '退款' } as const
const entryTypes: EntryType[] = ['expense', 'income', 'refund']

function amountForInput(fen: number) {
  const digits = String(fen).padStart(3, '0')
  return digits.slice(0, -2) + '.' + digits.slice(-2)
}

function checkUnchanged(latest: Ledger, original: Entry | undefined, id: string) {
  const current = latest.entries.find((item) => item.id === id)
  // A deterministic LWW tie-break may choose a different edit with the same timestamp.
  const changed =
    current &&
    original &&
    (current.amount !== original.amount ||
      current.type !== original.type ||
      current.date !== original.date ||
      current.note !== original.note ||
      current.planned !== original.planned ||
      current.paymentFor !== original.paymentFor ||
      current.tagIds.length !== original.tagIds.length ||
      current.tagIds.some((tag, i) => tag !== original.tagIds[i]))
  if (
    changed ||
    current?.updatedAt !== original?.updatedAt ||
    current?.deleted !== original?.deleted
  ) {
    throw new Error('这笔账单已在其他窗口修改，请关闭后重新打开。')
  }
}

function PreviewMetric({
  title,
  value,
  before,
}: {
  title: string
  value?: number
  before: number
}) {
  const delta = value === undefined ? 0 : value - before
  const roundedDelta = Math.round(Math.abs(delta))
  return (
    <div>
      <span className="entry-preview-label">{title}</span>
      <strong className={value !== undefined && value < 0 ? 'entry-negative' : ''}>
        {value === undefined ? '—' : '¥' + formatMoney(value)}
      </strong>
      <small>
        {value === undefined
          ? '待输入'
          : roundedDelta === 0
            ? '较当前持平'
            : '较当前 ' + (delta > 0 ? '+' : '−') + formatMoney(roundedDelta)}
      </small>
    </div>
  )
}

export function EntryEditor({
  ledger,
  today,
  entry,
  payment,
  initialDate,
  onSave,
  onClose,
}: EntryEditorProps) {
  const [type, setType] = useState<EntryType>(entry?.type ?? 'expense')
  const [target] = useState(() => payment ?? (entry?.paymentFor ? findTarget(ledger, entry.paymentFor) : undefined))
  const [previousPayment] = useState(() => payment && ledger.entries.find(e => e.id === 'payment:' + payment.id))
  const isWish = target?.id.startsWith('wish:')
  const [amountText, setAmountText] = useState(() => {
    const source = entry ?? target
    return source ? amountForInput(source.amount) : ''
  })
  const [date, setDate] = useState(entry?.date ?? initialDate ?? today)
  const [note, setNote] = useState(entry?.note ?? target?.name ?? '')
  const [tagIds, setTagIds] = useState<string[]>(entry?.tagIds ?? target?.tagIds ?? [])
  const [draftTags, setDraftTags] = useState<Tag[]>([])
  const [newTag, setNewTag] = useState('')
  const [addingTag, setAddingTag] = useState(false)
  const [splitOpen, setSplitOpen] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [repeat, setRepeat] = useState(false)
  const [scheduleDay, setScheduleDay] = useState('date')
  const [planId, setPlanId] = useState('')
  const [linkedOriginal, setLinkedOriginal] = useState<Entry>()
  const [deleting, setDeleting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [newEntryId] = useState(() => crypto.randomUUID())
  const [newRuleId] = useState(() => crypto.randomUUID())
  const dialog = useRef<HTMLDialogElement>(null)
  const amountInput = useRef<HTMLInputElement>(null)
  const saving = useRef(false)
  const month = date.slice(0, 7)
  const validCalendarDate = validDate(date)
  const startMonth = ledger.configs.find(
    (item) => !item.deleted && item.id === 'budget',
  )?.startMonth
  const dateError = !validCalendarDate
    ? '请选择有效日期。'
    : startMonth && month < startMonth
      ? '此日期早于预算起始月，请先在设置中调整起始月份。'
      : target ? paymentDateError(target, date, today) : ''
  const amount = parseMoney(amountText)
  const amountError =
    amountText && (amount === null || amount <= 0) ? '请输入大于零的金额，最多两位小数。' : ''
  const planOptions = useMemo(
    () => (validCalendarDate ? activeRules(ledger, month).filter((rule) => rule.planned) : []),
    [ledger, month, validCalendarDate],
  )
  const selectedPlan =
    !entry && type === 'income' ? planOptions.find((rule) => rule.ruleId === planId) : undefined
  const planUnavailable = !entry && type === 'income' && !!planId && !selectedPlan
  const newRepeat = !entry && repeat && type !== 'refund' && !selectedPlan
  const original = entry ?? previousPayment ?? (selectedPlan ? linkedOriginal : undefined)
  const ruleDay =
    scheduleDay === 'last'
      ? 'last'
      : scheduleDay === 'date'
        ? Number(date.slice(-2))
        : Number(scheduleDay)
  const visibleTags = [...ledger.tags.filter((tag) => !tag.deleted), ...draftTags]
  const baseline = useMemo(() => budgetAt(ledger, today), [ledger, today])

  useLayoutEffect(() => {
    const node = dialog.current!
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    node.showModal()
    amountInput.current?.focus({ preventScroll: true })
    const viewport = window.visualViewport
    const resize = () => {
      if (!viewport) return
      node.style.setProperty('--entry-visible-height', viewport.height + 'px')
      node.style.setProperty('--entry-visible-top', viewport.offsetTop + 'px')
      node.toggleAttribute('data-compact', viewport.height < 500)
    }
    resize()
    viewport?.addEventListener('resize', resize)
    viewport?.addEventListener('scroll', resize)
    return () => {
      viewport?.removeEventListener('resize', resize)
      viewport?.removeEventListener('scroll', resize)
      document.body.style.overflow = previousOverflow
      node.close()
      trigger?.focus({ preventScroll: true })
    }
  }, [])

  const draft = useMemo(() => {
    if (amount === null || amount <= 0 || dateError || planUnavailable) return null
    const ruleId = entry?.ruleId ?? selectedPlan?.ruleId ?? (newRepeat ? newRuleId : undefined)
    const id = target ? 'payment:' + target.id : entry?.id ?? (ruleId ? periodId(ruleId, month) : newEntryId)
    const metadata = original ?? entity(id)
    const candidate: Entry = {
      ...metadata,
      id,
      type,
      amount,
      date,
      note: note.trim(),
      tagIds,
      deleted: false,
      ...(target && { paymentFor: target.id }),
      ...(ruleId && {
        ruleId,
        period: entry?.period ?? month,
        planned: entry?.planned ?? !!selectedPlan,
      }),
    }
    const rule: Rule | undefined = newRepeat
      ? {
          ...entity(ruleRevisionId(newRuleId, month)),
          ruleId: newRuleId,
          effectiveMonth: month,
          enabled: true,
          planned: false,
          type,
          amount,
          day: ruleDay,
          note: candidate.note,
          tagIds,
        }
      : undefined
    return { candidate, rule }
  }, [
    amount,
    date,
    dateError,
    entry,
    month,
    newEntryId,
    newRepeat,
    newRuleId,
    note,
    original,
    planUnavailable,
    ruleDay,
    selectedPlan,
    target,
    tagIds,
    type,
  ])

  const preview = useMemo(
    () => (draft ? previewBudget(ledger, draft.candidate, today, draft.rule) : undefined),
    [ledger, draft, today],
  )

  function addTag() {
    const name = newTag.trim()
    if (!name) return
    const existing = visibleTags.find((tag) => tag.name === name)
    const tag = existing ?? { ...entity(crypto.randomUUID()), name }
    if (!existing) setDraftTags((tags) => [...tags, tag])
    setTagIds((ids) => (ids.includes(tag.id) ? ids : [...ids, tag.id]))
    setAddingTag(false)
    setNewTag('')
  }

  function choosePlan(id: string) {
    const rule = planOptions.find((item) => item.ruleId === id)
    const target = rule ? ledger.entries.find((item) => item.id === periodId(id, month)) : undefined
    setPlanId(id)
    setLinkedOriginal(target)
    setRepeat(false)
    if (!rule) return
    if (!amountText) setAmountText(amountForInput(target?.amount ?? rule.amount))
    if (!note) setNote(target?.note || rule.note)
    if (tagIds.length === 0) setTagIds(target?.tagIds ?? rule.tagIds)
  }

  function changeDate(value: string) {
    setDate(value)
    const newMonth = value.slice(0, 7)
    if (planId && validDate(value) && newMonth !== month) {
      setLinkedOriginal(ledger.entries.find((item) => item.id === periodId(planId, newMonth)))
    }
  }

  async function commit(remove = false) {
    if (saving.current || (!remove && !draft) || (remove && !entry)) return
    saving.current = true
    setBusy(true)
    setError('')
    try {
      await onSave((latest) => {
        const id = remove ? entry!.id : draft!.candidate.id
        checkUnchanged(latest, original, id)
        if (payment && previousPayment && !previousPayment.deleted)
          throw Error('已付款，请重新打开关联账单。')
        const now = nextTimestamp(original?.updatedAt)
        if (remove) {
          return {
            ...latest,
            entries: latest.entries.map((item) =>
              item.id === id ? { ...item, updatedAt: now, deleted: true } : item,
            ),
          }
        }
        const prepared = target ? checkPayment(latest, target, draft!.candidate, todayLocal()) : latest
        const currentStart = latest.configs.find(
          (item) => item.id === 'budget' && !item.deleted,
        )?.startMonth
        if (currentStart && month < currentStart) throw new Error('请先在设置中调整预算起始月份。')
        if (
          selectedPlan &&
          !activeRules(latest, month).some(
            (rule) => rule.planned && rule.ruleId === selectedPlan.ruleId,
          )
        ) {
          throw new Error('所选收入计划已经更新，请重新选择。')
        }
        const tags = [...latest.tags]
        const finalIds = draft!.candidate.tagIds.map((id) => {
          const local = draftTags.find((tag) => tag.id === id)
          if (!local) return id
          const existing = tags.find((tag) => !tag.deleted && tag.name === local.name)
          if (existing) return existing.id
          tags.push({ ...local, updatedAt: now })
          return local.id
        })
        const ids = [...new Set(finalIds)]
        const saved = { ...draft!.candidate, tagIds: ids, updatedAt: now }
        const rule = draft!.rule
        const next = {
          ...prepared,
          tags,
          entries: [...latest.entries.filter((item) => item.id !== saved.id), saved],
          rules: rule ? [...latest.rules, { ...rule, updatedAt: now, tagIds: ids }] : latest.rules,
        }
        const due = dueEntries(next, today)
        return due.length ? { ...next, entries: [...next.entries, ...due] } : next
      })
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '写入失败，请重试。')
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  return (
    <dialog
      className="entry-overlay"
      ref={dialog}
      aria-labelledby="entry-title"
      onCancel={(e) => {
        e.preventDefault()
        if (!saving.current) onClose()
      }}
    >
      <div className="entry-sheet" aria-busy={busy}>
        <header className="entry-header">
          <h2 id="entry-title">{entry ? '编辑账单' : target ? (isWish ? '购买愿望' : '确认支付') : '记一笔'}</h2>
          <button
            className="entry-icon-button"
            type="button"
            aria-label="关闭记账"
            disabled={busy}
            onClick={onClose}
          >
            <X size={21} />
          </button>
        </header>
        <div className="entry-scroll">
          {target ? (
            <p className="entry-hint">
              {isWish ? '愿望单' : '预算支出'} · {target.name} · 预计 ¥{formatMoney(target.amount)}
              {!isWish && preview && date > today ? (
                <span className="payment-impact">付款将在 {date} 生效，此前按预计金额预留。</span>
              ) : payment && preview && (
                <span className="payment-impact">
                  结算后自由预算 ¥{formatMoney(preview.remaining)}（变化 {preview.remaining > baseline.remaining ? '+' : ''}{formatMoney(preview.remaining - baseline.remaining)}）
                </span>
              )}
            </p>
          ) : <div className="entry-types" role="group" aria-label="流水类型">
            {entryTypes.map((item) => (
              <button
                type="button"
                key={item}
                aria-pressed={type === item}
                disabled={!!entry?.planned && item !== 'income'}
                onClick={() => {
                  if (type !== item) {
                    setType(item)
                    setPlanId('')
                    setLinkedOriginal(undefined)
                  }
                }}
              >
                {typeLabels[item]}
              </button>
            ))}
          </div>}
          <div className="entry-amount-label">
            <label htmlFor="entry-amount">金额</label>
            <button
              type="button"
              className="entry-link"
              aria-expanded={splitOpen}
              onClick={() => setSplitOpen(!splitOpen)}
            >
              <Calculator size={16} /> AA 计算器
            </button>
          </div>
          <div className="entry-amount">
            <span aria-hidden="true">¥</span>
            <input
              ref={amountInput}
              id="entry-amount"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00"
              aria-invalid={!!amountError}
              value={amountText}
              onChange={(e) => setAmountText(e.target.value)}
            />
          </div>
          {amountError && (
            <p className="entry-error" role="status">
              {amountError}
            </p>
          )}
          {splitOpen && (
            <EntrySplit
              initialAmount={amountText}
              onApply={(value) => {
                setAmountText(amountForInput(value))
                setSplitOpen(false)
                amountInput.current?.focus()
              }}
            />
          )}
          {!entry && type === 'income' && (planOptions.length > 0 || planUnavailable) && (
            <label className="entry-field">
              收入来源
              <select value={planId} onChange={(e) => choosePlan(e.target.value)}>
                <option value="">额外收入</option>
                {planUnavailable && (
                  <option value={planId} disabled>
                    所选计划已变更，请重新选择
                  </option>
                )}
                {planOptions.map((rule) => (
                  <option key={rule.id} value={rule.ruleId}>
                    {rule.note || '常规收入'} · ¥{formatMoney(rule.amount)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {(selectedPlan || entry?.planned) && (
            <p className="entry-hint">
              这笔金额在账单日期释放为当月常规预算。保存会更新同一期流水，并按新金额和日期重算预算。
            </p>
          )}
          <label className="entry-field">
            备注 <span className="entry-optional">选填</span>
            <input
              value={note}
              placeholder="这笔钱用在了哪里？"
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <div className="entry-field">
            <span>
              标签 <span className="entry-optional">可多选</span>
            </span>
            <div className="entry-tags" role="group" aria-label="账单标签">
              {visibleTags.map((tag) => (
                <button
                  type="button"
                  key={tag.id}
                  aria-pressed={tagIds.includes(tag.id)}
                  onClick={() =>
                    setTagIds((ids) =>
                      ids.includes(tag.id) ? ids.filter((id) => id !== tag.id) : [...ids, tag.id],
                    )
                  }
                >
                  {tagIds.includes(tag.id) && <Check size={14} />} {tag.name}
                </button>
              ))}
              <button
                type="button"
                aria-label="新建标签"
                aria-expanded={addingTag}
                onClick={() => setAddingTag(!addingTag)}
              >
                <Plus size={16} /> 标签
              </button>
            </div>
            {addingTag && (
              <div className="entry-new-tag">
                <input
                  aria-label="新标签名称"
                  placeholder="标签名称"
                  value={newTag}
                  onChange={(e) => setNewTag(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      addTag()
                    }
                  }}
                />
                <button
                  type="button"
                  className="entry-small-button"
                  disabled={!newTag.trim()}
                  onClick={addTag}
                >
                  添加
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            className="entry-details-trigger"
            aria-expanded={detailsOpen}
            onClick={() => setDetailsOpen(!detailsOpen)}
          >
            <CalendarDays size={17} /> 日期与重复 <span>{date === today ? '今天' : date}</span>
            <ChevronDown size={16} className={detailsOpen ? 'entry-rotate' : ''} />
          </button>
          {detailsOpen && (
            <div className="entry-details">
              <label className="entry-field">
                账单日期
                <input type="date" value={date} onChange={(e) => changeDate(e.target.value)} />
              </label>
              {!entry && !target && type !== 'refund' && !selectedPlan && (
                <label className="entry-check">
                  <input
                    type="checkbox"
                    checked={repeat}
                    onChange={(e) => setRepeat(e.target.checked)}
                  />{' '}
                  每月重复
                </label>
              )}
              {newRepeat && (
                <label className="entry-field">
                  每月执行日
                  <select value={scheduleDay} onChange={(e) => setScheduleDay(e.target.value)}>
                    <option value="date">沿用账单日期（{Number(date.slice(-2)) || '—'} 日）</option>
                    <option value="last">每月最后一天</option>
                    {Array.from({ length: 31 }, (_, i) => (
                      <option value={i + 1} key={i}>
                        {i + 1} 日
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {entry?.ruleId && (
                <p className="entry-hint">本次编辑仅作用于这一期。后续期次可在设置中调整。</p>
              )}
            </div>
          )}
          {dateError && (
            <p className="entry-error" role="status">
              {dateError}
            </p>
          )}
          {entry && (
            <button
              type="button"
              className="entry-delete"
              aria-expanded={deleting}
              onClick={() => setDeleting(!deleting)}
            >
              <Trash2 size={16} /> 删除账单
            </button>
          )}
        </div>
        <footer className="entry-footer">
          {deleting ? (
            <div className="entry-confirm" role="group" aria-label="确认删除">
              <p>删除这笔账单？{entry?.ruleId && '这一期不会再次生成。'}
                {target && (target.closedOn ? (isWish ? '愿望将回到已取消状态。' : '已取消的计划将从列表移除。') : isWish
                  ? '愿望将重新开放并恢复专项资金。' : '计划将恢复待支付，跨月则按到期未付处理。')}
              </p>
              <button
                type="button"
                className="entry-small-button"
                disabled={busy}
                onClick={() => setDeleting(false)}
              >
                保留
              </button>
              <button
                type="button"
                className="entry-small-button entry-negative"
                disabled={busy}
                onClick={() => void commit(true)}
              >
                确认删除
              </button>
            </div>
          ) : (
            <>
              <div className="entry-preview" aria-label="保存后预算预览" aria-live="polite">
                <p>保存后预算预览{preview && preview.deduction > 0 &&
                  ' · 平账后今日剩余 ¥' + formatMoney(preview.todayRemaining)}</p>
                <PreviewMetric
                  title="今日累计可用额度"
                  value={preview?.available}
                  before={baseline.available}
                />
                <PreviewMetric
                  title="剩余日均建议（含今日）"
                  value={preview?.dailySuggested}
                  before={baseline.dailySuggested}
                />
              </div>
              <button
                type="button"
                className="entry-save"
                disabled={busy || !draft || splitOpen}
                onClick={() => void commit()}
              >
                <Check size={18} />
                {busy
                  ? '正在保存…'
                  : splitOpen
                    ? '先填入 AA 金额或收起计算器'
                    : entry
                      ? '保存修改'
                      : '保存账单'}
              </button>
            </>
          )}
          {error && (
            <p className="entry-error" role="alert">
              {error}
            </p>
          )}
        </footer>
      </div>
    </dialog>
  )
}

export default EntryEditor
