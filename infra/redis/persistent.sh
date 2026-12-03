#!/bin/sh
# 기존 RDB도 읽은 뒤 AOF를 생성한다. 전환 중에는 healthcheck 포트를 열지 않는다.
set -eu
cd /data
if [ -f dump.rdb ] && [ ! -f appendonlydir/appendonly.aof.manifest ]; then
    redis-server --port 6390 --bind 127.0.0.1 --save '' --appendonly no &
    migration_pid=$!
    trap 'kill "$migration_pid" 2>/dev/null || true' EXIT INT TERM
    count=0
    until redis-cli -p 6390 ping 2>/dev/null | grep -q PONG; do
        count=$((count + 1))
        [ "$count" -lt 60 ] || { echo 'Redis RDB load timed out' >&2; exit 1; }
        sleep 1
    done
    redis-cli -p 6390 CONFIG SET appendonly yes | grep -q OK
    count=0
    while :; do
        info=$(redis-cli -p 6390 INFO persistence | tr -d '\r')
        if printf '%s\n' "$info" | grep -q '^aof_rewrite_in_progress:0$' &&
           printf '%s\n' "$info" | grep -q '^aof_last_bgrewrite_status:ok$' &&
           [ -f appendonlydir/appendonly.aof.manifest ]; then
            break
        fi
        count=$((count + 1))
        [ "$count" -lt 120 ] || { echo 'Redis AOF conversion timed out' >&2; exit 1; }
        sleep 1
    done
    redis-cli -p 6390 SHUTDOWN SAVE
    wait "$migration_pid"
    trap - EXIT INT TERM
fi
exec redis-server --appendonly yes --appendfsync everysec --save 60 1 --loglevel warning
