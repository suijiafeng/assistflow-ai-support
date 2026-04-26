import React, { useEffect, useMemo, useState } from 'react';
import {
  CSAT_LABELS,
  LIMITS,
  PRESET_SESSION_TAGS,
  hasSessionTag,
  isSafeHttpUrl,
  isUrgentSession,
  normalizeSessionTag,
  visitorDisplayName,
  type Session,
  type SessionSummary,
  type Ticket,
} from '@assistflow/shared';
import {
  ApiError,
  fmtTime,
  intentText,
  requestJson,
  saveNotice,
  type AgentIdentity,
  type SaveReceipt,
} from '../api.js';
import { showToast } from '../ui/feedback.js';
import Icon from '../ui/Icon.js';
import StarRating from '../ui/StarRating.js';
import { copyText } from '../ui/clipboard.js';

const SENTIMENT_TEXT: Record<string, string> = { positive: '积极', neutral: '中性', negative: '消极' };
const TICKET_STATUS: Record<string, string> = { open: '待处理', processing: '处理中', resolved: '已解决' };

function fmtDateTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return fmtTime(iso);
  return `${d.getMonth() + 1}/${d.getDate()} ${fmtTime(iso)}`;
}

interface SessionDetailProps {
  session: SessionSummary;
  agent: AgentIdentity;
  readOnly?: boolean;
  onClose: () => void;
  onReload: () => Promise<void>;
  onSessionPatched?: (session: Session) => void;
  canResolve: boolean;
  visibleMessageId: string | null;
  /** 宽屏常驻在聊天区右侧（无遮罩、无底部弹出动画） */
  docked?: boolean;
}

