import {
  hasSessionTag,
  shortVisitorCode,
  visitorDisplayName,
  type Session,
  type SessionSummary,
} from '@assistflow/shared';

/** 就地合并接口返回的会话元数据，保留队列摘要字段并防止较旧的慢回包回滚更新的 SSE 状态 */
export function mergePatchedSession(prev: SessionSummary[], updated: Session): SessionSummary[] {
  const idx = prev.findIndex((item) => item.sessionId === updated.sessionId);
  if (idx === -1) return prev;
  const existing = prev[idx];
  const nextTs = Date.parse(updated.updatedAt || '');
  const existingTs = Date.parse(existing.updatedAt || '');
  if (Number.isFinite(nextTs) && Number.isFinite(existingTs) && nextTs < existingTs) {
    return prev;
  }
  const next = [...prev];
  next[idx] = {
    ...existing,
    ...updated,
    messageCount: existing.messageCount,
    lastMessageId: existing.lastMessageId,
    lastMessageRole: existing.lastMessageRole,
  };
  return next;
}

export interface TagCount {
  label: string;
  count: number;
}

/** 汇总会话列表中的标签频次（大小写不敏感合并，按频次降序、中文序稳定排序） */
export function collectSessionTagCounts(sessions: readonly Pick<SessionSummary, 'tags'>[]): TagCount[] {
  const counts = new Map<string, TagCount>();
  for (const s of sessions) {
    for (const tag of s.tags || []) {
      const key = tag.toLowerCase();
      const prev = counts.get(key);
      if (prev) prev.count += 1;
      else counts.set(key, { label: tag, count: 1 });
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-CN'));
}

/** 会话队列与接待总览共用的关键词 + 标签筛选判定 */
export function matchesSessionFilter(
  s: Pick<SessionSummary, 'displayName' | 'visitor' | 'lastMessage' | 'inquiryId' | 'tags'>,
  options: { keyword?: string; tag?: string; extraText?: string },
): boolean {
  const tag = (options.tag || '').trim();
  if (tag && !hasSessionTag(s.tags, tag)) return false;
  const kw = (options.keyword || '').trim().toLowerCase();
  if (!kw) return true;
  const fields = [
    s.displayName,
    visitorDisplayName(s.displayName),
    s.visitor?.code || '',
    shortVisitorCode(s.visitor?.code || ''),
    s.lastMessage || '',
    s.inquiryId || '',
    options.extraText || '',
    ...(s.tags || []),
  ];
  return fields.some((value) => value.toLowerCase().includes(kw));
}
