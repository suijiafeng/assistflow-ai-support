import React, { useEffect, useState } from 'react';
import { API, login, type AgentIdentity } from '../api.js';

interface LoginProps {
  onLogin: (agent: AgentIdentity) => void;
}

const REMEMBER_KEY = 'assistflow-remember-agent-no';

function readRememberedAgentNo(): string {
  try {
    return localStorage.getItem(REMEMBER_KEY) || '';
  } catch {
    return '';
  }
}

function persistRememberedAgentNo(agentNo: string, remember: boolean) {
  try {
    if (remember && agentNo) localStorage.setItem(REMEMBER_KEY, agentNo);
    else localStorage.removeItem(REMEMBER_KEY);
  } catch {
    /* 隐私模式等写不进去时忽略 */
  }
}

export default function Login({ onLogin }: LoginProps) {
  const remembered = readRememberedAgentNo();
  const [agentNo, setAgentNo] = useState(remembered);
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(Boolean(remembered));
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // 限流期间按服务端返回的等待时间禁用提交。
  const [waitSeconds, setWaitSeconds] = useState(0);
  const [demoLogin, setDemoLogin] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`${API}/api/auth/demo-login`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const data = await response.json();
        if (!controller.signal.aborted) setDemoLogin(data?.enabled === true);
      })
      .catch(() => { if (!controller.signal.aborted) setDemoLogin(false); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (waitSeconds <= 0) return;
    const timer = setTimeout(() => setWaitSeconds((n) => n - 1), 1000);
    return () => clearTimeout(timer);
  }, [waitSeconds]);

  useEffect(() => {
    if (waitSeconds === 0 && error.startsWith('尝试过于频繁')) setError('');
  }, [waitSeconds, error]);

  const now = new Date();
  const year = now.getFullYear();
  const today = `${now.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' })} ${now.toLocaleDateString('zh-CN', { weekday: 'short' })}`;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!agentNo.trim() || !password || loading || waitSeconds > 0) return;
    setLoading(true);
    setError('');
    try {
      const agent = await login(agentNo.trim(), password);
      persistRememberedAgentNo(agentNo.trim(), remember);
      onLogin(agent);
    } catch (err: any) {
      if (err?.status === 429) {
        const seconds = err?.retryAfter > 0 ? err.retryAfter : 60;
        setWaitSeconds(seconds);
        // 提示文案只在触发时写一次（role=alert 每次变化都会被读屏），倒计时放在按钮上
        setError(`尝试过于频繁，请 ${seconds} 秒后再试`);
      } else {
        setError('工号或密码错误');
      }
    } finally {
      setLoading(false);
    }
  };

  const onRememberChange = (checked: boolean) => {
    setRemember(checked);
    if (!checked) persistRememberedAgentNo('', false);
  };

  return (
    <div className="login-page">
      <div className="login-left">
        <div className="login-left-brand">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 4h18v13H9l-6 4zM7 9h10M7 13h6" />
          </svg>
          AssistFlow
        </div>
        <div className="login-hero">
          <h1 className="login-hero-title">接待转人工会话</h1>
          <p>访客要求转人工后，会话会出现在接待大厅。先查看聊天记录，再回复访客。</p>
          <dl className="login-steps">
            <div><dt>待接待</dt><dd>在大厅查看等待中的访客</dd></div>
            <div><dt>接待中</dt><dd>发出第一条回复后，由你接手</dd></div>
            <div><dt>待跟进</dt><dd>在跟进事项中记录处理进度</dd></div>
          </dl>
        </div>

        <div className="login-copy">© {year} AssistFlow · {today}</div>
      </div>

      <div className="login-right">
        <form className="login-card" onSubmit={submit}>
          <h2 className="login-card-title">客服工作台</h2>
          <p className="login-tip">使用客服工号和密码登录</p>
          {demoLogin && (
            <button type="button" className="login-demo-fill" onClick={() => { setAgentNo('9527'); setPassword('123456'); }}>
              填入演示账号
            </button>
          )}

          <label className="login-field">
            工号
            <span className="login-input">
              <UserIcon />
              <input
                className="login-no"
                value={agentNo}
                autoFocus={!remembered}
                autoComplete="username"
                inputMode="numeric"
                placeholder="请输入工号"
                onChange={(e) => setAgentNo(e.target.value)}
              />
            </span>
          </label>

          <label className="login-field">
            密码
            <span className="login-input">
              <LockIcon />
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                autoFocus={Boolean(remembered)}
                autoComplete="current-password"
                placeholder="请输入密码"
                onChange={(e) => setPassword(e.target.value)}
              />
              <button
                type="button"
                className="login-eye"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? '隐藏密码' : '显示密码'}
              >
                {showPassword ? '隐藏' : '显示'}
              </button>
            </span>
          </label>

          <div className="login-row">
            <label className="login-remember">
              <input
                type="checkbox"
                checked={remember}
                onChange={(e) => onRememberChange(e.target.checked)}
              />
              记住工号
            </label>
            <span className="login-forgot">忘记密码请联系管理员</span>
          </div>

          {error && (
            <div className="login-error" role="alert">
              {error}
            </div>
          )}

          <button
            type="submit"
            className={`login-submit${loading ? ' loading' : ''}`}
            disabled={!agentNo.trim() || !password || loading || waitSeconds > 0}
          >
            {loading ? '签到中…' : waitSeconds > 0 ? `${waitSeconds} 秒后可重试` : '签到上岗'}
          </button>
          <p className="login-foot">常见问题优先由本地知识库回答</p>
        </form>
      </div>
    </div>
  );
}

function UserIcon() {
  return (
    <svg className="login-input-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg className="login-input-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  );
}
