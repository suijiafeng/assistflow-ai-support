import React, { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Message } from '@assistflow/shared';
import {
  ApiError, newId, requestJson, fileToDataUrl, normalizeMessages, MAX_ATTACHMENTS, MAX_IMAGE_BYTES,
  type AgentIdentity, type PendingAttachment, type UiMessage,
} from '../api.js';
import { showToast } from '../ui/feedback.js';
import {
  beginReply, confirmReply, pendingReply, getAttachmentDraft, loadDraft, saveDraft, subscribeToDrafts, subscribeToAttachmentDrafts, updateAttachmentDraft,
} from '../ui/drafts.js';
import Icon from '../ui/Icon.js';
import EmojiPicker from './EmojiPicker.js';

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp', 'image/avif'];

const CANNED_GROUPS: Array<{ label: string; items: string[] }> = [
  {
    label: '接待',
    items: [
      '您好，您想咨询什么问题？',
      '您好，看到您的留言了，我来跟进这个问题。',
      '不好意思让您久等了，我这就为您处理。',
    ],
  },
  {
    label: '确认需求',
    items: [
      '您想做什么项目？需要哪些功能，打算什么时候上线？',
      '您现在最想先解决哪个问题？',
      '方便提供一下相关截图或链接吗？这样我能更快定位问题。',
    ],
  },
  {
    label: '报价与合作',
    items: [
      '我先整理一下功能清单，跟您确认范围和工期后再报价。',
      '我先确认排期，再回复您预计的交付时间。',
      '我们先确认需求和报价，再排期开发。每个阶段都可以验收，交付后也提供维护。',
    ],
  },
  {
    label: '处理与等待',
    items: [
      '收到，我先确认一下，请稍等。',
      '我需要再核实一下，确认后在这里回复您，可以吗？',
      '感谢您的耐心等待，我这边还在确认，一有结果马上告诉您。',
    ],
  },
  {
    label: '记录与转交',
    items: [
      '请留下您的称呼和联系方式，我们会尽快跟进。',
      '该问题已记录为跟进事项，会有专人与您联系。',
      '这个问题需要同事一起确认，我会把您刚才说的情况转给他。',
    ],
  },
  {
    label: '致歉与安抚',
    items: [
      '非常抱歉给您带来不便，我理解您的心情，这边马上帮您处理。',
      '抱歉耽误了您的时间。我们正在查原因，有进展就通知您。',
    ],
  },
  {
    label: '结束会话',
    items: [
      '问题都解决了吗？还有其他需要帮忙的吗？',
      '感谢咨询，如还有问题随时联系我们，祝您生活愉快！',
      '那我先不打扰您了，有任何进展我会第一时间同步给您。',
    ],
  },
];

interface ComposerProps {
  sessionId: string | null;
  agent: AgentIdentity;
  sendLabel: string;
  readOnly?: boolean;
  onSent?: (messages: UiMessage[]) => void;
  messages?: UiMessage[];
  onReload?: () => Promise<void>;
}

