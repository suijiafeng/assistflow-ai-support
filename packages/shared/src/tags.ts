import { LIMITS } from './constants.js';

/** 客服工作台常用手工标签（高信号业务意图已由系统自动打标，这里保留高频跟进类标签） */
export const PRESET_SESSION_TAGS = [
  '重点客户',
  '待回访',
  '报价',
  '待确认',
] as const;

/** 高信号业务意图 → 自动会话标签 */
export const INTENT_AUTO_TAG: Record<string, string> = {
  pricing: '报价',
  hiring: '招聘',
  collaboration: '合作',
  availability: '档期',
  tech_stack: '技术咨询',
  inquiry_status: '进度查询',
};

/** 清洗单个标签：去首尾空白、折叠连续空白、截断超长字符 */
export function normalizeSessionTag(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/\s+/g, ' ').slice(0, LIMITS.MAX_SESSION_TAG_LENGTH);
}

/** 清洗并去重标签数组（大小写不敏感保留首次写法，限制最大数量） */
export function normalizeSessionTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const tag = normalizeSessionTag(item);
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
    if (out.length >= LIMITS.MAX_SESSION_TAGS) break;
  }
  return out;
}

export function autoTagForIntent(intent?: string | null): string | null {
  if (!intent) return null;
  return INTENT_AUTO_TAG[intent] ?? null;
}

export function hasSessionTag(tags: readonly string[] | undefined, target: string): boolean {
  if (!tags?.length) return false;
  const key = normalizeSessionTag(target).toLowerCase();
  if (!key) return false;
  return tags.some((tag) => tag.toLowerCase() === key);
}
