import { expect, test, type Page } from '@playwright/test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  emptyLedger,
  entity,
  periodId,
  ruleRevisionId,
  type Entry,
  type Ledger,
  type Rule,
} from '../src/domain'

const instant = new Date('2026-12-10T04:00:00.000Z')
const note = '午餐 · 三人 AA'
const shotDirectory = 'docs/screenshots'

const btn = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).first()
async function open(page: Page) {
  await page.clock.setFixedTime(instant)
  await page.goto('./')
  await expect(page.locator('.setup-banner')).toBeVisible()
}
async function navigate(page: Page, name: string) {
  const short: Record<string, string> = {
    预算概览: '概览',
    预算管理: '预算',
    历史账单: '账单',
    应用设置: '打开应用设置',
  }
  await page
    .getByRole('button', { name: new RegExp('^(' + name + '|' + short[name] + ')$') })
    .first()
    .click()
}
async function setup(page: Page, month = '2026-12') {
  await page.locator('.setup-banner').click()
  await page.getByLabel('预算起始月份').fill(month)
  await page.getByLabel('每月常规收入（元）').fill('3100')
  await btn(page, '保存预算设置').click()
  await expect(page.getByRole('heading', { name: '预算起点' })).toBeVisible()
  await navigate(page, '预算概览')
}
async function startEntry(page: Page) {
  await btn(page, '记一笔').click()
  await expect(page.getByLabel('金额', { exact: true })).toBeFocused()
  return page.getByRole('dialog')
}
async function quickEntry(page: Page, amount: string, description: string, refund = false) {
  const dialog = await startEntry(page)
  if (refund) await dialog.getByRole('button', { name: '退款', exact: true }).click()
  await dialog.getByLabel('金额', { exact: true }).fill(amount)
  await dialog.getByPlaceholder('这笔钱用在了哪里？').fill(description)
  await dialog.getByRole('button', { name: '保存账单' }).click()
  await expect(dialog).toHaveCount(0)
}
async function readyWorker(page: Page) {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
}
async function noOverflow(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
  ).toBe(true)
}
async function capture(page: Page, basename: string) {
  await noOverflow(page)
  const closeToast = page.getByRole('button', { name: '关闭提示' })
  if (await closeToast.isVisible()) await closeToast.click()
  await mkdir(shotDirectory, { recursive: true })
  await page.screenshot({ path: join(shotDirectory, basename + '.png'), animations: 'disabled' })
}

