import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import type { Session, Ticket } from '@assistflow/shared';
import type { AuthenticatedAgent } from '../auth/auth.service.js';
import { SessionsService } from '../sessions/sessions.service.js';
import { SseService } from '../sse/sse.service.js';
import type { WriteReceipt } from '../store/store.js';
import { TicketsService } from '../tickets/tickets.service.js';

@Injectable()
export class SessionTicketService {
  constructor(
    private readonly sessions: SessionsService,
    private readonly tickets: TicketsService,
    private readonly sse: SseService
  ) {}

  notify(sessionId: string): void {
    this.sse.notifySession(sessionId, this.sessions.getSessionPayload(sessionId));
    this.sse.notifyQueue(this.sessions.getSessionsPayload());
  }

  /** 仅客服可见字段变更（标签、内部备注）：只刷新工作台队列，不向访客推送多余 SSE 事件。 */
  notifyQueue(): void {
    this.sse.notifyQueue(this.sessions.getSessionsPayload());
  }

  resolvedTicketsForSession(sessionId: string): Ticket[] {
    return this.tickets.all.filter((t) => t.sessionId === sessionId && t.status === 'resolved');
  }

  resolveSessionTickets(sessionId: string, resolution: string, receipt?: WriteReceipt): Ticket[] {
    return this.tickets.resolveForSession(sessionId, resolution, receipt);
  }

  advanceTicketOnFirstReply(sessionId: string, receipt?: WriteReceipt): Ticket | null {
    return this.tickets.moveOpenToProcessing(sessionId, receipt);
  }

  withOwner(ticket: Ticket): Ticket {
    const session = this.sessions.get(ticket.sessionId);
    return {
      ...ticket,
      ownerAgentId: session?.assignedAgentId ?? null,
      ownerAgentName: session?.assignedAgentName ?? null,
    };
  }

  canOperate(ticket: Ticket, agent: AuthenticatedAgent): boolean {
    if (agent.role === 'admin') return true;
    // 找不到源会话时无法确认归属，不能把它当成公共工单。
    const session = this.sessions.get(ticket.sessionId);
    return !!session && (!session.assignedAgentId || session.assignedAgentId === agent.id);
  }

  assertCanOperate(ticket: Ticket, agent: AuthenticatedAgent): void {
    if (!this.canOperate(ticket, agent)) {
      throw new ForbiddenException({ error: 'ticket belongs to another agent' });
    }
  }

  ensureSessionMessages(ticket: Ticket): Promise<void> {
    return this.sessions.ensureMessages(ticket.sessionId);
  }

  assertLatestMessage(ticket: Ticket, expected: unknown): void {
    const latest = this.sessions.getMessages(ticket.sessionId).at(-1)?.id ?? null;
    if ((expected ?? null) !== latest) {
      throw new ConflictException({ error: '会话有新消息，请查看后重新确认' });
    }
  }

  syncTicketToSession(ticket: Ticket, receipt: WriteReceipt, agent: AuthenticatedAgent, statusChanged = true): Session | null {
    if (ticket.status === 'resolved') {
      const remaining = this.tickets.all.find(t => t.sessionId === ticket.sessionId && t.status !== 'resolved');
      if (remaining) return this.sessions.syncFromTicket(remaining, receipt, agent, false);
    }
    return this.sessions.syncFromTicket(ticket, receipt, agent, statusChanged);
  }
}
