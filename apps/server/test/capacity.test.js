import assert from 'node:assert/strict';
import test from 'node:test';
import { LIMITS } from '@assistflow/shared';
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
const admin = { agent: { id: 'manager', role: 'admin' } };
const ticketInput = sessionId => ({ sessionId, message: '转人工', intent: 'human_handoff', reason: '跟进', inquiry: null });

async function boot(store) {
  const snapshot = await store.loadAll();
  const backend = {
    ...store, getPersisted: () => snapshot,
    loadSession: store.getSession, loadConversation: store.getConversation,
  };
  const sessions = new SessionsService(backend);
  const tickets = new TicketsService(backend);
  await sessions.onModuleInit();
  await tickets.onModuleInit();
  const workflow = new SessionTicketService(sessions, tickets, { notifySession() {}, notifyQueue() {} });
  const metrics = { buildMetrics: () => ({}) };
  const ticketApi = new TicketsController(tickets, workflow, metrics);
  const sessionApi = new SessionsController(sessions, workflow, metrics);
  return { sessions, tickets, ticketApi, sessionApi, snapshot };
}

test('持久化超过 200 个会话和工单，重载后仍保留归属、队列摘要和原消息', async t => {
  const store = createStore({ driver: 'sqlite', sqlitePath: ':memory:' });
  t.after(() => store.close());
  await store.init();
  const live = await boot(store);
  const count = Math.max(LIMITS.MAX_TICKETS, LIMITS.MAX_SESSIONS, LIMITS.MAX_CONVERSATIONS) + 3;
  for (let n = 0; n < count; n++) {
    const id = 's-' + n;
    const ticket = live.tickets.create(ticketInput(id));
    live.sessions.setSession({ ...live.sessions.createEmptySession(id), ticketId: ticket.id,
      status: 'assigned', assignedAgentId: 'a', assignedAgentName: '甲' });
    live.sessions.setConversation(id, [
      { id: id + '-user', role: 'user', actor: 'customer', content: '原消息', attachments: [{ name: '截图.png' }] },
      { id: id + '-notice', role: 'assistant', actor: 'system', content: '未读提示' },
    ]);
  }
  const first = live.tickets.getLatestForSession('s-0');
  assert.ok(first);
  assert.equal(live.tickets.create(ticketInput('s-0')), first);
  assert.equal(live.sessions.get('s-0').assignedAgentId, 'a');
  assert.equal(live.ticketApi.listTickets(other).tickets.length, 0);
  assert.equal(live.sessions.conversations.size, LIMITS.MAX_CONVERSATIONS);
  const { sessions, tickets, ticketApi, sessionApi, snapshot } = await boot(store);
  assert.equal(snapshot.conversations.length, LIMITS.MAX_CONVERSATIONS);
  const id = sessions.list().find(s => !sessions.conversations.has(s.sessionId)).sessionId;
  const ticket = tickets.getLatestForSession(id);
  assert.equal(sessions.messageCount, count * 2);
  const summary = sessions.getSessionsPayload(owner.agent).sessions.find(s => s.sessionId === id);
  assert.equal(summary.lastMessageId, id + '-notice');
  assert.equal(summary.lastMessageRole, 'user');
  assert.equal(summary.messageCount, 2);
  tickets.create(ticketInput('new'));
  assert.equal(tickets.findById(first.id).sessionId, 's-0');
  assert.equal(ticketApi.listTickets(owner).tickets.length, count);
  assert.equal(ticketApi.listTickets(other).tickets.length, 0);
  await assert.rejects(ticketApi.addNote(ticket.id, { text: '越权备注' }, other), { status: 403 });
  await assert.rejects(ticketApi.updateTicket(ticket.id, { status: 'resolved' }, other), { status: 403 });
  const reply = await sessionApi.postMessage(id, { content: '继续跟进' }, owner);
  assert.equal(reply.messages[0].attachments[0].name, '截图.png');
  assert.equal(ticket.status, 'processing');
  assert.deepEqual((await store.getConversation(id)).map(m => m.content), ['原消息', '未读提示', '继续跟进']);
  await assert.rejects(sessionApi.resolveSession(id, { expectedLastMessageId: summary.lastMessageId }, owner), { status: 409 });
  assert.equal(ticket.status, 'processing');
  assert.notEqual(sessions.get(id).status, 'closed');
  const closed = await sessionApi.resolveSession(id, { resolution: '已回复', expectedLastMessageId: reply.messages.at(-1).id }, owner);
  assert.equal(closed.tickets[0].id, ticket.id);
  assert.equal((await store.getTicket(ticket.id)).status, 'resolved');
});

