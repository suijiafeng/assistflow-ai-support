import React, { useMemo, useRef } from 'react';
import { compareRecentSessions, compareWaitingSessions, isAwaitingHuman, isUrgentSession, visitorDisplayName, type SessionSummary } from '@assistflow/shared';
import { fmtTime, intentText, type AgentIdentity } from '../api.js';
import Icon from '../ui/Icon.js';
import EmptyState from '../ui/EmptyState.js';
import { visitorAvatar } from '../ui/visitorAvatar.js';
import { collectSessionTagCounts, matchesSessionFilter } from '../ui/sessionTags.js';
import './ReceptionHome.css';

type Focus = 'waiting' | 'reply' | 'active' | 'bot';
export interface ReceptionView { focus: Focus; keyword: string; tag?: string }

const SECTIONS: Array<{ key: Focus; label: string; title: string; empty: string }> = [
  { key: 'waiting', label: '待接待', title: '接待队列', empty: '暂无等待接待的访客' },
  { key: 'reply', label: '待我回复', title: '访客新消息', empty: '没有待回复的消息' },
  { key: 'active', label: '我在跟进', title: '等待访客回复', empty: '暂无跟进中的会话' },
  { key: 'bot', label: '自动接待', title: '自动接待中的会话', empty: '暂无自动接待的会话' },
];

