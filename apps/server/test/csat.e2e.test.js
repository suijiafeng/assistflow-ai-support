// CSAT 满意度评价闭环端到端测试：访客令牌/租户隔离、结案前置条件、防重复提交、SSE 同步与按坐席权限过滤的指标看板。
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers/server.js';
import { openSse } from './helpers/sse.js';

const server = await startServer();
const stamp = Date.now().toString(36);
const bearer = (token) => ({ authorization: `Bearer ${token}` });
const login = async (no) => (await server.request('POST', '/api/auth/login', { agentNo: no, password: '123456' })).data.token;
const admin = await login('9527');
const a28 = await login('9528');
const a29 = await login('9529');

test.after(() => server.stop());

test('CSAT 鉴权、参数校验、状态前置、租户隔离、不可重复提交与实时 SSE 同步', async () => {
  const sid = `v-${stamp}-csat-main`;
  const otherSid = `v-${stamp}-csat-other`;
  const first = await server.chat(sid, '转人工');
  const other = await server.chat(otherSid, '你好');
  assert.equal(first.status, 201);
  assert.equal(other.status, 201);
  const vt = first.data.visitorToken;
  const otherVt = other.data.visitorToken;

  // 1. 缺令牌、错会话令牌、客服令牌都拒绝（403）
  assert.equal((await server.request('POST', `/api/sessions/${sid}/csat`, { score: 5 })).status, 403);
  assert.equal((await server.request('POST', `/api/sessions/${sid}/csat`, { score: 5 }, { 'x-visitor-token': otherVt })).status, 403);
  assert.equal((await server.request('POST', `/api/sessions/${sid}/csat`, { score: 5 }, bearer(a28))).status, 403);

  // 2. 分数与评语格式校验（400）
  for (const bad of [0, 6, 3.5, '5', null]) {
    const res = await server.request('POST', `/api/sessions/${sid}/csat`, { score: bad }, { 'x-visitor-token': vt });
    assert.equal(res.status, 400, `score=${String(bad)} 应返回 400`);
  }
  const tooLong = await server.request('POST', `/api/sessions/${sid}/csat`, { score: 4, comment: '评'.repeat(301) }, { 'x-visitor-token': vt });
  assert.equal(tooLong.status, 400);

  // 3. 未结案会话不能提交评价（409）
  const beforeClose = await server.request('POST', `/api/sessions/${sid}/csat`, { score: 5 }, { 'x-visitor-token': vt });
  assert.equal(beforeClose.status, 409);
  assert.equal(beforeClose.body.msg, 'session_not_closed');

  // 4. 9528 接手、加标签与内部备注、再标记解决
  assert.equal((await server.request('POST', `/api/sessions/${sid}/messages`, { content: '已为您处理完毕' }, bearer(a28))).status, 201);
  assert.equal((await server.request('PUT', `/api/sessions/${sid}/tags`, { tags: ['内部标签'] }, bearer(a28))).status, 200);
  assert.equal((await server.request('POST', `/api/sessions/${sid}/notes`, { text: '内部备注' }, bearer(a28))).status, 201);
  assert.equal((await server.request('POST', `/api/sessions/${sid}/resolve`, { resolution: '已解决' }, bearer(a28))).status, 201);

  // 5. 错租户 siteKey 或 header/body siteKey 不一致均拒绝（403）
  const wrongTenant = await server.request(
    'POST',
    `/api/sessions/${sid}/csat`,
    { score: 5 },
    { 'x-visitor-token': vt, 'x-site-key': 'other-tenant-key' },
  );
  assert.equal(wrongTenant.status, 403);
  assert.equal(wrongTenant.body.msg, 'session_tenant_mismatch');
  const mismatchedKeys = await server.request(
    'POST',
    `/api/sessions/${sid}/csat`,
    { score: 5, siteKey: 'body-other-key' },
    { 'x-visitor-token': vt, 'x-site-key': server.siteKey },
  );
  assert.equal(mismatchedKeys.status, 403);
  assert.equal(mismatchedKeys.body.msg, 'session_tenant_mismatch');

  // 6. 打开访客 SSE 与客服队列 SSE，提交有效评价（2 星差评）
  const visitorSse = await openSse(`${server.base}/api/sessions/${sid}/events?vt=${encodeURIComponent(vt)}`);
  const queueTicket = (await server.request('POST', '/api/auth/sse-ticket', undefined, bearer(a28))).data.ticket;
  const queueSse = await openSse(`${server.base}/api/sessions/events?ticket=${encodeURIComponent(queueTicket)}`);
  assert.ok(await visitorSse.waitFor((evs) => evs.some((e) => e.type === 'session')));
  assert.ok(await queueSse.waitFor((evs) => evs.some((e) => e.type === 'sessions')));

  const submit = await server.request(
    'POST',
    `/api/sessions/${sid}/csat`,
    { score: 2, comment: '  响应有点慢，希望能更快  ', siteKey: server.siteKey },
    { 'x-visitor-token': vt, 'x-site-key': server.siteKey },
  );
  assert.equal(submit.status, 201);
  assert.equal(submit.data.csat.score, 2);
  assert.equal(submit.data.csat.comment, '响应有点慢，希望能更快');
  assert.ok(submit.data.csat.ratedAt);
  // 返回的 csat 与 session 走访客白名单：不含 agentId / agentName / tags / notes / workflow
  assert.equal('agentId' in submit.data.csat, false);
  assert.equal('agentName' in submit.data.csat, false);
  assert.equal(submit.data.session.csat.score, 2);
  assert.equal('agentId' in submit.data.session.csat, false);
  assert.equal('agentName' in submit.data.session.csat, false);
  assert.equal('tags' in submit.data.session, false);
  assert.equal('notes' in submit.data.session, false);
  assert.equal('workflow' in submit.data.session, false);

  // SSE 两侧实时收到 csat
  assert.ok(await visitorSse.waitFor((evs) => evs.some((e) => e.type === 'session' && e.data.session?.csat?.score === 2)));
  assert.ok(await queueSse.waitFor((evs) => evs.some((e) =>
    e.type === 'sessions' && e.data.sessions.some((s) => s.sessionId === sid && s.csat?.score === 2)
  )));

  // 访客刷新回读能看到自己的评价，且内部字段仍不可见
  const reload = await server.request('GET', `/api/sessions/${sid}`, undefined, { 'x-visitor-token': vt });
  assert.equal(reload.status, 200);
  assert.equal(reload.data.session.csat.score, 2);
  assert.equal(reload.data.session.csat.comment, '响应有点慢，希望能更快');
  assert.equal('agentId' in reload.data.session.csat, false);
  assert.equal('tags' in reload.data.session, false);

  // 7. 不可重复提交（409 并带回访客安全版已有评价，不含 agentId/agentName）
  const duplicate = await server.request(
    'POST',
    `/api/sessions/${sid}/csat`,
    { score: 5, comment: '试图篡改' },
    { 'x-visitor-token': vt },
  );
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.msg, 'csat_already_submitted');
  assert.equal(duplicate.body.data.csat.score, 2);
  assert.equal('agentId' in duplicate.body.data.csat, false);
  assert.equal('agentName' in duplicate.body.data.csat, false);

  visitorSse.close();
  queueSse.close();
});

