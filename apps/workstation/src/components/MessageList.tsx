import React, { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isSafeImageDataUrl, previewImage } from '@assistflow/shared';
import { fmtTime, type UiMessage } from '../api.js';
import { Markdown } from '../ui/markdown.js';
import { visitorAvatar } from '../ui/visitorAvatar.js';
import Icon from '../ui/Icon.js';
import { agentStatus, agentToolLabel } from '../ui/agentLabels.js';

function agentLabel(m: UiMessage): string {
  const name = m.agentName || m.agentId || '人工客服';
  return m.agentRole === 'admin' ? `管理员 · ${name}` : name;
}

function dayLabel(value: string, today: Date): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  if (date.toDateString() === today.toDateString()) return '今天';
  const year = date.getFullYear() === today.getFullYear() ? '' : `${date.getFullYear()}年`;
  return `${year}${date.getMonth() + 1}月${date.getDate()}日`;
}

function avatarText(m: UiMessage, mine: boolean, who: string): string {
  if (m.from === 'customer') return visitorAvatar(who);
  if (m.from === 'ai') return 'AI';
  if (mine) return '我';
  if (m.agentRole === 'admin') return '管';
  const digits = String(m.agentName || m.agentId || '').match(/\d+/)?.[0];
  return digits ? digits.slice(-2) : '客';
}

// AI/客服消息按 Markdown 渲染；访客消息按纯文本（保留换行），避免把用户输入当 Markdown
function RichText({ text, markdown }: { text: string; markdown?: boolean }) {
  if (markdown) return <div className="txt"><Markdown text={text} /></div>;
  return <div className="txt md-plain">{text}</div>;
}

const MessageRow = memo(function MessageRow({ m, customerName, currentAgentId }: { m: UiMessage; customerName?: string; currentAgentId?: string }) {
  // 系统消息（接管提示 / 交还 AI 说明）：居中的一条灰底说明，不带头像和归属
  if (m.from === 'system') {
    return (
      <div className="row system">
        <div className="bubble">{m.content}</div>
      </div>
    );
  }
  const mine = m.from === 'agent' && Boolean(currentAgentId) && m.agentId === currentAgentId;
  const who = m.from === 'customer'
    ? (customerName || '访客')
    : m.from === 'ai' ? '智能助手' : agentLabel(m);
  const time = fmtTime(m.createdAt);
  const otherAgent = m.from === 'agent' && !mine;
  return (
    <div className={`row ${m.from}${otherAgent ? ' other-agent' : ''}`}>
      <div className={`avatar ${m.from}${otherAgent ? ' other' : ''}${m.agentRole === 'admin' && otherAgent ? ' admin' : ''}`} aria-hidden="true">{avatarText(m, mine, who)}</div>
      <div className="col">
        <div className="message-meta"><span>{mine ? '我' : who}</span>{time && <time className="message-time" dateTime={m.createdAt}>{time}</time>}</div>
        {(!m.agentAction || m.content !== m.agentAction.summary || Boolean(m.attachments?.length)) && <div className="bubble">
          {m.content && <RichText text={m.content} markdown={m.from !== 'customer'} />}
          {m.attachments?.length > 0 && (
            <div className="imgs">
              {m.attachments.filter((a) => isSafeImageDataUrl(a.dataUrl)).map((a) => (
                <a
                  key={a.id}
                  className="image-link"
                  href={a.dataUrl}
                  download=""
                  aria-label={`查看原图 ${a.name}`}
                  onClick={(event) => { if (previewImage(a.dataUrl, a.name)) event.preventDefault(); }}
                >
                  <img src={a.dataUrl} alt={a.name || '图片附件'} width={160} height={120} loading="lazy" />
                </a>
              ))}
            </div>
          )}
        </div>}
        {m.agentTrace && m.agentTrace.length > 0 && (
          <details className="agent-trace">
            <summary><span>办理记录</span><span className="trace-count">{m.agentTrace.length} 项</span><Icon name="chevron-down" size={13} /></summary>
            <ul>
              {m.agentTrace.map((step, index) => (
                <li key={`${step.tool}-${index}`}>
                  <div className="trace-line"><strong>{agentToolLabel(step.tool)}</strong><span className={`action-status ${agentStatus(step.status).tone}`}>{agentStatus(step.status).label}</span></div>
                  <p>{step.summary}</p>
                  <small>{step.demo ? '演示数据 · ' : ''}{step.durationMs} ms</small>
                </li>
              ))}
            </ul>
          </details>
        )}
        {m.agentAction && (
          <section className={`message-action message-action--${agentStatus(m.agentAction.status).tone}`} aria-label={m.agentAction.title}>
            <div className="message-action-head"><strong>{m.agentAction.title}</strong><span className={`action-status ${agentStatus(m.agentAction.status).tone}`}>{agentStatus(m.agentAction.status).label}</span></div>
            <p>{m.agentAction.summary}</p>
            <div className="message-action-foot">{m.agentAction.demo && <span>演示数据</span>}{m.agentAction.status === 'pending' && <span>由访客在挂件中确认</span>}</div>
          </section>
        )}
      </div>
    </div>
  );
});

