// 单元测试：标签清洗工具、SQLite 重启持久化（tags / notes / csat）、以及挂件 useChatSession 的 CSAT 状态机边界。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import * as shared from '../../../packages/shared/dist/index.js';
import { createStore } from '../dist/store/store.js';
import { SessionsService } from '../dist/sessions/sessions.service.js';
import { MetricsService } from '../dist/metrics/metrics.service.js';

function loadTs(relativePath, imports = {}) {
  const source = readFileSync(new URL(relativePath, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', compiled)((specifier) => {
    assert.ok(Object.hasOwn(imports, specifier), 'unexpected dependency: ' + specifier);
    return imports[specifier];
  }, module, module.exports);
  return module.exports;
}

function hookRuntime() {
  const slots = [];
  let cursor = 0;
  let dirty = false;
  let effects = [];
  const same = (a, b) => a?.length === b?.length && a.every((v, i) => Object.is(v, b[i]));
  return {
    react: {
      useState(initial) {
        const index = cursor++;
        if (!slots[index]) {
          const slot = { value: typeof initial === 'function' ? initial() : initial };
          slot.set = (update) => {
            const next = typeof update === 'function' ? update(slot.value) : update;
            if (!Object.is(next, slot.value)) dirty = true;
            slot.value = next;
          };
          slots[index] = slot;
        }
        return [slots[index].value, slots[index].set];
      },
      useRef(initial) {
        const index = cursor++;
        slots[index] ??= { current: initial };
        return slots[index];
      },
      useCallback(callback, deps) {
        const index = cursor++;
        if (!slots[index] || !same(slots[index].deps, deps)) slots[index] = { callback, deps };
        return slots[index].callback;
      },
      useEffect(effect, deps) {
        const index = cursor++;
        if (slots[index] && same(slots[index].deps, deps)) return;
        const previous = slots[index];
        slots[index] = { deps, cleanup: previous?.cleanup };
        effects.push(() => {
          slots[index].cleanup?.();
          slots[index].cleanup = effect();
        });
      },
    },
    render(hook, props) {
      let result;
      let passes = 0;
      do {
        assert.ok(passes++ < 30, 'hook render should settle');
        dirty = false;
        cursor = 0;
        result = hook(props);
        const pending = effects;
        effects = [];
        for (const effect of pending) effect();
      } while (dirty);
      return result;
    },
    unmount() { for (const slot of slots) slot.cleanup?.(); },
  };
}

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

test('shared 标签工具：空白折叠、大小写去重、上限裁剪与业务意图映射', () => {
  assert.equal(shared.normalizeSessionTag('  VIP   客户  '), 'VIP 客户');
  assert.equal(shared.normalizeSessionTag('12345678901234567890').length, shared.LIMITS.MAX_SESSION_TAG_LENGTH);
  assert.deepEqual(
    shared.normalizeSessionTags(['报价', '  ', 'VIP', 'vip', 'A', 'B', 'C', 'D', 'E', 'F', 'G']),
    ['报价', 'VIP', 'A', 'B', 'C', 'D', 'E', 'F'],
  );
  assert.equal(shared.autoTagForIntent('pricing'), '报价');
  assert.equal(shared.autoTagForIntent('hiring'), '招聘');
  assert.equal(shared.autoTagForIntent('general'), null);
  assert.equal(shared.hasSessionTag(['VIP', '报价'], 'vip'), true);
  assert.equal(shared.hasSessionTag(['报价'], '合作'), false);
});

async function bootSqliteSessions(sqlitePath) {
  const store = createStore({ driver: 'sqlite', sqlitePath });
  await store.init();
  const snapshot = await store.loadAll();
  const backend = {
    ...store,
    getPersisted: () => snapshot,
    loadSession: store.getSession,
    loadConversation: store.getConversation,
  };
  const sessions = new SessionsService(backend);
  await sessions.onModuleInit();
  return { store, sessions };
}

