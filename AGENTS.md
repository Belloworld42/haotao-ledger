# AGENTS.md — 海淘利润账本协作约定

本文件适用于在此仓库中工作的所有 AI 代理与开发者。**必须遵守以下规则。**

## 1. 任何改动都必须提交并推送到 GitHub

- 只要修改了代码、配置样例、样式、部署脚本或文档,在任务结束前**必须**执行:
  ```bash
  git add -A
  git commit -m "<清晰说明本次改动>"
  git push origin main
  ```
- 不允许把改动只留在本地工作区,也不允许只改路由器上的运行文件而不回写仓库。
- 若提交了值得标记的功能/修复版本,补一个附注标签并推送:
  ```bash
  git tag -a vX.Y.Z -m "vX.Y.Z: 版本说明"
  git push origin main --follow-tags
  ```
- 提交信息采用约定式前缀:`feat:` / `fix:` / `docs:` / `chore:` / `refactor:`,正文用中文简述。

## 2. 业务与财务口径(改动前必须确认,不得擅自变更)

- 场景:个人海外代购(境外折扣 + 退税采购,国内二手平台转卖赚差价),要求 Mac + iPhone 数据共通。
- 三层模型:**采购单 → 逐件库存 → 销售单**。库存与销售分开录入;同一商品可分渠道购买多件,一单可卖多件且逐件售价不同。
- 单件基础成本:`(原价 × 折扣 − 退税) × 汇率 + 国际运费 + 其他费用`,折扣 100 = 原价。整单折扣、退税、运费及其他费用按金额比例分摊到明细行,再按数量展开到逐件;退税币种可与购买币种不同,需先折算为购买币种等价额。
- 汇率:按购买日期 + 币种自动联网获取(`currency-api` 经 jsDelivr CDN),按 `CODE_date` 永久缓存于 `data/rates-cache.json`;查不到时回退 `@latest` 并标记 `isLatestFallback`;用户手动设置的汇率(`rateManual`)不得被自动覆盖。
- 出差成本:机票/酒店/交通等计入成本,**按关联采购的件数平均分摊**(非金额比例),最后一件补余数保证总额零误差;费用支持外币与独立汇率。
- 成本恒等式:`unitCost = baseCost + tripShare`;利润 = 售价 − 平台费用/运费 − `unitCost`(差旅分摊已扣减)。出差、采购、库存件增删改后必须全局重算分摊。
- 币种展示:外币显示「符号 + 数字 + 币种代码」(如 `¥200,000 JPY`),人民币仍用 ¥。

## 3. 数据与隐私边界

- 明确**不使用云服务**,生产数据只存放在自有路由器硬盘上;绝不把 `data/*.json`、备份或交易明细上传到 GitHub、云盘或任何外部服务。
- `data/*.json` 为生产交易明细(采购/库存/销售/出差/汇率),由 `.gitignore` 排除;配置结构改动更新 `data/config.example.json`,不要改生产数据文件。
- 调整生产数据前先备份到 `/tmp`(本地与路由器各一份),优先通过 API 操作,不要手工编辑 JSON。
- 凭据与密码不得写入仓库(路由器后台密码、SSH 私钥、Token 等);备份与临时测试文件放在 `/tmp`,不要留在仓库目录。

## 4. 数据源与导入/核对约定

- 主数据源:`尺码表.numbers`(桌面文件与网盘 `EGewjd7nDU3LsYgfx15IKC` 为同一份),用 `numbers-parser` 解析,合并单元格需前向填充。
- 导入口径:鞋服/彩妆明细每行 = 1 件库存;费用表中的大额「采购」货款不计入差旅费用,单独建采购单并关联出差;「到手收入」导为销售单;全程走后端 API 让服务端计算成本。
- 规格(`gender` / `color` / `size`)与货号(`itemNo`)补齐:按 `(商品名, 尺码)` 多重集合队列顺序匹配,保证字段回填到同一表行;数字型货号去掉 `.0`,字母型原样保留;表内空值保留原样,不臆造。
- 导入后必须独立核对(不复用导入脚本逻辑):源表行数、逐字段、成本恒等式、差旅分摊、销售额与利润重算须零差异。

## 5. 前端与验证约定

- 响应式 SPA:桌面表格与移动端卡片列表必须成对提供(改报表/列表视图时同步补 `.card-list`);注意移动端侧栏与遮罩的 z-index 层级。
- 选项过多的选择器使用可搜索组合框(按名称/货号/品牌/颜色/尺码等关键字匹配),不要堆叠超长 `<select>`。
- JS 改动先跑 `node --check`;交互逻辑用无头 Chrome 验证(macOS 上需 `--no-sandbox --dump-dom`,带沙箱会 exit 133);测试在 `/tmp` 下用程序与数据副本进行,不动生产环境。
- 财务/成本相关改动须用独立公式脚本复算并与账本比对,不能只看前端展示。

## 6. 路由器环境与双向同步

生产环境在 RT-AX88U(梅林 / Entware),有两处目录:
- 持久化数据盘:`/tmp/mnt/HAOTAO_DATA/haotao-ledger`
- 运行内存盘:`/tmp/haotao-run`(`data` 为指向数据盘的软链)

SSH 连接:`ssh -i ~/.ssh/router_ax88u -p 222 Donotpanic@192.168.50.1`
路由器无 SFTP,传文件用 `cat 本地文件 | ssh ... 'cat > 目标路径'`。

- **关键约束**:博通老内核缺 `CONFIG_ADVISE_SYSCALLS`,Node18 会崩 `Check failed: page_allocator->DiscardSystemPages`;必须用
  `nohup env LD_PRELOAD=/opt/lib/nomadvise2.so /opt/bin/node --max-old-space-size=128 server.js`
  启动(`env` 包裹不可省),程序放内存盘、数据软链回硬盘。
- 梅林重启会清空 `/root/.ssh` 与 Tailscale `ts-*` iptables 链:`/jffs/scripts/haotao-start.sh` 负责恢复挂载/SSH 公钥/自启,`/jffs/scripts/nat-start` 负责检测并重启 tailscaled 恢复链。
- 同步规则:修改 `public/` 下静态文件需同步到上述**两处**目录即可(静态资源 `no-cache`,无需重启服务);修改 `server.js` 同步两处后重启服务;修改路由器 `/jffs/scripts/*` 或 `/opt/etc/init.d/*`:**必须同时把对应脚本更新到仓库 `deploy/` 目录并提交推送**,避免路由器与仓库不一致。

## 7. 仓库信息

- 远端:`git@github.com:Belloworld42/haotao-ledger.git`(私有)
- 分支:`main`;已有标签:`v3.3.0`(生产基线)、`v3.4.0`(销售搜索 + Tailscale 自愈)
- GitHub 连接器的 REST 集成令牌无权访问此私有仓库,推送请使用已配置的 SSH 密钥(`~/.ssh/id_ed25519`),核验以 `git ls-remote` 为准。
- 访问地址:家庭 `http://192.168.50.1:3789`,外网(Tailscale)`http://100.88.144.104:3789`。

## 8. 专项项目组

- 组织与协作机制见 `team/TEAM.md`;角色卡见 `team/roles/{lead,product,design,dev,qa,ops}.md`;任务卡模板 `team/templates/task.md`;评审记录 `team/reviews/`。
- 主管(主会话)按角色卡拉子代理分派任务,子代理默认**只读分析**,改动由主管授权并统一提交推送。
- 财报口径、数据边界、路由器脚本同步等红线仍以本文件第 1-6 节为准;项目组约定不得与本文件冲突。
