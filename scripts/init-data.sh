#!/bin/sh
set -eu

umask 077
mkdir -p "$DATA_DIR"
for file in agents.json ai-persona.txt business-terms.json fallback-scripts.json faqs.json inquiries.json reply-templates.json small-talk.json
do
  if [ ! -e "$DATA_DIR/$file" ]; then
    # 并发启动时也只创建首次缺失的文件，不能覆盖其他进程刚初始化的账号。
    seed=$(mktemp "$DATA_DIR/.seed.XXXXXX")
    trap 'rm -f "$seed"' EXIT
    cp "apps/server/data/$file" "$seed"
    ln "$seed" "$DATA_DIR/$file" 2>/dev/null || test -f "$DATA_DIR/$file"
    rm -f "$seed"
    trap - EXIT
  fi
done

exec "$@"
