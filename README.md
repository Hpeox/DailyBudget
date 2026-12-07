# 每日预算 · Daily Budget

中文优先的离线记账 PWA，版本 1.0.0。首页用「今日累计可用额度」回答今天还能花多少，用「剩余日均建议」展示把整月剩余额度均摊到今天及月底的结果。数据保存在本机 IndexedDB，Google Drive 同步由用户手动触发。

## 本地运行

使用 Node.js 24 和 npm，在项目目录执行下列命令。Windows PowerShell 若限制 npm 脚本执行，可用 `npm.cmd` 代替 `npm`。

```sh
npm ci
npm run dev
npm run typecheck
npm test
npm run build
npm run preview
```

开发地址默认为 `http://localhost:5173/`，生产预览默认为 `http://localhost:4173/`。开发模式适合改代码，安装、离线及升级请使用生产构建。直接双击 HTML 无法注册 Service Worker。

本次交付的 `dist/` 按 `/DailyBudget/` 构建。用以下 PowerShell 命令复现项目站点部署，随后打开 `http://localhost:4173/DailyBudget/`。根站点构建使用 `BASE_PATH=/`。正式环境请选定一个稳定的 HTTPS 域名与路径。

```powershell
$env:BASE_PATH = '/DailyBudget/'
npm.cmd run build
npm.cmd run preview
```

## 开始记账

1. 首页选择「设置你的第一个预算」，填写起始月份和期初结转。个人金额初始为空，结转默认零。每月常规收入可留空，也可在首次设置时添加一项，后续在「预算与规则」增加其他收入计划。
2. 点「记一笔」，输入个人支出金额即可保存。输入时会预览今日的两项核心指标及其变化，关闭即可取消。AA 计算器把个人承担额填回金额栏，填入后仍需保存账单。
3. 「日期与重复」可补记、提前录入或每月重复。早于起始月的消费需先调整起点。支出按消费日期记一次，信用卡还款无需再次记支出。账单页可筛选、搜索，点一笔流水即可修改或删除。
4. 常规收入按预算释放日生成流水。计算某一天的预算时，只计入本月已生成、尚未删除、流水日期不晚于该日的常规收入。在收入表单选择对应的「收入来源」，可以手动记录或替换该期释放。要把月末补贴留给下月，可将释放日设为次月 1 日。额外收入在其流水日期增加可用额度。
5. 周期规则以自然月为期次。31 日在短月落在月末，之后恢复原执行日。规则调整只作用于尚未生成的期次。要改变已经释放的预算，请在历史账单中编辑或删除那笔收入。账本会在启动、回到前台、前台跨午夜及同步时补齐已到期的记录。
6. 只想改某个月的预算时，在「预算与规则 → 单月预算调整」直接填写目标月预算。例如已有 2,500 元常规收入，填写 2,000 元会保存 −500 元的单月调整。以后当月再释放 500 元，月预算会增至 2,500 元。展开「已入账常规收入」可查看和编辑构成预算的流水。期初结转单独计入可消费余额。

**计算口径。** 以分保存金额，使用本地自然日。B 为本月截至计算日已释放的常规收入加单月调整，C 为结转，N 为当月天数，d 为当天序号。I 为截至当日的额外收入，E 为同期净支出（支出减退款）。退款按自身流水日期抵减支出，允许当月净支出为负。

| 指标 | 计算 |
| --- | --- |
| 基准日均 | B / N |
| 今日基准剩余 | B / N + 今日额外收入 − 今日净支出 |
| 今日累计可用 | C + I + d × B / N − E |
| 当月剩余总预算 | C + B + I − E |
| 剩余日均建议（含今日） | (C + B + I − E) / (N − d + 1) |

累计消费盈余用查询日的 B 重算当月整段参考线，再减去各日累计净支出。正值表示节省，负值表示超支；额外收入和期初结转仅影响可消费预算。本月画至今日，历史月画至月末。上月剩余总预算自动结转，修订历史流水会重算后续月份。

已有账本可原地升级。流水按保存的日期、金额和删除标记重新计算，已有单月调整继续有效。如果以前曾用单月调整补过「计划金额与该期流水金额的差额」，请核对该调整，以免同一差额影响预算两次。

## GitHub Pages 部署

