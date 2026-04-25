import { LIMITS } from '@assistflow/shared';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Req,
  Sse,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle, Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { CsatScore, Message, Session } from '@assistflow/shared';
import { Observable, filter, map } from 'rxjs';
import { AgentAuthGuard } from '../auth/auth.guard.js';
import { AuthService, type AuthenticatedAgent } from '../auth/auth.service.js';
import { MetricsService } from '../metrics/metrics.service.js';
import { normalizeAttachments, normalizeProfile } from '../common/normalize.js';
import { REVOKED_EVENT, SseService, type SseMessage } from '../sse/sse.service.js';
import { SessionAccessGuard, type SessionAccess } from './session-access.guard.js';
import { toVisitorCsat, toVisitorPayload, toVisitorSession } from './visitor-view.js';
import { SessionTicketService } from '../workflow/session-ticket.service.js';
import { SessionsService } from './sessions.service.js';
import { AgentAuditService } from '../agent/audit.js';
import { createWriteReceipt, saveWarning } from '../store/store.js';

@Controller('api/sessions')
export class SessionsController {
  constructor(
    private readonly sessions: SessionsService,
    private readonly workflow: SessionTicketService,
    private readonly metrics: MetricsService,
    private readonly sse: SseService,
    private readonly auth: AuthService,
    private readonly agentAudit: AgentAuditService,
  ) {}

  @UseGuards(AgentAuthGuard)
  @Get()
  listSessions(@Req() req: any) {
    return this.sessions.getSessionsPayload(req.agent as AuthenticatedAgent);
  }

  /**
   * 接待大厅实时队列。每条推送前按「当前」账号复核（见 SseService.live）：
   * 停用 / 删除 / 改密码后发 revoked 并断开；降级后发 role 事件并立即按新权限重推一次快照，
   * 之后只能收到自己能看的会话（不再收到别人名下的会话）。
   */
  @UseGuards(AgentAuthGuard)
  @Sse('events')
  queueEvents(@Req() req: any) {
    const agent = req.agent as AuthenticatedAgent;
    return this.sse.live(this.sse.queueStream(this.sessions.getSessionsPayload(agent)), {
      initial: agent,
      recheck: () => this.auth.revalidate(agent),
      changes$: this.accountChanges(agent.id),
      project: (event, current) =>
        event.type === 'sessions'
          ? { type: 'sessions', data: this.sessions.filterPayloadForAgent(event.data as { sessions: any[] }, current) }
          : event,
      onRoleChange: (current) => ({ type: 'sessions', data: this.sessions.getSessionsPayload(current) }),
    });
  }

  private accountChanges(agentId: string) {
    return this.auth.changes$.pipe(filter((change) => change.id === agentId));
  }

  @UseGuards(AgentAuthGuard)
  @Get(':sessionId/agent-audit')
  async agentAuditLog(@Param('sessionId') sessionId: string, @Req() req: any) {
    const agent = req.agent as AuthenticatedAgent;
    const { session } = await this.sessions.loadDetail(sessionId);
    if (!session) throw new NotFoundException({ error: 'session not found' });
    if (!this.sessions.canView(session, agent)) {
      throw new ForbiddenException({ error: 'session is handled by another agent' });
    }
    return { entries: await this.agentAudit.forSession(sessionId) };
  }

  @UseGuards(SessionAccessGuard)
  @Get(':sessionId')
  async getSession(@Param('sessionId') sessionId: string, @Req() req: any) {
    const { agent } = req.sessionAccess as SessionAccess;
    const { messages } = await this.sessions.loadDetail(sessionId);
    const session = this.sessions.get(sessionId);
    if (!session) throw new NotFoundException({ error: 'session not found' });
    if (agent) this.assertOwnerOrUnassigned(session, agent);
    const payload = { session, messages };
    return agent ? payload : toVisitorPayload(payload);
  }

