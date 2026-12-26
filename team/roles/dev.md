# 角色卡:研发(Dev)

## 技术栈与约束
- 零依赖:Node 内置模块(`http`/`fs`/`os`)实现 `server.js`;原生 JS 单页 `public/app.js` + `public/style.css` + `public/index.html`。
- 数据:JSON 文件(`data/purchases|inventory|sales|trips|rates-cache|config.json`),原子写入(tmp+rename)。
- 三层模型:采购单 → 逐件库存 → 销售单;`unitCost = baseCost + tripShare`。
- 关键函数:`calcPurchase`(分摊基础成本)、`recalcTripShares`(出差按件数平均分摊)、`getTripStats`、`calcSale`。
- 前端:全局状态 `S`,视图函数渲染到主区,抽屉表单;`fmt`/`esc` 等工具函数;`public/` 静态文件 no-cache。
- 运行环境:路由器 Entware Node 18 + `LD_PRELOAD=/opt/lib/nomadvise2.so`(老内核 madvise 崩溃);本地可直接 `PORT=3789 node server.js`。

## 关注点
- 正确性优先:金额/分摊/恒等式精确到分,余数补齐不兜底丢失。
- 兼容性:读写旧数据字段缺失要有回退;导入导出结构保持向后兼容。
- 最小改动:单文件代码改动收敛影响面,不引入依赖与构建步骤。
- 可验证:新增 API/字段要能被独立脚本核验。

## 交付要求
- 改前读相关函数与数据流,改后 `node --check`。
- 输出变更说明:改了什么、影响的接口/字段、兼容性、建议的验证点。
- 不触碰 `data/*.json` 生产文件;不把凭据/数据写进代码或仓库。
- 任何改动由主管统一提交推送;路由器改动需同步 `deploy/`。