test('预算、预览取消、AA、退款、筛选、编辑删除、周期补齐、备份恢复', async ({
  page,
  browser,
  baseURL,
}, info) => {
  await open(page)
  await setup(page, '2026-11')
  await expect(page.locator('.hero-num')).toContainText('4,100.00')
  let dialog = await startEntry(page)
  await dialog.getByLabel('金额', { exact: true }).fill('260')
  await expect(dialog.locator('.entry-preview')).toContainText('3,840.00')
  await dialog.getByLabel('关闭记账').click()
  await expect(page.locator('.hero-num')).toContainText('4,100.00')

  dialog = await startEntry(page)
  await dialog.getByRole('button', { name: 'AA 计算器' }).click()
  await dialog.getByLabel('消费总额（元）').fill('140')
  await dialog.getByLabel('参与人数（含自己）').fill('3')
  await dialog.getByRole('button', { name: '单独承担金额' }).click()
  await dialog.getByLabel('仅自己承担（元）').fill('10')
  await dialog.getByRole('button', { name: '填入金额' }).click()
  await expect(dialog.getByLabel('金额', { exact: true })).toHaveValue('53.33')
  await dialog.getByPlaceholder('这笔钱用在了哪里？').fill(note)
  await dialog.getByRole('button', { name: '日常消费' }).click()
  await expect(dialog.locator('.entry-preview')).toContainText('4,046.67')
  await btn(page, '保存账单').click()
  await expect(page.locator('.hero-num')).toContainText('4,046.67')
  await quickEntry(page, '11.11', '退回押金', true)
  await expect(page.locator('.hero-num')).toContainText('4,057.78')
  await navigate(page, '历史账单')
  await page.getByLabel('标签筛选').selectOption({ label: '日常消费' })
  await expect(page.locator('.entry-row')).toHaveCount(1)
  await page.getByLabel('流水类型筛选').selectOption('refund')
  await expect(page.locator('.entry-row')).toHaveCount(0)
  await page.getByLabel('标签筛选').selectOption('')
  await expect(page.locator('.entry-row')).toHaveCount(1)
  await page.getByLabel('流水类型筛选').selectOption('')
  await page.getByLabel('搜索备注').fill('三人 AA')
  await page.locator('.entry-row').click()
  await page.getByLabel('金额', { exact: true }).fill('55.55')
  await btn(page, '保存修改').click()
  await expect(page.locator('.entry-row')).toContainText('55.55')
  await page.getByLabel('搜索备注').fill('押金')
  await page.locator('.entry-row').click()
  await btn(page, '删除账单').click()
  await btn(page, '确认删除').click()
  await expect(page.locator('.entry-row')).toHaveCount(0)
  await navigate(page, '预算概览')
  await expect(page.locator('.hero-num')).toContainText('4,044.45')

  dialog = await startEntry(page)
  await dialog.getByLabel('金额', { exact: true }).fill('9')
  await dialog.getByPlaceholder('这笔钱用在了哪里？').fill('每月车费')
  await dialog.getByRole('button', { name: /日期与重复/ }).click()
  await dialog.getByLabel('账单日期').fill('2026-11-02')
  await dialog.getByLabel('每月重复').check()
  await btn(page, '保存账单').click()
  await expect(page.locator('.hero-num')).toContainText('4,026.45')
  await page.reload()
  await expect(page.locator('.hero-num')).toContainText('4,026.45')
  await navigate(page, '历史账单')
  await page.getByLabel('查看月份').fill('2026-11')
  await expect(page.locator('.entry-row').filter({ hasText: '每月车费' })).toHaveCount(1)
  await page.getByLabel('查看月份').fill('2026-12')
  await expect(page.locator('.entry-row').filter({ hasText: '每月车费' })).toHaveCount(1)
  await dataTab(page)
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: /导出.*JSON|导出备份/ }).click()
  const path = info.outputPath('ledger.json')
  await (await pending).saveAs(path)
  const backup: Ledger = JSON.parse(await readFile(path, 'utf8'))
  expect(backup.entries.filter((e) => e.deleted)).toHaveLength(1)
  expect(backup.entries.filter((e) => e.note === '每月车费')).toHaveLength(2)
  expect(backup.rules).toHaveLength(2)

  const clean = await browser.newContext({ baseURL, timezoneId: 'Asia/Shanghai' })
  try {
    const restored = await clean.newPage()
    await open(restored)
    await dataTab(restored)
    acceptImport(restored)
    await restored.locator('input[type=file]').setInputFiles(path)
    await finishImport(restored)
    await navigate(restored, '预算概览')
    await expect(restored.locator('.hero-num')).toContainText('4,026.45')
  } finally {
    await clean.close()
  }
})

test('计划收入替换的预览与保存、单月调整、未来规则修订及标签重命名', async ({ page }) => {
  await open(page)
  await setup(page)
  const dialog = await startEntry(page)
  await dialog.getByRole('button', { name: '收入', exact: true }).click()
  await dialog.getByLabel('收入来源').selectOption({ index: 1 })
  await dialog.getByLabel('金额', { exact: true }).fill('3050')
  await dialog.getByRole('button', { name: '日常消费', exact: true }).click()
  await expect(dialog.locator('.entry-preview strong')).toHaveText(['¥983.87', '¥138.64'])
  await btn(page, '保存账单').click()
  await expect(page.locator('.hero-num')).toContainText('983.87')
  await expect(page.locator('.suggest-num')).toContainText('138.64')
  await navigate(page, '应用设置')
  await page.getByLabel('目标月预算（元）').fill('3000')
  await btn(page, '保存月预算').click()
  await expect(page.getByText('当前月预算 ¥3,000.00')).toBeVisible()
  await btn(page, '调整常规收入').click()
  await expect(page.getByLabel('生效月份')).toHaveValue('2026-12')
  await page.getByLabel('生效月份').fill('2027-01')
  await page.getByLabel('每期金额（元）').fill('3300')
  await btn(page, '保存规则').click()
  await expect(page.locator('.rule-line')).toContainText('2027-01')
  await btn(page, '标签管理').click()
  await btn(page, '重命名日常消费').click()
  await page.getByLabel('新名称').fill('生活')
  await btn(page, '保存名称').click()
  await expect(page.locator('.rule-line').filter({ hasText: '生活' })).toHaveCount(1)
  await navigate(page, '历史账单')
  await page.getByLabel('标签筛选').selectOption({ label: '生活' })
  await expect(page.locator('.entry-row')).toHaveCount(1)
  await expect(page.locator('.entry-row')).toContainText('3,050.00')
  await navigate(page, '预算概览')
  await expect(page.locator('.hero-num')).toContainText('967.74')
})

