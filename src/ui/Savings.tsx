import { useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { canonical } from '../data/snapshot'
import {
  formatMoney, increaseSaving, parseMoney, saveAllocation, savingsAt, savingStep, todayLocal,
} from '../domain'
import type { ManagementProps } from './Management'

export function Progress({ original, added, target }: {
  original: number
  added: number
  target: number
}) {
  return (
    <div className="savings-track" aria-hidden="true">
      <span style={{ width: Math.min(100, original / target * 100) + '%' }} />
      <span style={{ width: added / target * 100 + '%' }} />
    </div>
  )
}

const percent = new Intl.NumberFormat('zh-CN', {
  style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1,
})

export function WishlistProgress({ wishes }: { wishes: ReturnType<typeof savingsAt>['wishes'] }) {
  let saved = 0
  let target = 0
  for (const row of wishes) {
    if (row.closed || row.payment) continue
    saved += row.saved
    target += row.wish.amount
  }
  if (!target) return null
  return (
    <div className="wishlist-progress" aria-live="polite">
      <div className="section-head">
        <strong>总体进度</strong>
        <span>¥{formatMoney(saved)} / ¥{formatMoney(target)}</span>
        <strong>{percent.format(saved / target)}</strong>
      </div>
      <Progress original={saved} added={0} target={target} />
    </div>
  )
}

const inputValue = (amount: number) => formatMoney(amount).replaceAll(',', '').replace(/\.00$/, '')

export function Savings({ book, today, save, notify }: ManagementProps) {
  const [day] = useState(today)
  const caps = savingsAt(book, day)
  const [step] = useState(() => savingStep(caps.fullCap))
  const [changes, setChanges] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const current = book.allocations.find(row => row.date === day)
  const [revision, setRevision] = useState<string>()
  const stale = revision !== undefined && revision !== canonical(current ?? null)
  const editable = caps.wishes.filter(row => !row.payment && !row.closed)
  const amounts = { ...caps.amounts }
  let invalid = false
  for (const { wish } of editable) {
    const text = changes[wish.id]
    if (text === undefined) continue
    const amount = parseMoney(text || '0')
    if (amount === null) invalid = true
    else if (!amount) delete amounts[wish.id]
    else amounts[wish.id] = amount
  }
  const total = Object.values(amounts).reduce((sum, amount) => sum + amount, 0)
  const remaining = Math.max(0, caps.fullCap - total)
  const changed = canonical(amounts) !== canonical(caps.amounts)
  const over = total > caps.fullCap || editable.some(row =>
    row.releasable + (amounts[row.wish.id] ?? 0) > row.wish.amount)
  function change(id: string, value: string) {
    setRevision(revision ?? canonical(current ?? null))
    setChanges(prev => ({ ...prev, [id]: value }))
    setError('')
  }
  async function commit() {
    if (busy || !changed || invalid || stale) return
    setBusy(true)
    try {
      await save(latest => {
        const row = latest.allocations.find(item => item.date === day)
        if (canonical(row ?? null) !== canonical(current ?? null))
          throw Error('今日分配已变更，请返回愿望单后重新进入。')
        return saveAllocation(latest, amounts, day, todayLocal())
      })
      setChanges({})
      setRevision(undefined)
      setError('')
      notify('今日分配已保存')
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="management savings">
      <a className="save-back" href="#wishlist"><ArrowLeft size={16} />返回愿望单</a>
      {today !== day || stale ? <p role="alert">日期或分配已变更，请返回愿望单后重新进入。</p> : <>
        <section className="panel savings-sheet">
          <header>
            <h2>剩余可分配盈余</h2>
            <strong aria-live="polite">¥{formatMoney(remaining)}</strong>
            <p>昨日总可分配 ¥{formatMoney(caps.fullCap)}</p>
          </header>
          {caps.locked > 0 && <p className="project-help">
            已结算项目锁定 ¥{formatMoney(caps.locked)}，计入今日分配。
          </p>}
          {over && <p className="negative">分配已超出可用额度或目标，请减少金额。</p>}
          {!editable.length && <p className="project-empty">暂无可分配的愿望</p>}
          {editable.map(({ wish, releasable }) => {
            const amount = amounts[wish.id] ?? 0
            const saved = releasable + amount
            const gap = Math.max(0, wish.amount - saved)
            return (
              <article className="project-row" key={wish.id}>
                <div className="section-head">
                  <h3>{wish.name}</h3>
                  <span className={saved > wish.amount ? 'negative' : ''}>
                    {formatMoney(saved)} / {formatMoney(wish.amount)}
                  </span>
                </div>
                <Progress original={releasable} added={amount} target={wish.amount} />
                <div className="saving-step">
                  <label htmlFor={wish.id}>今日分配</label>
                  <button aria-label={wish.name + '减少'} disabled={!amount || busy}
                    onClick={() => change(wish.id, inputValue(Math.max(0, amount - step)))}>
                    −{step / 100}
                  </button>
                  <input id={wish.id} aria-label={wish.name + '今日分配'} inputMode="decimal"
                    value={changes[wish.id] ?? inputValue(amount)} disabled={busy}
                    onFocus={event => event.target.select()}
                    onChange={event => change(wish.id, event.target.value)} />
                  <button aria-label={wish.name + '增加'} disabled={!remaining || !gap || busy}
                    onClick={() => change(wish.id, inputValue(increaseSaving(amount, step, remaining, gap)))}>
                    +{step / 100}
                  </button>
                </div>
              </article>
            )
          })}
        </section>
        <footer className="savings-footer">
          {(invalid || error) && <p role="alert">{invalid ? '请输入非负金额，最多两位小数。' : error}</p>}
          <div>今日共分配 <strong>¥{formatMoney(total)}</strong></div>
          <button className="primary" disabled={!changed || invalid || busy} onClick={commit}>
            {busy ? '保存中…' : changed || !current ? '保存分配' : '已保存'}
          </button>
        </footer>
      </>}
    </div>
  )
}
