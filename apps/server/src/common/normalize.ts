import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { LIMITS } from '@assistflow/shared';
import type { Attachment, Profile, VisitorInfo } from '@assistflow/shared';

function hasImageHeader(dataUrl: string): boolean {
  const prefix = /^data:image\/(png|jpeg|gif|webp|bmp|avif);base64,/i.exec(dataUrl);
  if (!prefix) return false;
  const encoded = dataUrl.slice(prefix[0].length);
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length < 12 || bytes.toString('base64') !== encoded) return false;
  switch (prefix[1].toLowerCase()) {
    case 'png': return bytes.toString('hex', 0, 8) === '89504e470d0a1a0a';
    case 'jpeg': return bytes.toString('hex', 0, 3) === 'ffd8ff';
    case 'gif': return /^GIF8[79]a$/.test(bytes.toString('latin1', 0, 6));
    case 'webp': return bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP';
    case 'bmp': return bytes.toString('latin1', 0, 2) === 'BM';
    case 'avif': return /^ftypavi[fs]$/.test(bytes.toString('latin1', 4, 12));
    default: return false;
  }
}

export function normalizeAttachments(value: unknown): Attachment[] {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > LIMITS.MAX_ATTACHMENTS) {
    throw new BadRequestException({ error: `每条消息最多添加 ${LIMITS.MAX_ATTACHMENTS} 张图片` });
  }
  return value.map((a) => {
    if (typeof a?.dataUrl !== 'string' || a.dataUrl.length > LIMITS.MAX_ATTACHMENT_BYTES || !hasImageHeader(a.dataUrl)) {
      throw new BadRequestException({ error: '图片过大或格式不正确，请移除后重新选择' });
    }
    return {
      type: 'image' as const,
      id: typeof a.id === 'string' && a.id ? a.id.slice(0, 64) : randomUUID(),
      dataUrl: a.dataUrl,
      name: typeof a.name === 'string' ? a.name.slice(0, 80) : 'image',
    };
  });
}

export function normalizeProfile(value: any = {}): Profile {
  return {
    name: String(value?.name || '').trim().slice(0, 24),
    contact: String(value?.contact || '').trim().slice(0, 40),
  };
}

function normalizePageUrl(raw: unknown): string | null {
  const value = String(raw || '').trim().slice(0, 500);
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.href;
  } catch {
    return null;
  }
}

export function normalizeVisitor(value: any = {}): VisitorInfo | null {
  const code = String(value?.code || '').trim().slice(0, 20);
  if (!code) return null;
  return {
    code,
    createdAt: value?.createdAt || null,
    pageUrl: normalizePageUrl(value?.pageUrl),
  };
}

export function inferVisitorFromSessionId(sessionId: string): VisitorInfo | null {
  const match = String(sessionId).match(/customer-([a-z0-9]+)/i);
  if (!match) return null;
  return { code: match[1].toUpperCase(), createdAt: null };
}

export interface ClientMeta {
  ip?: string | null;
  userAgent?: string | null;
}

export function parseDevice(userAgent?: string | null): string | null {
  const ua = String(userAgent || '').trim();
  if (!ua) return null;
  const os = /iphone/i.test(ua)
    ? 'iPhone'
    : /ipad/i.test(ua)
      ? 'iPad'
      : /android/i.test(ua)
        ? 'Android'
        : /windows/i.test(ua)
          ? 'Windows'
          : /macintosh|mac os x/i.test(ua)
            ? 'macOS'
            : /linux/i.test(ua)
              ? 'Linux'
              : '未知系统';
  const browser = /edg\//i.test(ua)
    ? 'Edge'
    : /opr\/|opera/i.test(ua)
      ? 'Opera'
      : /chrome\//i.test(ua)
        ? 'Chrome'
        : /firefox\//i.test(ua)
          ? 'Firefox'
          : /safari\//i.test(ua)
            ? 'Safari'
            : '未知浏览器';
  return `${os} · ${browser}`;
}
