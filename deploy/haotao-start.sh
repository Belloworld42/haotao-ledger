#!/bin/sh
# 海淘账本统一启动脚本(幂等)
# 关键:用 LD_PRELOAD 拦截 madvise,规避 Node18 V8 在博通老内核上的 DiscardSystemPages 崩溃

DATA_DEV="/dev/sda2"
OPT_DEV="/dev/sda1"
DATA_LABEL="HAOTAO_DATA"
DATA_MNT="/tmp/mnt/$DATA_LABEL"
LEDGER_SRC="$DATA_MNT/haotao-ledger"
LEDGER_RUN="/tmp/haotao-run"
MADVISE_LIB="/opt/lib/nomadvise2.so"

log() { echo "[haotao-start] $1" >> /tmp/haotao-start.log; }

# 等待硬盘就绪(最多30秒)
i=0
while [ ! -b "$DATA_DEV" ] && [ $i -lt 15 ]; do sleep 2; i=$((i+1)); done
[ ! -b "$DATA_DEV" ] && { log "硬盘未就绪,退出"; exit 1; }

# 1) 挂载数据盘 sda2
if ! mount | grep -q "$DATA_MNT"; then
  mkdir -p "$DATA_MNT"
  mount "$DATA_DEV" "$DATA_MNT" 2>/dev/null && log "数据盘已挂载" || log "数据盘挂载失败"
fi

# 2) Entware:梅林可能自动挂 sda1 到 /tmp/mnt/ENTWARE,统一挂到 /opt
if [ ! -x /opt/bin/node ]; then
  umount /tmp/mnt/ENTWARE 2>/dev/null
  umount /tmp/opt 2>/dev/null
  mkdir -p /tmp/opt
  mount "$OPT_DEV" /tmp/opt 2>/dev/null && log "Entware已挂载到/opt" || log "Entware挂载失败"
fi

# 3) 恢复 SSH 公钥(梅林重启清空 /root/.ssh)
mkdir -p /root/.ssh
echo 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBGIi1lGkQ9VN+a9kHUFy+i2qRqVHmxv/UjEQWeLQy7O workbuddy-haotao' > /root/.ssh/authorized_keys
chmod 600 /root/.ssh/authorized_keys

# 4) 启动 Entware 服务
[ -x /opt/etc/init.d/rc.unslung ] && /opt/etc/init.d/rc.unslung start 2>/dev/null

# 5) 准备内存盘运行目录(避开 ext4 上 V8 mmap 问题)
if [ -f "$LEDGER_SRC/server.js" ] && [ -x /opt/bin/node ]; then
  mkdir -p "$LEDGER_RUN/public"
  cp -f "$LEDGER_SRC/server.js" "$LEDGER_RUN/server.js" 2>/dev/null
  cp -f "$LEDGER_SRC/public/"* "$LEDGER_RUN/public/" 2>/dev/null
  [ -L "$LEDGER_RUN/data" ] || rm -rf "$LEDGER_RUN/data"
  [ -e "$LEDGER_RUN/data" ] || ln -s "$LEDGER_SRC/data" "$LEDGER_RUN/data"

  if ! ps | grep -q '[n]ode --max-old-space'; then
    # 用 env 包裹 LD_PRELOAD,使其只作用于 node 而非 nohup
    if [ -f "$MADVISE_LIB" ]; then
      cd "$LEDGER_RUN" && nohup env LD_PRELOAD="$MADVISE_LIB" /opt/bin/node --max-old-space-size=128 server.js >> /tmp/haotao.log 2>&1 &
      log "账本服务已启动(LD_PRELOAD保护)"
    else
      cd "$LEDGER_RUN" && nohup /opt/bin/node --max-old-space-size=128 server.js >> /tmp/haotao.log 2>&1 &
      log "账本服务已启动(无LD_PRELOAD)"
    fi
  else
    log "账本服务已在运行"
  fi
else
  log "源码或node缺失,跳过账本启动"
fi

# 6) 启动 Tailscale
if ! ps | grep -q '[t]ailscaled'; then
  /opt/etc/init.d/S06tailscaled start 2>/dev/null && log "Tailscale已启动"
fi
