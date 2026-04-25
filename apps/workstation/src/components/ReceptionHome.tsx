import React, { useMemo, useRef } from 'react';
import { compareRecentSessions, compareWaitingSessions, isAwaitingHuman, isUrgentSession, shortVisitorCode, visitorDisplayName, type SessionSummary } from '@assistflow/shared';
import { fmtTime, intentText, type AgentIdentity } from '../api.js';
import Icon from '../ui/Icon.js';
import EmptyState from '../ui/EmptyState.js';
import { visitorAvatar } from '../ui/visitorAvatar.js';
import './ReceptionHome.css';

type Focus = 'waiting' | 'reply' | 'active' | 'bot';
export interface ReceptionView { focus: Focus; keyword: string }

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
  const { focus, keyword } = view;
  const searchInput = useRef<HTMLInputElement>(null);
  const setKeyword = (keyword: string) => onViewChange({ ...view, keyword });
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
  const visible = useMemo(() => {
    const query = keyword.trim().toLowerCase();
    return groups[focus].filter((s) => !query || [
      s.displayName, visitorDisplayName(s.displayName), s.visitor?.code || '', shortVisitorCode(s.visitor?.code || ''),
      s.lastMessage || '', s.inquiryId || '', intentText(s.lastIntent),
    ].some((value) => value.toLowerCase().includes(query)));
  }, [groups, focus, keyword]);
  const nextSession = keyword.trim() ? visible[0] : groups.reply[0] || groups.waiting[0];
  const shortcutIsReply = keyword.trim() ? focus === 'reply' : groups.reply.length > 0;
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
          <button key={item.key} type="button" className={`reception-stat${focus === item.key ? ' selected' : ''}`} aria-pressed={focus === item.key} onClick={() => onViewChange({ focus: item.key, keyword: '' })}>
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
            <input ref={searchInput} aria-label="搜索总览中的访客或消息" placeholder="搜索访客、消息或咨询内容" value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'Escape' && keyword) clearSearch();
                if (event.key === 'Enter' && ready && keyword.trim() && visible.length === 1) onSelect(visible[0].sessionId);
              }} />
            {keyword && <button type="button" aria-label="清除总览搜索" onClick={clearSearch}><Icon name="x" size={15} /></button>}
          </div>
        </div>

        {!ready ? (
          <div className="reception-loading" role="status">正在同步会话…</div>
        ) : visible.length ? (
          <div className="reception-table-wrap">
            <table className="reception-table">
              <thead><tr><th>访客</th><th>最近消息</th><th>最近更新</th><th><span className="reception-sr-only">操作</span></th></tr></thead>
              <tbody>{visible.map((session) => {
                const name = visitorDisplayName(session.displayName);
                const urgent = isUrgentSession(session);
                return <tr key={session.sessionId}>
                  <td><div className="reception-person"><span className="reception-avatar" aria-hidden="true">{visitorAvatar(name)}</span><div><strong>{name}</strong><span>{intentText(session.lastIntent)}</span></div></div></td>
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
          <EmptyState compact icon={keyword.trim() ? 'search' : 'chat'} title={keyword.trim() ? '没有匹配的会话' : section.empty}
            action={keyword.trim() ? { label: '清除搜索', onClick: clearSearch } : undefined} />
        )}
        {ready && visible.length > 0 && <footer className="reception-list-foot">
          <span>{keyword.trim() ? `匹配 ${visible.length} 位，共 ${groups[focus].length} 位` : ''}</span>
          <span>{focus === 'waiting' ? '紧急优先，最近更新的排在前面' : '按最近更新时间排序'}</span>
        </footer>}
      </section>
    </main>
  );
}
