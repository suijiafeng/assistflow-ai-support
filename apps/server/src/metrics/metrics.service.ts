import { Injectable, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import type { CsatFeedbackItem, CsatMetrics, CsatScore, DailyMetricPoint, Metrics, Session } from '@assistflow/shared';
import { SessionsService } from '../sessions/sessions.service.js';
import { TicketsService } from '../tickets/tickets.service.js';
import { StoreService } from '../store/store.service.js';

function localDate(d = new Date()): string {
  return d.toLocaleDateString('en-CA');
}

@Injectable()
export class MetricsService implements OnApplicationBootstrap, OnModuleDestroy {
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly sessions: SessionsService,
    private readonly tickets: TicketsService,
    private readonly store: StoreService
  ) {}

  // 用 onApplicationBootstrap 而不是 onModuleInit：Nest 并行跑同模块的 onModuleInit，
  // 此时 SessionsService/TicketsService 还没从库里载入，首个快照会把今天的指标覆盖成 0。
  onApplicationBootstrap() {
    this.recordDaily();
    this.timer = setInterval(() => this.recordDaily(), 30 * 60 * 1000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** 按当前内存里的会话实时算出今天的点 */
  livePoint(now = new Date()): DailyMetricPoint {
    const m = this.buildMetrics();
    return {
      date: localDate(now),
      waiting: m.queue.waitingHuman,
      assigned: m.queue.assigned,
      activeSessions: m.workload.activeSessions,
    };
  }

  recordDaily(): void {
    this.store.saveDailyMetric(this.livePoint());
  }

  /**
   * 趋势：历史天数用库里的快照，今天用实时值。
   * 快照约 30 分钟写一次，启动时写的今天往往是 0，图上最后一段会掉到 0，看起来像数据异常。
   */
  async getTrend(days = 14, now = new Date()): Promise<DailyMetricPoint[]> {
    const today = this.livePoint(now);
    const stored = await this.store.loadDailyMetrics(days);
    const past = stored.filter((point) => point.date !== today.date);
    return [...past, today].slice(-days);
  }

  buildMetrics(agent?: { id: string; role: string }): Metrics {
    const sessionList = this.sessions.list();
    const tickets = this.tickets.all;
    const totalSessions = sessionList.length;
    const automatedSessions = sessionList.filter(
      (session) => session.status === 'bot' && !session.needHuman
    ).length;
    const openTicketCount = tickets.filter((ticket) => ticket.status === 'open').length;
    const processingTicketCount = tickets.filter((ticket) => ticket.status === 'processing').length;

    return {
      generatedAt: new Date().toISOString(),
      totals: {
        sessions: totalSessions,
        messages: this.sessions.messageCount,
        tickets: tickets.length,
      },
      queue: {
        waitingHuman: sessionList.filter((session) => session.status === 'waiting_human').length,
        assigned: sessionList.filter((session) => session.status === 'assigned').length,
        closed: sessionList.filter((session) => session.status === 'closed').length,
        highPriority: sessionList.filter((session) => session.priority === 'high').length,
      },
      tickets: {
        open: openTicketCount,
        processing: processingTicketCount,
        resolved: tickets.filter((ticket) => ticket.status === 'resolved').length,
        highPriority: tickets.filter((ticket) => ticket.priority === 'high').length,
      },
      ai: {
        automationRate: totalSessions ? Math.round((automatedSessions / totalSessions) * 100) : 100,
        handoffRate: totalSessions
          ? Math.round(
              (sessionList.filter((session) => session.needHuman).length / totalSessions) * 100
            )
          : 0,
      },
      workload: {
        activeTickets: openTicketCount + processingTicketCount,
        activeSessions: sessionList.filter((session) => session.status !== 'closed').length,
      },
      csat: this.buildCsatMetrics(sessionList, agent),
    };
  }

  private buildCsatMetrics(sessionList: Session[], agent?: { id: string; role: string }): CsatMetrics {
    const distribution: Record<CsatScore, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let ratedCount = 0;
    let scoreSum = 0;
    let positiveCount = 0;
    let lowScoreCount = 0;
    const lowScores: CsatFeedbackItem[] = [];

    for (const session of sessionList) {
      const score = session.csat?.score;
      if (score !== 1 && score !== 2 && score !== 3 && score !== 4 && score !== 5) continue;
      ratedCount += 1;
      scoreSum += score;
      distribution[score] += 1;
      if (score >= 4) positiveCount += 1;
      if (score <= 3) {
        lowScoreCount += 1;
        // 未传入身份上下文（如定时快照或匿名内部调用）绝不暴露低分明细。
        if (!agent) continue;
        // 优先使用评价时刻固化的负责客服，兼容旧记录缺省时回退到当前 assignedAgent。
        const hasRecordedOwner = session.csat?.agentId !== undefined;
        const ownerAgentId = hasRecordedOwner ? (session.csat!.agentId ?? null) : (session.assignedAgentId ?? null);
        const ownerAgentName = hasRecordedOwner ? (session.csat!.agentName ?? null) : (session.assignedAgentName ?? null);
        const visible = agent.role === 'admin'
          || (ownerAgentId !== null
            ? ownerAgentId === agent.id
            : (!session.assignedAgentId || session.assignedAgentId === agent.id));
        if (visible) {
          lowScores.push({
            sessionId: session.sessionId,
            displayName: session.displayName,
            score,
            comment: session.csat?.comment || '',
            ratedAt: session.csat?.ratedAt || session.updatedAt,
            assignedAgentName: ownerAgentName,
          });
        }
      }
    }

    lowScores.sort((a, b) => (b.ratedAt || '').localeCompare(a.ratedAt || ''));

    return {
      ratedCount,
      averageScore: ratedCount ? Number((scoreSum / ratedCount).toFixed(1)) : null,
      positiveRate: ratedCount ? Math.round((positiveCount / ratedCount) * 100) : null,
      lowScoreCount,
      distribution,
      recentLowScores: lowScores.slice(0, 10),
    };
  }
}
