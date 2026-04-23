import { randomUUID } from 'node:crypto';
import { Injectable, OnModuleInit } from '@nestjs/common';
import { LIMITS, TICKET_TRANSITIONS, isUrgentText } from '@assistflow/shared';
import type { Inquiry, Ticket } from '@assistflow/shared';
import { extractInquiryId } from '../rules/rules.js';
import type { WriteReceipt } from '../store/store.js';
import { StoreService } from '../store/store.service.js';

@Injectable()
export class TicketsService implements OnModuleInit {
  private readonly tickets: Ticket[] = [];
  private readonly ticketById = new Map<string, Ticket>();
  private readonly ticketsBySession = new Map<string, Set<Ticket>>();

  constructor(private readonly store: StoreService) {}

  async onModuleInit() {
    await this.store.whenReady;
    for (const ticket of this.store.getPersisted().tickets) {
      this.insertTicket(ticket);
    }
  }

  private insertTicket(ticket: Ticket): void {
    this.tickets.push(ticket);
    this.ticketById.set(ticket.id, ticket);
    const set = this.ticketsBySession.get(ticket.sessionId);
    if (set) {
      set.add(ticket);
    } else {
      this.ticketsBySession.set(ticket.sessionId, new Set([ticket]));
    }
  }

  private evictOldest(): void {
    const oldest = this.tickets.shift();
    if (!oldest) return;
    this.ticketById.delete(oldest.id);
    const set = this.ticketsBySession.get(oldest.sessionId);
    if (set) {
      set.delete(oldest);
      if (set.size === 0) this.ticketsBySession.delete(oldest.sessionId);
    }
  }

  list(): Ticket[] {
    return this.tickets.slice().reverse();
  }

  get all(): Ticket[] {
    return this.tickets;
  }

  findById(ticketId: string): Ticket | undefined {
    return this.ticketById.get(ticketId);
  }

  getLatestForSession(sessionId: string): Ticket | null {
    const set = this.ticketsBySession.get(sessionId);
    if (!set || set.size === 0) return null;
    return [...set].reduce((latest, t) =>
      new Date(t.updatedAt) > new Date(latest.updatedAt) ? t : latest
    );
  }

  canTransition(currentStatus: string, nextStatus: string): boolean {
    return TICKET_TRANSITIONS[currentStatus]?.includes(nextStatus) ?? false;
  }

  create(params: {
    sessionId: string;
    message: string;
    intent: string;
    reason: string;
    inquiry: Inquiry | null;
  }, receipt?: WriteReceipt): Ticket {
    const { sessionId, message, intent, reason, inquiry } = params;
    const inquiryId = inquiry?.id || extractInquiryId(message) || null;
    const set = this.ticketsBySession.get(sessionId);
    const existingTicket =
      (set &&
        [...set].find(
          (ticket) => ticket.status === 'open' && ticket.intent === intent && ticket.inquiryId === inquiryId
        )) ||
      undefined;

    if (existingTicket) {
      existingTicket.lastMessage = message;
      existingTicket.reason = reason;
      existingTicket.updatedAt = new Date().toISOString();
      this.save(existingTicket, receipt);
      return existingTicket;
    }

    // 与工作台接待大厅的「急」共用同一份词表（@assistflow/shared 的 URGENT_KEYWORDS）
    const priority = isUrgentText(message) ? 'high' : 'normal';
    const ticket: Ticket = {
      id: `T-${randomUUID().slice(0, 8).toUpperCase()}`,
      sessionId,
      status: 'open',
      priority,
      intent,
      reason,
      inquiryId,
      lastMessage: message,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    this.insertTicket(ticket);
    // 列表、去重和会话结案共用这些索引。持久化模式下不能把在办工单挤出索引。
    if (!this.store.enabled) {
      while (this.tickets.length > LIMITS.MAX_TICKETS) this.evictOldest();
    }
    this.save(ticket, receipt);
    return ticket;
  }

  private save(ticket: Ticket, receipt?: WriteReceipt) {
    const write = this.store.saveTicket(ticket, receipt);
    receipt?.writes.push(write);
  }

  update(
    ticket: Ticket,
    updates: { status?: string; priority?: string; resolution?: unknown } = {},
    receipt?: WriteReceipt
  ): Ticket {
    const now = new Date().toISOString();
    if (updates.status) ticket.status = updates.status as Ticket['status'];
    if (updates.priority) ticket.priority = updates.priority as Ticket['priority'];
    if (typeof updates.resolution === 'string' && updates.resolution.trim()) {
      ticket.resolution = updates.resolution.trim().slice(0, 120);
    }
    ticket.updatedAt = now;
    if (ticket.status === 'processing' && !ticket.acceptedAt) ticket.acceptedAt = now;
    if (ticket.status === 'resolved') ticket.resolvedAt = ticket.resolvedAt || now;
    this.save(ticket, receipt);
    return ticket;
  }

  addNote(ticket: Ticket, note: { agentId: string; agentName: string; text: string }, receipt?: WriteReceipt): Ticket {
    const entry = {
      id: randomUUID(),
      agentId: note.agentId,
      agentName: note.agentName,
      text: note.text.trim().slice(0, 500),
      createdAt: new Date().toISOString(),
    };
    ticket.notes = [...(ticket.notes || []), entry].slice(-50);
    ticket.updatedAt = entry.createdAt;
    this.save(ticket, receipt);
    return ticket;
  }

  moveOpenToProcessing(sessionId: string, receipt?: WriteReceipt): Ticket | null {
    const set = this.ticketsBySession.get(sessionId);
    const ticket = (set && [...set].find((item) => item.status === 'open')) ?? null;
    if (!ticket) return null;
    return this.update(ticket, { status: 'processing' }, receipt);
  }

  resolveForSession(sessionId: string, resolution: string, receipt?: WriteReceipt): Ticket[] {
    const set = this.ticketsBySession.get(sessionId) ?? new Set<Ticket>();
    return [...set]
      .filter((ticket) => ticket.status !== 'resolved')
      .map((ticket) => this.update(ticket, { status: 'resolved', resolution }, receipt));
  }
}
