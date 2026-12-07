import { useState } from 'react'
import { ChevronDown, CornerDownLeft } from 'lucide-react'
import { aaShare, formatMoney, parseMoney } from '../domain'

interface Props {
  initialAmount: string
  onApply: (amount: number) => void
}

export function EntrySplit({ initialAmount, onApply }: Props) {
  const [total, setTotal] = useState(initialAmount)
  const [people, setPeople] = useState('2')
  const [self, setSelf] = useState('')
  const [others, setOthers] = useState('')
  const [showExclusions, setShowExclusions] = useState(false)
  const totalFen = parseMoney(total)
  const selfFen = parseMoney(self || '0')
  const othersFen = parseMoney(others || '0')
  let result: number | null = null
  let error = ''

  if (total && (totalFen === null || totalFen <= 0)) error = '请输入大于零的总额，最多两位小数。'
  else if (!/^\d+$/.test(people) || !Number.isSafeInteger(Number(people)) || Number(people) < 1) {
    error = '参与人数须为正整数，并包含自己。'
  } else if (selfFen === null || othersFen === null) {
    error = '单独承担金额须为非负金额，最多两位小数。'
  } else if (totalFen !== null && totalFen > 0) {
    try {
      result = aaShare(totalFen, Number(people), selfFen, othersFen)
    } catch {
      error = '单独承担的金额合计不能超过总额。'
    }
  }

  return (
    <section className="entry-aa" aria-label="AA 计算器">
      <div className="entry-aa-fields">
        <label>
          消费总额（元）
          <input
            inputMode="decimal"
            placeholder="0.00"
            value={total}
            onChange={(e) => setTotal(e.target.value)}
          />
        </label>
        <label>
          参与人数（含自己）
          <input inputMode="numeric" value={people} onChange={(e) => setPeople(e.target.value)} />
        </label>
      </div>
      <button
        type="button"
        className="entry-link"
        aria-expanded={showExclusions}
        onClick={() => setShowExclusions(!showExclusions)}
      >
        单独承担金额 <ChevronDown size={15} className={showExclusions ? 'entry-rotate' : ''} />
      </button>
      {showExclusions && (
        <div className="entry-aa-fields">
          <label>
            仅自己承担（元）
            <input
              inputMode="decimal"
              placeholder="0.00"
              value={self}
              onChange={(e) => setSelf(e.target.value)}
            />
          </label>
          <label>
            仅他人承担（元）
            <input
              inputMode="decimal"
              placeholder="0.00"
              value={others}
              onChange={(e) => setOthers(e.target.value)}
            />
          </label>
        </div>
      )}
      {error && (
        <p className="entry-error" role="status">
          {error}
        </p>
      )}
      <div className="entry-aa-result">
        <span>
          个人承担 <strong>{result === null ? '—' : '¥' + formatMoney(result)}</strong>
        </span>
        <button
          type="button"
          className="entry-small-button"
          disabled={result === null || result <= 0}
          onClick={() => result !== null && onApply(result)}
        >
          <CornerDownLeft size={15} /> 填入金额
        </button>
      </div>
    </section>
  )
}
