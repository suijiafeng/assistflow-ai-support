import React from 'react';
import type { SessionSummary } from '@assistflow/shared';
import type { AgentIdentity } from '../api.js';
import MetricsPanel from './MetricsPanel.js';
import TicketsPanel from './TicketsPanel.js';

interface OperationsPanelProps {
  agent: AgentIdentity;
  sessions: SessionSummary[];
  onOpenSession: (sessionId: string) => void;
}

/** 数据概览：数据看板 + 跟进事项（原独立页签）合并成的单页。 */
export default function OperationsPanel({ agent, sessions, onOpenSession }: OperationsPanelProps) {
  return (
    <main className="panel-page">
      <MetricsPanel sessions={sessions} onOpenSession={onOpenSession} />
      <TicketsPanel agent={agent} sessions={sessions} onOpenSession={onOpenSession} />
    </main>
  );
}