test('本月规则可改，修改及删除规则均保留已释放的两个月预算', async ({ page }) => {
  await open(page)
  await setup(page, '2026-11')
  await navigate(page, '应用设置')
  await btn(page, '调整常规收入').click()
  await expect(page.getByLabel('生效月份')).toHaveValue('2026-12')
  await page.getByLabel('每期金额（元）').fill('1550')
  await btn(page, '保存规则').click()
  await expect(page.locator('.rule-line')).toContainText('1,550.00')
  await expect(page.getByText('当前月预算 ¥3,100.00')).toBeVisible()
  const remove = btn(page, '删除规则：常规收入')
  page.once('dialog', (dialog) => dialog.dismiss())
  await remove.click()
  await expect(remove).toBeVisible()
  page.once('dialog', (dialog) => dialog.accept())
  await remove.click()
  await expect(page.getByText('还没有周期规则。')).toBeVisible()
  await expect(page.getByText('当前月预算 ¥3,100.00')).toBeVisible()
  await page.reload()
  await expect(page.getByText('还没有周期规则。')).toBeVisible()
  await navigate(page, '历史账单')
  await expect(page.locator('.entry-row')).toHaveCount(1)
  await expect(page.locator('.entry-row')).toContainText('3,100.00')
  await navigate(page, '预算概览')
  await expect(page.locator('.hero-num')).toContainText('4,100.00')
})

test('删除规则后仍可追溯月初收入，直接设定月预算并保留后续释放', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 })
  await open(page)
  await page.locator('.setup-banner').click()
  await page.getByLabel('期初结转（元）').fill('-500')
  await page.getByLabel('每月常规收入（元）').fill('2500')
  await btn(page, '保存预算设置').click()
  page.once('dialog', (dialog) => dialog.accept())
  await btn(page, '删除规则：常规收入').click()
  await expect(page.getByText('还没有周期规则。')).toBeVisible()
  await page.reload()
  const target = page.getByLabel('目标月预算（元）')
  const sources = page.locator('.budget-sources')
  await expect(target).toHaveValue('2500.00')
  await sources.locator('summary').click()
  const salary = sources.locator('.entry-row')
  await expect(salary).toContainText('12/01')
  await expect(salary).toContainText('2,500.00')
  await salary.click()
  await expect(page.getByLabel('金额', { exact: true })).toHaveValue('2500.00')
  await page.getByLabel('关闭记账').click()
  for (const desired of ['2200', '2000']) {
    await target.fill(desired)
    await btn(page, '保存月预算').click()
    await expect(target).toHaveValue(desired + '.00')
  }
  await page.reload()
  await expect(target).toHaveValue('2000.00')
  await expect(sources.locator('summary')).toContainText('已入账常规收入 ¥2,500.00 · 单月调整 ¥-500.00')
  await navigate(page, '预算概览')
  await expect(page.locator('.metric-grid > div').first()).toContainText('64.52')
  await expect(page.locator('.metric-grid > div').filter({ hasText: '当月剩余总预算' })).toContainText('1,500.00')

  await navigate(page, '应用设置')
  await btn(page, '新增规则').click()
  await page.getByLabel('每期金额（元）').fill('500')
  await page.getByLabel('每月执行日').selectOption('last')
  await btn(page, '保存规则').click()
  await expect(page.locator('.rule-line')).toContainText('2026-12 起 · 每月最后一日')
  await expect(target).toHaveValue('2000.00')
  await page.clock.setFixedTime(new Date('2026-12-31T04:00:00Z'))
  await page.reload()
  await expect(target).toHaveValue('2500.00')
  await expect(sources.locator('summary')).toContainText('已入账常规收入 ¥3,000.00 · 单月调整 ¥-500.00')
  await noOverflow(page)
})