在你选定的 GitHub 仓库中放入源码、锁文件和 `.github/workflows/pages.yml`。在仓库 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**。需同步功能时先配置下面的 OAuth client ID。向 main/master 推送，或在默认分支手动运行 **Verify and deploy Daily Budget**；工作流只从仓库的默认分支部署。PR 运行验证。其他默认分支可手动运行，若需推送即部署，再调整触发分支。[GitHub Pages 配置说明](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

工作流安装锁定依赖、执行单元测试和类型检查、构建生产文件、运行 Chromium 浏览器验收，再上传并部署 `dist/`。项目站点按仓库名设置 `BASE_PATH`，用户或组织的 `owner.github.io` 根站点使用 `/`。使用自定义根域名时，请把构建步骤的 base 改为实际挂载路径。导航通过 URL hash 工作，manifest 的 `id`、`scope`、`start_url` 都相对应用目录解析，离线缓存前缀包含 Service Worker scope。

部署成功后，从 Actions 的 **deploy** 环境打开实际 URL。首次访问后，在「外观与应用」确认“应用资源已缓存”。将整个 `dist/` 按相同路径挂到其他 HTTPS 静态主机也可运行。数据按浏览器及 origin 隔离；改域名、端口或浏览器配置前先导出 JSON。

## 配置 Google Drive

1. 在 Google Cloud Console 创建或选定自己的项目，在 **APIs & Services → Library** 启用 **Google Drive API**。
2. 在 **Google Auth Platform → Branding** 设置应用名称、支持邮箱和开发者联系方式，按控制台要求填写域名等资料。在 **Audience** 选择相应受众。个人 Google 账号通常选 External，在 Testing 状态将参与验证的账号加入 Test users。面向其他用户时，按控制台要求检查资料及发布状态。
3. 在 **Data Access** 配置本应用唯一请求的范围 `https://www.googleapis.com/auth/drive.appdata`。它允许访问本应用的隐藏数据目录。应用通过 Drive `about.get(fields=user(permissionId,emailAddress))` 核实账号并保存绑定；业务 JSON 与账号信息分别存储。[应用数据目录说明](https://developers.google.com/workspace/drive/api/guides/appdata)
4. 在 **Clients** 创建类型为 **Web application** 的 OAuth client。在 **Authorized JavaScript origins** 填实际 origin，例如 `https://OWNER.github.io`，省略仓库子路径。本地开发分别加入 `http://localhost`、`http://localhost:5173`，本地生产预览加入 `http://localhost:4173`。访问时使用与配置完全一致的协议、主机与端口。应用使用 GIS 弹窗 Token Model，无需配置业务回调页。[Google 官方配置步骤](https://developers.google.com/identity/oauth2/web/guides/get-google-api-clientid)
5. 本地复制 `.env.example` 为 `.env.local`，填入 `VITE_GOOGLE_CLIENT_ID=你的客户端ID.apps.googleusercontent.com`，重启 Vite 或重新构建。Pages 在仓库 **Settings → Secrets and variables → Actions → Variables** 添加同名 **Repository variable** 并重新部署。client ID 是前端公开标识。client secret 和 refresh token 均不用于此应用。
6. 在「应用设置 → 数据与同步」点击「连接 Google Drive」选账号并授权，再点「立即同步」。首次同步创建 `daily-budget-ledger.json`。GIS 只在连接或同步需要授权时加载。账号绑定和同步时间保存在本机，access token 只在内存中缓存。过期或重启后同步会带绑定邮箱作为登录提示并请求低交互授权。Google 会话、浏览器弹窗策略和用户授权状态会影响是否弹窗，遇到失败可点击「重新授权」。[GIS Token Model](https://developers.google.com/identity/oauth2/web/guides/use-token-model)

### 合并与备份

同步会列出 appDataFolder 的全部同名文件，逐份验证后合并。实体按稳定 ID 区分，同金额同日期的独立流水会各自保留。同一 ID 取较新 `updatedAt`；时间相同时删除标记优先，其余使用键排序后的 JSON 作稳定比较。同步会把结果写回确定性选出的主文件，并保留其他同名文件。

上传前后检查云端文件版本，发现变化会重新拉取，最多尝试三轮。本地在 Dexie 原子事务中再次读取最新账本，上传期间新增的本地记录保留为待同步。不同设备同时写云端存在最后一次版本检查和上传之间的竞争窗口。两台设备依次同步可减小覆盖风险；有竞争时应再从各设备同步，使独有的本地记录重新参与合并。

「导出 JSON」包含全部业务实体、时间戳和删除标记。新设备可直接在「数据与同步」导入，无需先设置预算。导入前会验证版本和每条记录，确认后执行同样的合并规则。主题、账号、令牌和设备同步状态属于本设备。断开账号会保留本地账本，绑定另一账号后再同步会把当前账本合并到该账号。

## 安装、更新与故障处理

- Android Chrome 首次联网加载并完成缓存后，从菜单选择「安装应用」或「添加到主屏幕」。桌面 Chrome 可从地址栏安装。可用时，设置页也会显示「安装应用」。首次默认深色，可切换浅色或跟随系统。
- 安装后可断网关闭并重新打开，记账、筛选、预算计算和 JSON 导入导出均在本地执行。配置预算时会申请持久化存储，也可在设置中再次申请。浏览器决定是否授予；清除站点数据、删除浏览器配置或更换 origin 前请先备份。
- 新版本缓存完成后会提示更新，保存当前表单后再点「更新并重新打开」。应用只替换静态资源，Dexie 通过显式版本升级迁移设备元数据。若离线启动失败，先联网检查 URL 和缓存状态，确认使用生产版及 HTTPS 或 localhost。
- 授权提示 origin 不匹配时，核对实际访问地址和 Web client 的 Authorized JavaScript origins。403 时检查 Drive API、测试用户、同意屏幕及 scope。弹窗关闭、被拦截、访问被撤销或令牌过期时，可联网后允许该站点弹窗并重试。错误的绑定账号须先断开，再明确选择要合并的账号。
- 云端数据校验失败时，应用会保留本地数据并停止同步。先导出本机备份，核查损坏文件的版本或内容。未配置 client ID 时，重新构建并发布含公开 client ID 的版本可启用同步。

## 验证与外部复验

`npm test` 覆盖预算示例、日期边界、AA、周期、LWW、数据迁移、fake Drive 全流程及 GIS/Drive HTTP 接口契约。生产浏览器回归使用 Playwright 和两个独立生产构建。Windows 默认使用已安装的 Edge，Linux CI 安装 Chromium。也可将 `PLAYWRIGHT_CHANNEL` 设为已安装的 `chrome`。浏览器运行结果与截图见 [浏览器验收报告](docs/browser-results.md)。

```sh
# Linux CI / 本地 Chromium 环境
npx playwright install --with-deps chromium
npm run test:e2e
```

**真实 OAuth 与两台设备。** 使用同一版本、同一 HTTPS URL、同一 OAuth 应用及两个独立浏览器配置。A 先录一笔带唯一备注的测试支出并同步；B 在空账本连接同一账号、同步，核对金额和备注。B 修改该笔并再同步，A 随后同步并核对修改。关闭并重启浏览器，确认绑定邮箱仍在；等待令牌过期或重启后手动同步，记录低交互授权实际是否弹窗。再分别测试取消授权、断网时记账并重连、选择错误账号。每一步核对流水数量、最近成功同步时间和待同步状态。请使用测试账本。

**Android 实机。** 从 Chrome 访问部署 URL，安装后断网，从桌面图标独立启动；输入金额，展开 AA，核查真实键盘弹起时仍能操作预览与保存，检查系统导航栏及安全区域。离线保存后关闭，再联网启动并核对数据。部署下一版，手动更新并核对原账本。浏览器视口模拟仅验证页面布局。

## 源码位置

| 目录或文件 | 内容 |
| --- | --- |
| `src/domain/` | 自然日、金额、预算及结转、规则期次、模拟预览、业务单测 |
| `src/data/` | Dexie 事务与升级、JSON 校验、可复现的 LWW 合并、GIS 和 Drive 适配器、同步集成测试 |
| `src/ui/`、`src/main.tsx` | 首页、历史、快速记账、设置、主题、前台跨日及更新提示 |
| `vite.config.ts`、`scripts/sw.template.js`、`public/` | 构建时生成 manifest 和资源清单、版本化离线缓存、应用图标 |
| `e2e/`、`scripts/serve-test.mjs` | 浏览器主流程、双版本更新、离线与视觉验收 |
| `.github/workflows/pages.yml` | 自动验证及 Pages 部署 |

