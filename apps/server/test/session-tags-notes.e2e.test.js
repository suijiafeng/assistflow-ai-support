// 会话标签与内部备注端到端测试：自动意图标签、手动增删、权限隔离、SSE 推送与访客白名单校验。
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

test('自动意图标签：命中业务意图自动打标，手动移除后同意图不复活，新意图仍可自动打标', async () => {
  const sid = `v-${stamp}-autotag`;
  const first = await server.chat(sid, '项目怎么报价？');
  assert.equal(first.status, 201);
  const vt = first.data.visitorToken;

  // 客服视角能看到自动打上的「报价」标签
  const d1 = await server.request('GET', `/api/sessions/${sid}`, undefined, bearer(a28));
  assert.equal(d1.status, 200);
  assert.deepEqual(d1.data.session.tags, ['报价']);

  // 访客视角绝看不到 tags / autoTaggedIntents / notes
  assert.equal('tags' in first.data.session, false);
  assert.equal('autoTaggedIntents' in first.data.session, false);
  assert.equal('notes' in first.data.session, false);

  // 客服手动移除「报价」并加上「重点客户」
  const edited = await server.request('PUT', `/api/sessions/${sid}/tags`, { tags: ['重点客户'] }, bearer(a28));
  assert.equal(edited.status, 200);
  assert.deepEqual(edited.data.session.tags, ['重点客户']);

  // 访客再次问报价：不会把手动移除的「报价」又加回来
  const second = await server.chat(sid, '报价一般怎么算？', {}, { 'x-visitor-token': vt });
  assert.equal(second.status, 201);
  const d2 = await server.request('GET', `/api/sessions/${sid}`, undefined, bearer(a28));
  assert.deepEqual(d2.data.session.tags, ['重点客户']);

  // 访客切换新业务意图（合作流程）：自动补充「合作」，同时保留已有自定义标签
  const third = await server.chat(sid, '合作流程是什么？', {}, { 'x-visitor-token': vt });
  assert.equal(third.status, 201);
  const d3 = await server.request('GET', `/api/sessions/${sid}`, undefined, bearer(a28));
  assert.deepEqual(d3.data.session.tags, ['重点客户', '合作']);
});