export default function SessionDetail({
  session,
  agent,
  readOnly = false,
  onClose,
  onReload,
  onSessionPatched,
  canResolve,
  visibleMessageId,
  docked = false,
}: SessionDetailProps) {
  const [confirming, setConfirming] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [failure, setFailure] = useState('');

  // 标签编辑状态
  const [tagInput, setTagInput] = useState('');
  const [savingTags, setSavingTags] = useState(false);
  const [tagError, setTagError] = useState('');

  // 内部备注状态
  const [noteInput, setNoteInput] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [deletingNoteId, setDeletingNoteId] = useState<string | null>(null);
  const [noteError, setNoteError] = useState('');

  const wf = session.workflow;
  const ticket: Ticket | null = wf?.ticket || null;
  const tags = session.tags || [];
  const notes = session.notes || [];
  const csat = session.csat || null;
  const canEdit = !readOnly && (agent.role === 'admin' || !session.assignedAgentId || session.assignedAgentId === agent.id);

  const availablePresets = useMemo(
    () => PRESET_SESSION_TAGS.filter((preset) => !hasSessionTag(tags, preset)),
    [tags],
  );

  // 队列和对话分别推送，任意一侧收到新消息或会话状态/归属变更都应撤销上一次结案确认，但不清空未提交的标签/备注草稿。
  useEffect(() => {
    setConfirming(false);
    setFailure('');
  }, [session.lastMessageId, session.messageCount, visibleMessageId, session.status, session.assignedAgentId]);

  const saveTags = async (nextTags: string[]): Promise<boolean> => {
    if (!canEdit || savingTags) return false;
    setTagError('');
    setSavingTags(true);
    try {
      const result = await requestJson<{ session?: Session } & SaveReceipt>(
        `/api/sessions/${encodeURIComponent(session.sessionId)}/tags`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tags: nextTags }),
        },
      );
      if (result.session) onSessionPatched?.(result.session);
      const warning = saveNotice(result);
      if (warning) showToast(warning, 'warning', 8000);
      return true;
    } catch (error) {
      setTagError(error instanceof ApiError && error.status === 403
        ? '会话归属已变更，暂时无法编辑标签'
        : error instanceof ApiError ? error.message : '标签保存失败，请重试');
      return false;
    } finally {
      setSavingTags(false);
    }
  };

  const addTag = async (raw: string, options?: { clearInput?: boolean }) => {
    const clean = normalizeSessionTag(raw);
    if (!clean) return;
    if (hasSessionTag(tags, clean)) {
      setTagError('该标签已存在');
      return;
    }
    if (tags.length >= LIMITS.MAX_SESSION_TAGS) {
      setTagError(`最多添加 ${LIMITS.MAX_SESSION_TAGS} 个标签`);
      return;
    }
    const ok = await saveTags([...tags, clean]);
    if (ok && options?.clearInput) setTagInput('');
  };

  const removeTag = async (target: string) => {
    await saveTags(tags.filter((tag) => tag.toLowerCase() !== target.toLowerCase()));
  };

  const submitNote = async () => {
    const text = noteInput.trim();
    if (!canEdit || !text || savingNote) return;
    setNoteError('');
    setSavingNote(true);
    try {
      const result = await requestJson<{ session?: Session } & SaveReceipt>(
        `/api/sessions/${encodeURIComponent(session.sessionId)}/notes`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text }),
        },
      );
      if (result.session) onSessionPatched?.(result.session);
      setNoteInput('');
      const warning = saveNotice(result);
      if (warning) showToast(warning, 'warning', 8000);
    } catch (error) {
      setNoteError(error instanceof ApiError && error.status === 403
        ? '会话归属已变更，无法添加备注'
        : error instanceof ApiError ? error.message : '备注提交失败，请重试');
    } finally {
      setSavingNote(false);
    }
  };

  const removeNote = async (noteId: string) => {
    if (!canEdit || deletingNoteId) return;
    setNoteError('');
    setDeletingNoteId(noteId);
    try {
      const result = await requestJson<{ session?: Session } & SaveReceipt>(
        `/api/sessions/${encodeURIComponent(session.sessionId)}/notes/${encodeURIComponent(noteId)}`,
        { method: 'DELETE' },
      );
      if (result.session) onSessionPatched?.(result.session);
      const warning = saveNotice(result);
      if (warning) showToast(warning, 'warning', 8000);
    } catch (error) {
      setNoteError(error instanceof ApiError ? error.message : '备注删除失败，请重试');
    } finally {
      setDeletingNoteId(null);
    }
  };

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
                  <span className="mono" title={session.visitor.code}>{session.visitor.code}</span>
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
                {session.visitor?.pageUrl && (
                  <div>
                    <dt>发起页面</dt>
                    <dd>
                      {isSafeHttpUrl(session.visitor.pageUrl) ? (
                        <a href={session.visitor.pageUrl} target="_blank" rel="noopener noreferrer">{session.visitor.pageUrl}</a>
                      ) : (
                        <span>{session.visitor.pageUrl}</span>
                      )}
                    </dd>
                  </div>
                )}
              </dl>
            </details>
          )}
        </section>

        {csat && (
          <section className="detail-csat" aria-label="满意度评价">
            <h4>
              <Icon name="star" size={14} />
              <span>满意度评价</span>
              {csat.score <= 3 && <span className="detail-badge detail-badge--warn">待关注</span>}
            </h4>
            <div className="detail-csat-score">
              <StarRating value={csat.score} size={15} label={`${csat.score} 星，${CSAT_LABELS[csat.score]}`} />
              <strong>{csat.score} 分</strong>
              <span className="detail-csat-label">{CSAT_LABELS[csat.score]}</span>
            </div>
            {csat.comment && <p className="detail-csat-comment">{csat.comment}</p>}
            <div className="detail-csat-meta">
              {csat.agentName ? (
                <span className="detail-meta-item" title="接待客服">
                  <Icon name="user" size={12} />
                  {csat.agentName}
                </span>
              ) : <span />}
              <span className="detail-meta-item mono" title="评价时间">
                <Icon name="clock" size={12} />
                {fmtDateTime(csat.ratedAt)}
              </span>
            </div>
          </section>
        )}

        <section className="detail-tags" aria-label="会话标签">
          <h4>
            <Icon name="tag" size={14} />
            <span>会话标签</span>
            <span className="detail-count">{tags.length}/{LIMITS.MAX_SESSION_TAGS}</span>
          </h4>
          {tags.length > 0 ? (
            <div className="session-tag-list">
              {tags.map((tag) => (
                <span key={tag} className="session-tag-pill">
                  <span>{tag}</span>
                  {canEdit && (
                    <button
                      type="button"
                      className="session-tag-remove"
                      aria-label={`移除标签 ${tag}`}
                      disabled={savingTags}
                      onClick={() => void removeTag(tag)}
                    >
                      <Icon name="x" size={11} />
                    </button>
                  )}
                </span>
              ))}
            </div>
          ) : !canEdit ? (
            <p className="detail-empty">暂无标签</p>
          ) : null}
          {canEdit && (
            <>
              <form
                className="session-tag-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void addTag(tagInput, { clearInput: true });
                }}
              >
                <input
                  type="text"
                  value={tagInput}
                  maxLength={LIMITS.MAX_SESSION_TAG_LENGTH}
                  disabled={savingTags || tags.length >= LIMITS.MAX_SESSION_TAGS}
                  placeholder={tags.length >= LIMITS.MAX_SESSION_TAGS ? '已达标签上限' : '新标签，回车添加'}
                  aria-label="添加会话标签"
                  onChange={(e) => { setTagInput(e.target.value); setTagError(''); }}
                />
                <button
                  type="submit"
                  className="session-tag-add"
                  aria-label="添加标签"
                  disabled={savingTags || !tagInput.trim() || tags.length >= LIMITS.MAX_SESSION_TAGS}
                >
                  <Icon name="plus" size={14} />
                </button>
              </form>
              {availablePresets.length > 0 && tags.length < LIMITS.MAX_SESSION_TAGS && (
                <div className="session-tag-presets" role="group" aria-label="常用标签">
                  {availablePresets.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className="session-tag-preset"
                      disabled={savingTags}
                      onClick={() => void addTag(preset)}
                    >
                      + {preset}
                    </button>
                  ))}
                </div>
              )}
              {tagError && <p className="detail-error" role="alert">{tagError}</p>}
            </>
          )}
        </section>

        <section className="detail-notes" aria-label="内部备注">
          <h4>
            <Icon name="message-circle" size={14} />
            <span>内部备注</span>
            <span className="detail-count">{notes.length}</span>
            <span className="detail-badge">仅客服可见</span>
          </h4>
          {notes.length > 0 ? (
            <ul className="session-note-list">
              {notes.map((n) => {
                const canDelete = canEdit && (agent.role === 'admin' || n.agentId === agent.id);
                return (
                  <li key={n.id} className="session-note-item">
                    <div className="session-note-meta">
                      <strong>{n.agentName}</strong>
                      <span className="mono">{fmtDateTime(n.createdAt)}</span>
                      {canDelete && (
                        <button
                          type="button"
                          className="session-note-del"
                          aria-label="删除此条备注"
                          title="删除备注"
                          disabled={deletingNoteId === n.id}
                          onClick={() => void removeNote(n.id)}
                        >
                          <Icon name="trash" size={12} />
                        </button>
                      )}
                    </div>
                    <p className="session-note-text">{n.text}</p>
                  </li>
                );
              })}
            </ul>
          ) : !canEdit ? (
            <p className="detail-empty">暂无内部备注</p>
          ) : null}
          {canEdit && (
            <div className="session-note-compose">
              <textarea
                rows={2}
                maxLength={LIMITS.MAX_SESSION_NOTE_LENGTH}
                value={noteInput}
                disabled={savingNote}
                aria-label="添加内部备注"
                placeholder="客户背景、报价或交接事项…"
                onChange={(e) => { setNoteInput(e.target.value); setNoteError(''); }}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void submitNote();
                  }
                }}
              />
              {noteError && <p className="detail-error" role="alert">{noteError}</p>}
              <div className="session-note-foot">
                <span className="detail-char-count">
                  {noteInput.length > 0 ? `${noteInput.length}/${LIMITS.MAX_SESSION_NOTE_LENGTH}` : ''}
                </span>
                <button
                  type="button"
                  className="session-note-submit"
                  title="快捷键 Ctrl/⌘ + Enter"
                  disabled={savingNote || !noteInput.trim()}
                  onClick={() => void submitNote()}
                >
                  {savingNote ? '保存中…' : '保存备注'}
                </button>
              </div>
            </div>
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
                  <span className="sources-label">参考问答</span>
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
