import { useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowRight, ArrowRightLeft, CalendarCheck, Heart, Plus, X } from 'lucide-react'
import {
  budgetAt, entity, formatMoney, parseMoney, planStates, savingsAt, todayLocal, transferFunds,
  type Entry, type ExpensePlan, type Ledger,
} from '../domain'
import { assertTarget, detachPayment, saveTarget, toggleMonthly } from '../domain/targets'
import { Money } from './common'
import { BalancePlans } from './BalancePlans'
import { Savings, Progress } from './Savings'
import './management.css'

export interface ManagementProps {
  book: Ledger
  today: string
  date: string
  section: 'budget' | 'wishlist' | 'saving' | 'balancing'
  save: (fn: (book: Ledger) => Ledger) => Promise<void>
  notify: (message: string) => void
  onPay: (item: ExpensePlan) => void
  onEdit: (entry: Entry) => void
}

type Edit = { item?: ExpensePlan, transfer?: boolean }

function ProjectDialog({ book, today, save, section, edit, close }: ManagementProps & {
  edit: Edit
  close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const { item, transfer } = edit
  const isPlan = section === 'budget'
  const [id] = useState(() => crypto.randomUUID())
  const [day] = useState(today)
  const [name, setName] = useState(item?.name ?? '')
  const [tagIds, setTags] = useState(item?.tagIds ?? [])
  const [monthly, setMonthly] = useState(item?.monthly ?? false)
  const [text, setText] = useState(item && !transfer ? formatMoney(item.amount).replaceAll(',', '') : '')
  const [release, setRelease] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const amount = parseMoney(text)
  const caps = transfer ? savingsAt(book, today) : undefined
  const state = caps?.wishes.find(row => row.wish.id === item?.id)
  const limit = release ? state?.releasable ?? 0 : Math.min(caps?.ordinaryCap ?? 0, state?.gap ?? 0)
  const title = transfer ? item!.name : (item ? '编辑' : '新增') + (isPlan ? '预算支出' : '愿望')
  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || !amount) return
    setBusy(true)
    try {
      await save(latest => {
        if (todayLocal() !== day) throw Error('日期已切换，请重新打开。')
        if (transfer && item) {
          assertTarget(latest, item, day)
          return transferFunds(latest, item.id, release ? -amount : amount, day, todayLocal(), id)
        }
        const row = item ?? { ...entity((isPlan ? 'plan:' : 'wish:') + id), date: day }
        const target = { ...row, amount, name: name.trim(), tagIds }
        return saveTarget(latest, isPlan && (monthly || item?.monthly)
          ? { ...target, monthly } : target, day, item)
      })
      close()
    } catch (cause) {
      setError((cause as Error).message)
      setBusy(false)
    }
  }

  return (
    <dialog className="project-dialog" ref={dialog} aria-labelledby="project-title" onCancel={close}>
      <form onSubmit={submit}>
        <div className="section-head">
          <h2 id="project-title">{title}</h2>
          <button className="icon-btn" type="button" aria-label="关闭" onClick={close}><X size={18} /></button>
        </div>
        {transfer ? (
          <>
            <div className="themes">
              <button type="button" className={!release ? 'selected' : ''} onClick={() => setRelease(false)}>普通划转</button>
              <button type="button" className={release ? 'selected' : ''} onClick={() => setRelease(true)}>划回</button>
            </div>
            <p>已攒 ¥{formatMoney(state?.saved ?? 0)} · {release ? '可划回' : '可划入'} ¥{formatMoney(limit)}</p>
            {!!state?.today && <p>今天攒下的资金请在「主动攒钱」修改。</p>}
          </>
        ) : (
          <label>名称 / 备注<input required value={name} onChange={e => setName(e.target.value)} /></label>
        )}
        <label>{transfer ? '划转金额' : isPlan ? '预计金额' : '目标价格'}（元）
          <input required inputMode="decimal" placeholder="0.00" value={text} onChange={e => setText(e.target.value)} />
        </label>
        {text && !amount && <p role="alert">请输入正数，最多两位小数。</p>}
        {transfer && amount !== null && amount > limit && <p role="alert">金额超过当前上限。</p>}
        {isPlan && (
          <div>
            <button className="monthly-toggle" type="button" role="switch"
              aria-checked={monthly} onClick={() => setMonthly(!monthly)}>
              每月重复 <span aria-hidden="true" />
            </button>
            <p>{monthly ? '每月 1 日按预计金额预留，支付时手动确认。' : '仅本月预留，月底未付自动释放。'}</p>
          </div>
        )}
        {!transfer && (
          <div className="project-tags">
            {book.tags.filter(tag => !tag.deleted).map(tag =>
              <button type="button" key={tag.id} aria-pressed={tagIds.includes(tag.id)}
                onClick={() => setTags(tagIds.includes(tag.id) ? tagIds.filter(id => id !== tag.id) : [...tagIds, tag.id])}>
                {tag.name}
              </button>)}
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        <button className="primary" disabled={busy || !amount || (transfer ? amount > limit : !name.trim())}>
          {transfer ? (release ? '确认划回' : '确认划转') : '保存项目'}
        </button>
      </form>
    </dialog>
  )
}

function Projects(props: ManagementProps) {
  const { book, date, today, section, save, notify, onEdit, onPay } = props
  const isPlan = section === 'budget'
  const [edit, setEdit] = useState<Edit>()
  const past = date < today
  const metrics = budgetAt(book, date)
  const caps = savingsAt(book, date)
  const states = isPlan ? planStates(book, date) : caps.wishes
  const scheduled = new Map<string, Entry>()
  if (isPlan && !past) {
    for (const entry of book.entries) {
      if (entry.paymentFor && !entry.deleted && entry.date > today)
        scheduled.set(entry.paymentFor, entry)
    }
  }
  const totals = isPlan
    ? [['常规月预算', metrics.regularBase], ['待付预留', metrics.reserved], ['日常月基准', metrics.base]] as const
    : [['专项资金', metrics.earmarked], ['自由预算', metrics.remaining], ['可普通划转', caps.ordinaryCap]] as const

  async function changeSchedule(item: ExpensePlan) {
    const message = item.monthly ? '从下月起停止重复？本月账单和预留将保留。'
      : '从下月起，每月 1 日按预计金额预留，支付时手动确认。开启每月重复？'
    if (!confirm(message)) return
    try {
      await save(latest => toggleMonthly(latest, item, todayLocal()))
    } catch (cause) {
      notify((cause as Error).message)
    }
  }

  async function end(item: ExpensePlan, payment?: Entry) {
    const message = payment ? '解除关联并移除计划？这笔账单将作为普通支出保留。'
      : item.monthly ? '移除「' + item.name + '」并停止每月重复？本月预留将退回自由预算。'
      : isPlan ? '取消并移除「' + item.name + '」？预留金额将退回自由预算。'
      : '取消「' + item.name + '」并释放剩余预留？'
    if (!confirm(message)) return
    try {
      await save(latest => {
        if (todayLocal() !== today) throw Error('日期已切换，请重新打开。')
        return payment ? detachPayment(latest, item, payment, today)
          : saveTarget(latest, { ...item, closedOn: today }, today, item)
      })
    } catch (cause) {
      notify((cause as Error).message)
    }
  }

  return (
    <>
      <section className="panel project-list">
        <div className="section-head">
          <h2>{isPlan ? <CalendarCheck size={18} /> : <Heart size={18} />}{isPlan ? '预算支出' : '愿望单'}</h2>
          {!past && <button className="text-btn" onClick={() => setEdit({})}>
            <Plus size={16} />{isPlan ? '新增预算支出' : '新增愿望'}
          </button>}
        </div>
        <dl className="project-totals">
          {totals.map(([label, value]) => <div key={label}><dt>{label}</dt><dd><Money value={value} /></dd></div>)}
        </dl>
        {isPlan ? (
          <p className="project-help">预计金额从当月基准预留，付款时按实付结算。周期账单请先停用重复规则，已记账的项目请勿再次支付。</p>
        ) : !past && (
          <a className="save-link" href="#saving">
            <strong>主动攒钱</strong><span>可分配 ¥{formatMoney(caps.savingCap)}</span><ArrowRight size={16} />
          </a>
        )}
        {metrics.base < 0 && <p className="negative">日常月基准为负，请检查预算支出和已释放收入。</p>}
        {!isPlan && caps.overLimit && <p className="negative">已攒资金超出当前限额，请先减少分配或划回资金。</p>}
        {!states.length && <p className="project-empty">{isPlan ? '本月还没有预算支出' : '还没有愿望项目'}</p>}
        {states.map(state => {
          const wish = 'wish' in state ? state : undefined
          const item = 'plan' in state ? state.plan : state.wish
          const { payment, closed } = state
          const upcoming = scheduled.get(item.id)
          const linked = payment ?? upcoming
          const active = !closed && !linked && !past
          const status = upcoming ? '待生效' : payment ? (isPlan ? '已支付' : '已购买') : closed ? '已取消'
            : isPlan ? (past ? '未付 · 到期已释放' : '待支付') : '攒钱中'
          return (
            <article key={item.id} className="project-row">
              <div className="section-head"><h3>{item.name}</h3><span>{status}</span></div>
              <div className="project-detail">
                {item.monthly && !closed && <>每月重复 · </>}
                {wish && !payment && !closed ? <>已攒 ¥{formatMoney(wish.saved)} / ¥{formatMoney(item.amount)}</>
                  : <>预计 ¥{formatMoney(item.amount)}</>}
                {payment && <> · 实付 ¥{formatMoney(payment.amount)} · {payment.date.slice(5)}</>}
                {upcoming && <> · {upcoming.date.slice(5)} 入账 ¥{formatMoney(upcoming.amount)}</>}
              </div>
              {wish && !payment && !closed && <Progress original={wish.saved} added={0} target={item.amount} />}
              {wish?.conflict && <p className="negative">合并后划回超过当时余额，超出部分未释放。</p>}
              {payment && item.closedOn && <p className="negative">取消与付款冲突，按实际账单结算。</p>}
              <div className="form-actions">
                {active && <>
                  <button className="secondary" onClick={() => onPay(item)}>{isPlan ? '确认支付' : '购买'}</button>
                  {wish && <button className="text-btn" onClick={() => setEdit({ item, transfer: true })}>
                    <ArrowRightLeft size={15} />划转
                  </button>}
                  <button className="text-btn" onClick={() => setEdit({ item })}>编辑</button>
                  <button className="text-btn muted" onClick={() => void end(item)}>取消项目</button>
                </>}
                {linked && <>
                  <button className="text-btn" onClick={() => onEdit(linked)}>查看账单</button>
                  {isPlan && <button className="text-btn muted" onClick={() => void end(item, linked)}>解除关联</button>}
                </>}
                {isPlan && !past && !closed && (
                  <button className="text-btn" onClick={() => void changeSchedule(item)}>
                    {item.monthly ? '停止重复' : '每月重复'}
                  </button>
                )}
              </div>
            </article>
          )
        })}
      </section>
      {edit && <ProjectDialog {...props} edit={edit} close={() => setEdit(undefined)} />}
    </>
  )
}

export function Management(props: ManagementProps) {
  const { section, book } = props
  if (!book.configs.some(c => !c.deleted))
    return <a className="text-btn" href="#settings">先设置预算起点 <ArrowRight size={16} /></a>
  if (section === 'saving') return <Savings {...props} />
  return (
    <div className="management">
      <nav className="settings-tabs" aria-label="预算分类">
        {Object.entries({ budget: '预算支出', wishlist: '愿望单', balancing: '主动平账' }).map(([id, label]) =>
          <button key={id} aria-pressed={section === id} onClick={() => { location.hash = id }}>{label}</button>)}
      </nav>
      {section === 'balancing' ? <BalancePlans {...props} /> : <Projects {...props} />}
    </div>
  )
}