test('会话标签与内部备注：参数校验、权限隔离、实时 SSE 推送与访客绝不泄漏', async () => {
  const sid = `v-${stamp}-collab`;
  const first = await server.chat(sid, '转人工');
  assert.equal(first.status, 201);
  const vt = first.data.visitorToken;

  // 9528 认领会话
  const claim = await server.request('POST', `/api/sessions/${sid}/messages`, { content: '您好，我来跟进' }, bearer(a28));
  assert.equal(claim.status, 201);

  // 订阅客服队列 SSE 和访客会话 SSE
  const queueTicket = (await server.request('POST', '/api/auth/sse-ticket', undefined, bearer(a28))).data.ticket;
  const queueSse = await openSse(`${server.base}/api/sessions/events?ticket=${encodeURIComponent(queueTicket)}`);
  const visitorSse = await openSse(`${server.base}/api/sessions/${sid}/events?vt=${encodeURIComponent(vt)}`);
  assert.equal(queueSse.status, 200);
  assert.equal(visitorSse.status, 200);
  assert.ok(await queueSse.waitFor((evs) => evs.some((e) => e.type === 'sessions')));
  assert.ok(await visitorSse.waitFor((evs) => evs.some((e) => e.type === 'session')));

  // 标签参数校验
  const badType = await server.request('PUT', `/api/sessions/${sid}/tags`, { tags: '报价' }, bearer(a28));
  assert.equal(badType.status, 400);
  const tooLong = await server.request('PUT', `/api/sessions/${sid}/tags`, { tags: ['一二三四五六七八九十一二三四五六七'] }, bearer(a28));
  assert.equal(tooLong.status, 400);
  const tooMany = await server.request('PUT', `/api/sessions/${sid}/tags`, { tags: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'] }, bearer(a28));
  assert.equal(tooMany.status, 400);

  // 正常写入标签（含大小写去重与空白折叠）
  const putTags = await server.request('PUT', `/api/sessions/${sid}/tags`, { tags: [' VIP ', 'vip', '待回访', '  '] }, bearer(a28));
  assert.equal(putTags.status, 200);
  assert.deepEqual(putTags.data.session.tags, ['VIP', '待回访']);

  // 队列 SSE 收到新标签
  assert.ok(await queueSse.waitFor((evs) => evs.some((e) =>
    e.type === 'sessions' && e.data.sessions.some((s) => s.sessionId === sid && s.tags?.includes('待回访'))
  )));

  // 9529 无权修改 9528 的会话标签或添加备注
  const otherTags = await server.request('PUT', `/api/sessions/${sid}/tags`, { tags: ['非法'] }, bearer(a29));
  assert.equal(otherTags.status, 403);
  const otherNote = await server.request('POST', `/api/sessions/${sid}/notes`, { text: '越权备注' }, bearer(a29));
  assert.equal(otherNote.status, 403);

  // 备注参数校验
  const emptyNote = await server.request('POST', `/api/sessions/${sid}/notes`, { text: '   ' }, bearer(a28));
  assert.equal(emptyNote.status, 400);
  const longNote = await server.request('POST', `/api/sessions/${sid}/notes`, { text: '测'.repeat(501) }, bearer(a28));
  assert.equal(longNote.status, 400);

  // 9528 和管理员分别添加内部备注
  const n1 = await server.request('POST', `/api/sessions/${sid}/notes`, { text: '客户预算 5 万，周三回访' }, bearer(a28));
  assert.equal(n1.status, 201);
  assert.equal(n1.data.note.agentId, '9528');
  const n2 = await server.request('POST', `/api/sessions/${sid}/notes`, { text: '管理员备注：可安排加急排期' }, bearer(admin));
  assert.equal(n2.status, 201);
  assert.equal(n2.data.note.agentId, '9527');
  assert.equal(n2.data.session.notes.length, 2);

  // 9528 不能删管理员写的备注；9529（第三方普通客服）无权删 9528 会话上的任何备注；9528 可以删自己写的备注
  const delAdminNoteByAgent = await server.request('DELETE', `/api/sessions/${sid}/notes/${n2.data.note.id}`, undefined, bearer(a28));
  assert.equal(delAdminNoteByAgent.status, 403);
  const delNoteByThirdAgent = await server.request('DELETE', `/api/sessions/${sid}/notes/${n1.data.note.id}`, undefined, bearer(a29));
  assert.equal(delNoteByThirdAgent.status, 403);
  const delOwnNote = await server.request('DELETE', `/api/sessions/${sid}/notes/${n1.data.note.id}`, undefined, bearer(a28));
  assert.equal(delOwnNote.status, 200);
  assert.equal(delOwnNote.data.deleted, true);
  assert.equal(delOwnNote.data.session.notes.length, 1);

  // 管理员可以删任意备注；删不存在的返回 404
  const delMissing = await server.request('DELETE', `/api/sessions/${sid}/notes/missing-id`, undefined, bearer(admin));
  assert.equal(delMissing.status, 404);
  const delByAdmin = await server.request('DELETE', `/api/sessions/${sid}/notes/${n2.data.note.id}`, undefined, bearer(admin));
  assert.equal(delByAdmin.status, 200);
  assert.equal(delByAdmin.data.session.notes.length, 0);

  // 标签/备注写操作不向访客 SSE 推送多余事件（仍只有建连时的 1 条初始 session 事件）
  const n3 = await server.request('POST', `/api/sessions/${sid}/notes`, { text: '仅内部可见-机密报价底线' }, bearer(a28));
  assert.equal(n3.status, 201);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(
    visitorSse.events().filter((e) => e.type === 'session').length,
    1,
    '仅客服可见的标签与内部备注变更不应触发访客 SSE 推送',
  );

  // 由客服发普通消息触发访客 SSE，核对访客 GET 与 SSE 绝不泄漏任何标签或备注内容
  assert.equal((await server.request('POST', `/api/sessions/${sid}/messages`, { content: '方案已整理好' }, bearer(a28))).status, 201);
  assert.ok(await visitorSse.waitFor((evs) => evs.some((e) => e.type === 'session' && e.data.messages?.some((m) => m.content === '方案已整理好'))));
  assert.equal(visitorSse.text.includes('仅内部可见'), false, '访客 SSE 不能泄漏内部备注');
  assert.equal(visitorSse.text.includes('待回访'), false, '访客 SSE 不能泄漏会话标签');

  const visitorGet = await server.request('GET', `/api/sessions/${sid}`, undefined, { 'x-visitor-token': vt });
  assert.equal(visitorGet.status, 200);
  assert.equal('tags' in visitorGet.data.session, false);
  assert.equal('notes' in visitorGet.data.session, false);

  // 访客继续发消息不覆盖已有标签与备注
  const cont = await server.chat(sid, '收到，谢谢', {}, { 'x-visitor-token': vt });
  assert.equal(cont.status, 201);
  const afterChat = await server.request('GET', `/api/sessions/${sid}`, undefined, bearer(a28));
  assert.deepEqual(afterChat.data.session.tags, ['VIP', '待回访']);
  assert.equal(afterChat.data.session.notes.length, 1);
  assert.equal(afterChat.data.session.notes[0].text, '仅内部可见-机密报价底线');

  queueSse.close();
  visitorSse.close();
});
