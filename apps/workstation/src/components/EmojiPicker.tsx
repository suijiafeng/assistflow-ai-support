import React, { memo, useState } from 'react';

const CATEGORIES: Array<{ label: string; emojis: string[] }> = [
  {
    label: '表情',
    emojis: [
      '😀','😃','😄','😁','😆','😅','🤣','😂','🙂','😉',
      '😊','😇','🥰','😍','🤩','😘','😋','😛','😜','🤪',
      '🤑','🤗','🤔','😐','😏','😒','🙄','😬','😔','😪',
      '😴','🤤','😷','🤒','🤕','🥵','🥶','😎','🤓','🧐',
      '😕','😟','😢','😭','😱','😡','🤬','😈','👿','💀',
    ],
  },
  {
    label: '手势',
    emojis: [
      '👍','👎','👌','✌️','🤞','🤟','🤘','🤙','👈','👉',
      '👆','👇','☝️','👋','🤚','🖐️','✋','🖖','🤜','🤛',
      '💪','🤝','🙏','👏','🤲','🫶',
    ],
  },
  {
    label: '爱心',
    emojis: [
      '❤️','🧡','💛','💚','💙','💜','🖤','🤍','🤎','💔',
      '❣️','💕','💞','💓','💗','💖','💘','💝','💟','❤️‍🔥',
      '😍','🥰','💋','💌','💏','💑',
    ],
  },
  {
    label: '自然',
    emojis: [
      '🌟','✨','🔥','💫','🌈','🌊','🌺','🌸','🌼','🌻',
      '🍀','🌿','🍁','🌙','⭐','🌞','⛅','🌤️','🌧️','⚡',
      '❄️','🌺','🐱','🐶','🐼','🦊','🐸','🦋','🐝','🌴',
    ],
  },
  {
    label: '食物',
    emojis: [
      '🎉','🎊','🎈','🎁','🎂','🥳','🏆','🥇','🎯','🎮',
      '🎸','🎵','🎶','🎤','🎬','🎨','🎭','🚀','💡','🔑',
      '💎','👑','🌠','🎇','🎆','🎀','🛍️','🎗️','🎟️','🏅',
    ],
  },
  {
    label: '符号',
    emojis: [
      '✅','❌','⭕','❓','❗','💯','🔴','🟠','🟡','🟢',
      '🔵','🟣','⚪','⚫','🔶','🔷','🔸','🔹','▶️','⏸️',
      '⏹️','⏺️','🔁','🔂','🔃','📌','📍','🏷️','💬','🔔',
    ],
  },
];

interface EmojiPickerProps {
  onSelect: (emoji: string) => void;
}

const EmojiPicker = memo(function EmojiPicker({ onSelect }: EmojiPickerProps) {
  const [cat, setCat] = useState(0);

  return (
    <div className="ep">
      <div className="ep-tabs" role="tablist" aria-label="表情分类">
        {CATEGORIES.map((c, i) => (
          <button
            key={c.label}
            type="button"
            role="tab"
            aria-selected={cat === i}
            className={`ep-tab${cat === i ? ' active' : ''}`}
            onClick={() => setCat(i)}
          >
            {c.label}
          </button>
        ))}
      </div>
      <div className="ep-grid">
        {CATEGORIES[cat].emojis.map((e) => (
          <button key={e} type="button" className="ep-btn" onClick={() => onSelect(e)}>
            {e}
          </button>
        ))}
      </div>
    </div>
  );
});

export default EmojiPicker;
