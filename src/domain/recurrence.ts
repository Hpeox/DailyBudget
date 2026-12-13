import { addMonths, occurrenceDate, validDate } from './calendar'
import { entity, nextTimestamp, type Entry, type ExpensePlan, type Ledger, type Rule } from './model'

export const periodId = (ruleId: string, month: string) => 'period:' + ruleId + ':' + month
export const ruleRevisionId = (ruleId: string, month: string) => 'rule:' + ruleId + ':' + month
export const monthlyPlanId = (seriesId: string, month: string) => seriesId + ':' + month

/** Derive untouched months from the latest plan in a series. Only an edit or
 * payment needs a stored occurrence, so opening the app never books a charge. */
export function plansForMonth(ledger: Ledger, month: string): ExpensePlan[] {
  const latest = new Map<string, ExpensePlan>()
  for (const plan of ledger.plans) {
    if (plan.date.slice(0, 7) > month) continue
    const seriesId = plan.seriesId ?? plan.id
    const previous = latest.get(seriesId)
    if (!previous || previous.date < plan.date) latest.set(seriesId, plan)
  }
  const plans: ExpensePlan[] = []
  for (const [seriesId, plan] of latest) {
    if (plan.date.startsWith(month)) {
      plans.push(plan)
    } else if (plan.monthly && !plan.deleted) {
      plans.push({
        ...entity(monthlyPlanId(seriesId, month), plan.updatedAt),
        name: plan.name,
        amount: plan.amount,
        tagIds: plan.tagIds,
        monthly: true,
        seriesId,
        date: month + '-01',
      })
    }
  }
  return plans
}

/** Deletion ends the series even if a different device later supplies a scheduled revision. */
export function deletedSeries(rules: Rule[], throughMonth?: string) {
  return new Set(
    rules
      .filter((r) => r.deleted && (!throughMonth || r.effectiveMonth <= throughMonth))
      .map((r) => r.ruleId),
  )
}

export function deleteRuleFromMonth(ledger: Ledger, ruleId: string, month: string): Ledger {
  const series = ledger.rules.filter((r) => r.ruleId === ruleId)
  if (!series.length || series.some((r) => r.deleted)) return ledger
  const id = ruleRevisionId(ruleId, month)
  const original = series.find((r) => r.id === id)
  const stamp = nextTimestamp(original?.updatedAt)
  const stop: Rule = {
    ...series[0],
    ...(original ?? entity(id, stamp)),
    effectiveMonth: month,
    enabled: false,
    deleted: true,
    updatedAt: stamp,
  }
  const rules = ledger.rules
    .filter((r) => r.id !== id)
    .map((r) =>
      r.ruleId === ruleId && r.effectiveMonth > month
        ? { ...r, deleted: true, enabled: false, updatedAt: nextTimestamp(r.updatedAt) }
        : r,
    )
  return { ...ledger, rules: [...rules, stop] }
}

export function activeRules(ledger: Ledger, month: string): Rule[] {
  const deleted = deletedSeries(ledger.rules, month)
  const latest = new Map<string, Rule>()
  for (const rule of ledger.rules) {
    if (rule.effectiveMonth > month || deleted.has(rule.ruleId)) continue
    const previous = latest.get(rule.ruleId)
    if (!previous || previous.effectiveMonth < rule.effectiveMonth) latest.set(rule.ruleId, rule)
  }
  return [...latest.values()].filter((rule) => rule.enabled && !rule.deleted)
}

export function dueEntries(ledger: Ledger, today: string): Entry[] {
  if (!validDate(today)) throw new RangeError('日期无效')
  const config = ledger.configs.find((x) => x.id === 'budget' && !x.deleted)
  if (!config || ledger.rules.length === 0) return []
  const firstRuleMonth = ledger.rules.reduce(
    (start, rule) => (rule.effectiveMonth < start ? rule.effectiveMonth : start),
    today.slice(0, 7),
  )
  const start = firstRuleMonth > config.startMonth ? firstRuleMonth : config.startMonth
  const end = today.slice(0, 7)
  const known = new Set(ledger.entries.map((entry) => entry.id)) // includes deleted occurrences
  const result: Entry[] = []
  for (let month = start; month <= end; month = addMonths(month, 1)) {
    for (const rule of activeRules(ledger, month)) {
      const id = periodId(rule.ruleId, month)
      const date = occurrenceDate(month, rule.day)
      if (date > today || known.has(id)) continue
      // Device wake-up time must not change a generated record's LWW priority.
      result.push({
        ...entity(id, rule.updatedAt),
        type: rule.type,
        date,
        amount: rule.amount,
        note: rule.note,
        tagIds: [...rule.tagIds],
        ruleId: rule.ruleId,
        period: month,
        planned: rule.planned,
      })
    }
    if (month === end) break
  }
  return result
}