test('SQLite 持久化：会话标签、自动打标记录、内部备注与 CSAT 跨重启完整保留', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'assistflow-tags-csat-'));
  const sqlitePath = path.join(dir, 'test.db');
  const first = await bootSqliteSessions(sqlitePath);

  try {
    first.sessions.upsertSession({
      sessionId: 's-persist-1',
      message: '请问怎么报价？',
      workflow: {
        ai: { provider: 'local', model: 'rule', used: false, fallback: false, error: null },
        intent: 'pricing',
        sentiment: 'neutral',
        needHuman: false,
        reason: '',
        inquiry: null,
        ticket: null,
        sources: [],
      },
    });
    first.sessions.updateTags('s-persist-1', ['重点客户', '待回访']);
    const added = first.sessions.addNote('s-persist-1', { agentId: '9528', agentName: '客服9528', text: '客户希望下周交付' });
    assert.ok(added?.note.id);
    const current = first.sessions.get('s-persist-1');
    first.sessions.setSession({
      ...current,
      status: 'closed',
      assignedAgentId: '9528',
      assignedAgentName: '客服9528',
      resolvedAt: new Date().toISOString(),
    });
    const rated = first.sessions.submitCsat('s-persist-1', { score: 4, comment: '整体满意' });
    assert.equal(rated.status, 'ok');
    assert.equal(rated.csat.agentId, '9528');
    assert.equal(rated.csat.agentName, '客服9528');
  } finally {
    await first.store.close();
  }

  // 重新打开数据库实例
  const second = await bootSqliteSessions(sqlitePath);

  try {
    const restored = second.sessions.get('s-persist-1');
    assert.ok(restored);
    assert.deepEqual(restored.tags, ['重点客户', '待回访']);
    assert.deepEqual(restored.autoTaggedIntents, ['pricing']);
    assert.equal(restored.notes?.length, 1);
    assert.equal(restored.notes[0].text, '客户希望下周交付');
    assert.equal(restored.csat?.score, 4);
    assert.equal(restored.csat?.comment, '整体满意');
    assert.equal(restored.csat?.agentId, '9528');
    assert.equal(restored.csat?.agentName, '客服9528');
    assert.ok(restored.csat?.ratedAt);
  } finally {
    await second.store.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('MetricsService：无身份调用默认不暴露低分明细，且兼容缺 agentId 的旧版 CSAT 记录', () => {
  const sessions = [
    {
      sessionId: 'legacy-low',
      displayName: '访客 A',
      status: 'closed',
      needHuman: false,
      priority: 'normal',
      assignedAgentId: '9528',
      assignedAgentName: '客服9528',
      updatedAt: '2026-04-25T01:00:00Z',
      csat: { score: 2, comment: '旧版记录无 agentId', ratedAt: '2026-04-25T01:00:00Z' },
    },
    {
      sessionId: 'reopened-low',
      displayName: '访客 B',
      status: 'assigned',
      needHuman: false,
      priority: 'normal',
      assignedAgentId: '9529',
      assignedAgentName: '客服9529',
      updatedAt: '2026-04-25T02:00:00Z',
      csat: { score: 1, comment: '原客服差评', ratedAt: '2026-04-25T01:30:00Z', agentId: '9528', agentName: '客服9528' },
    },
  ];
  const metrics = new MetricsService(
    { list: () => sessions, messageCount: 0 },
    { all: [] },
    { loadDailyMetrics: async () => [], saveDailyMetric: () => {} },
  );

  // 未传 agent：保留聚合指标，但 recentLowScores 必须为空（fail-closed）
  const anon = metrics.buildMetrics();
  assert.equal(anon.csat.ratedCount, 2);
  assert.equal(anon.csat.lowScoreCount, 2);
  assert.deepEqual(anon.csat.recentLowScores, []);

  // 普通客服 9529：既看不到旧版属于 9528 的记录，也不背锅重开会话原 9528 的 1 星差评
  const for29 = metrics.buildMetrics({ id: '9529', role: 'agent' });
  assert.deepEqual(for29.csat.recentLowScores, []);

  // 普通客服 9528：两条均可见且均归属「客服9528」
  const for28 = metrics.buildMetrics({ id: '9528', role: 'agent' });
  assert.deepEqual(for28.csat.recentLowScores.map((x) => x.sessionId), ['reopened-low', 'legacy-low']);
  assert.ok(for28.csat.recentLowScores.every((x) => x.assignedAgentName === '客服9528'));
});

test('SessionsService.loadSession 仅回源会话元数据，不触发 loadConversation 且不受消息表异常影响', async () => {
  let sessionCalls = 0;
  let convCalls = 0;
  const persistedSession = {
    sessionId: 'cold-1',
    displayName: '访客 COLD',
    profile: null,
    visitor: null,
    status: 'closed',
    priority: 'normal',
    lastMessage: '',
    lastIntent: 'general',
    sentiment: 'neutral',
    needHuman: false,
    reason: '',
    inquiryId: null,
    ticketId: null,
    assignedAgentId: '9528',
    assignedAgentName: '客服9528',
    workflow: null,
    createdAt: '2026-04-25T00:00:00Z',
    updatedAt: '2026-04-25T00:00:00Z',
  };
  const backend = {
    enabled: true,
    whenReady: Promise.resolve(),
    getPersisted: () => ({ sessions: [], conversations: [], tickets: [], widgetKeys: [] }),
    saveSession: () => Promise.resolve(),
    loadSession: async (id) => { sessionCalls += 1; return id === 'cold-1' ? persistedSession : null; },
    loadConversation: async () => { convCalls += 1; throw new Error('conversations table unavailable'); },
  };
  const svc = new SessionsService(backend);
  await svc.onModuleInit();
  const loaded = await svc.loadSession('cold-1');
  assert.equal(loaded?.sessionId, 'cold-1');
  assert.equal(sessionCalls, 1);
  assert.equal(convCalls, 0);
});

test('挂件 useChatSession：CSAT 防重点击、切站点隔离、409 已评恢复与保存警告', async (t) => {
  const storageValues = new Map([
    ['assistflow.visitor.site-a', 'v-aaaaaa'],
    ['assistflow:vt:v-aaaaaa', 'tok-a'],
    ['assistflow.visitor.site-b', 'v-bbbbbb'],
    ['assistflow:vt:v-bbbbbb', 'tok-b'],
  ]);
  const storage = {
    getItem: (k) => storageValues.get(k) ?? null,
    setItem: (k, v) => storageValues.set(k, String(v)),
    removeItem: (k) => storageValues.delete(k),
  };
  const events = [];
  class FakeEventSource {
    static CLOSED = 2;
    readyState = 0;
    listeners = new Map();
    constructor(url) { this.url = url; events.push(this); }
    close() { this.readyState = 2; }
    addEventListener(name, listener) { this.listeners.set(name, listener); }
    emit(data) { this.listeners.get('session')?.({ data: JSON.stringify(data) }); }
  }
  const requests = [];
  let csatHandler;
  const browser = {
    window: { localStorage: storage, location: { href: 'https://demo.test/' }, setTimeout: () => 0, clearTimeout: () => {} },
    EventSource: FakeEventSource,
    requestAnimationFrame: (cb) => { cb(); return 0; },
    fetch: async (url, options = {}) => {
      const call = { url: String(url), path: new URL(url).pathname, headers: options.headers || {}, payload: options.body ? JSON.parse(options.body) : undefined };
      requests.push(call);
      if (call.path.endsWith('/csat')) return csatHandler(call);
      return json({ session: { status: 'closed', updatedAt: '2026-01-01T00:00:05.000Z' }, messages: [] });
    },
  };
  const prev = new Map(Object.keys(browser).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  for (const [k, v] of Object.entries(browser)) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  const runtime = hookRuntime();
  const { useChatSession } = loadTs('../../widget/src/hooks/useChatSession.ts', {
    react: runtime.react,
    '@assistflow/shared': shared,
    '../visitorId.js': loadTs('../../widget/src/visitorId.ts'),
    '../visitorToken.js': loadTs('../../widget/src/visitorToken.ts'),
    '../chatApi.js': loadTs('../../widget/src/chatApi.ts'),
  });
  const props = {
    apiBase: 'https://api.test', siteKey: 'site-a', tenantId: 't-a', input: '', pending: [],
    setInput: () => {}, clearPending: () => {}, checkRateLimit: () => true, startCooldown: () => {},
  };
  const render = (patch = {}) => { Object.assign(props, patch); return runtime.render(useChatSession, props); };
  t.after(() => {
    runtime.unmount();
    for (const [k, d] of prev) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
    }
  });

  // 1. 并发防重提交 + saveWarning 保留 + headers 携带令牌与租户 key
  const pendingCsat = deferred();
  csatHandler = () => pendingCsat.promise;
  let state = render();
  await new Promise((r) => setImmediate(r));
  state = render();
  assert.equal(state.sessionClosed, true);
  assert.equal(state.csat, null);

  const p1 = state.submitCsat(5, '  非常好  ');
  state = render();
  assert.equal(state.submittingCsat, true);
  await state.submitCsat(4, '重复点击');
  const csatCalls = requests.filter((r) => r.path.endsWith('/csat'));
  assert.equal(csatCalls.length, 1, '提交期间再次点击不能发第二次请求');
  assert.equal(csatCalls[0].headers['x-visitor-token'], 'tok-a');
  assert.equal(csatCalls[0].headers['x-site-key'], 'site-a');
  assert.equal(csatCalls[0].payload.comment, '非常好');

  pendingCsat.resolve(json({
    session: { status: 'closed', updatedAt: '2026-01-01T00:00:08.000Z', csat: { score: 5, comment: '非常好', ratedAt: '2026-01-01T00:00:08.000Z' } },
    csat: { score: 5, comment: '非常好', ratedAt: '2026-01-01T00:00:08.000Z' },
    saveWarning: 'pending',
  }, 201));
  await p1;
  state = render();
  assert.equal(state.submittingCsat, false);
  assert.equal(state.csat?.score, 5);
  assert.equal(state.saveWarning, 'pending');

  // 2. 切换站点时重置 csat，且 409 已评响应能平滑恢复已有评分
  state = render({ siteKey: 'site-b', tenantId: 't-b' });
  await new Promise((r) => setImmediate(r));
  state = render();
  assert.equal(state.csat, null);
  csatHandler = () => json({
    code: 409,
    msg: 'csat_already_submitted',
    data: { csat: { score: 3, comment: '另一标签页已评', ratedAt: '2026-01-01T00:00:09.000Z' } },
  }, 409);
  await state.submitCsat(5, '');
  state = render();
  assert.equal(state.csat?.score, 3);
  assert.equal(state.csat?.comment, '另一标签页已评');

  // 3. 服务端快照缺失 csat 时同步清零，不残留旧评价状态
  events.at(-1).emit({
    session: { status: 'bot', updatedAt: '2026-01-01T00:00:12.000Z' },
    messages: [],
  });
  state = render();
  assert.equal(state.sessionClosed, false);
  assert.equal(state.csat, null);
});
