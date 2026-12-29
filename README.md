# 海淘进销存管理 (haotao-ledger)

零依赖 Node.js HTTP 服务 + 原生单页前端,部署在家庭路由器 RT-AX88U(梅林 / Entware)上,
用于管理海外采购、逐件库存、销售、出差成本分摊与多币种利润核算。

## 功能

- **采购管理**:一次采购多明细,支持多币种与汇率记录;折扣、退税、国际运费按金额比例分摊到每件
- **逐件库存**:每件独立成本(`unitCost = baseCost + tripShare`),含性别/颜色/尺码/货号等规格字段
- **销售管理**:一单多件;商品选择支持名称/货号/品牌/品类/颜色/尺码/性别关键字搜索;平台费用按售价分摊
- **出差成本**:机票/酒店/交通等费用按关联采购的件数平均分摊到库存,按出差横向对比利润与日均成本
- **报表与设置**:按品类/渠道/出差维度统计,币种、平台、品类可配置

## 目录结构

```
server.js                # 零依赖后端,JSON 文件持久化
public/                  # 单页前端(index.html / app.js / style.css)
deploy/                  # 路由器部署与开机自启脚本
  haotao-start.sh        # 幂等挂载数据盘、启动账本与 Tailscale
  post-mount             # 挂载钩子
  services-start         # 服务启动钩子
  nat-start              # 重启后自动修复 Tailscale ts-* iptables 链
  S06tailscaled          # Entware Tailscale 启动脚本
  nomadvise.c            # LD_PRELOAD 库源码(规避老内核 Node18 V8 madvise 崩溃)
data/config.example.json # 币种/平台/品类配置样例
```

生产交易数据(`data/*.json`)由 `.gitignore` 排除,不进入代码仓库。

## 本地运行

```bash
PORT=3789 node server.js
# 浏览器打开 http://127.0.0.1:3789
```

## 路由器部署要点

- 程序与数据放在 `/tmp/mnt/HAOTAO_DATA/haotao-ledger`,运行目录 `/tmp/haotao-run`(内存盘),`data` 为指向数据盘的软链
- 启动命令:
  ```sh
  nohup env LD_PRELOAD=/opt/lib/nomadvise2.so /opt/bin/node --max-old-space-size=128 server.js
  ```
- 内网访问 `http://192.168.50.1:3789`,Tailscale 访问 `http://100.88.144.104:3789`
- 静态资源按请求流式读取且 `no-cache`,仅更新 `public/` 无需重启服务

## 版本记录

| 版本 | 说明 |
| --- | --- |
| v3.3.0 | 生产基线:出差成本分摊、鞋服性别/颜色/尺码与货号字段、全量 Numbers 数据导入 |
| v3.4.0 | 销售单商品搜索组合框 + Tailscale 子网路由重启自愈(`nat-start`) |
| v3.5.0 | 稳定性修复:库存编辑不再重复叠加差旅、出差利润扣平台费、畸形 URL/非法输入返回 400、导入保真(含 trips)与自动快照、按行校验/原子写恢复、移动端表单可用性、类别枚举补全 |
| v3.5.1 | 修复 `server.js` 重复定义 `saveAll()` 覆盖 `.bak` 备份机制的问题 |