export default function Composer({ sessionId, agent, onSent, sendLabel, readOnly, messages, onReload }: ComposerProps) {
  const reply = useSyncExternalStore(subscribeToDrafts, () => sessionId ? loadDraft(agent.id, sessionId) : '');
  const setReply = useCallback((value: string | ((text: string) => string)) => {
    if (sessionId) saveDraft(agent.id, sessionId, typeof value === 'string' ? value : value(loadDraft(agent.id, sessionId)));
  }, [agent.id, sessionId]);
  const [reads, setReads] = useState(0);
  const getAttachments = useCallback(() => getAttachmentDraft(agent.id, sessionId), [agent.id, sessionId]);
  const { attachments: pending, sending: loading } = useSyncExternalStore(subscribeToAttachmentDrafts, getAttachments);
  const [showEmoji, setShowEmoji] = useState(false);
  const [showCanned, setShowCanned] = useState(false);

  const fileEl = useRef<HTMLInputElement | null>(null);
  const replyInput = useRef<HTMLTextAreaElement | null>(null);
  const composerEl = useRef<HTMLDivElement | null>(null);
  // 同一会话离开后再进入也属于新一代，旧异步回调不能把结果写入新的输入区。
  const generation = useRef(0);

  useEffect(() => {
    if (!showEmoji && !showCanned) return;
    const onDown = (e: MouseEvent) => {
      if (!composerEl.current?.contains(e.target as Node)) {
        setShowEmoji(false);
        setShowCanned(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [showEmoji, showCanned]);

  useLayoutEffect(() => {
    const currentGeneration = ++generation.current;
    setReads(0);
    setShowEmoji(false);
    setShowCanned(false);
    const frame = requestAnimationFrame(() => {
      if (generation.current === currentGeneration) replyInput.current?.focus();
    });
    return () => {
      generation.current += 1;
      cancelAnimationFrame(frame);
    };
  }, [sessionId, agent.id]);

  useLayoutEffect(() => {
    if (!sessionId || !messages?.length) return;
    const request = pendingReply(agent.id, sessionId);
    if (request && messages.some(m => m.actor === 'agent' && m.agentId === agent.id && m.clientMessageId === request.clientMessageId)) {
      confirmReply(agent.id, sessionId, request.clientMessageId);
    }
  }, [agent.id, sessionId, messages]);

  const addFiles = useCallback(async (files: Iterable<File>) => {
    const currentGeneration = generation.current;
    if (!sessionId || readOnly) return;
    const selection = [...files];
    const valid = selection.filter((file) => IMAGE_TYPES.includes(file.type) && file.size > 0 && file.size <= MAX_IMAGE_BYTES);
    if (valid.length < selection.length) {
      showToast(`已跳过不支持的文件。请选择 ${MAX_IMAGE_BYTES / 1024} KB 以内的 PNG、JPEG、WebP、GIF、BMP 或 AVIF 图片`, 'warning');
    }
    if (!valid.length) return;
    setReads((count) => count + 1);
    try {
      const available = MAX_ATTACHMENTS - getAttachmentDraft(agent.id, sessionId).attachments.length;
      const items = await Promise.all(valid.slice(0, available).map(fileToDataUrl));
      if (generation.current !== currentGeneration) return;
      const { attachments } = getAttachmentDraft(agent.id, sessionId);
      const added = items.slice(0, MAX_ATTACHMENTS - attachments.length);
      if (added.length < valid.length) showToast(`每条消息最多添加 ${MAX_ATTACHMENTS} 张图片`, 'warning');
      if (added.length) updateAttachmentDraft(agent.id, sessionId, (draft) => ({
        ...draft,
        attachments: [...draft.attachments, ...added],
      }));
    } catch {
      if (generation.current === currentGeneration) showToast('图片读取失败，请重新选择', 'error');
    } finally {
      if (generation.current === currentGeneration) setReads((count) => count - 1);
    }
  }, [agent.id, sessionId, readOnly]);

  const onPaste = useCallback((e: React.ClipboardEvent) => {
    const items = [...(e.clipboardData?.items || [])].filter((i) => i.type.startsWith('image/'));
    if (items.length) {
      e.preventDefault();
      addFiles(items.map((i) => i.getAsFile()).filter((f): f is File => Boolean(f)));
    }
  }, [addFiles]);

  const onPickFiles = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    addFiles(e.target.files || []);
    e.target.value = '';
  }, [addFiles]);
  const removePending = useCallback((attachment: PendingAttachment) => {
    if (!sessionId) return;
    updateAttachmentDraft(agent.id, sessionId, (draft) => ({
      ...draft,
      attachments: draft.attachments.filter((item) => item !== attachment),
    }));
  }, [agent.id, sessionId]);

  const toggleEmoji = useCallback(() => {
    setShowEmoji((v) => {
      if (!v) setShowCanned(false);
      return !v;
    });
  }, []);

  const handleEmojiSelect = useCallback((emoji: string) => {
    setReply((r) => r + emoji);
    setShowEmoji(false);
    requestAnimationFrame(() => replyInput.current?.focus());
  }, [setReply]);

  const send = useCallback(async () => {
    if (!sessionId || readOnly || reads > 0) return;
    const currentGeneration = generation.current;
    const content = reply.trim();
    const { attachments, sending } = getAttachmentDraft(agent.id, sessionId);
    if (sending || (!content && !attachments.length)) return;
    const clientMessageId = beginReply(agent.id, sessionId, reply, attachments, newId);
    updateAttachmentDraft(agent.id, sessionId, (draft) => ({ ...draft, sending: true }));
    try {
      const data = await requestJson<{ messages: Message[]; saveWarning?: 'failed' | 'pending' }>(
        `/api/sessions/${encodeURIComponent(sessionId)}/messages`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content, attachments, clientMessageId }),
        }
      );
      confirmReply(agent.id, sessionId, clientMessageId);
      if (generation.current !== currentGeneration) return;
      if (data.saveWarning) {
        const reason = data.saveWarning === 'failed' ? '部分记录保存失败' : '暂时无法确认会话和工单是否已保存';
        showToast(`回复已发送，${reason}。请勿重发，请联系管理员核对`, 'warning', 8000);
      }
      onSent?.(normalizeMessages(data.messages));
      setShowEmoji(false);
    } catch (err) {
      if (generation.current !== currentGeneration || pendingReply(agent.id, sessionId)?.clientMessageId !== clientMessageId) return;
      if (err instanceof ApiError && err.status === 409) {
        showToast('回复冲突，草稿已保留，请核对会话和已发送记录', 'warning');
      } else if (attachments.length && err instanceof ApiError && err.status === 400) {
        showToast('回复未发出，请移除无效图片后再发送', 'error');
      } else {
        showToast('未确认发送结果，请核对会话记录，原内容可安全重试', 'warning');
        void onReload?.();
      }
    } finally {
      updateAttachmentDraft(agent.id, sessionId, (draft) => ({
        ...draft,
        sending: false,
      }));
      if (generation.current === currentGeneration) {
        requestAnimationFrame(() => {
          if (generation.current === currentGeneration) replyInput.current?.focus();
        });
      }
    }
  }, [reply, sessionId, onSent, onReload, agent.id, readOnly, reads]);

  const insertCanned = useCallback((text: string) => {
    setReply((r) => (r ? `${r}${r.endsWith('\n') ? '' : '\n'}${text}` : text));
    setShowCanned(false);
    requestAnimationFrame(() => replyInput.current?.focus());
  }, [setReply]);

  const onKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    send();
  }, [send]);

  const canSend = Boolean(reply.trim()) || pending.length > 0;

  return (
    <div ref={composerEl} style={{ display: 'contents' }}>
      {pending.length > 0 && (
        <div className="previews">
          {pending.map((p, i) => (
            <div key={p.id || i} className="thumb">
              <img src={p.dataUrl} alt={p.name || '待发送图片'} width={52} height={52} />
              <button onClick={() => removePending(p)} aria-label="移除图片">×</button>
            </div>
          ))}
        </div>
      )}

      {showEmoji && (
        <div className="emoji-pop">
          <EmojiPicker onSelect={handleEmojiSelect} />
        </div>
      )}

      {showCanned && (
        <div className="canned-pop" role="menu" aria-label="快捷回复">
          {CANNED_GROUPS.map((group) => (
            <div key={group.label} className="canned-group" role="group" aria-label={group.label}>
              <div className="canned-group-label">{group.label}</div>
              {group.items.map((text) => (
                <button key={text} role="menuitem" onClick={() => insertCanned(text)}>{text}</button>
              ))}
            </div>
          ))}
        </div>
      )}

      <div className="composer-wrap">
        <div className="composer">
          <textarea
            ref={replyInput}
            value={reply}
            rows={2}
            readOnly={readOnly}
            placeholder="输入回复…"
            aria-label="客服回复"
            onChange={(e) => setReply(e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
          />
          <div className="composer-foot">
            <div className="tools">
              <button
                type="button"
                className={`tool${showEmoji ? ' active' : ''}`}
                title="表情"
                aria-label="插入表情"
                disabled={readOnly}
                aria-pressed={showEmoji}
                onClick={toggleEmoji}
              ><Icon name="smile" size={16} /></button>
              <button
                type="button"
                className={`tool${showCanned ? ' active' : ''}`}
                title="快捷回复"
                aria-label="快捷回复"
                disabled={readOnly}
                aria-pressed={showCanned}
                onClick={() => { setShowCanned((v) => !v); setShowEmoji(false); }}
              ><Icon name="zap" size={16} /></button>
              <button
                type="button"
                className="tool"
                title={`添加图片，最多 ${MAX_ATTACHMENTS} 张，每张不超过 ${MAX_IMAGE_BYTES / 1024} KB`}
                aria-label="添加图片"
                disabled={readOnly}
                onClick={() => { setShowCanned(false); setShowEmoji(false); fileEl.current?.click(); }}
              ><Icon name="image" size={16} /></button>
              <input ref={fileEl} type="file" accept={IMAGE_TYPES.join(',')} multiple hidden onChange={onPickFiles} />
              <span className="key-hint">Shift + Enter 换行</span>
            </div>
            <button
              className={`send-btn${loading ? ' loading' : ''}`}
              disabled={readOnly || !canSend || loading || reads > 0}
              aria-busy={loading || reads > 0}
              onClick={send}
            >{readOnly ? '只读' : loading ? '发送中…' : reads > 0 ? '读取图片…' : sendLabel}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
