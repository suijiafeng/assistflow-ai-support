import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AgentAuthGuard } from '../auth/auth.guard.js';
import type { AuthenticatedAgent } from '../auth/auth.service.js';
import { MetricsService } from '../metrics/metrics.service.js';
import { SessionTicketService } from '../workflow/session-ticket.service.js';
import { createWriteReceipt, saveWarning } from '../store/store.js';
import { TicketsService } from './tickets.service.js';

@UseGuards(AgentAuthGuard)
@Controller('api/tickets')
export class TicketsController {
  constructor(
    private readonly tickets: TicketsService,
    private readonly workflow: SessionTicketService,
    private readonly metrics: MetricsService
  ) {}

  @Get()
  listTickets(@Req() req: any) {
    const agent = req.agent as AuthenticatedAgent;
    const tickets = this.tickets.list()
      .filter(ticket => this.workflow.canOperate(ticket, agent))
      .map(ticket => this.workflow.withOwner(ticket));
    return { tickets };
  }

  @Post(':ticketId/notes')
  async addNote(@Param('ticketId') ticketId: string, @Body() body: any, @Req() req: any) {
    const agent = req.agent as AuthenticatedAgent;
    const ticket = this.tickets.findById(ticketId);
    if (!ticket) {
      throw new NotFoundException({ error: 'ticket not found' });
    }
    this.workflow.assertCanOperate(ticket, agent);
    const text = String(body?.text || '').trim();
    if (!text) {
      throw new BadRequestException({ error: 'note text required' });
    }
    const receipt = createWriteReceipt();
    const updated = this.tickets.addNote(ticket, { agentId: agent.id, agentName: agent.name, text }, receipt);
    return { ticket: this.workflow.withOwner(updated), saveWarning: await saveWarning(receipt) };
  }

  @Patch(':ticketId')
  async updateTicket(@Param('ticketId') ticketId: string, @Body() body: any, @Req() req: any) {
    const ticket = this.tickets.findById(ticketId);

    if (!ticket) {
      throw new NotFoundException({ error: 'ticket not found' });
    }
    const agent = req.agent as AuthenticatedAgent;
    this.workflow.assertCanOperate(ticket, agent);
    await this.workflow.ensureSessionMessages(ticket);
    // 冷消息读取期间可能已有其他客服接待，写入前重新核对。
    this.workflow.assertCanOperate(ticket, agent);

    const nextStatus = body?.status ? String(body.status) : ticket.status;
    const nextPriority = body?.priority ? String(body.priority) : ticket.priority;

    if (!['open', 'processing', 'resolved'].includes(nextStatus)) {
      throw new BadRequestException({ error: 'invalid ticket status' });
    }
    if (!this.tickets.canTransition(ticket.status, nextStatus)) {
      throw new ConflictException({
        error: 'invalid ticket transition',
        currentStatus: ticket.status,
        nextStatus,
      });
    }
    if (!['normal', 'high'].includes(nextPriority)) {
      throw new BadRequestException({ error: 'invalid ticket priority' });
    }

    const statusChanged = nextStatus !== ticket.status;
    if (statusChanged && nextStatus === 'resolved') {
      this.workflow.assertLatestMessage(ticket, body?.expectedLastMessageId);
    }
    const receipt = createWriteReceipt();
    const updatedTicket = this.tickets.update(ticket, {
      status: nextStatus,
      priority: nextPriority,
      resolution: body?.resolution,
    }, receipt);
    const session = this.workflow.syncTicketToSession(updatedTicket, receipt, agent, statusChanged);
    this.workflow.notify(updatedTicket.sessionId);

    return {
      ticket: this.workflow.withOwner(updatedTicket),
      session,
      metrics: this.metrics.buildMetrics(agent),
      saveWarning: await saveWarning(receipt),
    };
  }
}
