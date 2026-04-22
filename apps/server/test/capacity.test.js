import assert from 'node:assert/strict';
import test from 'node:test';
import { newDb } from 'pg-mem';
import { createStore } from '../dist/store/store.js';
import { ChatService } from '../dist/chat/chat.service.js';
import { SessionsService } from '../dist/sessions/sessions.service.js';
import { SessionsController } from '../dist/sessions/sessions.controller.js';
import { TicketsService } from '../dist/tickets/tickets.service.js';
import { TicketsController } from '../dist/tickets/tickets.controller.js';
import { SessionTicketService } from '../dist/workflow/session-ticket.service.js';

const owner = { agent: { id: 'a', name: '甲', role: 'agent' } };
const other = { agent: { id: 'b', name: '乙', role: 'agent' } };
const ticketInput = sessionId => ({ sessionId, message: '转人工', intent: 'human_handoff', reason: '跟进', inquiry: null });

async function boot(store) {
  const snapshot = await store.loadAll();
  const writes = [];
  const backend = {
    ...store, getPersisted: () => snapshot,
    loadSession: store.getSession, loadConversation: store.getConversation,
    saveConversation(...args) {
      const write = store.saveConversation(...args);
      writes.push(write);
      return write;
    },
  };
  const sessions = new SessionsService(backend);
  const tickets = new TicketsService(backend);
  await sessions.onModuleInit();
  await tickets.onModuleInit();
  const workflow = new SessionTicketService(sessions, tickets, { notifySession() {}, notifyQueue() {} });
  const metrics = { buildMetrics: () => ({}) };
  const ticketApi = new TicketsController(tickets, workflow, metrics);
  const sessionApi = new SessionsController(sessions, workflow, metrics);
  return { sessions, tickets, ticketApi, sessionApi, flush: () => Promise.all(writes) };
}

test('开始处理绑定客服，重启后仍有归属，旧版无主会话重回待接入', async t => {
  const store = createStore({ driver: 'sqlite', sqlitePath: ':memory:' });
  t.after(() => store.close());
  await store.init();
  const { sessions, tickets, ticketApi } = await boot(store);
  const ticket = tickets.create(ticketInput('claim'));
  sessions.setSession({ ...sessions.createEmptySession('claim'), status: 'waiting_human' });
  sessions.setSession({ ...sessions.createEmptySession('legacy'), status: 'assigned' });
  const result = await ticketApi.updateTicket(ticket.id, { status: 'processing' }, owner);
  assert.equal(result.ticket.ownerAgentId, 'a');
  assert.equal(result.session.assignedAgentName, '甲');
  await assert.rejects(ticketApi.updateTicket(ticket.id, { status: 'processing' }, other), { status: 403 });
  const next = await boot(store);
  assert.equal(next.sessions.get('claim').assignedAgentId, 'a');
  assert.equal(next.sessions.get('legacy').status, 'waiting_human');
  next.sessions.releaseToBot('claim', '访客选择自动回复');
  const changed = await next.ticketApi.updateTicket(ticket.id, { priority: 'high' }, owner);
  assert.equal(changed.session.status, 'bot');
  assert.equal(changed.session.assignedAgentId, null);
  const another = next.tickets.create({ ...ticketInput('claim'), intent: 'pricing' });
  const resolved = await next.ticketApi.updateTicket(ticket.id, { status: 'resolved' }, owner);
  assert.notEqual(resolved.session.status, 'closed');
  assert.equal(resolved.session.ticketId, another.id);
});

for (const driver of ['sqlite', 'postgres']) {
  test(driver + ' 超过实时窗口的记录仍可跨重启读回，继续接待不截断', async t => {
    const { Pool } = newDb().adapters.createPg();
    const store = createStore(driver === 'sqlite' ? { driver, sqlitePath: ':memory:' } : { pool: new Pool() });
    t.after(() => store.close());
    await store.init();
    const { sessions } = await boot(store);
    const id = 'long';
    const first = { id: 'first', actor: 'customer', role: 'user', content: '最初的问题', clientMessageId: 'original' };
    await store.saveSession(sessions.createEmptySession(id));
    await store.saveConversation(id, [first, ...Array.from({ length: 79 }, (_, i) => ({ ...first, id: String(i), clientMessageId: String(i) }))]);
    const live = await boot(store);
    await live.sessionApi.postMessage(id, { content: '接待' }, owner);
    assert.equal(live.sessions.getSessionPayload(id).messages.length, 80);
    await live.flush();
    const next = await boot(store);
    await next.sessionApi.postMessage(id, { content: '跟进' }, owner);
    await next.flush();
    const detail = await next.sessionApi.getSession(id, { sessionAccess: owner });
    assert.equal(detail.messages.length, 82);
    assert.deepEqual(detail.messages[0], first);
    assert.equal((await store.getConversation(id)).length, 82);
  });
}

for (const action of ['接管', '结案']) {
  test(action + '中止生成并阻止晚到的片段、回复和状态变更', async t => {
    const store = createStore({ driver: 'sqlite', sqlitePath: ':memory:' });
    t.after(() => store.close());
    await store.init();
    const { sessions, tickets, sessionApi } = await boot(store);
    const chunks = [];
    let interrupted;
    const ai = {
      connectionFor: () => ({ provider: 'mock', model: 'test' }), isAvailableFor: () => true,
      provider: 'mock', getActiveModel: () => 'test',
      async buildReply(params, delta, signal) {
        delta('已发送');
        if (action === '接管') await sessionApi.postMessage('s', { content: '人工回复' }, owner);
        else await sessionApi.resolveSession('s', {}, owner);
        interrupted = signal.aborted;
        delta('迟到片段');
        return { text: '迟到回复' };
      },
    };
    const knowledge = { matchSmallTalk: () => null, findInquiry: () => null, searchFaqs: () => [] };
    const chat = new ChatService(ai, knowledge, sessions, tickets, { notify() {} }, { get() {} }, { async handleUtterance() {} });
    const result = await chat.handleChat({ sessionId: 's', message: '服务报价', attachments: [] }, delta => chunks.push(delta));
    assert.equal(interrupted, true);
    assert.deepEqual(chunks, ['已发送']);
    assert.equal(result.reply, '');
    assert.equal(result.session.status, action === '接管' ? 'assigned' : 'closed');
    assert.deepEqual(result.messages.map(m => m.actor), action === '接管' ? ['customer', 'agent'] : ['customer']);
  });
}
