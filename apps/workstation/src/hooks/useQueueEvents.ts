import { useCallback, useEffect, useRef, useState } from 'react';
import type { Session, SessionSummary } from '@assistflow/shared';
import { SSE_BASE, fetchSseTicket, requestAuthRecheck, requestJson } from '../api.js';
import { mergePatchedSession } from '../ui/sessionTags.js';

// 会话队列实时订阅：优先 SSE（用 60s 短票据鉴权），断线/票据过期时降级轮询并自动重连。
export function useQueueEvents() {
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [connected, setConnected] = useState(false);
  const [ready, setReady] = useState(false);
  const issuedRef = useRef(0);
  const appliedRef = useRef(0);

  useEffect(() => {
    let es: EventSource | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let closed = false;

    const startPolling = () => {
      if (closed || pollTimer) return;
      const tick = async () => {
        const sequence = ++issuedRef.current;
        try {
          const data = await requestJson<{ sessions: SessionSummary[] }>('/api/sessions');
          if (closed || sequence <= appliedRef.current) return;
          appliedRef.current = sequence;
          setSessions(data.sessions || []);
          setReady(true);
        } catch {
          /* 保留上次数据 */
        }
      };
      tick();
      pollTimer = setInterval(tick, 2000);
    };
    const stopPolling = () => {
      appliedRef.current = issuedRef.current; // 重连后丢弃所有仍在途的轮询结果。
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    };

    // 用新票据建立 SSE；失败/过期则轮询兜底并定时用新票据重连
    // （票据 60s 过期，浏览器自带的自动重连会带旧票据反复失败，故自行重连）
    const connect = async () => {
      if (closed || typeof window.EventSource === 'undefined') {
        startPolling();
        return;
      }
      const scheduleReconnect = () => {
        if (!reconnectTimer && !closed) {
          reconnectTimer = setTimeout(() => { reconnectTimer = null; connect(); }, 5000);
        }
      };
      try {
        const ticket = await fetchSseTicket();
        if (closed) return;
        es = new EventSource(`${SSE_BASE}/api/sessions/events?ticket=${encodeURIComponent(ticket)}`);
        es.onopen = () => { setConnected(true); stopPolling(); };
        es.addEventListener('sessions', (e) => {
          try { setSessions(JSON.parse((e as MessageEvent).data).sessions || []); setReady(true); } catch {}
        });
        // 角色被管理员修改：服务端随后会按新权限补推快照，这里同步菜单
        es.addEventListener('role', () => requestAuthRecheck());
        // 账号失效（停用 / 删除 / 改密码）：服务端发完 revoked 就断开。核对身份，401 时回登录页
        es.addEventListener('revoked', () => {
          es?.close();
          es = null;
          setConnected(false);
          requestAuthRecheck();
        });
        es.onerror = () => {
          setConnected(false);
          es?.close();
          es = null;
          startPolling();
          scheduleReconnect();
        };
      } catch {
        startPolling();
        scheduleReconnect();
      }
    };

    connect();

    return () => {
      closed = true;
      es?.close();
      stopPolling();
      if (reconnectTimer) clearTimeout(reconnectTimer);
    };
  }, []);

  const patchSession = useCallback((updated: Session) => {
    // 作废已在途的旧轮询快照，避免慢轮询回包冲掉刚写入的标签/备注。
    appliedRef.current = issuedRef.current;
    setSessions((prev) => mergePatchedSession(prev, updated));
  }, []);

  return { sessions, connected, ready, patchSession };
}