interface MessageListProps {
  messages: UiMessage[];
  customerName?: string;
  status?: 'loading' | 'ready' | 'error';
  /** 当前登录客服 id：只有他自己发的消息显示为「我」 */
  currentAgentId?: string;
}

export default function MessageList({ messages, customerName, status = 'ready', currentAgentId }: MessageListProps) {
  const listEl = useRef<HTMLDivElement | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [firstId, setFirstId] = useState<string>();
  const previousHeight = useRef<number | null>(null);
  const [today, setToday] = useState(() => new Date());

  useEffect(() => {
    let timer: number;
    const updateDay = () => {
      const now = new Date();
      setToday((current) => current.toDateString() === now.toDateString() ? current : now);
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      window.clearTimeout(timer);
      timer = window.setTimeout(updateDay, midnight.getTime() - now.getTime());
    };
    updateDay();
    window.addEventListener('focus', updateDay);
    document.addEventListener('visibilitychange', updateDay);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', updateDay);
      document.removeEventListener('visibilitychange', updateDay);
    };
  }, []);
  const pageSize = 80;
  const start = firstId ? Math.max(0, messages.findIndex(m => m.id === firstId)) : Math.max(0, messages.length - pageSize);

  const scrollToBottom = useCallback(() => {
    const el = listEl.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  const onScroll = useCallback(() => {
    const el = listEl.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    if (!bottom && !firstId) setFirstId(messages[start]?.id);
    setAtBottom(bottom);
  }, [firstId, messages, start]);

  useLayoutEffect(() => {
    const el = listEl.current;
    if (el && previousHeight.current !== null) {
      el.scrollTop += el.scrollHeight - previousHeight.current;
      previousHeight.current = null;
    } else if (atBottom) scrollToBottom();
  }, [messages, atBottom, firstId, scrollToBottom, today]);

  return (
    <div className="list-wrap">
      <div ref={listEl} className="msgs" role="log" aria-live="polite" aria-label="对话消息" onScroll={onScroll}>
        {start > 0 && <button className="earlier-messages" type="button" onClick={() => {
          previousHeight.current = listEl.current?.scrollHeight ?? null;
          setAtBottom(false);
          setFirstId(messages[Math.max(0, start - pageSize)].id);
        }}>查看更早的消息 · 还有 {start} 条</button>}
        {messages.slice(start).map((m, index) => {
          const day = dayLabel(m.createdAt, today);
          const previous = index ? dayLabel(messages[start + index - 1].createdAt, today) : '今天';
          return (
            <React.Fragment key={m.id}>
              {day && day !== previous && <div className="message-day">{day}</div>}
              <MessageRow m={m} customerName={customerName} currentAgentId={currentAgentId} />
            </React.Fragment>
          );
        })}
        {!messages.length && status === 'ready' && (
          <div className="empty"><Icon name="message-circle" size={28} style={{ opacity: .4, marginBottom: 4 }} />暂无消息，等待访客发起咨询</div>
        )}
      </div>
      {!atBottom && (
        <button type="button" className="to-bottom" onClick={() => { setAtBottom(true); scrollToBottom(); }}>
          <span>回到最新消息</span>
          <Icon name="chevron-down" size={14} />
        </button>
      )}
    </div>
  );
}
