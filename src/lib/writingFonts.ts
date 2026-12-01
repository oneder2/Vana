export const WRITING_FONTS = {
  theme: { name: '跟随主题', family: '', sample: '灯穿过旧城 / A light in the old city' },
  book: { name: '站酷小薇体', family: '"Vana Book", "Noto Serif CJK SC", serif', sample: '灯穿过旧城' },
  brush: { name: '马善政楷书', family: '"Vana Brush", "Noto Serif CJK SC", serif', sample: '灯穿过旧城' },
  instrument: { name: 'Instrument Sans', family: '"Instrument Sans", "Noto Sans CJK SC", sans-serif', sample: 'A light in the old city' },
  crimson: { name: 'Crimson Pro', family: '"Crimson Pro", "Noto Serif CJK SC", serif', sample: 'A light in the old city' },
  plex: { name: 'IBM Plex Mono', family: '"IBM Plex Mono", "Noto Sans Mono CJK SC", monospace', sample: 'A light in the old city' },
} as const;

export type WritingFont = keyof typeof WRITING_FONTS;