test('从既有账本启动，月末释放预算，删除该期流水后重启仍生效', async ({ page }) => {
  const month = '2026-12'
  const stamp = '2026-12-01T00:00:00.000Z'
  const salary: Rule = {
    ...entity(ruleRevisionId('salary', month), stamp),
    ruleId: 'salary',
    effectiveMonth: month,
    enabled: true,
    planned: true,
    type: 'income',
    amount: 200000,
    day: 1,
    note: '已有常规收入',
    tagIds: [],
  }
  const book: Ledger = {
    ...emptyLedger(),
    configs: [{ ...entity('budget', stamp), startMonth: month, openingBalance: 0 }],
    rules: [
      salary,
      {
        ...salary,
        id: ruleRevisionId('subsidy', month),
        ruleId: 'subsidy',
        amount: 50000,
        day: 'last',
        note: '月末补贴',
      },
    ],
    entries: [
      {
        ...entity(periodId('salary', month), stamp),
        type: 'income',
        planned: true,
        amount: 200000,
        date: '2026-12-01',
        ruleId: 'salary',
        period: month,
        note: '已有常规收入',
        tagIds: [],
      },
    ],
  }
  // Put a pre-existing schemaVersion 1 ledger in this isolated browser profile.
  await page.goto('icon-192.png')
  await page.evaluate(
    (ledger) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('cn.daily-budget.pwa.ledger', 20)
        request.onupgradeneeded = () => {
          request.result.createObjectStore('book')
          request.result.createObjectStore('local')
        }
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const db = request.result
          const tx = db.transaction('book', 'readwrite')
          tx.objectStore('book').put(ledger, 'main')
          tx.oncomplete = () => {
            db.close()
            resolve()
          }
          tx.onabort = () => {
            db.close()
            reject(tx.error)
          }
        }
      }),
    { schemaVersion: 1, entries: book.entries, rules: book.rules, tags: book.tags,
      configs: book.configs, adjustments: book.adjustments },
  )
  await page.clock.setFixedTime(new Date('2026-12-30T04:00:00Z'))
  await page.goto('./')
  await expect(page.locator('.metric-grid > div').first()).toContainText('64.52')
  await expect(page.locator('.hero-num')).toContainText('1,935.48')
  await expect(page.locator('.suggest-num')).toContainText('1,000.00')
  await expect(page.locator('.chart-totals dd')).toHaveText(['¥0.00', '¥1,935.48'])
  await page.clock.setFixedTime(new Date('2026-12-31T04:00:00Z'))
  await page.reload()
  await expect(page.locator('.metric-grid > div').first()).toContainText('80.65')
  await expect(page.locator('.surplus-amount')).toHaveText('+¥2,500.00')
  await navigate(page, '历史账单')
  await expect(page.locator('.entry-row')).toHaveCount(2)
  await page.locator('.entry-row').filter({ hasText: '月末补贴' }).click()
  await btn(page, '删除账单').click()
  await btn(page, '确认删除').click()
  await expect(page.locator('.entry-row')).toHaveCount(1)
  await page.reload()
  await expect(page.locator('.entry-row')).toHaveCount(1)
  await navigate(page, '预算概览')
  await expect(page.locator('.hero-num')).toContainText('2,000.00')
  await expect(page.locator('.surplus-amount')).toHaveText('+¥2,000.00')
})

test('前台跨午夜进入新月份并生成当期，不需刷新或联网', async ({ page, context }) => {
  await page.clock.install({ time: new Date('2026-12-31T15:55:00Z') })
  await page.goto('./')
  await setup(page)
  await readyWorker(page)
  await expect(page.locator('.hero-num')).toContainText('3,100.00')
  await context.setOffline(true)
  await page.clock.fastForward('06:00')
  await expect(page.getByLabel('查看月份')).toHaveValue('2027-01')
  await expect(page.locator('.hero-num')).toContainText('3,200.00')
  await navigate(page, '历史账单')
  await expect(page.locator('.entry-row')).toHaveCount(1)
  await expect(page.locator('.entry-row')).toContainText('计划收入')
  await expect(page.locator('.group-date')).toContainText('2027 / 01 / 01')
})

test('独立测试配置的可安装性、关闭浏览器后离线启动并恢复浅色主题', async ({
  playwright,
  baseURL,
}, info) => {
  const options = { baseURL, channel: info.project.use.channel, timezoneId: 'Asia/Shanghai' }
  const profile = info.outputPath('isolated-profile')
  let context = await playwright.chromium.launchPersistentContext(profile, options)
  try {
    const page = await context.newPage()
    await open(page)
    await setup(page)
    await quickEntry(page, '8.88', '重启留存')
    await readyWorker(page)
    const cdp = await context.newCDPSession(page)
    expect((await cdp.send('Page.getInstallabilityErrors')).installabilityErrors).toEqual([])
    await cdp.detach()
    await navigate(page, '应用设置')
    await btn(page, '外观与应用').click()
    await btn(page, '浅色').click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await context.close()
    context = await playwright.chromium.launchPersistentContext(profile, options)
    await context.setOffline(true)
    const reopened = await context.newPage()
    await reopened.clock.setFixedTime(instant)
    await reopened.goto('./')
    await expect(reopened.locator('html')).toHaveAttribute('data-theme', 'light')
    await expect(reopened.locator('.hero-num')).toContainText('991.12')
    await expect(reopened.getByText('重启留存', { exact: true })).toBeVisible()
  } finally {
    await context.close()
  }
})