function preview(message: string): string {
  return message.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/(\*\*|__|`{1,3}|~~)/g, '').replace(/\s+/g, ' ').trim();
}

function lastUpdated(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toDateString() === new Date().toDateString()
    ? fmtTime(iso)
    : `${date.getMonth() + 1}/${date.getDate()} ${fmtTime(iso)}`;
}

interface ReceptionHomeProps {
  sessions: SessionSummary[];
  agent: AgentIdentity;
  ready: boolean;
  connected: boolean;
  onSelect: (sessionId: string) => void;
  view: ReceptionView;
  onViewChange: (view: ReceptionView) => void;
}

export default function ReceptionHome({ sessions, agent, ready, connected, onSelect, view, onViewChange }: ReceptionHomeProps) {
  const { focus, keyword, tag = '' } = view;
  const searchInput = useRef<HTMLInputElement>(null);
  const setKeyword = (keyword: string) => onViewChange({ ...view, keyword });
  const setTag = (nextTag: string) => onViewChange({ ...view, tag: nextTag });
  const clearFilters = () => {
    onViewChange({ ...view, keyword: '', tag: '' });
    searchInput.current?.focus();
  };
  const clearSearch = () => {
    setKeyword('');
    searchInput.current?.focus();
  };
  const groups = useMemo(() => {
    const open = sessions.filter((s) => s.status !== 'closed' && String(s.status) !== 'resolved');
    const mine = open.filter((s) => s.assignedAgentId === agent.id && !isAwaitingHuman(s));
    return {
      waiting: open.filter(isAwaitingHuman).sort(compareWaitingSessions),
      reply: mine.filter((s) => s.lastMessageRole === 'user').sort(compareRecentSessions),
      active: mine.filter((s) => s.lastMessageRole !== 'user').sort(compareRecentSessions),
      bot: open.filter((s) => s.status === 'bot' && !s.assignedAgentId).sort(compareRecentSessions),
    };
  }, [sessions, agent.id]);
  const section = SECTIONS.find((item) => item.key === focus)!;
  const focusTags = useMemo(() => collectSessionTagCounts(groups[focus]), [groups, focus]);
  const filtering = Boolean(keyword.trim() || tag);
  const visible = useMemo(
    () => groups[focus].filter((s) => matchesSessionFilter(s, { keyword, tag, extraText: intentText(s.lastIntent) })),
    [groups, focus, keyword, tag],
  );
  const nextSession = filtering ? visible[0] : groups.reply[0] || groups.waiting[0];
  const shortcutIsReply = filtering ? focus === 'reply' : groups.reply.length > 0;
  const urgentCount = focus === 'waiting' ? visible.filter(isUrgentSession).length : 0;

  return (
    <main className="reception" aria-label="接待总览" aria-busy={!ready}>
      <header className="reception-header">
        <h1>接待总览</h1>
        {ready && nextSession && (
          <button className="reception-primary" type="button" onClick={() => onSelect(nextSession.sessionId)}>
            <Icon name="message-circle" size={17} />
            <span>{shortcutIsReply ? '去回复' : '查看'} {visitorDisplayName(nextSession.displayName)}</span>
          </button>
        )}
      </header>

      <div className="reception-stats" aria-label="按接待状态筛选">
        {SECTIONS.map((item) => (
          <button key={item.key} type="button" className={`reception-stat${focus === item.key ? ' selected' : ''}`} aria-pressed={focus === item.key} onClick={() => onViewChange({ focus: item.key, keyword: '', tag: '' })}>
            <span className="reception-stat-label">{item.label}</span>
            <span className="reception-stat-number">{ready ? groups[item.key].length : '—'}<small>位</small></span>
          </button>
        ))}
      </div>

      {!connected && ready && <p className="reception-reconnecting" role="status">实时连接中断，正在定时刷新会话</p>}

      <section className="reception-list" aria-labelledby="reception-list-heading">
        <div className="reception-list-head">
          <h2 id="reception-list-heading">
            {section.title}
            {ready && urgentCount > 0 && <span className="reception-priority-count">紧急 {urgentCount} 位</span>}
          </h2>
          <div className="reception-search">
            <Icon name="search" size={16} />
            <input ref={searchInput} aria-label="搜索总览中的访客、消息或标签" placeholder="搜索访客、消息、咨询内容或标签" value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'Escape' && keyword) clearSearch();
                if (event.key === 'Enter' && ready && filtering && visible.length === 1) onSelect(visible[0].sessionId);
              }} />
            {keyword && <button type="button" aria-label="清除总览搜索" onClick={clearSearch}><Icon name="x" size={15} /></button>}
          </div>
        </div>

        {(focusTags.length > 0 || tag) && (
          <div className="reception-tags-bar" role="group" aria-label="按会话标签筛选">
            <button type="button" className={`reception-tag-chip${tag === '' ? ' active' : ''}`} aria-pressed={tag === ''} onClick={() => setTag('')}>全部标签</button>
            {focusTags.map((item) => {
              const active = tag.toLowerCase() === item.label.toLowerCase();
              return (
                <button key={item.label} type="button" className={`reception-tag-chip${active ? ' active' : ''}`} aria-pressed={active} onClick={() => setTag(active ? '' : item.label)}>
                  <span>{item.label}</span>
                  <small>{item.count}</small>
                </button>
              );
            })}
            {tag && !focusTags.some((item) => item.label.toLowerCase() === tag.toLowerCase()) && (
              <button type="button" className="reception-tag-chip active" aria-pressed="true" onClick={() => setTag('')}>
                <span>{tag}</span>
                <Icon name="x" size={12} />
              </button>
            )}
          </div>
        )}

        {!ready ? (
          <div className="reception-skel-list" role="status" aria-label="正在同步会话" aria-busy="true">
            {Array.from({ length: 3 }, (_, i) => (
              <div key={i} className="reception-skel-row">
                <div className="reception-person">
                  <span className="skel reception-skel-avatar" />
                  <div className="reception-skel-meta">
                    <span className="skel skel-line" style={{ width: 88 }} />
                    <span className="skel skel-line" style={{ width: 120, height: 11 }} />
                  </div>
                </div>
                <span className="skel skel-line" style={{ width: '68%' }} />
                <span className="skel skel-line" style={{ width: 44 }} />
                <span className="skel skel-line" style={{ width: 56 }} />
              </div>
            ))}
          </div>
        ) : visible.length ? (
          <div className="reception-table-wrap">
            <table className="reception-table">
              <thead><tr><th>访客</th><th>最近消息</th><th>最近更新</th><th><span className="reception-sr-only">操作</span></th></tr></thead>
              <tbody>{visible.map((session) => {
                const name = visitorDisplayName(session.displayName);
                const urgent = isUrgentSession(session);
                const tags = session.tags || [];
                return <tr key={session.sessionId}>
                  <td><div className="reception-person"><span className="reception-avatar" aria-hidden="true">{visitorAvatar(name)}</span><div><strong>{name}</strong><span className="reception-sub-line"><span>{intentText(session.lastIntent)}</span>{tags.slice(0, 2).map((t) => <em key={t} className="reception-tag">{t}</em>)}{tags.length > 2 && <em className="reception-tag">+{tags.length - 2}</em>}</span></div></div></td>
                  <td><div className="reception-message">{urgent && <span className="reception-urgent">紧急</span>}<span>{preview(session.lastMessage) || '暂无消息'}</span></div></td>
                  <td className="reception-updated"><time dateTime={session.updatedAt}>{lastUpdated(session.updatedAt)}</time></td>
                  <td className="reception-open-cell"><button type="button" className="reception-open" aria-label={focus === 'reply' ? `去回复 ${name}` : `查看会话 ${name}`} onClick={() => onSelect(session.sessionId)}>
                    {focus === 'reply' ? '去回复' : '查看会话'}
                  </button></td>
                </tr>;
              })}</tbody>
            </table>
          </div>
        ) : (
          <EmptyState compact icon={filtering ? 'search' : 'chat'} title={filtering ? '没有匹配的会话' : section.empty}
            action={filtering ? { label: '清除筛选', onClick: clearFilters } : undefined} />
        )}
        {ready && visible.length > 0 && <footer className="reception-list-foot">
          <span>{filtering ? `匹配 ${visible.length} 位，共 ${groups[focus].length} 位` : ''}</span>
          <span>{focus === 'waiting' ? '紧急优先，最近更新的排在前面' : '按最近更新时间排序'}</span>
        </footer>}
      </section>
    </main>
  );
}
