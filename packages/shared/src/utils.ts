/** 跨端共享工具函数（UI 渲染辅助） */

/** 将 ISO 时间戳格式化为 HH:MM（24 小时制，中文 locale）。无效输入返回空字符串。 */
export function fmtTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

export interface LinkPart {
  link: boolean;
  value: string;
}

const URL_RE = /(https?:\/\/[^\s]+)/g;

/** 将纯文本切分为「文本片段 / 链接片段」数组，供安全渲染可点击链接使用。 */
export function linkParts(text: string): LinkPart[] {
  const parts: LinkPart[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  URL_RE.lastIndex = 0;
  while ((match = URL_RE.exec(text)) !== null) {
    if (match.index > last) parts.push({ link: false, value: text.slice(last, match.index) });
    parts.push({ link: true, value: match[0] });
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push({ link: false, value: text.slice(last) });
  return parts;
}

const SAFE_IMAGE_DATA_URL_RE = /^data:image\/(png|jpeg|gif|webp|bmp|avif);base64,[A-Za-z0-9+/=]+$/i;

/** 仅允许合法的 http/https 链接，防止渲染 javascript:/data: 等危险协议。 */
export function isSafeHttpUrl(url?: string | null): boolean {
  if (!url || !/^https?:\/\//i.test(url)) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/** 仅允许安全的位图 base64 Data URL，排除 SVG 等可执行内容。 */
export function isSafeImageDataUrl(url?: string | null): boolean {
  return typeof url === 'string' && SAFE_IMAGE_DATA_URL_RE.test(url);
}

// 浏览器会拦截顶层 data: 导航。用图片元素预览附件，拦截新窗口时保留链接的下载行为。
export function previewImage(dataUrl: string, name: string): boolean {
  if (!isSafeImageDataUrl(dataUrl)) return false;
  const preview = window.open('', '_blank');
  if (!preview) return false;
  preview.opener = null;
  const doc = preview.document;
  doc.title = name;
  const image = doc.createElement('img');
  image.alt = name;
  image.src = dataUrl;
  image.style.maxWidth = '100%';
  image.style.cursor = 'zoom-in';
  image.onclick = () => {
    const fit = image.style.maxWidth === '100%';
    image.style.maxWidth = fit ? 'none' : '100%';
    image.style.cursor = fit ? 'zoom-out' : 'zoom-in';
  };
  doc.body.appendChild(image);
  return true;
}
