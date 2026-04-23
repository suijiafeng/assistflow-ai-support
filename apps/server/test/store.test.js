import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { newDb } from 'pg-mem';
import { createStore } from '../dist/store/store.js';
import { StoreService } from '../dist/store/store.service.js';
import { SessionsService } from '../dist/sessions/sessions.service.js';
import { SessionsController } from '../dist/sessions/sessions.controller.js';
import { resetAlertCooldownForTest } from '../dist/store/alert.js';

// 用 pg-mem 模拟 Postgres，无需真实数据库即可验证存储层。
function freshStore() {
  const db = newDb();
  const { Pool } = db.adapters.createPg();
  return createStore({ pool: new Pool() });
}

test('生产启动读取失败时停止服务，开发环境仍可回退内存', async (t) => {
  const { NODE_ENV, DB_DRIVER } = process.env;
  t.after(() => {
    for (const [key, value] of Object.entries({ NODE_ENV, DB_DRIVER })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  process.env.DB_DRIVER = 'memory';
  for (const env of ['production', 'development']) {
    process.env.NODE_ENV = env;
    const service = new StoreService();
    let closed = false;
    service.store.loadAll = async () => { throw new Error('模拟存储故障'); };
    service.store.close = async () => { closed = true; };
    if (env === 'production') {
      await assert.rejects(service.onModuleInit(), /服务未启动/);
    } else {
      await service.onModuleInit();
      assert.equal(service.enabled, false);
    }
    assert.equal(closed, true);
  }
});

test('同一会话按调用顺序写入和删除，其他会话可继续写入，关闭时等候队列', async () => {
  const calls = [];
  let release;
  const slow = new Promise((resolve) => { release = resolve; });
  const store = createStore({ pool: {
    async query(_sql, [id, body]) {
      const action = body ? JSON.parse(body)[0].id : 'delete';
      if (action === 'first') await slow;
      calls.push([id, action]);
    },
  } });
  void store.saveConversation('a', [{ id: 'first' }]);
  void store.saveConversation('a', [{ id: 'second' }]);
  void store.deleteConversation('a');
  await store.saveConversation('b', [{ id: 'independent' }]);
  assert.deepEqual(calls, [['b', 'independent']]);
  const closing = store.close();
  release();
  await closing;
  assert.deepEqual(calls.slice(1), [['a', 'first'], ['a', 'second'], ['a', 'delete']]);
});

test('未配置 DATABASE_URL 时回退为 no-op 存储', async () => {
  const store = createStore({ connectionString: null });
  assert.equal(store.enabled, false);
  const data = await store.loadAll();
  assert.deepEqual(data, { sessions: [], conversations: [], tickets: [], widgetKeys: [] });
  // no-op 方法不应抛错
  await store.saveSession({ sessionId: 's1' });
  await store.saveTicket({ id: 't1' });
});

test('客服回复已推送但消息快照失败，单独提示保存失败，后续正常回复不受影响', async () => {
  const store = freshStore();
  await store.init();
  const sessions = new SessionsService(store);
  sessions.setSession(sessions.createEmptySession('reply'));
  const notified = [];
  const controller = new SessionsController(sessions, {
    advanceTicketOnFirstReply: () => null,
    notify: (id) => notified.push(sessions.getMessages(id).at(-1).content),
  });
  const req = { agent: { id: 'agent', name: '测试客服', role: 'agent' } };
  // 模拟该条消息快照写入失败，其余表仍可正常写入。
  const save = store.saveConversation;
  store.saveConversation = async (_id, _messages, receipt) => { receipt.failed = true; };
  const first = await controller.postMessage('reply', { content: '已收到' }, req);
  assert.equal(first.saveWarning, 'failed');
  assert.equal(first.messages.length, 1);
  store.saveConversation = save;
  const second = await controller.postMessage('reply', { content: '正在处理' }, req);
  assert.equal(second.saveWarning, undefined);
  assert.deepEqual(notified, ['已收到', '正在处理']);
  assert.deepEqual((await store.getConversation('reply')).map((m) => m.content), notified);
});

test('init 建表后可写入并重新载入 session/conversation/ticket', async () => {
  const store = freshStore();
  assert.equal(store.enabled, true);
  await store.init();

  const session = { sessionId: 's1', displayName: '访客 A', status: 'bot', priority: 'normal' };
  const messages = [
    { id: 'm1', role: 'user', content: '你好' },
    { id: 'm2', role: 'assistant', content: '你好，有什么可以帮你' },
  ];
  const ticket = { id: 'T-ABC123', sessionId: 's1', status: 'open', priority: 'high' };

  await store.saveSession(session);
  await store.saveConversation('s1', messages);
  await store.saveTicket(ticket);

  const loaded = await store.loadAll();
  assert.deepEqual(loaded.sessions, [['s1', session]]);
  assert.deepEqual(loaded.conversations, [['s1', messages]]);
  assert.deepEqual(loaded.tickets, [ticket]);
});

test('saveSession 对同一 id 是 upsert（覆盖而非重复）', async () => {
  const store = freshStore();
  await store.init();

  await store.saveSession({ sessionId: 's1', status: 'bot' });
  await store.saveSession({ sessionId: 's1', status: 'closed' });

  const loaded = await store.loadAll();
  assert.equal(loaded.sessions.length, 1);
  assert.equal(loaded.sessions[0][1].status, 'closed');
});

test('单条回读 getSession/getConversation/getTicket（内存淘汰后从库取回）', async () => {
  const store = freshStore();
  await store.init();
  await store.saveSession({ sessionId: 's9', status: 'closed' });
  await store.saveConversation('s9', [{ id: 'm1', content: '历史' }]);
  await store.saveTicket({ id: 'T-9', sessionId: 's9', status: 'resolved' });

  assert.equal((await store.getSession('s9')).status, 'closed');
  assert.equal((await store.getConversation('s9'))[0].content, '历史');
  assert.equal((await store.getTicket('T-9')).status, 'resolved');
  assert.equal(await store.getSession('missing'), null);
});

test('每日指标快照：按天 upsert + 读取最近 N 天（升序）', async () => {
  const store = freshStore();
  await store.init();
  await store.saveDailyMetric({ date: '2026-03-05', waiting: 1, assigned: 2, activeSessions: 3 });
  await store.saveDailyMetric({ date: '2026-03-06', waiting: 4, assigned: 5, activeSessions: 6 });
  await store.saveDailyMetric({ date: '2026-03-06', waiting: 9, assigned: 9, activeSessions: 9 }); // 同日覆盖

  const trend = await store.loadDailyMetrics(14);
  assert.equal(trend.length, 2);
  assert.equal(trend[0].date, '2026-03-05');
  assert.equal(trend[1].date, '2026-03-06');
  assert.equal(trend[1].waiting, 9); // upsert 覆盖
});

test('agent_audit 写入后可按会话读回，且摘要里没有明文手机号', async () => {
  const store = freshStore();
  await store.init();
  const entry = {
    id: 'audit-1',
    sessionId: 's-audit',
    tenantKey: 'tenant',
    tool: 'query_order',
    argsSummary: '联系 138****8000',
    status: 'ok',
    durationMs: 3,
    demo: true,
    at: '2026-04-08T00:00:00.000Z',
  };
  await store.saveAgentAudit(entry);
  const rows = await store.loadAgentAudit('s-audit');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'ok');
  assert.equal(JSON.stringify(rows).includes('13812348000'), false);
  assert.equal((await store.loadAgentAudit('other')).length, 0);
});

test('stats 默认无写错误', async () => {
  const store = freshStore();
  await store.init();
  assert.equal(store.stats().writeErrors, 0);
  assert.equal(store.stats().lastError, null);
});

test('写入失败触发 webhook 告警，冷却期内不重复触发', async () => {
  const db = newDb();
  const { Pool } = db.adapters.createPg();
  const pool = new Pool();
  const store = createStore({ pool });
  await store.init();
  await pool.query('DROP TABLE sessions'); // 制造后续写入必然失败

  const received = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      received.push(JSON.parse(body));
      res.end('ok');
    });
  });
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();

  resetAlertCooldownForTest();
  process.env.ALERT_WEBHOOK_URL = `http://127.0.0.1:${port}`;
  try {
    const receipt = { writes: [], failed: false };
    await store.saveSession({ sessionId: 's1' }, receipt);
    assert.equal(receipt.failed, true);
    await store.saveSession({ sessionId: 's2' }); // 冷却期内的第二次失败 → 不应重复触发
    await new Promise((resolve) => setTimeout(resolve, 100)); // 等待 fire-and-forget 的 fetch 落地

    assert.equal(received.length, 1);
    assert.match(received[0].text, /持久化写入失败/);
    assert.equal(store.stats().writeErrors, 2); // 计数器本身不受冷却影响，仍如实累计
  } finally {
    delete process.env.ALERT_WEBHOOK_URL;
    server.close();
  }
});

test('delete 方法移除对应记录', async () => {
  const store = freshStore();
  await store.init();

  await store.saveSession({ sessionId: 's1' });
  await store.saveConversation('s1', [{ id: 'm1' }]);
  await store.saveTicket({ id: 'T-1' });

  await store.deleteSession('s1');
  await store.deleteConversation('s1');
  await store.deleteTicket('T-1');

  const loaded = await store.loadAll();
  assert.deepEqual(loaded.sessions, []);
  assert.deepEqual(loaded.conversations, []);
  assert.deepEqual(loaded.tickets, []);
});
