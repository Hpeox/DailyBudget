# 每日预算 V1.0.0 验收报告

2026-12-07 在 Windows 上完成本地验收。Playwright 使用 Microsoft Edge 157.0.4341.60、隔离配置和合成账本，时区为 Asia/Shanghai。

| 检查命令 | 最终结果 |
| --- | --- |
| `npm run typecheck` | TypeScript 通过 |
| `npm test` | 44/44 通过，其中 34 项预算释放、退款净支出、结转、自然日、周期与 AA 测试，8 项存储、同步与迁移测试，2 项 GIS 和 Drive 接口测试 |
| `npm run build` | Vite 7.3.8 生产构建通过，项目子路径为 `/DailyBudget/`，产物位于 `dist/` |
| `npm run test:e2e` | 12/12 通过，26.8 秒；手机与桌面深浅主题共 16 张截图 |

最终自动化验收失败项为 0。项目未配置单独的 lint 命令。同步自动化使用 fake Drive 与模拟授权响应，真实账号往返列于待外部验收。

## 已通过

| 用例 | 已验证的结果 |
| --- | --- |
| 记账、预算和备份 | 11 月开始每月预算 3,100 元，12 月 10 日累计可用 4,100.00 元。试算后退出保持原值。140 元三人分摊且自己独担 10 元，填入并保存 53.33 元后可用 4,046.67 元。另验证退款、筛选标签与类型、搜索备注、编辑、删除、补记历史周期支出和两个月的期次。从导出文件恢复到全新浏览器上下文后可用 4,026.45 元。 |
| 修正计划收入 | 将当期 3,100 元释放流水替换为 3,050 元，预览和保存后的累计可用均为 983.87 元、剩余日均均为 138.64 元。另作单月调整 −50 元后，已生效月预算为 3,000 元。编辑或删除规则保留已生成的流水。 |
| 旧账本与月末释放 | 在既有 IndexedDB 中打开旧结构的合成账本。12 月 30 日已释放 2,000 元，基准日均为 64.52 元；31 日再释放 500 元，日均变为 80.65 元。删除月底这笔流水并重启后，月末累计可用仍为 2,000 元。 |
| 前台跨午夜 | 浏览器时钟从 12 月 31 日 23:55 跨至次年 1 月 1 日，断网状态下月份与预算自动更新，1 月生成单笔计划收入。 |
| 安装配置与进程重启 | Chromium 安装性检查返回零项错误。独立浏览器进程记录 8.88 元，切换浅色并退出。使用同一隔离配置离线重新启动后，账单、991.12 元可用额度及浅色主题均恢复。 |
| 部署路径、离线及更新 | 在 `/DailyBudget/` 校验 Manifest 的 id、scope 和 start_url，检查三枚 PNG 的实际尺寸。SW 注册于同一子路径。关闭页面、断网重新打开、离线记录 77.77 元、再联网，均能读到该笔流水。另一份生产构建部署至同一地址时，123 元未保存草稿继续可编辑。确认更新后，浏览器加载新 HTML，缓存版本变化，IndexedDB 的 922.23 元可用额度得到保留。 |
| 手机与桌面，深色与浅色各一项 | 360 × 800 和 1366 × 900 CSS px，四种组合各检查首页、记账 / AA、历史和设置。首次默认深色，切换浅色后重新加载保留。空账本、长备注与 12,345,678.90 元支出产生的负额度均可显示，文档宽度未超过视口。手机视口缩至 360 × 420 时，预算预览与保存按钮仍在可见区域内。 |

## 首页累计消费盈余

截图中支出 874.90 元、退款 46.00 元，累计净支出为 828.90 元。参考累计预算为 1,354.84 元，标题和曲线末端均显示 +525.94 元。浏览器回归还验证了负净支出、超支、千万元级支出和历史月末；录入额外收入后净支出和盈余曲线保持原值。

用相同的 4,200 元月预算、12 月 10 日和深色主题对照两版生产构建。下表为实际页面测量值，四舍五入至 CSS 像素。

| 浏览器视口 | 预算概览卡改前 → 改后 | 趋势卡改前 → 改后 | 新图底边 / 底部导航顶边 |
| --- | --- | --- | --- |
| 360 × 800 | 347 → 347 | 289 → 223 | 729 / 741 |
| 393 × 852 | 351 → 351 | 272 → 262 | 771 / 793 |
| 1366 × 900 | 350 → 350 | 281 → 279 | 桌面使用侧栏 |

## 截图

| 视口与主题 | 预算概览 | 记账与 AA | 历史账单 | 数据与同步 |
| --- | --- | --- | --- | --- |
| 手机深色 | [首页](screenshots/phone-dark-home.png) | [AA](screenshots/phone-dark-aa.png) | [账单](screenshots/phone-dark-ledger.png) | [设置](screenshots/phone-dark-settings.png) |
| 手机浅色 | [首页](screenshots/phone-light-home.png) | [AA](screenshots/phone-light-aa.png) | [账单](screenshots/phone-light-ledger.png) | [设置](screenshots/phone-light-settings.png) |
| 桌面深色 | [首页](screenshots/desktop-dark-home.png) | [AA](screenshots/desktop-dark-aa.png) | [账单](screenshots/desktop-dark-ledger.png) | [设置](screenshots/desktop-dark-settings.png) |
| 桌面浅色 | [首页](screenshots/desktop-light-home.png) | [AA](screenshots/desktop-light-aa.png) | [账单](screenshots/desktop-light-ledger.png) | [设置](screenshots/desktop-light-settings.png) |

## 复现

安装依赖后运行 `npm run test:e2e`。Windows 默认使用已安装的 Edge。Linux 与 CI 使用 Playwright Chromium，先执行 `npx playwright install --with-deps chromium`。可通过 `PLAYWRIGHT_CHANNEL=chrome` 选择已安装的 Chrome。

测试服务器绑定本机 4287 端口，从当前源码构建两个生产版本并保存至 `test-results/builds/`。更新版仅向 HTML 添加版本识别标记，走正式的内容哈希和 Service Worker 更新逻辑。应用与备份均使用临时测试账本。

## 待外部验收

- Android Chrome 实机需要从 HTTPS 站点安装到桌面，启动独立窗口，唤起实际软键盘，核对保存按钮、系统导航栏和安全区域，再飞行模式冷启动并记账。视口缩小只能覆盖布局变化。
- 已启用 Pages 的仓库需在其公开访问地址复验子路径、离线缓存和安装。两个实际设备上的 Google 账号授权、弹窗、令牌过期后的再授权，以及真实 Drive 文件往返，需要按项目 README 配置 OAuth 并进行人工验收。
