import assert from 'node:assert/strict';
import test from 'node:test';
import { startServer } from './helpers/server.js';

const png = {
  name: '截图.png',
  dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2fkAAAAASUVORK5CYII=',
};

test('纯图片消息写入会话摘要占位，避免工作台列表预览空白', async (t) => {
  const server = await startServer();
  t.after(() => server.stop());
  const sessionId = 'image-summary';

  // 访客仅发 1 张图片
  const first = await server.chat(sessionId, '', { attachments: [png] });
  assert.equal(first.status, 201);
  const detail = await server.detail(sessionId);
  assert.equal(detail.data.session.lastMessage, '[图片]');

  // 客服仅发 1 张图片
  const one = await server.request('POST', `/api/sessions/${sessionId}/messages`, { attachments: [png] }, {
    authorization: `Bearer ${server.agentToken}`,
  });
  assert.equal(one.status, 201);
  assert.equal(one.data.session.lastMessage, '[图片]');

  // 客服仅发 2 张图片
  const two = await server.request('POST', `/api/sessions/${sessionId}/messages`, { attachments: [png, png] }, {
    authorization: `Bearer ${server.agentToken}`,
  });
  assert.equal(two.status, 201);
  assert.equal(two.data.session.lastMessage, '[图片×2]');
});