async function dataTab(page: Page) {
  await navigate(page, '应用设置')
  await btn(page, '数据与同步').click()
}
async function finishImport(page: Page) {
  await expect(page.getByText('账本已合并', { exact: true }).first()).toBeVisible()
}
function acceptImport(page: Page) {
  page.once('dialog', async (dialog) => {
    expect(dialog.type()).toBe('confirm')
    expect(dialog.message()).toContain('合并')
    await dialog.accept()
  })
}

test('部署子路径、Manifest 及图标、生产缓存离线冷启动、手动应用更新保留账本', async ({
  page,
  context,
  request,
  baseURL,
}) => {
  await request.post('/__release/initial')
  try {
    await open(page)
    await setup(page)
    await readyWorker(page)
    const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope)
    expect(scope).toEqual(baseURL)
    const manifestURL = await page.locator('link[rel=manifest]').getAttribute('href')
    const manifestResponse = await request.get(new URL(manifestURL!, baseURL).href)
    expect(manifestResponse.ok()).toBeTruthy()
    const manifest = await manifestResponse.json()
    expect(manifest.display).toBe('standalone')
    const session = await context.newCDPSession(page)
    const browserManifest = await session.send('Page.getAppManifest')
    expect(browserManifest.errors).toEqual([])
    await session.detach()
    for (const key of ['scope', 'id', 'start_url'])
      expect(new URL(manifest[key], manifestResponse.url()).href).toBe(baseURL)
    expect(manifest.icons.some((i: { purpose: string }) => i.purpose === 'maskable')).toBe(true)
    for (const icon of manifest.icons) {
      const bytes = await (await request.get(new URL(icon.src, baseURL).href)).body()
      expect(bytes.toString('hex', 0, 8)).toBe('89504e470d0a1a0a')
      expect(bytes.readUInt32BE(16) + 'x' + bytes.readUInt32BE(20)).toBe(icon.sizes)
    }
    const firstCaches = await page.evaluate(() => caches.keys())
    await page.close()
    await context.setOffline(true)
    const offline = await context.newPage()
    await offline.clock.setFixedTime(instant)
    await offline.goto('./')
    await expect(offline.locator('.hero-num')).toContainText('1,000.00')
    await quickEntry(offline, '77.77', '离线记账')
    await offline.reload()
    await expect(offline.locator('.hero-num')).toContainText('922.23')
    await context.setOffline(false)
    await offline.reload()
    await expect(offline.getByText('离线记账', { exact: true })).toBeVisible()
    await readyWorker(offline)

    const dialog = await startEntry(offline)
    await dialog.getByLabel('金额', { exact: true }).fill('123')
    await request.post('/__release/updated')
    await offline.evaluate(async () =>
      (await navigator.serviceWorker.ready).update().then(() => undefined),
    )
    await expect
      .poll(() => offline.evaluate(async () => !!(await navigator.serviceWorker.ready).waiting))
      .toBe(true)
    await expect(dialog.getByLabel('金额', { exact: true })).toHaveValue('123')
    await expect(offline.locator('meta[name=acceptance-release]')).toHaveCount(0)
    await dialog.getByLabel('关闭记账').click()
    await navigate(offline, '应用设置')
    await btn(offline, '外观与应用').click()
    await offline
      .getByRole('button', { name: /应用更新|立即更新|更新并重启/ })
      .first()
      .click()
    await expect(offline.locator('meta[name=acceptance-release]')).toHaveAttribute(
      'content',
      'updated',
    )
    await readyWorker(offline)
    const newCaches = await offline.evaluate(() => caches.keys())
    expect(newCaches).not.toEqual(firstCaches)
    await navigate(offline, '预算概览')
    await expect(offline.locator('.hero-num')).toContainText('922.23')
    await expect(offline.getByText('离线记账', { exact: true })).toBeVisible()
  } finally {
    await request.post('/__release/initial')
  }
})

