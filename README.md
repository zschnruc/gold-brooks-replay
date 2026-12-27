# Gold Brooks · 回放与模拟交易（单文件版）

把 **多周期 K 线 + 逐根回放 + 模拟交易 + 手动画线 + 本地多年 CSV 导入** 打包进**一个 HTML 文件**的轻量交易训练工具，覆盖现货黄金、中国期货、A 股、ETF、港股、美股与指数。双击用 Chrome / Edge 打开即可使用，不需要后端，在线行情由浏览器直连数据源。

直接下载 / 打开仓库根目录的 **[`gold-brooks-replay.html`](./gold-brooks-replay.html)**（React、Lightweight Charts、JS、CSS 全部内联，仓库内提交的构建产物有 CI 新鲜度校验保证不落后于源码）。

在线版（GitHub Pages，内容与 `gold-brooks-replay.html` 一致）：**https://zschnruc.github.io/gold-brooks-replay/**

> 本仓库是独立版本，与带后端、规则标注审核、本地累积库的多品种工作台仓库 [`gold-brooks-workbench`](https://github.com/zschnruc/gold-brooks-workbench) 分开维护。独立版**不包含**规则标注、审核队列、楔形/摆动点标注层。

## 数据来源

- 在线支持 **5 分钟（5M）、15 分钟（15M）、60 分钟（1H）和日线（1D）**；港股、美股和国际指数仅支持日线（最小周期 1D）。K 线只保存在页面内存，刷新即重新拉取。
- 内嵌 **119 个快捷品种**：
  - **71 个 TradingVue 品种**：现货黄金 `XAUUSD`（原始时间由雅典墙钟转为北京时间，分钟线为 bar-start 时间戳），以及上期所 / 大商所 / 郑商所 70 个主连合约（bar-end 时间戳，`session_date` 按交易所 `tradeDay` 归属，夜盘归属下一交易日）。一次拉取最近约 1500 根。
  - **20 个 A 股快捷标的**（腾讯证券）：支持沪、深、北六位股票代码（如 `600519`、`300750`、`BJ430047`）和前缀格式 `SH600519`。分钟线通过 `mkline` JSONP 脚本加载（bar-end 时间戳），适配纯静态页面与 `file://` 打开。
  - **28 个扩展腾讯标的**：6 个中国指数、6 个 ETF、5 只港股 + 恒生指数/恒生科技、6 只美股、3 个国际指数（SPX / DJI / IXIC）。也支持自定义港股 `HK00700`、带交易所后缀的美股 `USBABA.N` / `USIBM.N` / 带类别字母的 `USBRK.B.N`（美股与港股自定义标的仅日线）。
- 周期切换不会从高周期还原低周期；fetch 请求支持 `AbortController` 取消与覆盖响应体读取的超时，连续切换品种/周期会自动中止上一个请求并丢弃过期响应，抓取过程中仍可继续切换品种和周期。手动刷新失败会保留已加载的 K 线并显示带「重试抓取」的错误横幅；回放进行中禁止手动刷新以免游标错位。
- 网络不可达或接口异常时报错并提供重试，不会静默回退到其他数据源。页面内嵌 CSP `<meta>`：限制外部脚本仅可来自本页和内嵌内联脚本或腾讯行情域 `ifzq.gtimg.cn`，联网请求仅允许 TradingVue / 腾讯行情域。

## 本地多年数据导入

点击页头「导入数据」，选择本地 CSV / TXT 即可回放多年历史（例如多年 1 分钟或 5 分钟数据），文件不上传、原始 K 线只保留在当前页面内存，刷新网页后需重新选择文件。解析在内联 Web Worker 中执行（`file://` 下也可运行；Worker 加载失败或运行时错误会自动回退主线程解析一次），支持 100 MB、最多 500,000 根有效 K 线。

- **必需 OHLC 列**：`time,open,high,low,close`；支持 `date + time` 分列、中文 OHLC 表头、Wind「历史开盘价 / 最高价 / 最低价 / 收盘价」以及带区间前缀的表头（如「每5分开盘价」「每5分交易时间」）。存在交易时间列时优先于纯日期列。可选 `volume` / `vol` / `成交量` / Wind 成交量列会一并导入并参与聚合（缺列时为 0）。
- **格式与编码**：自动识别逗号、Tab、分号分隔；支持 UTF-8（含 BOM）、GBK / GB18030、UTF-16LE / BE（含 BOM 或无 BOM 的 NUL 字节特征识别）。
- **时间格式**（不带时区一律按**北京时间 UTC+8** 解析，不受浏览器本地时区影响；图表刻度、浮窗和按时间定位同样固定按北京时间）：
  - `YYYY-MM-DD HH:MM[:SS[.SSS]]`（秒非零时保留 `:SS` 精度，避免同分钟内不同行互相去重覆盖）、带 `Z` / 时区偏移的 ISO 时间；
  - `M/D/YYYY H:MM[:SS]`、`YYYY/M/D H:MM`；
  - 紧凑日期时间 `YYYYMMDD`、`YYYYMMDDHH`、`YYYYMMDDHHMM`、`YYYYMMDDHHMMSS`（先于 Unix 时间戳识别并校验真实日历范围）；
  - Unix 秒 / 毫秒（含小数秒如 `1704067200.5`，按数值大小判断单位）。
- **清洗**：按时间排序，重复时间保留最后一行，剔除无效时间与非正 OHLC 或高低关系异常的行；单文件有效 K 线不足 2 根会给出明确报错。
- **周期聚合**：导入后默认使用原生源周期；周期栏原生周期按钮 + 5M / 15M / 1D 标准按钮中，仅开放源周期的整数倍目标（例如 10 分钟源不会错误合并进 15 分钟桶），日内 1D 聚合按交易时段日归属（夜盘归入对应交易日）。自动识别 bar-start 与 bar-end 源时间戳（如腾讯/Wind 的 09:35 收盘时间戳）并做桶对齐。
- **存储隔离**：离线数据集的交易命令与画线按「数据集内容指纹 + 周期」命名空间（`OFFLINE-…` 前缀）单独保存在 `localStorage`，**绝不会读写线上同代码品种**（如离线 `XAUUSD.csv` 不碰线上 `XAUUSD` 的交易和画线）；两个同名不同内容的 CSV 也互不覆盖。在离线模式下从品种菜单点选同名线上品种即可退出离线模式（不需要先绕到别的品种）。导入/解析过程中可随时按 `Esc` 或点「关闭」取消（终止 Worker）。

## 功能

- **K 线回放**：点击任意 K 线选起点，逐根 `←/→` 步进、`空格` 播放/暂停；「指定时间回放」按北京时间定位到该时刻或之后第一根实际 K 线，超出范围提示可用区间；「随机回放」均匀随机选一根仍有后续行情的起点；0.5×–8× 调速（按真实经过时间累加推进，单帧耗时偏慢时自动补齐步数），`Esc` 退出回放（优先级低于弹窗、菜单、画线工具和最大化还原）；**进入回放默认暂停**，手动开始；回放中点选 K 线只作选择，不跳动视图；无未来函数（只显示回放游标范围内的 K 线，高周期回放按完整聚合桶逐根推进且不混入桶外源数据）。
- **模拟交易**：撮合引擎统一使用「命令按 K 线时间戳回放求值」，回放回退会确定性重算，增量评估器与一次性评估结果一致。
  - **分市场交易规格**（`paperSpecFor` 根据品种市场推导，也可通过 `InstrumentInfo` 字段覆盖）：

    | 市场 | 币种 | 单位 | 杠杆 | 合约乘数 | 开仓最小单位 | 做空 | 交收规则 |
    | --- | --- | --- | --- | --- | --- | --- | --- |
    | 现货黄金 `xauusd` | USD | 盎司 | 1:100 | 1 | 可小数（4 位精度） | 可 | T+0 |
    | 国内期货 `cn_futures` | CNY | 手 | 1:10 | 按品种乘数表（如 AU=1000、AG=15、RB=10、CU=5、IF=300；未收录代码回退 1） | 1 手 | 可 | T+0 |
    | A 股 / 场内 ETF `a_share` / `cn_etf` | CNY | 股 | 1:1（全额） | 1 | 100 股（向下取整；全部平仓含零股尾仓） | 不可裸做空（仅平多） | T+1（当日买入次日可卖） |
    | 港股 `hk_stock` | HKD | 股 | 1:2 | 1 | 1 股（未模拟个股每手股数差异） | 可 | T+0 |
    | 美股 `us_stock` | USD | 股 | 1:2 | 1 | 1 股 | 可 | T+0 |
    | 指数类 `cn_index` / `hk_index` / `global_index` | CNY / HKD / USD | 点 | 1:10 | 1 | 1 | 可 | T+0 |

  - **保证金与强平**：开仓 / 加仓前检查可用保证金（初始保证金按持仓均价 × 数量 × 合约乘数 ÷ 杠杆计算），可用保证金不足时拒单并提示原因（市价单与触发时的挂单都会检查，UI 在提交前也会预检）；当持仓期间 `账户权益 / 持仓保证金` 跌破 **50%** 维持保证金线时，自动按当根收盘价强制平仓（成交/平仓原因记为「强平」，强平不受 T+1 限制）。仍不计手续费、点差与滑点（面板账户页有注明）。
  - **止损止盈出场价**：盘中价格触及止损/止盈价位时按**止损/止盈价本身**出场（不按 K 线收盘价），开盘跳空直接越过价位时按开盘价成交（跳空滑点）。括号设置/修改自下一根 K 线起生效（不在本根回溯触发，避免未来函数）；只有手动平仓（平仓 / 平半 / 一键平仓）才按当前 K 线收盘价成交。图表上的开仓与平仓成交标记均直接标注实际成交价（如 `止盈 @ 110.00`）以便核对。调整止损止盈会自动暂停回放。括号弹窗的风险/潜在盈利预览以及图上止损线「风险」、止盈线「目标」标签均乘合约乘数（直接取引擎 `risk_amount` / `reward_amount`），与持仓列表和实际触发亏损一致。
  - **撮合顺序与价格精度**：跳空开盘时先评估原有持仓的保护性止损/止盈，再撮合开仓挂单，避免先摊加仓再一起误止损；缺口成交价越过委托自带止损/止盈方向时，丢弃无效的那条括号腿而不是在成交价上立刻假止损；去除 200 笔撮合循环硬上限（改为「无进展即停」保护，同根触发超过 200 笔委托也会全部成交）；反手数量产生的平仓统一标记「反手」。所有委托价、成交价、止损止盈价按品种的 `price_decimals` 精度取整（ETF/指数 3 位小数、离线 4 位小数品种不再被强制 round 到 0.01），图表价格轴、十字线、OHLC 浮窗、斐波那契和画线标签同步使用品种小数位。挂单价非法方向、非正数、`NaN` 及本地损坏存储的命令会被校验拦截。
  - **非回放下单行为**：未在回放时点击 BUY/SELL，会从选中 K 线（未选 K 线则最新一根）暂停进入回放并按该根收盘价成交——按钮上显示的价格与实际成交价一致；平仓、括号止损止盈、撤单、改价在非回放时也走同一规则落到明确 K 线。
  - **历史分支截断**：回放中把游标退回早于已有交易的 K 线后下新单/改价/平仓，会自动截掉比当前游标更晚的旧分支命令，旧分支不会在继续播放时重新成交叠加。
  - **票据条细节**：BUY / SELL / 挂单 / 一键平仓带 300ms 防连点；A 股等最小单位大于默认数量时自动把输入框数量抬到最小手数；挂单弹层支持 Enter 提交；挂单列表可直接输入新价格点「修改」（除图表拖线改价外）；持仓线支持拖动止损 / 止盈改价。
  - **持久化与容错**：交易命令和画线状态始终与其对应的存储键绑定保存，切品种/周期不会串写；本地存储配额不足导致写入失败时会弹出明确错误提示，不会静默丢单后假装成功；`loadTradeCommands` 会过滤数值字段非法的损坏命令。
  - **面板操作**：一键平仓（保留挂单）、统计清零（以 `reset_stats` 命令记录、保留当前持仓和挂单，且只保留当前这一笔持仓实例的开仓标记，游标拖回清零前仍可看历史统计）、账户重置、持仓/订单/账户/统计标签页、成交 CSV 导出（带 UTF-8 BOM、按品种小数位导出成交价，中文表头在 Excel 正常显示）。
- **手动画线**：8 种工具（趋势线 / 射线 / 水平线 / 垂直线 / 平行通道 / 矩形 / 斐波那契回撤 / 文字），6 色 3 线宽，拖动控制点调整，`Delete` 删除。文字标注支持**双击已有文字再次编辑**（Enter 提交、Esc 取消）；射线的延长段可点中；文字点击热区按实际测量宽度计算，不会挡住旁边图表拖动；点在图表右侧空白区也能按外推时间落锚点，不再吸附回最后一根；画线工具激活时仍可用鼠标滚轮缩放时间轴、在价格轴滚轮缩放/双击复位，多指触摸不会误放锚点；触屏光标模式下按线条附近拖动仍可平移图表（拖控制点移动画线）。`Esc` 先取消画线或取消选中，不会连带退出回放。
- **时段标注**：K 线图上铺半透明时段色带并标出名称与起止时间（北京时间），色带宽度与合并逻辑感知当前周期宽度（5M / 15M / 1H）和 bar-start / bar-end 时间戳约定——期货 5M/15M/1H 都合并为一条 `日盘 09:00–15:00`，A 股 1H 显示从 `09:30` 开始，黄金色带结束边界按真实周期步长计算。「显示 → 时段色带与时间标注」可单独开关。
- **图表缩放 / 拖动**：图区滚轮或双指捏合缩放时间轴、按住拖动平移；右侧价格轴按住上下拖动拉伸价格，滚轮缩放价格范围，双击价格轴恢复默认边距；切换品种或退出回放恢复默认自适应；图表价格精度随品种切换。
- **显示图层**：「显示」菜单包含「指标（EMA20）」「时段（时段色带与时间标注、交易日分隔线）」「手动画线」「模拟交易（模拟成交标记、持仓/挂单线与标签）」，共 6 类开关，支持全显、恢复默认，选择持久化在本地。
- **性能与界面**：长驻交易评估器配合增量游标推进，只有改命令时才重放，统计结果和净值曲线按变更缓存；向前回放增量追加 K 线和 EMA 数据；图表覆盖层合并到单帧一次绘制并对未变化的覆盖层状态跳过 setState；十字光标浮窗位置直接改 DOM transform（同一根 K 线上移动不重渲染整个组件），回退/跳转清除残留浮窗；隐藏 EMA20 时跳过 EMA 数据更新。桌面/平板/手机单列响应式布局（100dvh、`viewport-fit=cover` 适配刘海屏安全区），K 线窗口最大化保留底部回放与交易票据。
- **无障碍与安全**：弹窗打开时焦点移入弹窗、Tab 焦点圈在弹窗内、关闭（含 Esc）后焦点归还触发按钮，弹窗内按键不会泄漏给全局回放快捷键；图层/品种菜单 Esc 关闭后焦点归还触发按钮；常用文字颜色对比度与主要触控目标（画线色块 24×24、取消按钮等）已调整；无任何 `innerHTML` 注入路径，并启用 CSP 限制外部脚本来源。

## 本地持久化说明

保存在浏览器 `localStorage`（`file://` 下为该文件独立的本地存储）：

- 交易命令：`gold-pa-replay-trading-v2:{存储代码}`（存储代码 = 线上 `SYMBOL` 或离线 `OFFLINE-<hash>-<SYMBOL>`；5M 后缀为空，其他周期追加 `:TF{分钟}`）。
- 画线：`gold-pa-drawings-v1:{存储代码}`（后缀规则同上）。
- 其他：图层 `gold-pa-chart-layers-v1`（已移除的分析标注等旧键会被忽略）、上次品种 `gold-pa-instrument-v1`、面板展开/标签页与票条数量。

## 开发与构建

需要 Node.js **22+**（推荐 22 LTS 或 26；Node 原生运行 `.ts` 单测，Vitest 跑 jsdom 组件测试），安装依赖用 `npm ci`。

```bash
npm ci               # 安装依赖
npm test             # Node 原生行为与性能单测（当前 177 项）
npm run test:dom     # Vitest + jsdom + Testing Library 组件/弹窗/快捷键测试（tests-dom/，当前 14 项）
npm run typecheck    # tsc 类型检查（覆盖 src 严格未用变量检查 + tests/tests-dom）
npm run lint         # ESLint 9 flat config（TS + react-hooks）
npm run build        # tsc --noEmit + vite 构建 + 内联，输出 ./gold-brooks-replay.html
npm run dev          # 本地开发预览（Vite）
npm run deploy       # 手动备用部署（见下文）
```

### CI 与自动部署

- **`.github/workflows/deploy-pages.yml`**：推送到 `main` 或手动 `workflow_dispatch` 触发。依次执行 `npm test`、`npm run test:dom`、`npm run typecheck`、`npm run lint`、`npm run build`，并用 `git diff --exit-code -- gold-brooks-replay.html` 校验仓库内提交的 HTML 与本次构建完全一致（防止有人只改源码忘了构建提交，导致根目录下载文件与 Pages 不一致），全部通过后发布到 GitHub Pages。
- **`.github/workflows/ci.yml`**：针对 `pull_request` 触发，同样运行测试、DOM 测试、类型检查、lint、构建和 HTML 新鲜度检查，只读权限、不部署。
- 所有第三方 GitHub Actions 均固定到不可变 commit SHA（注释标明主版本号）。

### 手动备用发布 `npm run deploy`

仅在特殊情况下使用，正常发布直接推送 `main` 即可。脚本行为：

- 用 `gh auth login` 的 token 或环境变量 `GITHUB_TOKEN` 鉴权；token 通过子进程环境变量 `GIT_CONFIG_VALUE_0` 传给 `git -c http.extraHeader` 的等效配置，**不拼进 push URL 或命令行 argv**，并关闭 git trace 防止调试日志泄漏 token。
- 构建本地 HTML 并归档推送到 `gh-pages` 分支备份，**不会**把 GitHub Pages 的源从 GitHub Actions（`build_type: workflow`）切换为分支模式；如 Pages 处于非 workflow 模式则恢复为 `workflow`。
- 通过 GitHub API 触发 `deploy-pages.yml` 在 `main` 上的 `workflow_dispatch` 并轮询该次 workflow run 直到 `completed`（而不是对永远返回 200 的旧页面发 HEAD 请求就误以为上线）。注意 Pages 实际部署的是远端 `main` 的构建结果：如果本地改动尚未推送，脚本会给出警告，Pages 部署的仍是远端 `main` 的代码。

## 目录结构

```
gold-brooks-replay.html        构建产物：可直接打开的单文件 HTML（CI 校验与源码同步）
index.html                     页面壳（含 CSP meta、viewport-fit=cover；构建时内联资源）
vite.config.ts                 Vite 配置（单入口、单 chunk、单 CSS）
vitest.config.ts               Vitest jsdom 配置（跑 tests-dom/）
tsconfig.json                  源码 TS 配置（strict + noUnusedLocals/Parameters）
tsconfig.test.json             测试代码 TS 配置（typecheck 脚本使用）
eslint.config.js               ESLint 9 flat 配置
scripts/build-standalone.mjs   构建并把 JS/CSS 内联进单文件 HTML
scripts/deploy-pages.mjs       手动备用部署脚本
src/
  standalone/
    main.tsx                   入口
    StandaloneApp.tsx          主界面（品种/周期/抓取取消/回放/交易/画线/最大化/持久化绑定）
    marketData.ts              品种目录汇总、resolveInstrument、数据源路由与统一抓取入口
    timeframes.ts              周期定义、源周期对齐聚合（bar-start/bar-end 归一化）与存储键
    tvData.ts                  TradingVue 直连与解析、雅典->北京转换、tradeDay、EMA/ATR、时段分类
    catalog.ts                 内嵌 71 个 TradingVue 品种目录
    aShareCatalog.ts           常用 20 个 A 股快捷目录与沪深北代码映射
    extendedCatalog.ts         28 个扩展指数/ETF/港股/美股/国际指数与自定义港美股解析
    tencentData.ts             腾讯多周期 K 线加载/解析与代码校验
    offlineData.ts             本地 CSV 解析、多格式时间/表头/编码识别、成交量读取
    offlineParser.worker.ts    离线解析 Web Worker 入口
    offlineWorkerClient.ts     Worker 客户端（超时、取消、异步错误回退主线程）
  components/                  ChartPanel / TradeDock / ReplayBar / TimeframeBar / OfflineImport / DrawingToolbar / InstrumentMenu / LayersMenu 等
  lib/
    replayTrading.ts           撮合引擎（保证金/强平/乘数/手数/T+1/做空限制、确定性回放、增量评估器）
    paperSpec.ts               各市场交易规格推导与期货合约乘数表
    commandHistory.ts          离线数据集指纹键、分支截断、线上周期归一化、开仓手数归一化
    chartDrawings.ts           画线数据结构与本地读写、清洗
    drawingGeometry.ts         射线命中、文字命中框、画线锚点外推/平移等纯几何函数
    sessionBands.ts            感知周期宽度与 bar-end 的时段色带
    chartLayers.ts             「显示」图层开关配置与持久化
    format.ts / replayTime.ts  北京时间解析与显示格式化、指定时间回放定位
  types.ts                     Bar、GoldSession、InstrumentInfo（含可选交易规格覆盖字段）
tests/                         node:test 行为/性能/类型测试
tests-dom/                     Vitest + jsdom 组件交互与弹窗隔离测试
```

仓库外的本地工作目录（均已加入 `.gitignore`，不在仓库中跟踪）：`data/`（本地行情 CSV 等数据集；示例 CSV 可直接在「导入数据」弹窗里点「下载示例」获取）、`work/`（本地数据下载/处理脚本、探测与排障记录、临时文件）。
