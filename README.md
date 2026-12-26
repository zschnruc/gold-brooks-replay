# Gold Brooks · 回放与模拟交易（单文件版）

把 **5 分钟 K 线 + 逐根回放 + 模拟交易 + 手动画线** 打包进**一个 HTML 文件**的轻量交易训练工具，覆盖现货黄金、中国期货与 A 股。双击用 Chrome / Edge 打开即可使用，不需要后端、不需要联网服务、不依赖其他文件。

直接下载 / 打开仓库根目录的 **[`gold-brooks-replay.html`](./gold-brooks-replay.html)**（React、Lightweight Charts、JS、CSS 全部内联）。

在线版（GitHub Pages，内容与 `gold-brooks-replay.html` 完全一致）：**https://zschnruc.github.io/gold-brooks-replay/**

> 本仓库是独立版本，与带后端、规则标注审核、本地累积库的多品种工作台仓库 [`gold-brooks-workbench`](https://github.com/zschnruc/gold-brooks-workbench) 分开维护，不复用其代码或提交历史。

## 数据来源

- 现货黄金与中国期货使用 **TradingVue** 公共接口；A 股使用 **腾讯证券** 公共行情接口，均由浏览器直连：
  - TradingVue：`https://mkt.tradingvue.com/v1/{X|shfe|dce|zce}/other/spechisperiodkline?...`，一次拉取最近约 1500 根 5 分钟 K 线。
  - 腾讯证券：`https://ifzq.gtimg.cn/appstock/app/kline/mkline?param={市场代码},m5,,320&_var=...`，通过脚本方式加载最近 320 根 5 分钟 K 线，适配纯静态页面与 `file://` 打开方式。
  - K 线只保存在页面内存（不在本地落地），刷新即重新拉取。
- 内嵌 TradingVue 覆盖的 **71 个品种**：现货黄金 `XAUUSD`（雅典墙钟转北京时间），以及上期所 / 大商所 / 郑商所主连（北京时间）。
- 内嵌 **20 个常用 A 股快捷标的**，同时支持直接输入沪市、深市、北交所六位股票代码，也接受 `SH600519`、`SZ300750`、`BJ430047` 前缀格式。
- A 股模拟账户使用人民币，数量单位为股；当前撮合仍采用训练用统一规则，未模拟 T+1、100 股整手、涨跌停与真实做空限制。
- 品种菜单支持搜索，也支持直接输入具体期货月份合约（如 `RB2705`、`SA2705`、`SA705`）。
- TradingVue 不提供的 9 个期货品种（上期能源、中金所，如 `SC0`、`IF0`）不在本版本内。网络不可达或接口异常时会报错并提供「重试抓取」，不会自动回退其他数据源。

## 功能

- **K 线回放**：点击任意 K 线选起点，逐根 `←/→/空格` 回放；「随机回放」会从所有仍有后续行情的 K 线中均匀随机选一根作为起点（不排除最后一根的单根数据除外）；0.5×–8× 调速，`Esc` 退出；**进入回放时默认暂停在起点，不自动播放**，由用户点 ▶ 或按 `→` 手动开始；回放进行中需先退出才能重新选择起点（防误触）；上一根 / 播放 / 下一根按钮加大（手机端 40–44px 触控尺寸），手机端回放条分两行——第一行步进按钮靠左、「退出」独立靠最右，第二行位置 / 进度条 / 速度，避免误触退出；无未来函数（只绘制回放游标之前的数据）。
- **模拟交易**（与工作台同一套撮合引擎）：初始资金 100,000、杠杆 1:100；市价 / 限价 / 止损挂单、括号止损止盈、加仓 / 平半 / 反手 / 全部平仓、可拖动图表价位线；持仓 / 订单 / 账户 / 统计面板与 CSV 导出；黄金按 **美元 / 盎司**，国内期货按 **人民币 / 手**；交易命令按品种隔离保存。
  - **一键平仓**：持仓时在底部票条（始终可见，无需展开面板）持仓胶囊旁出现「一键平仓」按钮，点击即按当前回放 K 线收盘价一次平掉全部持仓，挂单保留。
  - **统计清零**：统计标签页「已平仓记录」右侧的「统计清零」会清空已平仓记录、成交标记、盈亏 / 胜率 / 回撤等统计并把已实现盈亏与余额恢复为初始资金；当前持仓与挂单保留（如需连持仓也清空请用账户标签页的「重置模拟账户」）。清零以一条可回放的 `reset_stats` 命令记录，把回放游标拖回清零之前仍可看到当时的历史统计。
- **手动画线**：8 种工具（趋势线 / 射线 / 水平线 / 垂直线 / 平行通道 / 矩形 / 斐波那契回撤 / 文字），6 色 3 线宽，拖动控制点调整，`Delete` 删除，`Esc` 取消。
- **时段标注**：K 线图上按交易时段铺半透明色带并标出名称与起止时间（北京时间），随缩放自动显示/隐藏；「显示 → 时段色带与时间标注」可单独开关。
  - 国内期货：**日盘**（09:00–15:00，含 10:15–10:30 小节休与 11:30–13:30 午休，合并为一条色带）、**夜盘**（21:00 起至次日凌晨，按品种实际收盘时间标注，如 23:00 / 01:00 / 02:30）。
  - 现货黄金：**亚盘**（09:00–15:00）、**欧盘**（15:00–21:30 夏令时 / 15:00–22:30 冬令时）、**美盘**（21:30–04:00 夏令时 / 22:30–05:00 冬令时，随美国夏令时切换）。
  - 页头最新 K 线旁显示当前所处时段胶囊，页脚图例对应各时段色块；无行情的盘间休市不着色。
- **图表缩放 / 拖动**：图区滚轮或双指捏合缩放时间轴、按住拖动平移；**右侧价格轴可按住上下拖动**（桌面鼠标与手机触摸都支持）来拉伸 / 压缩价格坐标，在价格轴上滚动滚轮也能快速缩放价格范围；双击（触摸为双击）价格轴恢复自动缩放与默认边距；时间轴可横向拖动缩放。切换品种或退出回放时价格轴自动恢复默认自适应。
- **选中 K 线高亮**：点击任意 K 线后，该根 K 线以浅琥珀色细描边柱 + 顶部浅底「已选 K 线 HH:MM」小标签轻轻标出（随缩放 / 平移 / 点击切换实时更新）；仅在挑选回放起点时显示，开始回放后自动隐藏，不再遮挡图表；底部同时给出「从 HH:MM 回放」按钮。
- **其他**：「显示」图层开关（时段色带与时间标注 / 交易日分隔线 / EMA20 / ATR / 交易标记等）、K 线窗口最大化（再点或 `Esc` 还原）、回放标记。
- **界面与自适应**：
  - 桌面 / 平板 / 手机均为单列流式布局（不再有 1120px 固定最小宽度，`100dvh` 适配移动端动态视口）：状态提示与画线工具合并为一行工具栏；手机端画线工具横向滑动、图层面板收成图标 + 计数。
  - 手机端模拟交易票条改为两行网格——第一行跨品种持仓摘要 + 展开按钮，第二行数量 / 止损止盈 / 挂单 / SELL / BUY 始终在视口内；展开后的持仓与挂单改为卡片式（平半 / 平仓 / 取消无需横向滚动），交易弹层变为底部面板，提示浮层固定在 BUY / SELL 上方。
  - **K 线窗口最大化**：隐藏页面顶栏与页脚，但始终保留图表头、画线工具、底部回放条与模拟交易票条在窗口内；图表区域自适应剩余高度（`flex: 1 1 0; min-height: 0`），短屏 / 横屏自动压缩次要信息并隐藏图例页脚，因此最大化时回放与模拟交易不会被挤出窗口。
- **持久化**：模拟交易命令、画线、图层与上次品种保存在浏览器 `localStorage`（`gold-pa-replay-trading-v2:{SYMBOL}`、`gold-pa-drawings-v1:{SYMBOL}`、`gold-pa-chart-layers-v1`、`gold-pa-instrument-v1`）。`file://` 打开时为该文件独立的本地存储。

## 不包含

- 无 pa_analyzer 规则标注 / 审核队列 / 右侧复盘面板。
- 无后端服务和 SQLite 本地累积库，无东方财富 / 新浪 / CNBC 多源回退，无自动轮询。
- 无线上的 GitHub Actions 自动部署：Pages 由 `npm run deploy` 手动触发（推送 `gh-pages` 分支，见下）。

## 开发与构建

需要 Node.js 20+（原生跑 TS 测试建议 22+）与 npm。

```bash
npm ci               # 安装依赖
npm test             # 运行前端逻辑与布局单测（80 项，含 A 股数据、账户规则与随机回放测试）
npm run build        # tsc --noEmit + vite 构建 + 内联，输出 ./gold-brooks-replay.html
npm run dev          # 本地开发预览（Vite）
npm run deploy       # 重新构建单文件并把 gold-brooks-replay.html 推到 gh-pages 发布页
```

`npm run deploy` 需要 `gh auth login`（`repo` 权限）或环境变量 `GITHUB_TOKEN`，仓库名从 `origin` 远程解析。发布分支 `gh-pages` 只含 `index.html`（即单文件 HTML 的副本）与空的 `.nojekyll`，GitHub Pages 来源设为 `gh-pages` 根目录；提交 `main` 不会自动上线，需手动执行 `npm run deploy`。

## 目录结构

```
gold-brooks-replay.html        构建产物：可直接打开的单文件 HTML
index.html                     页面壳（构建时内联资源）
vite.config.ts                 Vite 配置（单入口、单 chunk、单 CSS）
scripts/build-standalone.mjs   构建并把 JS/CSS 内联进单文件 HTML
scripts/deploy-pages.mjs       把单文件 HTML 推到 gh-pages 分支并确认 Pages 已开启
src/
  standalone/
    main.tsx                   入口
    StandaloneApp.tsx          单文件版界面（品种 / 刷新 / 回放 / 交易 / 画线 / 最大化）
    marketData.ts              统一品种解析、数据源路由与页面元信息
    tvData.ts                  直连 TradingVue 抓取与解析、北京时间、时段分类、EMA/ATR、合约映射
    catalog.ts                 内嵌 71 个 TradingVue 品种目录
    aShareCatalog.ts           常用 A 股目录与沪深北代码映射
    tencentData.ts             腾讯 A 股 5 分钟 K 线脚本加载与解析
  components/                  ChartPanel / ReplayBar / TradeDock / DrawingToolbar / LayersMenu / InstrumentMenu / Icons
  lib/                         replayTrading（撮合引擎）/ chartDrawings / chartLayers / sessionBands（日盘夜盘、亚欧美盘分组）/ chartZoom（价格轴缩放）/ format / instruments
  types.ts  styles.css
tests/                         node:test 单测（node --test tests/*.test.ts；含 responsiveLayout 布局约束回归）
```
