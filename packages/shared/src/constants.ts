/** 跨端共享常量：限额、状态机、SSE 事件名。 */

export const LIMITS = {
  MAX_CONVERSATIONS: 200,
  MAX_MESSAGES_PER_SESSION: 80,
  MAX_AI_HISTORY: 8,
  MAX_SESSIONS: 200,
  MAX_TICKETS: 200,
  MAX_ATTACHMENTS: 4,
  MAX_ATTACHMENT_BYTES: 2 * 1024 * 1024,
  MAX_SESSION_TAGS: 8,
  MAX_SESSION_TAG_LENGTH: 16,
  MAX_SESSION_NOTES: 50,
  MAX_SESSION_NOTE_LENGTH: 500,
  MAX_CSAT_COMMENT_LENGTH: 300,
} as const;

export const CSAT_LABELS: Record<1 | 2 | 3 | 4 | 5, string> = {
  1: '很不满意',
  2: '不满意',
  3: '一般',
  4: '满意',
  5: '非常满意',
} as const;

/** 工单状态机允许的流转 */
export const TICKET_TRANSITIONS: Record<string, readonly string[]> = {
  open: ['open', 'processing', 'resolved'],
  processing: ['processing', 'resolved'],
  resolved: ['resolved'],
} as const;

/** SSE 事件名 */
export const SSE_EVENTS = {
  SESSION: 'session',
  SESSIONS: 'sessions',
} as const;
