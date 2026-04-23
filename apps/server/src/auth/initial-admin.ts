import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { hashPassword } from './jwt.js';
import type { AgentAccount } from './auth.service.js';

// 固定发布时三个原厂账号的完整文件指纹。运行目录中的账号文件可能已经被修改，不能用它作参照。
const SEED_SHA256 = '9e3bade31cf5c79ed463cde7913377c8d841364ac6191fca31e5edcfbe2af6d7';

export async function initializeAdmin(file: string, password: string): Promise<void> {
  const seed = await fs.readFile(file);
  if (createHash('sha256').update(seed).digest('hex') !== SEED_SHA256) return;
  const source = await fs.lstat(file);
  if (!source.isFile() || source.nlink !== 1) throw new Error('初次配置管理员需要独立的 agents.json 文件');
  if (password.length < 12 || password.length > 128 || password !== password.trim()) {
    throw new Error('ASSISTFLOW_INITIAL_ADMIN_PASSWORD 需要 12 至 128 位，首尾不能有空白');
  }

  // 同一目录的暂存文件也用作排他锁。只由成功创建它的进程清理，不接管其他实例的锁。
  const stage = file + '.initializing';
  const deadline = Date.now() + 3000;
  let handle;
  for (;;) {
    try {
      handle = await fs.open(stage, 'wx', 0o600);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (!(await fs.readFile(file)).equals(seed)) return;
      if (Date.now() >= deadline) throw new Error('管理员初始化正在进行，请检查 agents.json.initializing');
      await delay(40);
    }
  }

  let published = false;
  try {
    const accounts: AgentAccount[] = JSON.parse(seed.toString('utf8'));
    const admin = accounts.find(a => a.id === '9527' && a.role === 'admin')!;
    admin.salt = randomBytes(16).toString('hex');
    admin.passwordHash = hashPassword(password, admin.salt);
    admin.tokenVersion = 1;
    await handle.writeFile(JSON.stringify(accounts, null, 2) + '\n');
    await handle.sync();
    await handle.close();
    // 另一个启动进程可能已抢先完成，或者部署期间有人更换了账号文件。
    const current = await fs.lstat(file);
    if (source.dev !== current.dev || source.ino !== current.ino || current.nlink !== 1 ||
        !(await fs.readFile(file)).equals(seed)) return;
    await fs.rename(stage, file);
    published = true;
  } finally {
    await handle.close();
    if (!published) await fs.unlink(stage);
  }
}
