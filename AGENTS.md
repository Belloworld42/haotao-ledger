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

## 2. 数据隔离(禁止提交生产数据)

- `data/*.json` 为生产交易明细(采购/库存/销售/出差/汇率),由 `.gitignore` 排除,**绝不提交、不上传**。
- 需要改配置结构时更新 `data/config.example.json`,不要改生产数据文件。
- 备份、临时测试文件放在 `/tmp`,不要留在仓库目录。

## 3. 路由器改动必须双向同步

生产环境在 RT-AX88U(梅林 / Entware),有两处目录:
- 持久化数据盘:`/tmp/mnt/HAOTAO_DATA/haotao-ledger`
- 运行内存盘:`/tmp/haotao-run`(`data` 为指向数据盘的软链)

SSH 连接:`ssh -i ~/.ssh/router_ax88u -p 222 Donotpanic@192.168.50.1`
路由器无 SFTP,传文件用 `cat 本地文件 | ssh ... 'cat > 目标路径'`。

规则:
- 修改 `public/` 下静态文件:同步到上述**两处**目录即可(静态资源 `no-cache`,无需重启服务)。
- 修改 `server.js`:同步两处后重启服务,启动命令为
  `nohup env LD_PRELOAD=/opt/lib/nomadvise2.so /opt/bin/node --max-old-space-size=128 server.js`。
- 修改路由器 `/jffs/scripts/*` 或 `/opt/etc/init.d/*`:**必须同时把对应脚本更新到仓库 `deploy/` 目录并提交推送**,避免路由器与仓库不一致。

## 4. 变更前验证

- JS 改动先跑 `node --check`;涉及交互逻辑时用无头 Chrome 或等价方式做端到端验证。
- 验证通过后再部署、提交、推送,确保 GitHub 上的代码与路由器生产代码一致。

## 5. 仓库信息

- 远端:`git@github.com:Belloworld42/haotao-ledger.git`(私有)
- 分支:`main`;已有标签:`v3.3.0`(生产基线)、`v3.4.0`(销售搜索 + Tailscale 自愈)
- GitHub 连接器的 REST 集成令牌无权访问此私有仓库,推送请使用已配置的 SSH 密钥(`~/.ssh/id_ed25519`)。