test('累计消费盈余的金额、曲线末端与零参考线使用同一口径', async ({ page }) => {
  await open(page)
  const chart = page.locator('.trend')
  async function check(
    netSpent: string,
    reference: string,
    surplus: string,
    day: number,
    days: number,
  ) {
    await expect(chart.locator('.surplus-amount')).toHaveText(surplus)
    await expect(chart.locator('.chart-totals dt').first()).toHaveText('累计净支出')
    await expect(chart.locator('.chart-totals dd')).toHaveText([netSpent, reference])
    await expect(chart.locator('circle title')).toContainText(surplus)
    // SVG geometry can settle one paint after React updates the labels.
    await expect(async () => {
      const point = await chart.getByRole('img', { name: /^累计消费盈余/ }).evaluate((svg) => {
        const line = svg.querySelector<SVGPathElement>('path.actual-line')!
        const end = line.getPointAtLength(line.getTotalLength())
        const marker = svg.querySelector('circle')!
        const zero = svg.querySelector<SVGLineElement>('.zero-line')!
        return {
          x: end.x,
          y: end.y,
          cx: marker.cx.baseVal.value,
          cy: marker.cy.baseVal.value,
          zero: zero.y1.baseVal.value,
          zeroEnd: zero.y2.baseVal.value,
          points: line.getAttribute('d')!.split(/[ML]/).length - 1,
        }
      })
      expect(point.points).toBe(day)
      expect(point.x).toBeCloseTo(5 + (490 * (day - 1)) / (days - 1), 2)
      expect(point.x).toBeCloseTo(point.cx, 2)
      expect(point.y).toBeCloseTo(point.cy, 2)
      expect(point.zero).toBe(point.zeroEnd)
      expect(point.zero).toBeGreaterThanOrEqual(10)
      expect(point.zero).toBeLessThanOrEqual(135)
      if (surplus.startsWith('+')) expect(point.y).toBeLessThan(point.zero)
      else if (surplus.startsWith('−')) expect(point.y).toBeGreaterThan(point.zero)
      else expect(point.y).toBeCloseTo(point.zero, 2)
    }).toPass({ timeout: 5000 })
  }
  await check('¥0.00', '¥0.00', '¥0.00', 10, 31)
  await setup(page, '2026-11') // December has a 3,100 yuan carry from November
  await check('¥0.00', '¥1,000.00', '+¥1,000.00', 10, 31)
  await quickEntry(page, '1200', '消费')
  await check('¥1,200.00', '¥1,000.00', '−¥200.00', 10, 31)
  await quickEntry(page, '40000', '退款', true)
  await check('−¥38,800.00', '¥1,000.00', '+¥39,800.00', 10, 31)
  const form = await startEntry(page)
  await form.getByRole('button', { name: '收入', exact: true }).click()
  await form.getByLabel('金额', { exact: true }).fill('50000')
  await btn(page, '保存账单').click()
  await expect(page.locator('.metric-grid > div').last()).toHaveText('额外收入¥50,000.00')
  await check('−¥38,800.00', '¥1,000.00', '+¥39,800.00', 10, 31)
  await quickEntry(page, '12345678.90', '大额消费')
  await check('¥12,306,878.90', '¥1,000.00', '−¥12,305,878.90', 10, 31)
  await page.getByLabel('查看月份').fill('2026-11')
  await check('¥0.00', '¥3,100.00', '+¥3,100.00', 30, 30)
})

/** Synthetic ledger used only in browser contexts created by Playwright. */
function example(): Ledger {
  const book = emptyLedger()
  const stamp = '2026-12-01T00:00:00.000Z'
  book.configs.push({ ...entity('budget', stamp), startMonth: '2026-12', openingBalance: 6500 })
  book.rules.push({
    ...entity(ruleRevisionId('regular', '2026-12'), stamp),
    effectiveMonth: '2026-12',
    ruleId: 'regular',
    enabled: true,
    type: 'income',
    planned: true,
    amount: 420000,
    day: 1,
    tagIds: [],
    note: '月度常规收入',
  })
  book.tags.push(
    ...['餐饮', '出行', '日常消费'].map((name, i) => ({ ...entity('tag' + i, stamp), name })),
  )
  const rows: [string, number, string, number, Entry['type']][] = [
    ['02', 27500, '一周食材', 2, 'expense'],
    ['04', 14400, '公交卡充值', 1, 'expense'],
    ['06', 36000, '共享办公日票', 2, 'expense'],
    ['08', 2390, '咖啡与早餐', 0, 'expense'],
    ['09', 7200, '周末午餐', 0, 'expense'],
    ['10', 4600, '退回押金', 1, 'refund'],
  ]
  for (const [day, amount, description, tag, type] of rows) {
    book.entries.push({
      ...entity('demo-' + day, stamp),
      type,
      amount,
      note: description,
      date: '2026-12-' + day,
      tagIds: ['tag' + tag],
    })
  }
  return book
}

