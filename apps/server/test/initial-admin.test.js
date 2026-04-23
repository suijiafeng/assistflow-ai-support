import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { AuthService } from '../dist/auth/auth.service.js';
import { initializeAdmin } from '../dist/auth/initial-admin.js';
import { verifyPassword } from '../dist/auth/jwt.js';
import { startServer } from './helpers/server.js';

const seed = await fs.readFile(new URL('../data/agents.json', import.meta.url), 'utf8');
const password = () => randomBytes(20).toString('hex');

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'initial-admin-'));
  const file = path.join(dir, 'agents.json');
  await fs.writeFile(file, seed);
  const values = { NODE_ENV: 'production', AUTH_SECRET: 'test-only', DATA_DIR: dir,
    ALLOW_DEMO_CREDENTIALS: 'false', ASSISTFLOW_INITIAL_ADMIN_PASSWORD: password() };
  const old = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  Object.assign(process.env, values);
  t.after(async () => {
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await fs.rm(dir, { recursive: true, force: true });
  });
  return file;
}

test('仅生产首次初始化 9527，改密后即使遗留无效的初始口令也不重置', async t => {
  const file = await fixture(t);
  const initial = process.env.ASSISTFLOW_INITIAL_ADMIN_PASSWORD;
  process.env.NODE_ENV = 'development';
  await new AuthService().onModuleInit();
  assert.equal(await fs.readFile(file, 'utf8'), seed);
  process.env.NODE_ENV = 'production';
  const auth = new AuthService();
  await auth.onModuleInit();
  assert.equal(auth.login('9527', initial)?.agent.role, 'admin');
  assert.equal(auth.login('9527', '123456'), null);
  assert.equal(auth.login('9528', '123456'), null);
  const raw = await fs.readFile(file, 'utf8');
  assert.ok(!raw.includes(initial));
  assert.equal(JSON.parse(raw)[0].tokenVersion, 1);
  assert.deepEqual(JSON.parse(raw).slice(1), JSON.parse(seed).slice(1));
  if (process.platform !== 'win32') assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  const changed = password();
  await auth.updateAgent('9527', { password: changed });
  const before = await fs.readFile(file, 'utf8');
  process.env.ASSISTFLOW_INITIAL_ADMIN_PASSWORD = 'short';
  const next = new AuthService();
  await next.onModuleInit();
  assert.equal(next.login('9527', initial), null);
  assert.equal(next.login('9527', changed)?.agent.role, 'admin');
  assert.equal(await fs.readFile(file, 'utf8'), before);
});

test('已有任何账号、状态、密码或格式变动时不写原文件', async t => {
  const file = await fixture(t);
  for (const edit of [
    rows => { rows[0].active = false; },
    rows => { rows[2].name = '新客服'; },
    rows => { rows[1].tokenVersion = 1; },
    rows => { rows[0].passwordHash = 'edited'; },
    rows => { rows.push({ ...rows[1], id: 'own' }); },
    rows => { rows.pop(); },
    () => {},
  ]) {
    const rows = JSON.parse(seed);
    edit(rows);
    const content = rows.length === 3 && JSON.stringify(rows) === JSON.stringify(JSON.parse(seed))
      ? JSON.stringify(rows) : JSON.stringify(rows, null, 2) + '\n';
    await fs.writeFile(file, content);
    await initializeAdmin(file, password());
    assert.equal(await fs.readFile(file, 'utf8'), content);
  }
});

test('并发首次初始化只有一个口令生效，暂存文件已清理', async t => {
  const file = await fixture(t);
  const passwords = [password(), password(), password()];
  await Promise.all(passwords.map(value => initializeAdmin(file, value)));
  const [admin] = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(passwords.filter(value => verifyPassword(value, admin.salt, admin.passwordHash)).length, 1);
  assert.deepEqual(await fs.readdir(path.dirname(file)), ['agents.json']);
});

test('弱初始口令、写入失败不改变原账号，清理本次暂存文件', async t => {
  const file = await fixture(t);
  await assert.rejects(initializeAdmin(file, '123456'), /12/);
  t.mock.method(fs, 'rename', async () => { throw new Error('模拟磁盘故障'); });
  await assert.rejects(initializeAdmin(file, password()), /模拟磁盘故障/);
  assert.equal(await fs.readFile(file, 'utf8'), seed);
  assert.deepEqual(await fs.readdir(path.dirname(file)), ['agents.json']);
});

test('生产服务可直接用首个管理员登录，拒绝演示口令，日志不含初始值', async t => {
  const secret = password();
  const server = await startServer({ NODE_ENV: 'production', ALLOW_DEMO_CREDENTIALS: 'false',
    ASSISTFLOW_INITIAL_ADMIN_PASSWORD: secret });
  t.after(() => server.stop());
  assert.ok(server.agentToken);
  const refused = await server.request('POST', '/api/auth/login', { agentNo: '9527', password: '123456' });
  assert.equal(refused.status, 401);
  assert.ok(!server.output().includes(secret));
});
