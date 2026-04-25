import React, { useId } from 'react';

const STAR_POINTS = '12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2';
const LEVELS = [1, 2, 3, 4, 5] as const;

export type StarTone = 'default' | 'warn' | 'severe';

export function starToneForScore(score: number): StarTone {
  if (score <= 2) return 'severe';
  if (score <= 3) return 'warn';
  return 'default';
}

interface StarRatingProps {
  /** 1~5 评分（支持小数均分，自动以实心 / 半星 / 空心呈现） */
  value: number;
  size?: number;
  tone?: StarTone;
  label?: string;
  title?: string;
}

/** 简洁矢量 5 星图形：支持实心、半星与空心描边，用于指标均分、低分反馈与详情卡。 */
export default function StarRating({ value, size = 14, tone, label, title }: StarRatingProps) {
  const uid = useId();
  const clamped = Math.max(0, Math.min(5, value));
  const resolvedTone = tone ?? starToneForScore(clamped);
  const ariaLabel = label ?? `${Number.isInteger(clamped) ? clamped : clamped.toFixed(1)} / 5 星`;

  return (
    <span className={`star-rating star-rating--${resolvedTone}`} role="img" aria-label={ariaLabel} title={title}>
      {LEVELS.map((n) => {
        const diff = clamped - (n - 1);
        const state = diff >= 0.75 ? 'full' : diff >= 0.25 ? 'half' : 'empty';
        const clipId = `${uid}-h-${n}`;
        return (
          <svg
            key={n}
            width={size}
            height={size}
            viewBox="0 0 24 24"
            aria-hidden="true"
            className={`star-glyph star-glyph--${state}`}
          >
            {state === 'half' && (
              <defs>
                <clipPath id={clipId}>
                  <rect x="0" y="0" width="12" height="24" />
                </clipPath>
              </defs>
            )}
            <polygon
              points={STAR_POINTS}
              fill={state === 'full' ? 'currentColor' : 'none'}
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              className={state === 'full' ? 'star-fill' : 'star-empty'}
            />
            {state === 'half' && (
              <polygon
                points={STAR_POINTS}
                fill="currentColor"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
                clipPath={`url(#${clipId})`}
                className="star-fill"
              />
            )}
          </svg>
        );
      })}
    </span>
  );
}