async function mergeWishes(page: Page, book: Ledger) {
  await dataTab(page)
  acceptImport(page)
  await page.locator('input[type=file]').setInputFiles({
    name: 'wishes.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(book)),
  })
  await finishImport(page)
  await btn(page, '关闭提示').click()
}

test('合并后愿望超额保留真实比例，进度条不溢出', async ({ page }) => {
  await open(page)
  const book = example()
  const date = '2026-12-01'
  book.wishes.push({ ...entity('wish:bike'), name: '单车', date, amount: 10000, tagIds: [] })
  for (const id of ['phone', 'desktop']) {
    book.transfers = [{ ...entity(id), wishId: 'wish:bike', date, amount: 6000 }]
    await mergeWishes(page, book)
  }
  await navigate(page, '预算管理')
  await btn(page, '愿望单').click()
  const progress = page.locator('.wishlist-progress')
  await expect(progress.locator('.section-head > *')).toHaveText(['总体进度', '¥120.00 / ¥100.00', '120.0%'])
  const bar = progress.locator('.savings-track')
  expect((await bar.locator('span').first().boundingBox())!.width).toBe((await bar.boundingBox())!.width)
})

async function headingLayout(page: Page, title: string) {
  await expect(page.locator('.page-heading h1')).toHaveText(title)
  await expect(page.locator('.eyebrow')).toHaveText('12月15日星期二')
  return page.evaluate(() => ['.page-heading', '.eyebrow', 'h1', '.month-select', '.month-select input'].map(selector => {
    const element = document.querySelector(selector)!
    const { x, y, width, height } = element.getBoundingClientRect()
    const { fontSize, fontWeight, lineHeight, color, margin, padding } = getComputedStyle(element)
    return { selector, x, y, width, height, fontSize, fontWeight, lineHeight, color, margin, padding }
  }))
}