  /**
   * 单会话实时消息。准入在 SessionAccessGuard 里做（非 200 状态码，EventSource 不会死循环重连）。
   * 客服连接每条推送前复核：账号失效发 revoked{account_changed}；会话被别的客服认领、
   * 当前客服已无权查看时发 revoked{session_reassigned} 并断开，之后的消息不会再推给他。
   * 访客连接只下发白名单字段（visitor-view.ts）。
   */
  @UseGuards(SessionAccessGuard)
  @Sse(':sessionId/events')
  sessionEvents(@Param('sessionId') sessionId: string, @Req() req: any): Observable<SseMessage> {
    const { agent } = req.sessionAccess as SessionAccess;
    const source$ = this.sse.sessionStream(sessionId, this.sessions.getSessionPayload(sessionId));
    if (!agent) {
      return source$.pipe(
        map((event) =>
          event.type === 'session'
            ? { type: 'session', data: toVisitorPayload(event.data as { session: Session | null; messages: Message[] }) }
            : event
        )
      );
    }
    return this.sse.live(source$, {
      initial: agent,
      recheck: () => this.auth.revalidate(agent),
      changes$: this.accountChanges(agent.id),
      project: (event, current) => {
        if (event.type !== 'session') return event;
        const session = (event.data as { session: Session | null })?.session ?? this.sessions.get(sessionId);
        if (session && !this.sessions.canView(session, current)) {
          return {
            type: REVOKED_EVENT,
            data: {
              reason: 'session_reassigned',
              assignedAgentId: session.assignedAgentId ?? null,
              assignedAgentName: session.assignedAgentName ?? null,
            },
          };
        }
        return event;
      },
    });
  }