test('并发 Promise.all 双提交 CSAT：仅一次成功，另一次返回 409 且不覆写评分', async () => {
  const sid = `v-${stamp}-csat-race`;
  const first = await server.chat(sid, '转人工');
  const vt = first.data.visitorToken;
  await server.request('POST', `/api/sessions/${sid}/messages`, { content: '已解决' }, bearer(a28));
  await server.request('POST', `/api/sessions/${sid}/resolve`, {}, bearer(a28));

  const [r1, r2] = await Promise.all([
    server.request('POST', `/api/sessions/${sid}/csat`, { score: 5, comment: 'A' }, { 'x-visitor-token': vt }),
    server.request('POST', `/api/sessions/${sid}/csat`, { score: 1, comment: 'B' }, { 'x-visitor-token': vt }),
  ]);
  const statuses = [r1.status, r2.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [201, 409]);
  const winner = r1.status === 201 ? r1 : r2;
  const loser = r1.status === 409 ? r1 : r2;
  assert.equal(loser.body.msg, 'csat_already_submitted');
  assert.equal(loser.body.data.csat.score, winner.data.csat.score);
  assert.equal('agentId' in loser.body.data.csat, false);
});

test('CSAT 统计指标准确汇总，且 GET /metrics、POST /resolve、PATCH /tickets 均严格按坐席权限隔离低分明细', async () => {
  // 再补：9529 一条 5 星好评（附工单校验） + 未认领结案一条 3 星中差评
  const sidGood = `v-${stamp}-csat-good`;
  const rGood = await server.chat(sidGood, '转人工');
  const ticketId = rGood.data.ticket.id;
  await server.request('POST', `/api/sessions/${sidGood}/messages`, { content: '9529为您处理' }, bearer(a29));

  // P0 回归：9529 调 PATCH /api/tickets/:id，返回 metrics.csat.recentLowScores 不能泄露 9528 的低分会话
  const patchTicket = await server.request('PATCH', `/api/tickets/${ticketId}`, { priority: 'high' }, bearer(a29));
  assert.equal(patchTicket.status, 200);
  assert.equal(
    patchTicket.data.metrics.csat.recentLowScores.some((item) => item.sessionId === `v-${stamp}-csat-main`),
    false,
    'PATCH /api/tickets/:id 返回的 metrics 不得泄露他人低分 CSAT 明细',
  );

  // P0 回归：9529 调 POST /resolve（首次结案 + 已结案幂等分支），均不能泄露 9528 的低分会话
  const resolveFirst = await server.request('POST', `/api/sessions/${sidGood}/resolve`, {}, bearer(a29));
  assert.equal(resolveFirst.status, 201);
  assert.equal(
    resolveFirst.data.metrics.csat.recentLowScores.some((item) => item.sessionId === `v-${stamp}-csat-main`),
    false,
    'POST /resolve 返回的 metrics 不得泄露他人低分 CSAT 明细',
  );
  const resolveAgain = await server.request('POST', `/api/sessions/${sidGood}/resolve`, {}, bearer(a29));
  assert.equal(resolveAgain.status, 201);
  assert.equal(
    resolveAgain.data.metrics.csat.recentLowScores.some((item) => item.sessionId === `v-${stamp}-csat-main`),
    false,
    'POST /resolve 幂等分支返回的 metrics 不得泄露他人低分 CSAT 明细',
  );

  const subGood = await server.request('POST', `/api/sessions/${sidGood}/csat`, { score: 5, comment: '回复很专业' }, { 'x-visitor-token': rGood.data.visitorToken });
  assert.equal(subGood.status, 201);

  const sidMid = `v-${stamp}-csat-mid`;
  const rMid = await server.chat(sidMid, '转人工');
  await server.request('POST', `/api/sessions/${sidMid}/resolve`, {}, bearer(admin));
  const subMid = await server.request('POST', `/api/sessions/${sidMid}/csat`, { score: 3, comment: '流程一般' }, { 'x-visitor-token': rMid.data.visitorToken });
  assert.equal(subMid.status, 201);

  const mAdmin = (await server.request('GET', '/api/metrics', undefined, bearer(admin))).data;
  assert.equal(mAdmin.csat.ratedCount, 4); // csat-main(2), csat-race(5或1), csat-good(5), csat-mid(3)
  const adminLowIds = mAdmin.csat.recentLowScores.map((item) => item.sessionId);
  assert.ok(adminLowIds.includes(`v-${stamp}-csat-main`));
  assert.ok(adminLowIds.includes(sidMid));
  assert.equal(adminLowIds.includes(sidGood), false);

  // 9529 看指标：不能在低分列表里看到 9528 名下的会话，但可以看到未认领的 sidMid
  const m29 = (await server.request('GET', '/api/metrics', undefined, bearer(a29))).data;
  const ids29 = m29.csat.recentLowScores.map((item) => item.sessionId);
  assert.equal(ids29.includes(`v-${stamp}-csat-main`), false, '9529 不能看到 9528 名下的低分会话');
  assert.equal(ids29.includes(`v-${stamp}-csat-race`), false, '9529 不能看到 9528 名下的并发测试会话');
  assert.ok(ids29.includes(sidMid), '9529 可以看到未认领的低分会话');

  // 9528 可以看到自己的低分会话和未认领的低分会话
  const m28 = (await server.request('GET', '/api/metrics', undefined, bearer(a28))).data;
  const ids28 = m28.csat.recentLowScores.map((item) => item.sessionId);
  assert.ok(ids28.includes(`v-${stamp}-csat-main`));
  assert.ok(ids28.includes(sidMid));
});

