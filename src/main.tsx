import { createRoot } from 'react-dom/client'
import { useCallback, useEffect, useState } from 'react'
import {
  BookOpen,
  ChevronRight,
  CircleHelp,
  HardDrive,
  LayoutDashboard,
  PanelLeft,
  Plus,
  Settings2,
  WalletCards,
  X,
} from 'lucide-react'
import { store, type DeviceState } from './data'
import { todayLocal, dueEntries, daysInMonth, type Ledger, type Entry, type ExpensePlan } from './domain'
import { Management } from './ui/Management'
import { Dashboard } from './ui/Dashboard'
import { History } from './ui/History'
import { Settings } from './ui/Settings'
import { EntryEditor } from './ui/EntryEditor'
import { Logo, MonthPicker } from './ui/common'
import { usePwa } from './ui/pwa'
import { useTheme } from './ui/theme'
import './ui/app.css'

const destinations = [
  { id: 'overview', label: '预算概览', icon: LayoutDashboard },
  { id: 'budget', label: '预算管理', icon: WalletCards },
  { id: 'history', label: '历史账单', icon: BookOpen },
  { id: 'settings', label: '应用设置', icon: Settings2 },
] as const
type Page = (typeof destinations)[number]['id'] | 'wishlist' | 'saving' | 'balancing'
function pageFromHash(): Page {
  const id = location.hash.slice(1)
  if (id === 'wishlist' || id === 'saving' || id === 'balancing') return id
  return destinations.find(d => d.id === id)?.id ?? 'overview'
}
function fillDue(b: Ledger, day = todayLocal()) {
  const additions = dueEntries(b, day)
  return additions.length ? { ...b, entries: [...b.entries, ...additions] } : b
}
function App() {
  const [book, setBook] = useState<Ledger | null>(null),
    [device, setDevice] = useState<DeviceState>({ account: null, lastSync: null, dirty: false })
  const [today, setToday] = useState(todayLocal),
    [month, setMonth] = useState(today.slice(0, 7))
  const [page, setPage] = useState<Page>(pageFromHash),
    [editor, setEditor] = useState<Entry | 'new' | { payment: ExpensePlan } | null>(null)
  const [message, setMessage] = useState(''),
    [dbError, setDbError] = useState(''),
    [help, setHelp] = useState(false)
  const [theme, setTheme] = useTheme(),
    pwa = usePwa()
  const notify = useCallback((m: string) => setMessage(m), [])
  useEffect(() => {
    if (message) {
      const t = setTimeout(() => setMessage(''), 5500)
      return () => clearTimeout(t)
    }
  }, [message])
  useEffect(() => {
    const fail = (e: unknown) => setDbError('无法读取此设备的账本。' + (e as Error).message)
    const unsub = store.subscribe(setBook, fail),
      undev = store.watchDevice(setDevice, fail)
    const reconcile = () => {
      const now = todayLocal()
      setToday((old) => {
        if (old.slice(0, 7) !== now.slice(0, 7))
          setMonth((m) => (m === old.slice(0, 7) ? now.slice(0, 7) : m))
        return now
      })
      void store.mutate((b) => fillDue(b, now)).catch(fail)
    }
    const visible = () => {
      if (!document.hidden) reconcile()
    }
    let timer: ReturnType<typeof setTimeout>
    const atMidnight = () => {
      const now = new Date(),
        next = new Date(now)
      next.setHours(24, 0, 0, 15)
      timer = setTimeout(() => {
        reconcile()
        atMidnight()
      }, next.getTime() - now.getTime())
    }
    reconcile()
    atMidnight()
    document.addEventListener('visibilitychange', visible)
    window.addEventListener('pageshow', reconcile)
    return () => {
      unsub()
      undev()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', visible)
      window.removeEventListener('pageshow', reconcile)
    }
  }, [])
  useEffect(() => {
    if (book && dueEntries(book, today).length)
      void store.mutate((b) => fillDue(b)).catch((e) => notify(e.message))
  }, [book, today, notify])
  useEffect(() => {
    const change = () => {
      setEditor(null)
      setPage(pageFromHash())
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])
  const navigate = (p: Page) => {
    location.hash = p
    setPage(p)
    window.scrollTo(0, 0)
  }
  const save = (update: (b: Ledger) => Ledger) => store.mutate((b) => fillDue(update(b)))
  const config = book?.configs.find((c) => !c.deleted)
  const add = () => {
    if (config) setEditor('new')
    else {
      navigate('settings')
      notify('先设置预算起点，即可记账。')
    }
  }
  const overviewMonth = month > today.slice(0, 7) ? today.slice(0, 7) : month
  const selected =
    overviewMonth === today.slice(0, 7) ? today : overviewMonth + '-' + daysInMonth(overviewMonth)
  const management = page === 'wishlist' || page === 'saving' || page === 'balancing' || page === 'budget'
  const active = destinations.find((n) => n.id === (management ? 'budget' : page))!
  const goto = (p: Page) => {
    setEditor(null)
    navigate(p)
  }
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#overview">
          <Logo />
          <span>
            <strong>每日预算</strong>
            <small>Daily Budget</small>
          </span>
        </a>
        <div className="nav-caption">工作空间</div>
        <nav aria-label="主导航">
          {destinations.map((d) => (
            <button
              key={d.id}
              aria-current={active.id === d.id ? 'page' : undefined}
              onClick={() => goto(d.id)}
            >
              <d.icon size={18} />
              {d.label}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <HardDrive size={17} />
          <span>
            <strong>本设备账本</strong>
            <small>{device.account ? '已连接 Google Drive' : '本地存储'}</small>
          </span>
          <span className="status-dot" />
        </div>
      </aside>
      <main>
        <header className="topbar">
          <div className="breadcrumb">
            <PanelLeft size={16} />
            <span>我的账本</span>
            <ChevronRight size={13} />
            <b>{active.label}</b>
          </div>
          <a className="mobile-brand" href="#overview">
            <Logo />
            <b>每日预算</b>
          </a>
          <div className="header-tools">
            <button
              className="icon-btn help-btn"
              aria-label="预算指标说明"
              title="预算指标说明"
              onClick={() => setHelp((v) => !v)}
            >
              <CircleHelp size={18} />
            </button>
            <button
              className="icon-btn"
              aria-label="打开应用设置"
              title="应用设置"
              onClick={() => goto('settings')}
            >
              <Settings2 size={18} />
            </button>
          </div>
        </header>
        <div className="content">
          <div className="page-heading">
            <div>
              {page === 'overview' && (
                <div className="eyebrow">
                  {new Intl.DateTimeFormat('zh-CN', {
                    month: 'long',
                    day: 'numeric',
                    weekday: 'long',
                  }).format(new Date(selected + 'T12:00:00'))}
                </div>
              )}
              <h1>{page === 'saving' ? '主动攒钱' : active.label}</h1>
            </div>
            <div className="heading-actions">
              {page !== 'settings' && page !== 'saving' && (
                <MonthPicker
                  month={page === 'history' ? month : overviewMonth}
                  setMonth={setMonth}
                  min={config?.startMonth}
                  max={page === 'history' ? undefined : today.slice(0, 7)}
                />
              )}
              {page !== 'settings' && (
                <button className="primary desktop-add" onClick={add}>
                  <Plus size={17} />
                  记一笔
                </button>
              )}
            </div>
          </div>
          {help && (
            <div className="notice-inline help-copy">
              <strong>如何理解预算</strong>
              <p>
                常规收入到释放日计入月预算。扣除预算支出后按整月均摊，累计基准减去日常净支出就是消费盈余。退款抵减消费，已付预算支出只从基准扣一次。愿望单专项从自由预算预留，购买时按实际消费结算。平账只调整当天额度。剩余日均建议将含结转及额外收入的自由余额均摊至今天和月底之间的每一天。
              </p>
              <button className="text-btn" onClick={() => setHelp(false)}>
                收起
              </button>
            </div>
          )}
          {pwa.waiting && (
            <div className="notice-inline">
              新版本已就绪，请先保存当前表单。{' '}
              <button
                className="text-btn"
                onClick={() => {
                  if (!editor) pwa.apply()
                }}
                disabled={!!editor}
              >
                更新并重新打开
              </button>
            </div>
          )}
          {dbError ? (
            <div role="alert" className="notice-inline">
              {dbError} <button onClick={() => location.reload()}>重试</button>
            </div>
          ) : !book ? (
            <p role="status">正在打开账本…</p>
          ) : page === 'overview' ? (
            <Dashboard
              book={book}
              date={selected}
              today={today}
              onAdd={add}
              onSetup={() => goto('settings')}
              onHistory={() => goto('history')}
              onEdit={setEditor}
            />
          ) : page === 'history' ? (
            <History book={book} month={month} onEdit={setEditor} />
          ) : management ? (
            <Management key={page === 'saving' ? page : page + selected.slice(0, 7)}
              section={page} book={book} date={selected} today={today}
              save={update => store.mutate(b => update(fillDue(b)))} notify={notify}
              onPay={payment => setEditor({ payment })} onEdit={setEditor} />
          ) : (
            <Settings
              onEdit={setEditor}
              book={book}
              today={today}
              save={save}
              notify={notify}
              device={device}
              theme={theme}
              setTheme={setTheme}
            />
          )}
        </div>
      </main>
      <nav className="mobile-nav" aria-label="底部导航">
        <button
          aria-current={page === 'overview' ? 'page' : undefined}
          onClick={() => goto('overview')}
        >
          <LayoutDashboard size={19} />
          概览
        </button>
        <button aria-current={management ? 'page' : undefined} onClick={() => goto('budget')}>
          <WalletCards size={19} />
          预算
        </button>
        <button className="quick-add" aria-label="记一笔" onClick={add}>
          <Plus size={27} />
        </button>
        <button
          aria-current={page === 'history' ? 'page' : undefined}
          onClick={() => goto('history')}
        >
          <BookOpen size={19} />
          账单
        </button>
        <button aria-current={page === 'settings' ? 'page' : undefined} onClick={() => goto('settings')}>
          <Settings2 size={19} />
          设置
        </button>
      </nav>
      {editor && book && (
        <EntryEditor
          ledger={book}
          today={today}
          initialDate={page === 'history' && month !== today.slice(0, 7) ? month + '-01' : today}
          entry={editor !== 'new' && 'type' in editor ? editor : undefined}
          payment={editor !== 'new' && 'payment' in editor ? editor.payment : undefined}
          onSave={async (fn) => {
            await save(fn)
            notify('账本已更新')
          }}
          onClose={() => setEditor(null)}
        />
      )}
      {message && (
        <div className="toast" role="status">
          <span>{message}</span>
          <button aria-label="关闭提示" onClick={() => setMessage('')}>
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