test('工单结案须核对最新消息，拒绝过时或缺失的确认，不影响优先级调整', async () => {
  const { sessions, tickets, ticketApi, sessionApi } = await boot(createStore({ driver: 'memory' }));
  const id = 'ticket-review';
  const ticket = tickets.create(ticketInput(id));
  sessions.setSession({ ...sessions.createEmptySession(id), ticketId: ticket.id });
  const first = await sessionApi.postMessage(id, { content: '请核对结果' }, owner);
  const incoming = sessions.createMessage({ role: 'user', actor: 'customer', content: '还没到账' });
  sessions.setConversation(id, sessions.appendMessages(first.messages, incoming));
  for (const expectedLastMessageId of [first.messages[0].id, undefined]) {
    await assert.rejects(ticketApi.updateTicket(ticket.id, { status: 'resolved', expectedLastMessageId }, owner), { status: 409 });
    assert.equal(ticket.status, 'processing');
    assert.equal(sessions.get(id).status, 'assigned');
  }
  await ticketApi.updateTicket(ticket.id, { priority: 'high' }, owner);
  const done = await ticketApi.updateTicket(ticket.id, { status: 'resolved', expectedLastMessageId: incoming.id }, owner);
  assert.equal(done.session.status, 'closed');
});

test('客服按原编号重试不重复发送或重新打开已关闭会话，重启后仍可核对', async t => {
  const store = createStore({ driver: 'sqlite', sqlitePath: ':memory:' });
  t.after(() => store.close());
  await store.init();
  const { sessions, sessionApi } = await boot(store);
  const id = 'repeat';
  sessions.setSession(sessions.createEmptySession(id));
  const body = { clientMessageId: 'reply-1', content: '我来核对' };
  const [first, second] = await Promise.all([sessionApi.postMessage(id, body, owner), sessionApi.postMessage(id, body, owner)]);
  assert.equal(second.messages.length, 1);
  assert.equal(second.messages[0].id, first.messages[0].id);
  assert.equal(second.messages[0].clientMessageId, body.clientMessageId);
  await sessionApi.resolveSession(id, { expectedLastMessageId: first.messages[0].id }, owner);
  const next = await boot(store);
  const repeated = await next.sessionApi.postMessage(id, body, owner);
  assert.equal(repeated.messages.length, 1);
  assert.equal(repeated.session.status, 'closed');
  await assert.rejects(next.sessionApi.postMessage(id, { ...body, content: '不同内容' }, owner), { status: 409 });
  await assert.rejects(next.sessionApi.postMessage(id, body, other), { status: 409 });
  const newReply = await next.sessionApi.postMessage(id, { ...body, clientMessageId: 'reply-2' }, owner);
  assert.equal(newReply.messages.length, 2);
});

