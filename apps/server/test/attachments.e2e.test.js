import assert from 'node:assert/strict';
import test from 'node:test';
import { startServer } from './helpers/server.js';

const png = { name: '截图.png', dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2fkAAAAASUVORK5CYII=' };

test('无效附件在开始流式响应或接手会话前整条拒绝，原始图片可单独发送', async (t) => {
  const server = await startServer();
  t.after(() => server.stop());
  const sessionId = 'image-input';
  const payload = { sessionId, message: '转人工', siteKey: server.siteKey, tenantId: server.tenantId };
  const invalid = { dataUrl: png.dataUrl.replace('image/png', 'image/jpeg') };
  const stream = await server.request('POST', '/api/chat/stream', { ...payload, attachments: [png, invalid] });
  assert.equal(stream.status, 400);
  assert.match(stream.body.msg, /图片/);
  assert.equal((await server.chat(sessionId, '转人工', { attachments: Array(5).fill(png) })).status, 400);
  assert.equal((await server.detail(sessionId)).status, 404);
  const created = await server.chat(sessionId, '转人工', { attachments: [png] });
  assert.equal(created.status, 201);
  assert.equal(created.data.messages[0].attachments[0].dataUrl, png.dataUrl);

  const send = (body) => server.request('POST', `/api/sessions/${sessionId}/messages`, body, {
    authorization: `Bearer ${server.agentToken}`,
  });
  assert.equal((await send({ content: '已收到', attachments: [{ dataUrl: png.dataUrl + '!' }] })).status, 400);
  const before = await server.detail(sessionId);
  assert.equal(before.data.session.status, 'waiting_human');
  assert.equal(before.data.messages.length, created.data.messages.length);
  const sent = await send({ attachments: [png] });
  assert.equal(sent.status, 201);
  assert.equal(sent.data.session.status, 'assigned');
  assert.equal(sent.data.messages.at(-1).attachments[0].dataUrl, png.dataUrl);
});