  @UseGuards(AgentAuthGuard)
  @Post(':sessionId/resolve')
  async resolveSession(@Param('sessionId') sessionId: string, @Body() body: any, @Req() req: any) {
    await this.sessions.ensureMessages(sessionId);
    const session = this.sessions.get(sessionId);
    const resolution = String(body?.resolution || '人工客服已标记解决').trim().slice(0, 120);
    if (!session) throw new NotFoundException({ error: 'session not found' });
    const agent = req.agent as AuthenticatedAgent;
    this.assertOwnerOrUnassigned(session, agent);
    if (session.status === 'closed') {
      return {
        session,
        tickets: this.workflow.resolvedTicketsForSession(sessionId),
        metrics: this.metrics.buildMetrics(agent),
      };
    }
    if (body?.expectedLastMessageId !== undefined &&
        body.expectedLastMessageId !== (this.sessions.getMessages(sessionId).at(-1)?.id ?? null)) {
      throw new ConflictException({ error: '会话有新消息，请查看后重新确认' });
    }
    const receipt = createWriteReceipt();
    const resolvedTickets = this.workflow.resolveSessionTickets(sessionId, resolution, receipt);
    const updatedSession: Session = {
      ...session,
      status: 'closed',
      needHuman: false,
      reason: resolution,
      workflow: session.workflow
        ? {
            ...session.workflow,
            needHuman: false,
            reason: resolution,
            ticket: resolvedTickets[0] || session.workflow.ticket || null,
          }
        : session.workflow,
      resolvedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    this.sessions.setSession(updatedSession, receipt);
    this.workflow.notify(sessionId);
    return {
      session: updatedSession,
      tickets: resolvedTickets,
      saveWarning: await saveWarning(receipt),
      metrics: this.metrics.buildMetrics(agent),
    };
  }

  @UseGuards(AgentAuthGuard)
  @Post(':sessionId/messages')
  async postMessage(@Param('sessionId') sessionId: string, @Body() body: any, @Req() req: any) {
    const actor = body?.actor === 'customer' ? 'customer' : 'agent';
    await this.sessions.ensureMessages(sessionId);
    const session = this.sessions.get(sessionId);
    const content = String(body?.content || '').trim();
    const agent = req.agent as AuthenticatedAgent;
    const attachments = normalizeAttachments(body?.attachments);
    if (!session) throw new NotFoundException({ error: 'session not found' });
    if (!content && attachments.length === 0) {
      throw new BadRequestException({ error: 'content or attachments required' });
    }
    if (actor === 'customer') {
      throw new BadRequestException({ error: 'customer messages must use /api/chat' });
    }
    const isAdmin = agent.role === 'admin';
    if (session.assignedAgentId && session.assignedAgentId !== agent.id && !isAdmin) {
      throw new ConflictException({
        error: 'session is assigned to another agent',
        assignedAgentId: session.assignedAgentId,
        assignedAgentName: session.assignedAgentName,
      });
    }
    const currentMessages = this.sessions.getMessages(sessionId);
    const clientMessageId = body?.clientMessageId ?? null;
    if (clientMessageId !== null) {
      if (typeof clientMessageId !== 'string' || !clientMessageId.trim() || clientMessageId.length > 64) {
        throw new BadRequestException({ error: '消息编号无效' });
      }
      // 归属检查后再核对回执；重试不能重新认领或打开已解决的会话。
      const previous = currentMessages.find(m => m.actor === 'agent' && m.agentId === agent.id && m.clientMessageId === clientMessageId);
      if (previous) {
        if (previous.content !== content || previous.attachments.length !== attachments.length ||
            attachments.some((item, i) => previous.attachments[i].dataUrl !== item.dataUrl || previous.attachments[i].name !== item.name)) {
          throw new ConflictException({ error: '消息编号已用于其他内容，请核对已发送记录' });
        }
        return { session, messages: currentMessages.slice(-LIMITS.MAX_MESSAGES_PER_SESSION) };
      }
    }
    const nextMessages = this.sessions.appendMessages(
      currentMessages,
      this.sessions.createMessage({
        role: 'assistant',
        actor: 'agent',
        clientMessageId,
        content,
        agentId: agent.id,
        agentName: agent.name,
        agentRole: agent.role,
        attachments,
      })
    );
    const receipt = createWriteReceipt();
    const linkedTicket = this.workflow.advanceTicketOnFirstReply(sessionId, receipt);
    const updatedSession: Session = {
      ...session,
      status: 'assigned',
      assignedAgentId: session.assignedAgentId || agent.id,
      assignedAgentName: session.assignedAgentName || agent.name,
      // 接管计时起点：首次接管时写入，后续客服回复以消息时间为准（见 humanIdleMs）
      assignedAt: session.assignedAt || new Date().toISOString(),
      lastMessage: content || (attachments.length > 1 ? `[图片×${attachments.length}]` : '[图片]'),
      ticketId: linkedTicket?.id || session.ticketId,
      workflow: session.workflow
        ? {
            ...session.workflow,
            ticket: linkedTicket || session.workflow.ticket || null,
          }
        : session.workflow,
      updatedAt: new Date().toISOString(),
    };
    this.sessions.setConversation(sessionId, nextMessages, receipt);
    this.sessions.setSession(updatedSession, receipt);
    this.workflow.notify(sessionId);
    return { session: updatedSession, messages: nextMessages.slice(-LIMITS.MAX_MESSAGES_PER_SESSION), saveWarning: await saveWarning(receipt) };
  }

  @UseGuards(AgentAuthGuard)
  @Post(':sessionId/profile')
  async setProfile(@Param('sessionId') sessionId: string, @Body() body: any, @Req() req: any) {
    const profile = normalizeProfile(body);
    await this.sessions.ensureMessages(sessionId);
    const current = this.sessions.get(sessionId);
    if (!current) throw new NotFoundException({ error: 'session not found' });
    const agent = req.agent as AuthenticatedAgent;
    this.assertOwnerOrUnassigned(current, agent);
    const updatedSession: Session = {
      ...current,
      profile,
      displayName: this.sessions.buildDisplayName(
        sessionId,
        current?.inquiryId ?? null,
        profile,
        current?.visitor ?? null
      ),
      updatedAt: new Date().toISOString(),
    };
    this.sessions.setSession(updatedSession);
    this.workflow.notify(sessionId);
    return { session: updatedSession };
  }

  /** 更新会话标签（仅客服可见，持久化并实时推送至队列与详情）。 */
  @UseGuards(AgentAuthGuard)
  @Put(':sessionId/tags')
  async updateTags(@Param('sessionId') sessionId: string, @Body() body: any, @Req() req: any) {
    if (!Array.isArray(body?.tags)) {
      throw new BadRequestException({ error: 'tags must be an array' });
    }
    const seen = new Set<string>();
    const cleaned: string[] = [];
    for (const raw of body.tags) {
      if (typeof raw !== 'string') {
        throw new BadRequestException({ error: 'invalid tag value' });
      }
      const tag = raw.trim().replace(/\s+/g, ' ');
      if (!tag) continue;
      if (tag.length > LIMITS.MAX_SESSION_TAG_LENGTH) {
        throw new BadRequestException({ error: `单个标签最多 ${LIMITS.MAX_SESSION_TAG_LENGTH} 个字符` });
      }
      const key = tag.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      cleaned.push(tag);
      if (cleaned.length > LIMITS.MAX_SESSION_TAGS) {
        throw new BadRequestException({ error: `最多添加 ${LIMITS.MAX_SESSION_TAGS} 个标签` });
      }
    }
    const current = await this.sessions.loadSession(sessionId);
    if (!current) throw new NotFoundException({ error: 'session not found' });
    const agent = req.agent as AuthenticatedAgent;
    this.assertOwnerOrUnassigned(current, agent);
    const receipt = createWriteReceipt();
    const updated = this.sessions.updateTags(sessionId, cleaned, receipt)!;
    this.workflow.notifyQueue();
    return { session: updated, saveWarning: await saveWarning(receipt) };
  }

  /** 添加会话内部备注（仅客服可见，访客接口绝不下发）。 */
  @UseGuards(AgentAuthGuard)
  @Post(':sessionId/notes')
  async addNote(@Param('sessionId') sessionId: string, @Body() body: any, @Req() req: any) {
    if (typeof body?.text !== 'string') {
      throw new BadRequestException({ error: '备注内容不能为空' });
    }
    const text = body.text.trim();
    if (!text) {
      throw new BadRequestException({ error: '备注内容不能为空' });
    }
    if (text.length > LIMITS.MAX_SESSION_NOTE_LENGTH) {
      throw new BadRequestException({ error: `备注内容最多 ${LIMITS.MAX_SESSION_NOTE_LENGTH} 字` });
    }
    const current = await this.sessions.loadSession(sessionId);
    if (!current) throw new NotFoundException({ error: 'session not found' });
    const agent = req.agent as AuthenticatedAgent;
    this.assertOwnerOrUnassigned(current, agent);
    const receipt = createWriteReceipt();
    const added = this.sessions.addNote(sessionId, { agentId: agent.id, agentName: agent.name, text }, receipt)!;
    this.workflow.notifyQueue();
    return { session: added.session, note: added.note, saveWarning: await saveWarning(receipt) };
  }

  /** 删除会话内部备注（仅备注作者或管理员可删）。 */
  @UseGuards(AgentAuthGuard)
  @Delete(':sessionId/notes/:noteId')
  async deleteNote(
    @Param('sessionId') sessionId: string,
    @Param('noteId') noteId: string,
    @Req() req: any,
  ) {
    const current = await this.sessions.loadSession(sessionId);
    if (!current) throw new NotFoundException({ error: 'session not found' });
    const agent = req.agent as AuthenticatedAgent;
    this.assertOwnerOrUnassigned(current, agent);
    const receipt = createWriteReceipt();
    const result = this.sessions.deleteNote(sessionId, noteId, agent, receipt);
    if (result.status !== 'ok') {
      if (result.status === 'forbidden') throw new ForbiddenException({ error: '只能删除自己添加的备注' });
      throw new NotFoundException({ error: 'note not found' });
    }
    this.workflow.notifyQueue();
    return { session: result.session, deleted: true, saveWarning: await saveWarning(receipt) };
  }

  /** 访客满意度评价（仅携带有效访客令牌的本人可在会话结束后提交一次）。 */
  @SkipThrottle({ login: true })
  @UseGuards(ThrottlerGuard)
  @Throttle({ chat: { ttl: 60000, limit: 20 } })
  @Post(':sessionId/csat')
  async submitCsat(@Param('sessionId') sessionId: string, @Body() body: any, @Req() req: any) {
    const token = req.headers['x-visitor-token'] as string | undefined;
    if (!this.auth.verifyVisitorToken(token, sessionId)) {
      throw new ForbiddenException({ error: 'visitor_token_required', detail: '提交评价需要出示当前会话的访客令牌' });
    }
    const rawScore = body?.score;
    if (typeof rawScore !== 'number' || !Number.isInteger(rawScore) || rawScore < 1 || rawScore > 5) {
      throw new BadRequestException({ error: 'invalid_csat_score', detail: '评分必须为 1 到 5 的整数' });
    }
    if (body?.comment !== undefined && body?.comment !== null && typeof body.comment !== 'string') {
      throw new BadRequestException({ error: 'invalid_csat_comment', detail: '评价内容格式无效' });
    }
    const comment = typeof body?.comment === 'string' ? body.comment.trim() : '';
    if (comment.length > LIMITS.MAX_CSAT_COMMENT_LENGTH) {
      throw new BadRequestException({
        error: 'csat_comment_too_long',
        detail: `评价内容最多 ${LIMITS.MAX_CSAT_COMMENT_LENGTH} 字`,
      });
    }
    const headerSiteKey = String((req.headers['x-site-key'] as string) || '').trim();
    const bodySiteKey = String(body?.siteKey || '').trim();
    if (headerSiteKey && bodySiteKey && headerSiteKey !== bodySiteKey) {
      throw new ForbiddenException({ error: 'session_tenant_mismatch' });
    }
    // submitCsat 后会调 workflow.notify 推 session SSE，需确保冷会话消息已在缓存中，避免推送空消息数组。
    await this.sessions.loadDetail(sessionId);
    const current = this.sessions.get(sessionId);
    if (!current) throw new NotFoundException({ error: 'session not found' });
    const siteKey = headerSiteKey || bodySiteKey;
    if (siteKey && current.tenantKey && current.tenantKey !== siteKey) {
      throw new ForbiddenException({ error: 'session_tenant_mismatch' });
    }
    const receipt = createWriteReceipt();
    const result = this.sessions.submitCsat(sessionId, { score: rawScore as CsatScore, comment }, receipt);
    if (result.status !== 'ok') {
      if (result.status === 'not_found') throw new NotFoundException({ error: 'session not found' });
      if (result.status === 'not_closed') {
        throw new ConflictException({ error: 'session_not_closed', detail: '仅可在会话结束后提交满意度评价' });
      }
      throw new ConflictException({
        error: 'csat_already_submitted',
        detail: '该会话已完成满意度评价',
        csat: toVisitorCsat(result.csat),
      });
    }
    this.workflow.notify(sessionId);
    return {
      session: toVisitorSession(result.session),
      csat: toVisitorCsat(result.csat),
      saveWarning: await saveWarning(receipt),
    };
  }

  /**
   * 会话级操作（标记解决 / 改资料）的归属判定，与工单侧 assertCanOperate 保持一致：
   * 管理员全部可操作；普通客服可操作「自己的 + 尚未认领」的会话。
   * 之前要求必须已归属自己，导致接待大厅里等人工的会话普通客服既不能先补资料也不能直接关闭。
   */
  private assertOwnerOrUnassigned(session: Session, agent: AuthenticatedAgent) {
    if (agent.role === 'admin') return;
    if (session.assignedAgentId && session.assignedAgentId !== agent.id) {
      throw new ForbiddenException({ error: 'session is handled by another agent' });
    }
  }
}
