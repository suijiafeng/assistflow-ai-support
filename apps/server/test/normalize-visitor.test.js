import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeVisitor } from '../dist/common/normalize.js';

test('normalizeVisitor 仅保留 http/https 来源页并拦截危险协议', () => {
  assert.equal(normalizeVisitor({ code: '' }), null);
  assert.equal(normalizeVisitor({ code: '  ' }), null);

  assert.deepEqual(
    normalizeVisitor({ code: 'ABC1', createdAt: '2026-04-25T00:00:00Z', pageUrl: 'https://example.com/pricing?plan=pro' }),
    { code: 'ABC1', createdAt: '2026-04-25T00:00:00Z', pageUrl: 'https://example.com/pricing?plan=pro' },
  );

  assert.equal(normalizeVisitor({ code: 'ABC1', pageUrl: 'http://localhost:3001/' })?.pageUrl, 'http://localhost:3001/');
  assert.equal(normalizeVisitor({ code: 'ABC1', pageUrl: 'javascript:alert(1)' })?.pageUrl, null);
  assert.equal(normalizeVisitor({ code: 'ABC1', pageUrl: 'data:text/html,<script>alert(1)</script>' })?.pageUrl, null);
  assert.equal(normalizeVisitor({ code: 'ABC1', pageUrl: 'not-a-valid-url' })?.pageUrl, null);
});
