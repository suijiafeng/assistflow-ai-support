import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startMockOpenAI } from './helpers/mock-openai.js';
import { startServer } from './helpers/server.js';

test('生产新库默认不启用演示租户，工作台开通的站点仍可接待', async t => {
  const server = await startServer({ NODE_ENV: 'production', DEMO_ENABLED: '' });
  t.after(() => server.stop());
  const demo = await server.chat('v-demo-off', '转人工', { siteKey: 'd0KX6-CDtI-Gaxc-fR1K', tenantId: 'tn_846ad88eee' });
  assert.equal(demo.status, 403);
  assert.equal(demo.body.msg, 'invalid_site_key');
  const real = await server.chat('v-registered', '转人工');
  assert.equal(real.status, 201);
  assert.ok(real.data.ticket?.id);
});

test('正式模式忽略旧卷的演示进度和订单，演示口令及静态站开关不影响结果', async t => {
  const server = await startServer({ NODE_ENV: 'production', DEMO_ENABLED: 'true' });
  t.after(() => server.stop());
  const demo = await server.chat('v-demo-on', '转人工', { siteKey: 'd0KX6-CDtI-Gaxc-fR1K', tenantId: 'tn_846ad88eee' });
  assert.equal(demo.status, 201);
  const status = await server.chat('prod-id', '查询项目 P1001');
  assert.equal(status.status, 201);
  assert.equal(status.data.inquiry, null);
  assert.match(status.data.reply, /未查到|没有查到/);
  assert.doesNotMatch(status.data.reply, /P1001|C2026|个人品牌官网|报价已发送/);
  const hint = await server.chat('prod-hint', '如何查询项目进度？');
  assert.match(hint.data.reply, /转人工/);
  assert.doesNotMatch(hint.data.reply, /P1001|C2026|L3308/);
  const order = await server.chat('prod-order', '帮我查订单');
  assert.doesNotMatch(order.data.reply, /DEMO-|演示数据|已发货/);
  const tools = await server.request('GET', '/api/widget-keys/' + server.siteKey + '/agent-tools', undefined,
    { authorization: 'Bearer ' + server.agentToken });
  assert.deepEqual(tools.data.tools.map(tool => tool.name), ['create_ticket', 'transfer_human']);
  const human = await server.chat('prod-human', '转人工');
  assert.ok(human.data.ticket?.id);
});

test('正式模式只返回指定文件的公开字段，进度查询不交给模型，模型无法使用演示工具', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'assist-inquiries-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'public.json');
  await writeFile(file, JSON.stringify([{ id: 'R20260', title: '联调工单', type: '项目', statusText: '等待验收',
    nextStep: '核对材料', eta: '待确认', internal: '不公开' }]));
  const mock = await startMockOpenAI(body => {
    if (body.messages.some(m => m.role === 'tool')) return { text: '此渠道不能查询订单。' };
    return { message: { role: 'assistant', content: null, tool_calls: [
      { id: 'call-1', type: 'function', function: { name: 'query_order', arguments: '{}' } },
    ] } };
  });
  t.after(() => mock.close());
  const server = await startServer({ NODE_ENV: 'production', INQUIRIES_FILE: file, AI_ENABLED: 'true',
    AI_BASE_URL: mock.baseUrl, AI_MODEL: 'mock-model', AI_API_KEY: 'test-only' });
  t.after(() => server.stop());
  const status = await server.chat('custom-id', '查询项目 r20260');
  assert.equal(status.data.inquiry.id, 'R20260');
  assert.match(status.data.reply, /等待验收/);
  assert.doesNotMatch(JSON.stringify(status.data), /不公开/);
  const missing = await server.chat('custom-missing', 'C2026 进度如何');
  assert.equal(missing.data.inquiry, null);
  assert.doesNotMatch(missing.data.reply, /开发进行中/);
  assert.equal(mock.requests.length, 0);
  const order = await server.chat('custom-order', '帮我查订单');
  assert.equal(order.status, 201);
  assert.deepEqual(mock.requests[0].tools.map(tool => tool.function.name), ['create_ticket', 'transfer_human']);
  const result = mock.requests[1].messages.find(m => m.role === 'tool');
  assert.match(result.content, /disabled/);
  assert.doesNotMatch(result.content, /DEMO-|演示快递/);
});

test('开发环境和本机演示仍可查询示例进度与订单', async t => {
  for (const env of [{ NODE_ENV: 'development' }, { NODE_ENV: 'production', ALLOW_DEMO_BUSINESS_DATA: 'true' }]) {
    const server = await startServer(env);
    t.after(() => server.stop());
    const status = await server.chat('demo-id', '查询项目 P1001');
    assert.equal(status.data.inquiry.statusText, '方案与报价已发送');
    const order = await server.chat('demo-order', '帮我查订单');
    assert.match(order.data.reply, /演示数据/);
  }
});