test('源会话缺失的工单只对管理员开放，确实未认领的工单仍可跟进', async () => {
  const { sessions, tickets, ticketApi } = await boot(createStore({ driver: 'memory' }));
  sessions.setSession({ ...sessions.createEmptySession('old'), assignedAgentId: 'a' });
  const lost = tickets.create(ticketInput('old'));
  for (let i = 0; i < LIMITS.MAX_SESSIONS; i++) sessions.setSession(sessions.createEmptySession('s-' + i));
  assert.equal(sessions.get('old'), undefined);
  const open = tickets.create(ticketInput('s-0'));
  assert.deepEqual(ticketApi.listTickets(other).tickets.map(t => t.id), [open.id]);
  assert.equal(ticketApi.listTickets(admin).tickets.length, 2);
  await assert.rejects(ticketApi.addNote(lost.id, { text: '备注' }, other), { status: 403 });
  await assert.rejects(ticketApi.updateTicket(lost.id, { status: 'resolved' }, other), { status: 403 });
  assert.equal((await ticketApi.addNote(open.id, { text: '接待' }, other)).ticket.notes.length, 1);
});

test('等待模型期间保留本轮消息，异常退出后恢复常规缓存上限', async () => {
  const { sessions } = await boot(createStore({ driver: 'memory' }));
  sessions.setConversation('busy', [{ id: 'start' }]);
  await assert.rejects(sessions.withConversation('busy', async () => {
    for (let i = 0; i <= LIMITS.MAX_CONVERSATIONS; i++) sessions.setConversation('s-' + i, []);
    assert.equal(sessions.getMessages('busy')[0].id, 'start');
    throw new Error('模型断流');
  }), /模型断流/);
  sessions.setConversation('next', []);
  assert.equal(sessions.getMessages('busy').length, 0);
  assert.equal(sessions.conversations.size, LIMITS.MAX_CONVERSATIONS);
});

test('PostgreSQL 启动分批读取时，连续多页不重不漏', async t => {
  const { Pool } = newDb().adapters.createPg();
  const pool = new Pool();
  t.after(() => pool.end());
  const store = createStore({ pool });
  await store.init();
  for (let i = 0; i < 43; i++) await store.saveConversation('s-' + i, [{ id: 'm-' + i, role: 'user' }]);
  const { sessions } = await boot(store);
  assert.equal(sessions.messageCount, 43);
  for (let i = 0; i < 43; i++) assert.equal(sessions.getMessages('s-' + i)[0].id, 'm-' + i);
});

test('读回冷消息期间转交其他客服、读取失败或快照过旧，都不能覆盖历史', async t => {
  const store = createStore({ driver: 'sqlite', sqlitePath: ':memory:' });
  t.after(() => store.close());
  await store.init();
  const { sessions, tickets, ticketApi, sessionApi } = await boot(store);
  const id = 'earlier';
  const session = sessions.createEmptySession(id);
  const ticket = tickets.create(ticketInput(id));
  sessions.setSession(session);
  sessions.setConversation(id, [{ id: 'initial', role: 'user', content: '保留这条消息' }]);
  for (let n = 0; n < LIMITS.MAX_CONVERSATIONS; n++) sessions.setConversation('s-' + n, []);
  const read = sessions.store.loadConversation;
  sessions.store.loadConversation = async () => { throw new Error('模拟读库失败'); };
  await assert.rejects(sessionApi.postMessage(id, { content: '跟进' }, other), { status: 503 });
  sessions.store.loadConversation = async () => [{ id: 'stale' }];
  await assert.rejects(sessionApi.postMessage(id, { content: '跟进' }, other), { status: 503 });
  sessions.store.loadConversation = async key => {
    sessions.setSession({ ...session, assignedAgentId: 'a', status: 'assigned' });
    return read(key);
  };
  await assert.rejects(ticketApi.updateTicket(ticket.id, { status: 'resolved' }, other), { status: 403 });
  await assert.rejects(sessionApi.postMessage(id, { content: '跟进' }, other), { status: 409 });
  assert.equal(ticket.status, 'open');
  assert.deepEqual((await store.getConversation(id)).map(m => m.id), ['initial']);
});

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
    const next = await boot(store);
    await next.sessionApi.postMessage(id, { content: '跟进' }, owner);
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