test('P1-1 回归：结案评 1 星后访客重开并由另一客服接手，原 1 星归属仍固化给原客服且不漂移给新客服', async () => {
  const sid = `v-${stamp}-csat-reopen`;
  const first = await server.chat(sid, '转人工');
  const vt = first.data.visitorToken;

  // 第一轮：9528 接手并结案，访客打 1 星差评
  assert.equal((await server.request('POST', `/api/sessions/${sid}/messages`, { content: '9528 首次接待' }, bearer(a28))).status, 201);
  assert.equal((await server.request('POST', `/api/sessions/${sid}/resolve`, {}, bearer(a28))).status, 201);
  const rated = await server.request(
    'POST',
    `/api/sessions/${sid}/csat`,
    { score: 1, comment: '首次接待未解决' },
    { 'x-visitor-token': vt },
  );
  assert.equal(rated.status, 201);

  // 第二轮：访客次日重开会话并转人工，由 9529 接手
  const reopen = await server.chat(sid, '转人工', {}, { 'x-visitor-token': vt });
  assert.equal(reopen.status, 201);
  assert.equal(reopen.data.session.status, 'waiting_human');
  const claim29 = await server.request('POST', `/api/sessions/${sid}/messages`, { content: '9529 来重新跟进' }, bearer(a29));
  assert.equal(claim29.status, 201);
  assert.equal(claim29.data.session.assignedAgentId, '9529');
  assert.equal(claim29.data.session.csat.agentId, '9528');
  assert.equal(claim29.data.session.csat.agentName, '客服9528');

  // 管理员视角：该条 1 星差评归属仍为「客服9528」，绝不错误记到「客服9529」头上
  const mAdmin = (await server.request('GET', '/api/metrics', undefined, bearer(admin))).data;
  const adminEntry = mAdmin.csat.recentLowScores.find((item) => item.sessionId === sid);
  assert.ok(adminEntry);
  assert.equal(adminEntry.score, 1);
  assert.equal(adminEntry.assignedAgentName, '客服9528');

  // 9529 视角：新接手人不承接 9528 的 1 星差评
  const m29 = (await server.request('GET', '/api/metrics', undefined, bearer(a29))).data;
  assert.equal(m29.csat.recentLowScores.some((item) => item.sessionId === sid), false);

  // 9528 视角：原负责客服仍能看到自己的历史 1 星评价记录
  const m28 = (await server.request('GET', '/api/metrics', undefined, bearer(a28))).data;
  const entry28 = m28.csat.recentLowScores.find((item) => item.sessionId === sid);
  assert.ok(entry28);
  assert.equal(entry28.assignedAgentName, '客服9528');
});
