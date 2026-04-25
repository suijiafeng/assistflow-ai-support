import { randomUUID } from 'node:crypto';
import { Injectable, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { LIMITS, autoTagForIntent, hasSessionTag, isUrgentSession, normalizeSessionTags } from '@assistflow/shared';
import type {
  Attachment,
  CsatScore,
  Message,
  Profile,
  Session,
  SessionCsat,
  SessionNote,
  SessionSummary,
  Ticket,
  VisitorInfo,
  Workflow,
} from '@assistflow/shared';
import { extractInquiryId } from '../rules/rules.js';
import { inferVisitorFromSessionId } from '../common/normalize.js';
import { StoreService } from '../store/store.service.js';
import { summarizeMessages, type ConversationSummary, type WriteReceipt } from '../store/store.js';

@Injectable()
export class SessionsService implements OnModuleInit {
  private readonly sessions = new Map<string, Session>();
  private readonly conversations = new Map<string, Message[]>();
  private summaries = new Map<string, ConversationSummary>();
  private readonly inUse = new Set<string>();
  private readonly replies = new Map<string, AbortController>();

  // 聊天请求已按会话串行，人工接管和结案不必等待模型。
  watchReply(sessionId: string, controller: AbortController) {
    this.replies.set(sessionId, controller);
    return () => this.replies.delete(sessionId);
  }

  constructor(private readonly store: StoreService) {}

  async onModuleInit() {
    await this.store.whenReady;
    const persisted = this.store.getPersisted();
    for (const [id, data] of persisted.sessions) {
      // 旧版工单可能已标记接入却没有负责人，重新放回待接入队列。
      this.sessions.set(id, data.status === 'assigned' && !data.assignedAgentId
        ? { ...data, status: 'waiting_human', assignedAt: null, assignedAgentName: null, needHuman: true }
        : data);
    }
    if (persisted.conversationSummaries) this.summaries = persisted.conversationSummaries;
    for (const [id, messages] of persisted.conversations) this.cacheMessages(id, messages);
  }

  get(sessionId: string): Session | undefined {
    return this.sessions.get(sessionId);
  }

  getMessages(sessionId: string): Message[] {
    const messages = this.conversations.get(sessionId);
    if (!messages && this.summaries.get(sessionId)?.messageCount) {
      // 冷消息未读回时，不能用空数组覆盖数据库中已有的对话。
      throw new ServiceUnavailableException({ error: 'conversation unavailable' });
    }
    return messages ?? [];
  }

  /** 聊天请求按会话串行。等待模型期间保留本轮历史，结束后再执行缓存淘汰。 */
  async withConversation<T>(sessionId: string, work: () => Promise<T>): Promise<T> {
    this.inUse.add(sessionId);
    try {
      return await work();
    } finally {
      this.inUse.delete(sessionId);
      this.trimConversations();
    }
  }

  private cacheMessages(sessionId: string, messages: Message[]) {
    touch(this.conversations, sessionId, messages);
    this.summaries.set(sessionId, summarizeMessages(messages));
    this.trimConversations();
  }

  private trimConversations() {
    // 持久化会话按完整记录写回。长对话占用多个缓存位，当前读取的会话和处理中的请求保留。
    let size = 0;
    let newest: string | undefined;
    for (const [id, messages] of this.conversations) {
      newest = id;
      size += Math.max(1, Math.ceil(messages.length / LIMITS.MAX_MESSAGES_PER_SESSION));
    }
    for (const [id, messages] of this.conversations) {
      if (size <= LIMITS.MAX_CONVERSATIONS) break;
      if (id === newest || this.inUse.has(id)) continue;
      size -= Math.max(1, Math.ceil(messages.length / LIMITS.MAX_MESSAGES_PER_SESSION));
      this.conversations.delete(id);
      if (!this.store.enabled) this.summaries.delete(id);
    }
  }

  async ensureMessages(sessionId: string): Promise<void> {
    if (!this.conversations.has(sessionId) && this.summaries.has(sessionId)) {
      await this.loadDetail(sessionId);
    }
  }

  list(): Session[] {
    return [...this.sessions.values()];
  }

  get messageCount(): number {
    return [...this.summaries.values()].reduce((total, summary) => total + summary.messageCount, 0);
  }

  isHumanAssigned(sessionId: string): boolean {
    return this.sessions.get(sessionId)?.status === 'assigned';
  }

  /**
   * 从本次接管或之后的最后一条客服消息算起，不计上次接待的静默时间。
   * 注意不能用 session.updatedAt——访客每发一条都会刷新它，那样永远等不到超时。
   */
  humanIdleMs(sessionId: string, now = Date.now()): number {
    const session = this.sessions.get(sessionId);
    if (!session || session.status !== 'assigned') return 0;
    const messages = this.conversations.get(sessionId) || [];
    const lastAgentAt = [...messages].reverse().find((m) => m.actor === 'agent')?.createdAt;
    const sinceMs = Math.max(Date.parse(lastAgentAt || '') || 0, Date.parse(session.assignedAt || '') || 0)
      || Date.parse(session.updatedAt);
    return Number.isFinite(sinceMs) ? Math.max(0, now - sinceMs) : 0;
  }

  /** 把会话从人工交还给 AI：清空归属并回到 bot 状态（超时自动 / 访客主动都走这里）。 */
  releaseToBot(sessionId: string, reason: string, receipt?: WriteReceipt): Session | null {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    return this.setSession({
      ...session,
      status: 'bot',
      assignedAgentId: null,
      assignedAgentName: null,
      assignedAt: null,
      needHuman: false,
      reason,
      updatedAt: new Date().toISOString(),
    }, receipt);
  }

  /** 距上一条系统提示是否已超过冷却时间（避免访客每发一条就刷一条提示）。 */
  canPostSystemNotice(sessionId: string, cooldownMs: number, now = Date.now()): boolean {
    if (cooldownMs <= 0) return true;
    const messages = this.conversations.get(sessionId) || [];
    const lastNoticeAt = [...messages].reverse().find((m) => m.actor === 'system')?.createdAt;
    if (!lastNoticeAt) return true;
    const ts = new Date(lastNoticeAt).getTime();
    return !Number.isFinite(ts) || now - ts >= cooldownMs;
  }

  canView(session: Session, agent: { id: string; role: string }): boolean {
    if (agent.role === 'admin') return true;
    return !session.assignedAgentId || session.assignedAgentId === agent.id;
  }

  setSession(session: Session, receipt?: WriteReceipt): Session {
    const previous = this.sessions.get(session.sessionId);
    touch(this.sessions, session.sessionId, session);
    if (session.status !== previous?.status && (session.status === 'assigned' || session.status === 'closed')) {
      this.replies.get(session.sessionId)?.abort();
    }
    const write = this.store.saveSession(session, receipt);
    receipt?.writes.push(write);
    // 工单权限依赖完整的会话归属。持久化模式保留索引，只有纯内存演示裁剪会话。
    if (!this.store.enabled) trimMap(this.sessions, LIMITS.MAX_SESSIONS);
    return session;
  }

  setConversation(sessionId: string, messages: Message[], receipt?: WriteReceipt): Message[] {
    this.cacheMessages(sessionId, messages);
    const write = this.store.saveConversation(sessionId, messages, receipt);
    receipt?.writes.push(write);
    return messages;
  }

  /** 仅回源会话元数据（标签/备注/CSAT 等不需要读回整段对话历史，也避免受消息表异常牵连）。 */
  async loadSession(sessionId: string): Promise<Session | null> {
    if (!this.sessions.has(sessionId)) {
      const loaded = await this.store.loadSession(sessionId);
      if (loaded && !this.sessions.has(sessionId)) {
        touch(this.sessions, sessionId, loaded);
        if (!this.store.enabled) trimMap(this.sessions, LIMITS.MAX_SESSIONS);
      }
    }
    return this.get(sessionId) ?? null;
  }

  async loadDetail(sessionId: string): Promise<{ session: Session | null; messages: Message[] }> {
    await this.loadSession(sessionId);
    if (!this.conversations.has(sessionId)) {
      let loaded: Message[] | null;
      try {
        loaded = await this.store.loadConversation(sessionId);
      } catch (cause) {
        throw new ServiceUnavailableException({ error: 'conversation unavailable' }, { cause });
      }
      // 回源期间，别的请求可能已接待或追加消息。不能用未写全的旧快照覆盖新消息。
      if (loaded && !this.conversations.has(sessionId)) {
        const latest = this.summaries.get(sessionId);
        if (latest && (latest.messageCount !== loaded.length || latest.lastMessageId !== (loaded.at(-1)?.id ?? null))) {
          throw new ServiceUnavailableException({ error: 'conversation unavailable' });
        }
        this.cacheMessages(sessionId, loaded);
      }
    }
    return { session: this.get(sessionId) ?? null, messages: this.getMessages(sessionId) };
  }

  createMessage(params: {
    role: 'user' | 'assistant';
    actor: 'customer' | 'ai' | 'agent' | 'system';
    content: string;
    agentId?: string | null;
    agentName?: string | null;
    agentRole?: 'agent' | 'admin' | null;
    attachments?: Attachment[];
    clientMessageId?: string | null;
    agentAction?: Message['agentAction'];
    agentTrace?: Message['agentTrace'];
  }): Message {
    return {
      id: randomUUID(),
      clientMessageId: params.clientMessageId ?? null,
      role: params.role,
      actor: params.actor,
      content: params.content,
      agentId: params.agentId ?? null,
      agentName: params.agentName ?? null,
      ...(params.agentRole ? { agentRole: params.agentRole } : {}),
      attachments: params.attachments ?? [],
      createdAt: new Date().toISOString(),
      ...(params.agentAction ? { agentAction: params.agentAction } : {}),
      ...(params.agentTrace?.length ? { agentTrace: params.agentTrace } : {}),
    };
  }

  appendMessages(currentMessages: Message[], ...nextMessages: Message[]): Message[] {
    const messages = [...currentMessages, ...nextMessages];
    return this.store.enabled ? messages : messages.slice(-LIMITS.MAX_MESSAGES_PER_SESSION);
  }

  upsertSession(params: {
    sessionId: string;
    message: string;
    attachmentCount?: number;
    workflow: Workflow;
    profile?: Profile | null;
    visitor?: VisitorInfo | null;
    forceStatus?: Session['status'];
    tenantKey?: string | null;
  }, receipt?: WriteReceipt): Session {
    const { sessionId, message, attachmentCount = 0, workflow, profile, visitor, forceStatus, tenantKey } = params;
    const lastMessage = message || (attachmentCount > 1 ? `[图片×${attachmentCount}]` : attachmentCount === 1 ? '[图片]' : '');
    const now = new Date().toISOString();
    const current = this.sessions.get(sessionId);
    const nextProfile = profile || current?.profile || null;
    const nextVisitor = visitor || current?.visitor || inferVisitorFromSessionId(sessionId);
    const status = forceStatus || resolveSessionStatus(current, workflow);
    // 与工作台「急」同一规则（@assistflow/shared 的 isUrgentSession）：有关联跟进事项看它的优先级，
    // 否则看访客这句话是否明确催促。以前所有转人工会话一律 high，大厅排序和「高优先级」统计都失真。
    const priority = isUrgentSession({ lastMessage: message, workflow }) ? 'high' : 'normal';
    const inquiryId = workflow.inquiry?.id || current?.inquiryId || extractInquiryId(message) || null;
    const displayName = this.buildDisplayName(sessionId, inquiryId, nextProfile, nextVisitor);
    const prevTags = current?.tags ? [...current.tags] : [];
    const prevAutoIntents = current?.autoTaggedIntents ? [...current.autoTaggedIntents] : [];
    const autoTag = autoTagForIntent(workflow.intent);
    let nextTags = prevTags;
    let nextAutoIntents = prevAutoIntents;
    if (autoTag && !prevAutoIntents.includes(workflow.intent)) {
      nextAutoIntents = [...prevAutoIntents, workflow.intent];
      if (!hasSessionTag(prevTags, autoTag) && prevTags.length < LIMITS.MAX_SESSION_TAGS) {
        nextTags = [...prevTags, autoTag];
      }
    }
    const session: Session = {
      sessionId,
      displayName,
      profile: nextProfile,
      visitor: nextVisitor,
      status,
      priority,
      lastMessage,
      lastIntent: workflow.intent,
      sentiment: workflow.sentiment,
      needHuman: workflow.needHuman,
      reason: workflow.reason,
      inquiryId,
      ticketId: workflow.ticket?.id || current?.ticketId || null,
      assignedAgentId: status === 'assigned' ? current?.assignedAgentId || null : null,
      assignedAgentName: status === 'assigned' ? current?.assignedAgentName || null : null,
      assignedAt: status === 'assigned' ? current?.assignedAt || now : null,
      workflow,
      createdAt: current?.createdAt || now,
      updatedAt: now,
      ...(current?.resolvedAt && status === 'closed' ? { resolvedAt: current.resolvedAt } : {}),
      ...(nextTags.length || current?.tags ? { tags: nextTags } : {}),
      ...(nextAutoIntents.length ? { autoTaggedIntents: nextAutoIntents } : {}),
      ...(current?.notes?.length ? { notes: current.notes } : {}),
      ...(current?.csat ? { csat: current.csat } : {}),
      // 会话建立时绑定租户，之后不随消息改写（防止拿别的租户 siteKey 把会话「搬走」）
      tenantKey: current?.tenantKey ?? tenantKey ?? null,
    };
    return this.setSession(session, receipt);
  }

  updateTags(sessionId: string, tags: string[], receipt?: WriteReceipt): Session | null {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    const normalized = normalizeSessionTags(tags);
    return this.setSession({
      ...session,
      tags: normalized,
      updatedAt: new Date().toISOString(),
    }, receipt);
  }

  addNote(
    sessionId: string,
    input: { agentId: string; agentName: string; text: string },
    receipt?: WriteReceipt,
  ): { session: Session; note: SessionNote } | null {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    const now = new Date().toISOString();
    const note: SessionNote = {
      id: randomUUID(),
      agentId: input.agentId,
      agentName: input.agentName,
      text: input.text.trim().slice(0, LIMITS.MAX_SESSION_NOTE_LENGTH),
      createdAt: now,
    };
    const nextNotes = [...(session.notes || []), note].slice(-LIMITS.MAX_SESSION_NOTES);
    const updated = this.setSession({
      ...session,
      notes: nextNotes,
      updatedAt: now,
    }, receipt);
    return { session: updated, note };
  }

  deleteNote(
    sessionId: string,
    noteId: string,
    agent: { id: string; role: string },
    receipt?: WriteReceipt,
  ): { status: 'ok'; session: Session } | { status: 'not_found' | 'forbidden' } {
    const session = this.sessions.get(sessionId);
    if (!session || !session.notes?.length) return { status: 'not_found' };
    const note = session.notes.find((item) => item.id === noteId);
    if (!note) return { status: 'not_found' };
    if (agent.role !== 'admin' && note.agentId !== agent.id) {
      return { status: 'forbidden' };
    }
    const nextNotes = session.notes.filter((item) => item.id !== noteId);
    const updated = this.setSession({
      ...session,
      notes: nextNotes,
      updatedAt: new Date().toISOString(),
    }, receipt);
    return { status: 'ok', session: updated };
  }

  submitCsat(
    sessionId: string,
    input: { score: CsatScore; comment?: string },
    receipt?: WriteReceipt,
  ):
    | { status: 'ok'; session: Session; csat: SessionCsat }
    | { status: 'not_found' | 'not_closed' | 'already_rated'; csat?: SessionCsat | null } {
    const session = this.sessions.get(sessionId);
    if (!session) return { status: 'not_found' };
    if (session.status !== 'closed') return { status: 'not_closed' };
    if (session.csat) return { status: 'already_rated', csat: session.csat };
    const ratedAt = new Date().toISOString();
    const comment = input.comment?.trim().slice(0, LIMITS.MAX_CSAT_COMMENT_LENGTH);
    const csat: SessionCsat = {
      score: input.score,
      ...(comment ? { comment } : {}),
      ratedAt,
      agentId: session.assignedAgentId ?? null,
      agentName: session.assignedAgentName ?? null,
    };
    const updated = this.setSession({
      ...session,
      csat,
      updatedAt: ratedAt,
    }, receipt);
    return { status: 'ok', session: updated, csat };
  }

  syncFromTicket(ticket: Ticket, receipt: WriteReceipt, agent: { id: string; name: string }, statusChanged = true): Session | null {
    const session = this.sessions.get(ticket.sessionId);
    if (!session) return null;
    if (!statusChanged) {
      return this.setSession({
        ...session, ticketId: ticket.id, priority: ticket.priority,
        workflow: session.workflow ? { ...session.workflow, ticket } : session.workflow,
        updatedAt: new Date().toISOString(),
      }, receipt);
    }
    const isResolved = ticket.status === 'resolved';
    const nextSession: Session = {
      ...session,
      status: isResolved ? 'closed' : ticket.status === 'processing' ? 'assigned' : session.status,
      ...(ticket.status === 'processing' && !session.assignedAgentId
        ? { assignedAgentId: agent.id, assignedAgentName: agent.name }
        : {}),
      assignedAt: isResolved
        ? null
        : ticket.status === 'processing'
          ? session.assignedAt || new Date().toISOString()
          : session.assignedAt,
      priority: ticket.priority,
      needHuman: isResolved ? false : session.needHuman,
      reason: ticket.resolution || session.reason,
      ticketId: ticket.id,
      workflow: session.workflow
        ? {
            ...session.workflow,
            needHuman: isResolved ? false : session.workflow.needHuman,
            reason: ticket.resolution || session.workflow.reason,
            ticket,
          }
        : session.workflow,
      resolvedAt: isResolved ? ticket.resolvedAt : session.resolvedAt,
      updatedAt: new Date().toISOString(),
    };
    return this.setSession(nextSession, receipt);
  }

  createEmptySession(sessionId: string): Session {
    const now = new Date().toISOString();
    return {
      sessionId,
      displayName: this.buildDisplayName(sessionId, null, null, inferVisitorFromSessionId(sessionId)),
      profile: null,
      visitor: inferVisitorFromSessionId(sessionId),
      status: 'bot',
      priority: 'normal',
      lastMessage: '',
      lastIntent: 'general',
      sentiment: 'neutral',
      needHuman: false,
      reason: '',
      inquiryId: null,
      ticketId: null,
      assignedAgentId: null,
      assignedAgentName: null,
      workflow: null,
      createdAt: now,
      updatedAt: now,
    };
  }

  buildDisplayName(
    sessionId: string,
    inquiryId: string | null,
    profile: Profile | null,
    visitor: VisitorInfo | null
  ): string {
    if (profile?.name) return profile.name;
    if (visitor?.code) return `访客 ${visitor.code}`;
    if (inquiryId) return `咨询 ${inquiryId}`;
    const suffix =
      sessionId.replace(/[^a-z0-9]/gi, '').slice(-4).toUpperCase() ||
      String(this.sessions.size + 1).padStart(2, '0');
    return `访客 ${suffix}`;
  }

  getSessionsPayload(agent?: { id: string; role: string }): { sessions: SessionSummary[] } {
    const all = [...this.sessions.values()];
    const scoped = agent ? all.filter((session) => this.canView(session, agent)) : all;
    return {
      sessions: scoped.sort(sortSessions).map((session) => ({
        ...session,
        ...(this.summaries.get(session.sessionId) ?? summarizeMessages([])),
      })),
    };
  }

  filterPayloadForAgent(
    payload: { sessions: SessionSummary[] },
    agent: { id: string; role: string }
  ): { sessions: SessionSummary[] } {
    if (agent.role === 'admin') return payload;
    return { sessions: payload.sessions.filter((session) => this.canView(session, agent)) };
  }

  getSessionPayload(sessionId: string): { session: Session | null; messages: Message[] } {
    return {
      session: this.sessions.get(sessionId) || null,
      messages: this.conversations.get(sessionId)?.slice(-LIMITS.MAX_MESSAGES_PER_SESSION) || [],
    };
  }
}

function resolveSessionStatus(current: Session | undefined, workflow: Workflow): Session['status'] {
  if (current?.status === 'closed') return workflow.needHuman ? 'waiting_human' : 'bot';
  if (current?.status === 'assigned') return 'assigned';
  if (workflow.needHuman) return 'waiting_human';
  return current?.status || 'bot';
}

function sortSessions(a: Session, b: Session): number {
  const priorityRank: Record<string, number> = { high: 0, normal: 1 };
  const statusRank: Record<string, number> = { waiting_human: 0, bot: 1, assigned: 2, closed: 3 };
  const rankA = priorityRank[a.priority] ?? 1;
  const rankB = priorityRank[b.priority] ?? 1;
  if (rankA !== rankB) return rankA - rankB;
  const statusA = statusRank[a.status] ?? 9;
  const statusB = statusRank[b.status] ?? 9;
  if (statusA !== statusB) return statusA - statusB;
  return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
}

/**
 * 写入时把键挪到 Map 末尾，让插入顺序 = 最近使用顺序。
 * Map.set 覆盖已有键不会改变顺序，纯 set 会让 trimMap 淘汰「最早创建」而非「最久未用」的会话：
 * 一个聊了一上午的老会话会被刚进来的新访客挤出内存。
 */
function touch<K, V>(map: Map<K, V>, key: K, value: V) {
  map.delete(key);
  map.set(key, value);
}

/** 纯内存模式只保留最近使用的 N 条会话。 */
function trimMap<K, V>(map: Map<K, V>, maxEntries: number) {
  while (map.size > maxEntries) {
    const firstKey = map.keys().next().value as K;
    map.delete(firstKey);
  }
}
