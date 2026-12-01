import { X } from 'lucide-react';
import { AnimatedDialog } from './AnimatedDialog';
import { useTheme } from './ThemeProvider';
import { WRITING_FONTS, type WritingFont } from '@/lib/writingFonts';
import { getDocumentStyleTokens } from '@/lib/documentStyles';

export function WritingFontDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { theme, writingFont, setWritingFont } = useTheme();
  return <AnimatedDialog open={open} label="正文字体" onClose={onClose}>
    <header className="mb-3 flex items-center justify-between gap-3">
      <h2 className="text-lg font-semibold">正文字体</h2>
      <button type="button" className="ui-icon-button" aria-label="关闭字体库" onClick={onClose}><X size={18} /></button>
    </header>
    <fieldset className="writing-font-options" aria-label="选择正文字体">
      {(Object.keys(WRITING_FONTS) as WritingFont[]).map(id => {
        const { name, family, sample } = WRITING_FONTS[id];
        return <label key={id} className="writing-font-option" data-selected={writingFont === id}>
          <input type="radio" name="writing-font" checked={writingFont === id} onChange={() => setWritingFont(id)} aria-label={name} />
          <span className="writing-font-name">{name}</span>
          <span className="writing-font-sample" style={{ fontFamily: family || getDocumentStyleTokens(theme).bodyFontFamily }}>{sample}</span>
        </label>;
      })}
    </fieldset>
  </AnimatedDialog>;
}
