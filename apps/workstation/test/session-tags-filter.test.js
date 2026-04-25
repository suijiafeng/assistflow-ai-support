import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTypeScript } from './load-typescript.js';

const { collectSessionTagCounts, matchesSessionFilter, mergePatchedSession } = await loadTypeScript(
  new URL('../src/ui/sessionTags.ts', import.meta.url),
);

const makeSession = (overrides = {}) => ({
  displayName: '访客 A1B2',
  visitor: { code: 'V-A1B2', createdAt: null },
  lastMessage: '想了解报价',
  inquiryId: null,
  tags: [],
  ...overrides,
});

test('collectSessionTagCounts：大小写不敏感聚合标签计数并按频次降序排序', () => {
  const counts = collectSessionTagCounts([
    makeSession({ tags: ['报价', 'VIP'] }),
    makeSession({ tags: ['vip', '待回访'] }),
    makeSession({ tags: ['报价', '待回访'] }),
    makeSession({ tags: ['报价'] }),
  ]);
  assert.deepEqual(counts, [
    { label: '报价', count: 3 },
    { label: '待回访', count: 2 },
    { label: 'VIP', count: 2 },
  ]);
});

test('matchesSessionFilter：支持按标签精确筛选、按标签模糊搜索与组合条件', () => {
  const s1 = makeSession({ displayName: '王先生', lastMessage: '咨询报价', tags: ['报价', 'VIP'] });
  const s2 = makeSession({ displayName: '李女士', lastMessage: '预约档期', tags: ['档期'] });

  assert.equal(matchesSessionFilter(s1, { tag: 'vip' }), true);
  assert.equal(matchesSessionFilter(s2, { tag: 'vip' }), false);
  assert.equal(matchesSessionFilter(s1, { keyword: 'vip' }), true);
  assert.equal(matchesSessionFilter(s1, { keyword: '档期' }), false);
  assert.equal(matchesSessionFilter(s1, { keyword: '王', tag: '报价' }), true);
  assert.equal(matchesSessionFilter(s1, { keyword: '李', tag: '报价' }), false);
  assert.equal(matchesSessionFilter(s2, { keyword: '询问近期档期', extraText: '询问近期档期' }), true);
});

test('mergePatchedSession：保留队列摘要字段，并拒绝时间早于当前 SSE 快照的慢写回包', () => {
  const existing = [
    {
      sessionId: 's1',
      displayName: '访客 A',
      status: 'assigned',
      lastMessage: '访客最新消息',
      tags: ['报价'],
      updatedAt: '2026-04-25T10:00:05.000Z',
      messageCount: 12,
      lastMessageId: 'msg-12',
      lastMessageRole: 'user',
    },
  ];

  // 更旧的 HTTP 慢写回包不能回滚已由 SSE 推到的新状态/消息
  const stale = mergePatchedSession(existing, {
    sessionId: 's1',
    status: 'waiting_human',
    lastMessage: '旧消息',
    tags: ['报价', '待回访'],
    updatedAt: '2026-04-25T10:00:02.000Z',
  });
  assert.equal(stale, existing);

  // 更新的写回包就地合并，且保留原有消息计数与未读锚点
  const fresh = mergePatchedSession(existing, {
    sessionId: 's1',
    status: 'assigned',
    lastMessage: '访客最新消息',
    tags: ['报价', '重点客户'],
    updatedAt: '2026-04-25T10:00:06.000Z',
  });
  assert.deepEqual(fresh[0].tags, ['报价', '重点客户']);
  assert.equal(fresh[0].messageCount, 12);
  assert.equal(fresh[0].lastMessageId, 'msg-12');
  assert.equal(fresh[0].lastMessageRole, 'user');
});
