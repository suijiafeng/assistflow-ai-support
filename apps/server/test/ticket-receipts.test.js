import assert from 'node:assert/strict';
import test from 'node:test';
import { createStore, createWriteReceipt, saveWarning } from '../dist/store/store.js';
import { SessionsService } from '../dist/sessions/sessions.service.js';
import { SessionsController } from '../dist/sessions/sessions.controller.js';
import { TicketsService } from '../dist/tickets/tickets.service.js';
import { TicketsController } from '../dist/tickets/tickets.controller.js';
import { SessionTicketService } from '../dist/workflow/session-ticket.service.js';

test('仅工单表写入失败时，回复、备注、优先级和结案均携带本次警告，内存状态不重复执行', async () => {
  let failing = false;
  const store = createStore({ pool: {
    async query(sql) {
      if (failing && sql.includes('INSERT INTO tickets')) throw new Error('模拟工单写入失败');
    },
  } });
  const sessions = new SessionsService(store);
  const tickets = new TicketsService(store);
  const workflow = new SessionTicketService(sessions, tickets, { notifySession() {}, notifyQueue() {} });
  const metrics = { buildMetrics: () => ({}) };
  const ticketApi = new TicketsController(tickets, workflow, metrics);
  const sessionApi = new SessionsController(sessions, workflow, metrics);
  const req = { agent: { id: 'agent', name: '测试客服', role: 'admin' } };
  const sessionId = 'ticket-test';
  sessions.setSession(sessions.createEmptySession(sessionId));
  const ticket = tickets.create({ sessionId, message: '转人工', intent: 'human_handoff', reason: '跟进', inquiry: null });
  const before = await ticketApi.addNote(ticket.id, { text: '第一条' }, req);
  assert.equal(before.saveWarning, undefined);
  failing = true;
  const reply = await sessionApi.postMessage(sessionId, { content: '已收到' }, req);
  assert.equal(reply.saveWarning, 'failed');
  assert.equal(ticket.status, 'processing');
  const note = await ticketApi.addNote(ticket.id, { text: '第二条' }, req);
  assert.equal(note.saveWarning, 'failed');
  assert.deepEqual(note.ticket.notes.map(n => n.text), ['第一条', '第二条']);
  const update = await ticketApi.updateTicket(ticket.id, { priority: 'high' }, req);
  assert.equal(update.saveWarning, 'failed');
  assert.equal(update.ticket.priority, 'high');
  const closed = await sessionApi.resolveSession(sessionId, { resolution: '处理完成' }, req);
  assert.equal(closed.saveWarning, 'failed');
  assert.equal(closed.session.status, 'closed');
  assert.equal(closed.tickets[0].status, 'resolved');
  failing = false;
  const after = await ticketApi.addNote(ticket.id, { text: '已核对' }, req);
  assert.equal(after.saveWarning, undefined);
  assert.equal(store.stats().writeErrors, 4);
  await store.close();
});

test('写入尚未返回时给出 pending，不能当作已保存', async () => {
  const receipt = createWriteReceipt();
  let finish;
  receipt.writes.push(new Promise(resolve => { finish = resolve; }));
  assert.equal(await saveWarning(receipt, 5), 'pending');
  finish();
  assert.equal(await saveWarning(receipt), undefined);
});

test('SQLite 无法写入时也会标记工单回执', async () => {
  const store = createStore({ driver: 'sqlite', sqlitePath: ':memory:' });
  await store.init();
  await store.close();
  const receipt = createWriteReceipt();
  receipt.writes.push(store.saveTicket({ id: 'closed-db' }, receipt));
  assert.equal(await saveWarning(receipt), 'failed');
});
