import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './helpers/server.js';

async function database(t) {
  const dir = await mkdtemp(join(tmpdir(), 'assistflow-receipts-'));
  const env = { DB_DRIVER: 'sqlite', SQLITE_PATH: join(dir, 'store.db'), AI_ENABLED: 'false' };
  let server, db;
  t.after(async () => {
    db?.close();
    await server?.stop();
    await rm(dir, { recursive: true, force: true });
  });
  server = await startServer(env);
  db = new DatabaseSync(env.SQLITE_PATH);
  return { server, db, async restart() {
    await server.stop();
    server = await startServer(env);
    return server;
  } };
}

test('首次转人工的接收回执能读回会话，工单保存失败不会隐去或重复建单', async (t) => {
  const { server, db } = await database(t);
  db.exec("CREATE TRIGGER fail_ticket BEFORE INSERT ON tickets BEGIN SELECT RAISE(FAIL, 'synthetic failure'); END;");
  const sessionId = 'v-first-receipt';
  const clientMessageId = 'original-request';
  const response = await fetch(server.base + '/api/chat/stream', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: '转人工', sessionId, clientMessageId, siteKey: server.siteKey, tenantId: server.tenantId }),
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  const wire = await response.text();
  assert.doesNotMatch(wire, /synthetic failure|event: error/);
  const frames = wire.trim().split('\n\n');
  assert.match(frames[0], /^event: received\n/);
  assert.match(frames.at(-1), /^event: done\n/);
  const read = frame => JSON.parse(frame.split('data: ')[1]);
  const receipt = read(frames[0]);
  assert.deepEqual(Object.keys(receipt).sort(), ['sessionId', 'visitorToken']);
  assert.equal(receipt.sessionId, sessionId);
  const done = read(frames.at(-1));
  assert.equal(done.saveWarning, 'failed');
  assert.deepEqual(Object.keys(done.ticket).sort(), ['id', 'status']);
  assert.equal(done.session.status, 'waiting_human');
  const headers = { 'x-visitor-token': receipt.visitorToken };
  const recovered = await server.request('GET', '/api/sessions/' + sessionId, undefined, headers);
  assert.equal(recovered.status, 200);
  assert.equal(recovered.data.messages[0].clientMessageId, clientMessageId);
  const repeated = await server.chat(sessionId, '转人工', { clientMessageId }, headers);
  assert.equal(repeated.data.ticket.id, done.ticket.id);
  assert.equal(repeated.data.saveWarning, 'failed');
  assert.equal(repeated.data.messages.length, done.messages.length);
  assert.equal(db.prepare('SELECT count(*) AS n FROM tickets').get().n, 0);
  db.exec('DROP TRIGGER fail_ticket');
  const next = await server.chat(sessionId, '转人工', { clientMessageId: 'followup' }, headers);
  assert.equal(next.data.saveWarning, undefined);
  assert.equal(next.data.ticket.id, done.ticket.id);
  assert.deepEqual(db.prepare('SELECT id FROM tickets').all().map(row => row.id), [done.ticket.id]);
});

test('会话或工单单独恢复后，原会话不能被当作新访客重用', async (t) => {
  const { server, db, restart } = await database(t);
  db.exec("CREATE TRIGGER fail_history BEFORE INSERT ON conversations BEGIN SELECT RAISE(FAIL, 'conversation unavailable'); END;");
  const sessionId = 'v-session-only';
  const first = await server.chat(sessionId, '转人工');
  assert.equal(first.data.saveWarning, 'failed');
  db.prepare('DELETE FROM tickets WHERE id = ?').run(first.data.ticket.id);
  const ticketOnly = 'v-ticket-only';
  db.exec("CREATE TRIGGER fail_session BEFORE INSERT ON sessions BEGIN SELECT RAISE(FAIL, 'session unavailable'); END;");
  const second = await server.chat(ticketOnly, '转人工');
  assert.equal(second.data.saveWarning, 'failed');
  db.exec('DROP TRIGGER fail_history; DROP TRIGGER fail_session');
  assert.equal(db.prepare('SELECT count(*) AS n FROM conversations').get().n, 0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM sessions').get().n, 1);
  assert.equal(db.prepare('SELECT count(*) AS n FROM tickets').get().n, 1);
  const restarted = await restart();
  for (const id of [sessionId, ticketOnly]) {
    const denied = await restarted.chat(id, '继续');
    assert.equal(denied.status, 403);
    assert.equal(denied.body.msg, 'visitor_token_required');
  }
  const resumed = await restarted.chat(sessionId, '继续', { siteKey: server.siteKey, tenantId: server.tenantId }, {
    'x-visitor-token': first.data.visitorToken,
  });
  assert.equal(resumed.status, 201);
  assert.equal(resumed.data.saveWarning, undefined);
});
