import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { Editor } from '@tiptap/react';
import { Dice5, MessagesSquare, ScrollText } from 'lucide-react';

const modules = {
  dialogue: { label: '对话卡', icon: MessagesSquare },
  storyRoll: { label: '剧情判定', icon: Dice5 },
  letterpress: { label: '信稿', icon: ScrollText },
} as const;

type OutlineEntry = { pos: number; level: number; label: string; kind: 'heading' | keyof typeof modules };

export function DocumentOutline({ editor }: { editor: Editor }) {
  const subscribe = useCallback((changed: () => void) => {
    editor.on('transaction', changed);
    return () => { editor.off('transaction', changed); };
  }, [editor]);
  const doc = useSyncExternalStore(subscribe, () => editor.state.doc);
  const entries = useMemo(() => {
    const result: OutlineEntry[] = [];
    let level = 0;
    doc.descendants((node, pos) => {
      const kind = node.type.name;
      if (kind === 'heading') {
        const label = node.textContent.trim();
        if (label) {
          level = node.attrs.level;
          result.push({ pos, level: level - 1, kind, label });
        }
        return false;
      }
      if (Object.hasOwn(modules, kind)) {
        const module = kind as keyof typeof modules;
        const label = (module === 'letterpress' ? node.attrs.design?.title : module === 'storyRoll' ? node.attrs.question : node.attrs.title) as unknown;
        result.push({ pos, level, kind: module, label: typeof label === 'string' && label.trim() ? label.trim() : modules[module].label });
        return false;
      }
      return undefined;
    });
    return result;
  }, [doc]);

  const jump = (pos: number) => {
    if (editor.isDestroyed || editor.state.doc !== doc) return;
    const node = editor.view.nodeDOM(pos);
    if (!(node instanceof HTMLElement)) return;
    const scroller = editor.view.dom.closest('.editor-scroll');
    if (!scroller) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    scroller.scrollTo({
      top: scroller.scrollTop + node.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 28,
      behavior: reduced ? 'instant' : 'smooth',
    });
    if (!reduced) {
      const accent = getComputedStyle(node).getPropertyValue('--ui-accent').trim();
      node.animate([{ outline: `1px solid ${accent}`, outlineOffset: '4px' }, { outline: '1px solid transparent', outlineOffset: '4px' }], { duration: 1000, easing: 'ease-out' });
    }
  };

  if (entries.length === 0) return null;

  return <nav aria-label="文档目录" className="document-outline">
    <h2>文档目录</h2>
    <ul className="document-outline-list">{entries.map(({ pos, level, label, kind }) => {
      const module = kind === 'heading' ? undefined : modules[kind];
      const Icon = module?.icon;
      const description = module ? `${module.label} · ${label}` : label;
      return <li key={pos}><button type="button" title={description}
        style={{ paddingInlineStart: level * 8 }} onClick={() => jump(pos)}>
        {Icon && <Icon size={13} aria-hidden="true" />}<span>{label}</span>
      </button></li>;
    })}</ul>
  </nav>;
}
