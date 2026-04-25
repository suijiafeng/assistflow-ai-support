import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { SessionSummary, Ticket } from '@assistflow/shared';
import { ApiError, fmtTime, intentText, requestJson, saveNotice, type SaveReceipt, type AgentIdentity } from '../api.js';
import { showToast } from '../ui/feedback.js';
import Icon from '../ui/Icon.js';
import EmptyState from '../ui/EmptyState.js';
import RowMenu, { type RowMenuItem } from '../ui/RowMenu.js';

const STATUS_TEXT: Record<string, string> = { open: '待处理', processing: '处理中', resolved: '已解决' };
// 与会话头部、接待大厅同一色板（styles.css 的 --st-*）：待处理=需要处理、处理中=进行中、已解决=结束（灰）
const STATUS_TAG: Record<string, string> = { open: 'warning', processing: 'primary', resolved: 'info' };

function fmtDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.toLocaleDateString('zh-CN')} ${fmtTime(iso)}`;
}

interface TicketsPanelProps {
  agent: AgentIdentity;
  sessions: SessionSummary[];
  onOpenSession: (sessionId: string) => void;
}

export default function TicketsPanel({ agent, sessions, onOpenSession }: TicketsPanelProps) {
  const isAdmin = agent.role === 'admin';
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [filter, setFilter] = useState<'all' | 'open' | 'processing' | 'resolved'>('all');
  const [scope, setScope] = useState<'all' | 'mine'>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const bySession = useMemo(() => new Map(sessions.map(s => [s.sessionId, s])), [sessions]);
  const [review, setReview] = useState<{ ticketId: string; lastMessageId: string | null } | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const data = await requestJson<{ tickets: Ticket[] }>('/api/tickets');
      setTickets(data.tickets || []);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const patch = useCallback(async (ticket: Ticket, body: { status?: string; priority?: string; expectedLastMessageId?: string | null }) => {
    try {
      const data = await requestJson<{ ticket: Ticket } & SaveReceipt>(`/api/tickets/${encodeURIComponent(ticket.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const warning = saveNotice(data);
      if (warning) showToast(warning, 'warning', 8000);
      setTickets((list) => list.map((t) => (t.id === data.ticket.id ? data.ticket : t)));
    } catch (error) {
      if (body.status === 'resolved' && error instanceof ApiError && error.status === 409) {
        showToast('会话或工单已更新，请重新核对', 'warning');
        onOpenSession(ticket.sessionId);
        return;
      }
      showToast('未确认处理结果，请刷新工单列表核对', 'error');
      void load();
    }
  }, [load, onOpenSession]);

  const addNote = useCallback(async (ticket: Ticket, text: string) => {
    const data = await requestJson<{ ticket: Ticket } & SaveReceipt>(`/api/tickets/${encodeURIComponent(ticket.id)}/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    setTickets((list) => list.map((t) => (t.id === data.ticket.id ? data.ticket : t)));
    const warning = saveNotice(data);
    if (warning) showToast(warning, 'warning', 8000);
    return data.ticket;
  }, []);

  const scoped = useMemo(
    () => (isAdmin && scope === 'mine' ? tickets.filter((t) => t.ownerAgentId === agent.id) : tickets),
    [tickets, isAdmin, scope, agent.id]
  );
  const visible = scoped.filter((t) => filter === 'all' || t.status === filter);
  const counts = {
    all: scoped.length,
    open: scoped.filter((t) => t.status === 'open').length,
    processing: scoped.filter((t) => t.status === 'processing').length,
    resolved: scoped.filter((t) => t.status === 'resolved').length,
  };
  const detail = detailId ? tickets.find((t) => t.id === detailId) || null : null;
  const canOperate = (t: Ticket) => isAdmin || t.ownerAgentId === agent.id || t.ownerAgentId == null;

  return (
    <section className="panel-block" aria-label="跟进事项">
      <div className="panel-toolbar">
        <div className="toolbar-left">
          <h2 className="block-title">跟进事项</h2>
          <div className="filter-tabs" role="tablist">
            {(['all', 'open', 'processing', 'resolved'] as const).map((key) => (
              <button
                key={key}
                role="tab"
                aria-selected={filter === key}
                className={filter === key ? 'active' : ''}
                onClick={() => setFilter(key)}
              >
                {key === 'all' ? '全部' : STATUS_TEXT[key]}
                <span className="filter-tab-num">{counts[key]}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="toolbar-right">
          {isAdmin && (
            <div className="scope-toggle" role="tablist" aria-label="归属范围">
              <button role="tab" aria-selected={scope === 'all'} className={scope === 'all' ? 'active' : ''} onClick={() => setScope('all')}>全部</button>
              <button role="tab" aria-selected={scope === 'mine'} className={scope === 'mine' ? 'active' : ''} onClick={() => setScope('mine')}>我的</button>
            </div>
          )}
        </div>
      </div>

      {error ? (
        <div className="empty"><Icon name="alert-triangle" size={28} style={{ opacity: .4, marginBottom: 4 }} />加载失败<button className="retry-btn" onClick={load}>重试</button></div>
      ) : loading && !tickets.length ? (
        <div className="ticket-table-wrap" role="status" aria-label="正在加载跟进事项" aria-busy="true">
          <table className="ticket-table ticket-table--tickets">
            <thead>
              <tr>
                <th>编号</th><th>状态</th><th>优先级</th><th>事由</th>
                {isAdmin && <th>负责客服</th>}
                <th>备注</th><th>更新时间</th><th>操作</th>
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: 4 }, (_, i) => (
                <tr key={i}>
                  <td><span className="skel skel-line" style={{ width: 88 }} /></td>
                  <td><span className="skel skel-line" style={{ width: 52 }} /></td>
                  <td><span className="skel skel-line" style={{ width: 38 }} /></td>
                  <td><span className="skel skel-line" style={{ width: 170 }} /></td>
                  {isAdmin && <td><span className="skel skel-line" style={{ width: 64 }} /></td>}
                  <td><span className="skel skel-line" style={{ width: 28 }} /></td>
                  <td><span className="skel skel-line" style={{ width: 112 }} /></td>
                  <td><span className="skel skel-line" style={{ width: 92 }} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : !visible.length ? (
        filter === 'open' || filter === 'processing' ? (
          <EmptyState
            compact
            icon="ticket"
            title="太棒了，没有待处理的跟进事项"
            hint="新的跟进事项出现时会自动刷新"
            action={{ label: '查看已解决', onClick: () => setFilter('resolved') }}
          />
        ) : (
          <EmptyState compact icon="ticket" title="暂无跟进事项" hint="访客留下的需求会在这里形成跟进事项" />
        )
      ) : (
        <div className={`ticket-table-wrap${loading ? ' stale' : ''}`}>
          <table className="ticket-table ticket-table--tickets">
            <thead>
              <tr>
                <th>编号</th><th>状态</th><th>优先级</th><th>事由</th>
                {isAdmin && <th>负责客服</th>}
                <th>备注</th><th>更新时间</th><th>操作</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((t) => {
                const session = bySession.get(t.sessionId);
                const lastMessageId = session?.lastMessageId ?? null;
                const reviewing = review?.ticketId === t.id && t.status !== 'resolved' && canOperate(t);
                const changed = reviewing && review.lastMessageId !== lastMessageId;
                const needsView = changed || (lastMessageId && !session?.lastMessage.trim());
                return <tr key={t.id}>
                  <td className="mono"><button className="link-btn" onClick={() => setDetailId(t.id)}>{t.id}</button></td>
                  <td><span className={`tag tag-${STATUS_TAG[t.status]}`}>{STATUS_TEXT[t.status]}</span></td>
                  <td>
                    {/* 与接待大厅的「急」同一含义（@assistflow/shared urgency.ts）；已解决的不再需要醒目 */}
                    <button
                      className={`prio-btn${t.priority === 'high' && t.status !== 'resolved' ? ' high' : ''}`}
                      disabled={t.status === 'resolved' || !canOperate(t)}
                      title={canOperate(t) ? '点击切换「急 / 普通」' : '非本人工单'}
                      aria-label={`优先级：${t.priority === 'high' ? '急' : '普通'}`}
                      onClick={() => patch(t, { priority: t.priority === 'high' ? 'normal' : 'high' })}
                    >
                      {t.priority === 'high' ? '急' : '普通'}
                    </button>
                  </td>
                  <td className="reason">{!reviewing ? t.reason : (
                    <span role="status">{changed ? '会话有新消息，请先查看。'
                      : needsView ? '请先打开会话查看消息内容。'
                      : session?.lastMessage ? `确认解决此事项？会话摘要：${session.lastMessage}` : '确认解决此事项？'}</span>
                  )}</td>
                  {isAdmin && <td>{t.ownerAgentName || <span className="muted">未认领</span>}</td>}
                  <td>{t.notes?.length ? <span className="note-count"><Icon name="message-circle" size={12} style={{ marginRight: 3, verticalAlign: 'text-bottom' }} />{t.notes.length}</span> : <span className="muted">—</span>}</td>
                  <td className="mono">{fmtDate(t.updatedAt)}</td>
                  <td className="ops-cell">
                    {reviewing ? (
                      <div className="row-actions">
                        <button type="button" className="ghost-btn" onClick={() => setReview(null)}>取消</button>
                        <button type="button" className="ghost-btn row-primary" onClick={() => {
                          setReview(null);
                          if (needsView) onOpenSession(t.sessionId);
                          else void patch(t, { status: 'resolved', expectedLastMessageId: review.lastMessageId });
                        }}>{needsView ? '查看会话' : '确认解决'}</button>
                      </div>
                    ) : <RowActions
                      ticket={t}
                      canOperate={canOperate(t)}
                      onDetail={() => setDetailId(t.id)}
                      onPatch={(body) => body.status === 'resolved' ? setReview({ ticketId: t.id, lastMessageId }) : void patch(t, body)}
                      onOpenSession={() => onOpenSession(t.sessionId)}
                    />}
                  </td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>
      )}

      {detail && (
        <TicketDetail
          ticket={detail}
          canOperate={canOperate(detail)}
          onClose={() => setDetailId(null)}
          onAddNote={addNote}
          onOpenSession={onOpenSession}
        />
      )}
    </section>
  );
}

/**
 * 每行只露一个主操作（按状态推进到下一步），其余收进「更多」：
 * 待处理 → 开始处理；处理中 → 标记解决；已解决或非本人 → 打开会话。
 */
function RowActions({
  ticket, canOperate, onDetail, onPatch, onOpenSession,
}: {
  ticket: Ticket;
  canOperate: boolean;
  onDetail: () => void;
  onPatch: (body: { status: string }) => void;
  onOpenSession: () => void;
}) {
  const all: Array<RowMenuItem & { key: string }> = [];
  if (canOperate && ticket.status === 'open') all.push({ key: 'start', label: '开始处理', onSelect: () => onPatch({ status: 'processing' }) });
  if (canOperate && ticket.status !== 'resolved') all.push({ key: 'resolve', label: '标记解决', onSelect: () => onPatch({ status: 'resolved' }) });
  all.push({ key: 'open', label: '打开会话', onSelect: onOpenSession });
  all.push({ key: 'detail', label: '详情', onSelect: onDetail });
  const [primary, ...rest] = all;
  return (
    <div className="row-actions">
      <button type="button" className="ghost-btn row-primary" onClick={primary.onSelect}>{primary.label}</button>
      <RowMenu items={rest} label={`${ticket.id} 的更多操作`} />
    </div>
  );
}

function TicketDetail({
  ticket, canOperate, onClose, onAddNote, onOpenSession,
}: {
  ticket: Ticket;
  canOperate: boolean;
  onClose: () => void;
  onAddNote: (t: Ticket, text: string) => Promise<Ticket>;
  onOpenSession: (sessionId: string) => void;
}) {
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    const value = text.trim();
    if (!value || saving) return;
    setSaving(true);
    try {
      await onAddNote(ticket, value);
      setText('');
    } catch {
      showToast('未确认备注是否已添加，请先刷新工单核对', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="profile-overlay" onClick={onClose}>
      <div className="ticket-modal" onClick={(e) => e.stopPropagation()}>
        <button className="profile-close" aria-label="关闭" onClick={onClose}>×</button>
        <div className="ticket-modal-head">
          <span className="mono">{ticket.id}</span>
          <span className={`tag tag-${STATUS_TAG[ticket.status]}`}>{STATUS_TEXT[ticket.status]}</span>
          {ticket.priority === 'high' && ticket.status !== 'resolved' && <span className="prio-tag">急</span>}
        </div>
        <dl className="ticket-detail">
          <div><dt>事由</dt><dd>{ticket.reason || '—'}</dd></div>
          <div><dt>意图</dt><dd>{intentText(ticket.intent)}</dd></div>
          <div><dt>关联咨询</dt><dd className="mono">{ticket.inquiryId || '—'}</dd></div>
          <div><dt>负责客服</dt><dd>{ticket.ownerAgentName || '未认领'}</dd></div>
          <div><dt>最近消息</dt><dd>{ticket.lastMessage || '—'}</dd></div>
          <div><dt>创建时间</dt><dd className="mono">{fmtDate(ticket.createdAt)}</dd></div>
          {ticket.resolution && <div><dt>解决方案</dt><dd>{ticket.resolution}</dd></div>}
        </dl>

        <div className="ticket-notes">
          <h4>处理备注（{ticket.notes?.length || 0}）</h4>
          {ticket.notes?.length ? (
            <ul className="note-list">
              {ticket.notes.map((n) => (
                <li key={n.id}>
                  <div className="note-meta"><b>{n.agentName}</b><span className="mono">{fmtDate(n.createdAt)}</span></div>
                  <div className="note-text">{n.text}</div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">暂无备注</p>
          )}
          {canOperate ? (
            <div className="note-compose">
              <textarea
                rows={2}
                placeholder="添加处理备注…"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
              <button className={`claim-like-btn${saving ? ' loading' : ''}`} disabled={!text.trim() || saving} onClick={submit}>
                {saving ? '提交中…' : '添加备注'}
              </button>
            </div>
          ) : (
            <p className="muted">非本人工单，仅可查看</p>
          )}
        </div>

        <div className="ticket-modal-foot">
          <button className="ghost-btn" onClick={() => { onOpenSession(ticket.sessionId); onClose(); }}>打开会话</button>
        </div>
      </div>
    </div>
  );
}