for (const mobile of [true, false]) {
  for (const theme of ['dark', 'light']) {
    const layout = mobile ? 'phone' : 'desktop'
    const id = layout + '-' + theme
    test.describe(id, () => {
      test.use({
        viewport: mobile ? { width: 360, height: 800 } : { width: 1366, height: 900 },
        isMobile: mobile,
        hasTouch: mobile,
        deviceScaleFactor: 1,
        colorScheme: 'light',
      })
      test('三页标题对齐、本地日期、月份限制与愿望单总体进度', async ({ page }, info) => {
        await page.clock.setFixedTime(new Date('2026-12-14T16:30:00Z'))
        await page.goto('./')
        const book = example()
        book.configs[0].startMonth = '2026-09'
        const date = '2026-12-01'
        book.wishes.push(
          { ...entity('wish:trip'), name: '旅行', date, amount: 280000, tagIds: [] },
          { ...entity('wish:books'), name: '书单', date, amount: 43000, tagIds: [] },
        )
        book.transfers.push({ ...entity('deposit'), wishId: 'wish:trip', date, amount: 85000 })
        await mergeWishes(page, book)
        await btn(page, '外观与应用').click()
        await btn(page, theme === 'light' ? '浅色' : '深色').click()
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
        const picker = page.getByLabel('查看月份')
        await navigate(page, '预算概览')
        const baseline = await headingLayout(page, '预算概览')
        for (const title of ['预算概览', '预算管理', '历史账单']) {
          await navigate(page, title)
          const layout = await headingLayout(page, title)
          expect(layout).toEqual(baseline)
          await writeFile(info.outputPath(title + '.json'), JSON.stringify(layout, null, 2))
          await expect(picker).toHaveAttribute('min', '2026-09')
          expect(await picker.getAttribute('max')).toBe(title === '历史账单' ? null : '2026-12')
          await page.screenshot({ path: info.outputPath(title + '.png') })
          await picker.fill('2026-09')
          await expect(picker).toHaveValue('2026-09')
          expect(await headingLayout(page, title)).toEqual(baseline)
          await picker.fill('2026-12')
        }
        await picker.fill('2027-01')
        await expect(picker).toHaveValue('2027-01')
        await navigate(page, '预算管理')
        await expect(picker).toHaveValue('2026-12')
        expect(await headingLayout(page, '预算管理')).toEqual(baseline)
        await btn(page, '愿望单').click()
        const progress = page.locator('.wishlist-progress')
        await expect(progress.locator('.section-head > *')).toHaveText(['总体进度', '¥850.00 / ¥3,230.00', '26.3%'])
        const bar = progress.locator('.savings-track')
        expect((await bar.locator('span').first().boundingBox())!.width / (await bar.boundingBox())!.width)
          .toBeCloseTo(850 / 3230, 3)
        await noOverflow(page)
        await page.screenshot({ path: info.outputPath('愿望单.png') })
      })

      test('首页、账单、AA、设置、主题持久化与长内容', async ({ page }) => {
        await open(page)
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
        await expect(page.getByText('本月暂无流水')).toBeVisible()
        await noOverflow(page)
        await dataTab(page)
        acceptImport(page)
        await page.locator('input[type=file]').setInputFiles({
          name: 'example.json',
          mimeType: 'application/json',
          buffer: Buffer.from(JSON.stringify(example())),
        })
        await finishImport(page)
        await btn(page, '外观与应用').click()
        await btn(page, theme === 'light' ? '浅色' : '深色').click()
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
        await page.reload()
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
        await navigate(page, '预算概览')
        await expect(page.getByText('本月暂无流水')).toHaveCount(0)
        await capture(page, id + '-home')
        await expect(page.locator('.surplus-amount')).toHaveText('+¥525.94')
        if (mobile) {
          const plot = page.locator('.plot svg')
          const checkHeight = async (height: number, expected?: number) => {
            await page.setViewportSize({ width: 360, height })
            // Mobile Chromium can update dynamic viewport units one frame after resize.
            await expect(async () => {
              const graph = (await plot.boundingBox())!
              if (expected !== undefined) expect(graph.height).toBeCloseTo(expected, 0)
              expect((await page.locator('.ticks').boundingBox())!.height).toBeCloseTo(graph.height, 0)
              if (height >= 800) {
                const chart = (await page.locator('.trend').boundingBox())!
                const navigation = (await page.locator('.mobile-nav').boundingBox())!
                expect(navigation.y - chart.y - chart.height).toBeCloseTo(12, 0)
              }
            }).toPass({ timeout: 3000 })
          }
          await checkHeight(800)
          const normal = (await plot.boundingBox())!.height
          await checkHeight(960, normal + 160)
          await checkHeight(640, 72)
          await checkHeight(800, normal)
        }
        const dialog = await startEntry(page)
        await dialog.getByLabel('金额', { exact: true }).fill('140')
        await btn(page, 'AA 计算器').click()
        await dialog.getByLabel('参与人数（含自己）').fill('3')
        await capture(page, id + '-aa')
        if (mobile) {
          // Resize the viewport like a raised keyboard. An emulator cannot reproduce an Android IME.
          await dialog.getByRole('button', { name: '填入金额' }).click()
          await page.setViewportSize({ width: 360, height: 420 })
          await dialog.getByLabel('金额', { exact: true }).focus()
          await expect(dialog.getByRole('button', { name: '保存账单' })).toBeInViewport()
          await expect(dialog.locator('.entry-preview')).toBeInViewport()
          await noOverflow(page)
          await page.setViewportSize({ width: 360, height: 800 })
        }
        await btn(page, '关闭记账').click()
        await navigate(page, '历史账单')
        await expect(page.locator('.entry-row')).toHaveCount(7)
        await capture(page, id + '-ledger')
        await dataTab(page)
        await capture(page, id + '-settings')
        await navigate(page, '预算概览')
        const longNote = '周末采购及公共交通开销'.repeat(20) + '留存'
        await quickEntry(page, '12345678.90', longNote)
        await expect(page.locator('.balance-status')).toContainText('超支')
        await noOverflow(page)
        await navigate(page, '历史账单')
        const row = page.getByRole('button', { name: new RegExp('留存') })
        await expect(row).toContainText('12,345,678.90')
        await noOverflow(page)
        await row.click()
        await expect(page.getByPlaceholder('这笔钱用在了哪里？')).toHaveValue(longNote)
      })
    })
  }
}
