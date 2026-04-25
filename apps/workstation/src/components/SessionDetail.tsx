import React, { useEffect, useState } from 'react';
import { isUrgentSession, visitorDisplayName, type SessionSummary, type Ticket } from '@assistflow/shared';
import { ApiError, fmtTime, intentText, requestJson, saveNotice, type SaveReceipt } from '../api.js';
import { showToast } from '../ui/feedback.js';
import Icon from '../ui/Icon.js';
import { copyText } from '../ui/clipboard.js';

const SENTIMENT_TEXT: Record<string, string> = { positive: '积极', neutral: '中性', negative: '消极' };
const TICKET_STATUS: Record<string, string> = { open: '待处理', processing: '处理中', resolved: '已解决' };

interface SessionDetailProps {
  session: SessionSummary;
  onClose: () => void;
  onReload: () => Promise<void>;
  canResolve: boolean;
  visibleMessageId: string | null;
  /** 宽屏常驻在聊天区右侧（无遮罩、无底部弹出动画） */
  docked?: boolean;
}

export default function SessionDetail({ session, onClose, onReload, canResolve, visibleMessageId, docked = false }: SessionDetailProps) {
  const [confirming, setConfirming] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [failure, setFailure] = useState('');
  const wf = session.workflow;
  const ticket: Ticket | null = wf?.ticket || null;

  // 队列和对话分别推送，任意一侧先收到新消息都应撤销上一次确认。
  useEffect(() => {
    setConfirming(false);
    setFailure('');
  }, [session.lastMessageId, session.messageCount, visibleMessageId]);

  const resolve = async () => {
    if (!confirming || resolving || session.status === 'closed' || !canResolve) return;
    setFailure('');
    setResolving(true);
    try {
      const result = await requestJson<SaveReceipt>(`/api/sessions/${encodeURIComponent(session.sessionId)}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resolution: '客服标记解决', expectedLastMessageId: visibleMessageId }),
      });
      setConfirming(false);
      const warning = saveNotice(result);
      if (warning) showToast(warning, 'warning', 8000);
      else showToast(`${visitorDisplayName(session.displayName)} 的会话已解决`, 'success');
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setConfirming(false);
        showToast('会话有新消息，请查看后重新确认', 'warning');
        await onReload();
        return;
      }
      setFailure(error instanceof ApiError && error.status === 403
        ? '会话归属已变更，请刷新会话列表'
        : '未确认结案结果，请先刷新会话列表核对');
    } finally {
      setResolving(false);
    }
  };

  return (
    <aside className={`detail-pane${docked ? ' docked' : ''}`} aria-label="会话详情">
      <div className="detail-head">
        <span>会话详情</span>
        <button className="detail-close" aria-label="收起详情" onClick={onClose}><Icon name="x" size={16} /></button>
      </div>
      <div className="detail-scroll">
        <section>
          <h4>访客信息</h4>
          <dl>
            {session.profile?.contact && <div><dt>联系方式</dt><dd>{session.profile.contact}</dd></div>}
            {session.visitor?.code && (
              <div>
                <dt>访客编号</dt>
                <dd className="detail-code">
                  <span className="mono">{session.visitor.code}</span>
                  <button
                    type="button"
                    className="copy-btn"
                    aria-label="复制访客编号"
                    title="复制访客编号"
                    onClick={async () => {
                      const ok = await copyText(session.visitor!.code!);
                      showToast(ok ? '访客编号已复制' : '复制失败，请手动选择', ok ? 'success' : 'error');
                    }}
                  >
                    <Icon name="copy" size={14} />
                  </button>
                </dd>
              </div>
            )}
            <div><dt>开始时间</dt><dd>{fmtTime(session.createdAt) || '—'}</dd></div>
            <div><dt>优先级</dt><dd>{isUrgentSession(session) ? <span className="prio-tag">急</span> : '普通'}</dd></div>
          </dl>
          {(session.visitor?.ip || session.visitor?.device || session.visitor?.pageUrl) && (
            <details className="detail-technical">
              <summary>来源与设备<Icon name="chevron-down" size={14} /></summary>
              <dl>
                {session.visitor?.ip && <div><dt>IP 地址</dt><dd className="mono">{session.visitor.ip}</dd></div>}
                {session.visitor?.device && <div><dt>设备</dt><dd>{session.visitor.device}</dd></div>}
                {session.visitor?.pageUrl && <div><dt>发起页面</dt><dd><a href={session.visitor.pageUrl} target="_blank" rel="noopener noreferrer">{session.visitor.pageUrl}</a></dd></div>}
              </dl>
            </details>
          )}
        </section>

        {wf && (
          <section>
            <h4>最近一次咨询</h4>
            <dl>
              <div><dt>咨询内容</dt><dd>{intentText(wf.intent)}</dd></div>
            </dl>
            <details className="detail-technical">
              <summary>回复详情<Icon name="chevron-down" size={14} /></summary>
              <dl>
                <div><dt>情绪判断</dt><dd>{SENTIMENT_TEXT[wf.sentiment] || wf.sentiment}</dd></div>
                <div><dt>回复方式</dt><dd>{wf.ai?.used ? `${wf.ai.provider} ${wf.ai.model}` : '本地规则'}</dd></div>
              </dl>
              {wf.sources?.length > 0 && (
                <div className="faq-sources">
                  <span className="sources-label">参考问答和匹配分</span>
                  {wf.sources.map((s) => (
                    <div key={s.id} className="faq-source"><span>{s.question}</span><i title="本地检索匹配分值">{s.score}</i></div>
                  ))}
                </div>
              )}
            </details>
          </section>
        )}

        {wf?.inquiry && (
          <section>
            <h4>关联咨询</h4>
            <dl>
              <div><dt>编号</dt><dd className="mono">{wf.inquiry.id}</dd></div>
              <div><dt>标题</dt><dd>{wf.inquiry.title}</dd></div>
              <div><dt>状态</dt><dd>{wf.inquiry.statusText}</dd></div>
            </dl>
          </section>
        )}

        {ticket && (
          <section className="detail-ticket">
            <h4><Icon name="list" size={15} />跟进事项</h4>
            <dl>
              <div><dt>编号</dt><dd className="mono">{ticket.id}</dd></div>
              <div><dt>状态</dt><dd>{TICKET_STATUS[ticket.status] || ticket.status}</dd></div>
              <div><dt>事由</dt><dd>{ticket.reason}</dd></div>
            </dl>
          </section>
        )}
      </div>
      {canResolve && session.status !== 'closed' && <div className="detail-foot">
        {confirming ? <>
          <p role="status">将结束与{visitorDisplayName(session.displayName)}的会话，关联跟进事项也会一并解决。</p>
          {failure && <p role="alert">{failure}</p>}
          <div className="resolve-actions">
            <button type="button" className="resolve-cancel" disabled={resolving} onClick={() => { setConfirming(false); setFailure(''); }}>取消</button>
            <button type="button" className="resolve-btn" disabled={resolving} onClick={resolve}>
              {resolving ? '正在处理…' : '确认解决会话'}
            </button>
          </div>
        </> : <button type="button" className="resolve-btn" disabled={resolving} onClick={() => setConfirming(true)}>标记解决</button>}
      </div>}
    </aside>
  );
}
