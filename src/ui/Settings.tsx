import { useRef, useState } from 'react'
import {
  Archive,
  Check,
  Cloud,
  Download,
  HardDrive,
  Laptop,
  Moon,
  Pencil,
  Plus,
  RefreshCw,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import {
  connectDrive,
  disconnectDrive,
  reauthorizeDrive,
  store,
  syncDrive,
  type DeviceState,
} from '../data'
import { entity, nextTimestamp } from '../domain'
import { BudgetSettings, type SettingsProps } from './BudgetSettings'
import type { Theme } from './theme'
import { usePwa } from './pwa'

function Tags({ book, save, notify }: SettingsProps) {
  const [id, setId] = useState(''),
    [name, setName] = useState('')
  async function commit(remove = false, target = id) {
    const cleaned = name.trim()
    if (!remove && !cleaned) {
      notify('请输入标签名称')
      return
    }
    try {
      await save((b) => {
        if (!remove && b.tags.some((t) => !t.deleted && t.id !== target && t.name === cleaned))
          throw Error('已有同名标签')
        const old = b.tags.find((t) => t.id === target)
        if (target && (!old || old.deleted)) throw Error('标签已变更，请刷新后重试')
        const stamp = nextTimestamp(old?.updatedAt),
          row = {
            ...(old ?? entity(crypto.randomUUID(), stamp)),
            name: remove ? old!.name : cleaned,
            deleted: remove,
            updatedAt: stamp,
          }
        return { ...b, tags: [...b.tags.filter((t) => t.id !== row.id), row] }
      })
      setName('')
      setId('')
      notify(remove ? '标签已移除' : '标签已保存')
    } catch (e) {
      notify((e as Error).message)
    }
  }
  return (
    <section className="panel settings-block">
      <h2>标签管理</h2>
      <p>重命名会同步更新已有流水的标签显示。</p>
      <form
        className="tag-form"
        onSubmit={(e) => {
          e.preventDefault()
          void commit()
        }}
      >
        <label>
          {id ? '新名称' : '标签名称'}
          <input
            required
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="例如：通勤"
          />
        </label>
        <button className="secondary">
          {id ? <Check size={15} /> : <Plus size={15} />} {id ? '保存名称' : '添加标签'}
        </button>
        {id && (
          <button
            type="button"
            className="icon-btn"
            aria-label="取消重命名"
            onClick={() => {
              setId('')
              setName('')
            }}
          >
            <X size={15} />
          </button>
        )}
      </form>
      {book.tags
        .filter((t) => !t.deleted)
        .map((t) => (
          <div className="rule-line" key={t.id}>
            <div>
              <strong>{t.name}</strong>
            </div>
            <button
              className="icon-btn"
              aria-label={'重命名' + t.name}
              onClick={() => {
                setId(t.id)
                setName(t.name)
              }}
            >
              <Pencil size={16} />
            </button>
            <button
              className="icon-btn"
              aria-label={'移除' + t.name}
              onClick={() => {
                if (confirm('移除标签“' + t.name + '”？已有流水将保留。')) void commit(true, t.id)
              }}
            >
              <Trash2 size={16} />
            </button>
          </div>
        ))}
    </section>
  )
}
function DataSettings({
  device,
  notify,
  today,
}: {
  device: DeviceState
  notify: (m: string) => void
  today: string
}) {
  const [busy, setBusy] = useState(''),
    [message, setMessage] = useState(''),
    input = useRef<HTMLInputElement>(null)
  async function action(label: string, fn: () => Promise<unknown>, done: string) {
    if (busy) return
    setBusy(label)
    setMessage('')
    try {
      await fn()
      setMessage(done)
      notify(done)
    } catch (err) {
      setMessage((err as Error).message)
    } finally {
      setBusy('')
    }
  }
  async function exportBook() {
    const url = URL.createObjectURL(
      new Blob([await store.exportJSON()], { type: 'application/json' }),
    )
    const a = document.createElement('a')
    a.href = url
    a.download = 'daily-budget-' + today + '.json'
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 10000)
  }
  return (
    <>
      <section className="panel settings-block">
        <div className="section-head">
          <h2>
            <Cloud size={18} />
            Google Drive 同步
          </h2>
          <span className="chip">{device.account ? '已绑定' : '未连接'}</span>
        </div>
        <p>手动同步到 Google Drive 的应用专属目录。同步会升级旧版账本，请先更新其他设备的应用并关闭旧标签页。</p>
        <dl className="data-info">
          <div>
            <dt>绑定账号</dt>
            <dd>{device.account?.email ?? '尚未选择'}</dd>
          </div>
          <div>
            <dt>上次成功同步</dt>
            <dd>
              {device.lastSync ? new Date(device.lastSync).toLocaleString('zh-CN') : '尚未同步'}
            </dd>
          </div>
          <div>
            <dt>本地更改</dt>
            <dd>{device.dirty ? '有待同步修改' : '无待同步修改'}</dd>
          </div>
        </dl>
        <div className="form-actions">
          {device.account ? (
            <>
              <button
                className="primary"
                disabled={!!busy}
                onClick={() => void action('正在同步', syncDrive, '同步完成')}
              >
                <RefreshCw size={15} />
                立即同步
              </button>
              <button
                className="secondary"
                disabled={!!busy}
                onClick={() => void action('正在授权', reauthorizeDrive, '重新授权成功')}
              >
                重新授权
              </button>
              <button
                className="text-btn"
                disabled={!!busy}
                onClick={() => {
                  if (
                    confirm('断开后本地账本会保留。连接其他账号并同步，将把此账本合并到那个账号。')
                  )
                    void action('正在断开', disconnectDrive, '已断开连接')
                }}
              >
                断开连接
              </button>
            </>
          ) : (
            <button
              className="primary"
              disabled={!!busy}
              onClick={() => void action('正在连接', connectDrive, 'Google Drive 已连接')}
            >
              连接 Google Drive
            </button>
          )}
        </div>
      </section>
      <section className="panel settings-block">
        <h2>
          <Archive size={18} />
          账本备份
        </h2>
        <p>
          JSON 包含流水、规则、标签、预算设置、预算项目、资金分配和平账历史及删除记录。支持导入旧版备份，导出使用账本格式 v2。
        </p>
        <div className="form-actions">
          <button
            className="secondary"
            disabled={!!busy}
            onClick={() => void action('正在导出', exportBook, '备份已导出')}
          >
            <Download size={16} />
            导出 JSON
          </button>
          <button className="secondary" disabled={!!busy} onClick={() => input.current?.click()}>
            <Upload size={16} />
            导入 JSON
          </button>
        </div>
        <input
          ref={input}
          hidden
          type="file"
          accept=".json,application/json"
          aria-label="选择 JSON 账本"
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file && confirm('将此 JSON 账本合并到本机？同 ID 记录按最后修改时间保留。'))
              void action('正在导入', async () => store.importJSON(await file.text()), '账本已合并')
          }}
        />
      </section>
      {(busy || message) && (
        <p className="notice-inline" role="status">
          {busy || message}
        </p>
      )}
    </>
  )
}
function AppSettings({
  theme,
  setTheme,
  notify,
}: {
  theme: Theme
  setTheme: (v: Theme) => void
  notify: (m: string) => void
}) {
  const pwa = usePwa()
  const [storage, setStorage] = useState('')
  return (
    <>
      <section className="panel settings-block">
        <h2>外观主题</h2>
        <p>主题选择保存在当前设备。</p>
        <div className="themes">
          {(
            [
              ['dark', '深色', Moon],
              ['light', '浅色', Sun],
              ['system', '跟随系统', Laptop],
            ] as const
          ).map(([v, n, Icon]) => (
            <button
              key={v}
              aria-pressed={v === theme}
              className={v === theme ? 'selected' : ''}
              onClick={() => setTheme(v)}
            >
              <Icon size={18} />
              {n}
              {v === theme && <Check size={15} />}
            </button>
          ))}
        </div>
      </section>
      <section className="panel settings-block">
        <h2>
          <HardDrive size={18} />
          安装与存储
        </h2>
        <p>
          Android Chrome 菜单中选择「安装应用」或「添加到主屏幕」。桌面 Chrome
          可从地址栏的安装图标打开独立窗口。
        </p>
        <p>
          离线状态 · {pwa.failure || (pwa.offlineReady ? '应用资源已缓存' : '等待生产版资源缓存')}
        </p>
        <div className="form-actions">
          {pwa.canInstall && (
            <button className="primary" onClick={() => void pwa.install()}>
              安装应用
            </button>
          )}
          <button
            className="secondary"
            onClick={async () => {
              try {
                const ok = await navigator.storage?.persist?.()
                setStorage(
                  ok ? '浏览器已授予持久化存储' : '浏览器尚未授予持久化存储，请定期导出备份',
                )
              } catch {
                setStorage('当前浏览器无法申请持久化存储')
              }
            }}
          >
            申请持久化存储
          </button>
        </div>
        {storage && <p role="status">{storage}</p>}
      </section>
      <section className="panel settings-block">
        <div className="section-head">
          <h2>版本与更新</h2>
          <span className="chip">v1.0.0</span>
        </div>
        <p>应用更新将在确认后重新打开。未保存的表单请先保存。</p>
        <button
          className="secondary"
          onClick={async () => {
            try {
              if (pwa.waiting) pwa.apply()
              else {
                await pwa.check()
                notify('检查完成，新版本就绪后会提示更新')
              }
            } catch (err) {
              notify((err as Error).message)
            }
          }}
        >
          {pwa.waiting ? '应用更新并重新打开' : '检查更新'}
        </button>
      </section>
    </>
  )
}
export function Settings(
  props: SettingsProps & { device: DeviceState; theme: Theme; setTheme: (v: Theme) => void },
) {
  const [tab, setTab] = useState('预算与规则')
  return (
    <>
      <div className="settings-tabs" aria-label="设置分类">
        {['预算与规则', '标签管理', '数据与同步', '外观与应用'].map((v) => (
          <button key={v} aria-pressed={v === tab} onClick={() => setTab(v)}>
            {v}
          </button>
        ))}
      </div>
      {tab === '预算与规则' ? (
        <BudgetSettings {...props} />
      ) : tab === '标签管理' ? (
        <Tags {...props} />
      ) : tab === '数据与同步' ? (
        <DataSettings {...props} />
      ) : (
        <AppSettings {...props} />
      )}
    </>
  )
}
