import type { JSONContent } from '@tiptap/core';
import { marked, type Token, type Tokens } from 'marked';

export function textParagraphs(text: string): JSONContent[] {
  return text.split('\n').map(line => ({ type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [] }));
}

function inlineContent(tokens: Token[], marks: { type: string }[] = []): JSONContent[] {
  return tokens.flatMap((token): JSONContent[] => {
    switch (token.type) {
      case 'strong':
      case 'em':
      case 'del':
        return inlineContent(token.tokens ?? [], [...marks, { type: { strong: 'bold', em: 'italic', del: 'strike' }[token.type] }]);
      case 'br': return [{ type: 'hardBreak' }];
      case 'text':
        if (token.tokens) return inlineContent(token.tokens, marks);
        return token.text ? [{ type: 'text', text: token.text, marks }] : [];
      case 'escape': return token.text ? [{ type: 'text', text: token.text, marks }] : [];
      case 'codespan': return token.text ? [{ type: 'text', text: token.text, marks: [{ type: 'code' }] }] : [];
      default: return token.raw ? [{ type: 'text', text: token.raw, marks }] : [];
    }
  });
}

function listNode(list: Tokens.List): JSONContent {
  return {
    type: list.ordered ? 'orderedList' : 'bulletList',
    ...(list.ordered ? { attrs: { start: Number(list.start) } } : {}),
    content: list.items.map(item => {
      const content = item.tokens.flatMap((token): JSONContent[] => {
        if (token.type === 'list') return [listNode(token as Tokens.List)];
        if (token.type === 'space') return [];
        const text = token.type === 'text' || token.type === 'paragraph' ? token : null;
        return text?.tokens
          ? [{ type: 'paragraph', content: inlineContent(text.tokens) }]
          : textParagraphs(token.raw.trimEnd());
      });
      if (content[0]?.type !== 'paragraph') content.unshift({ type: 'paragraph' });
      return { type: 'listItem', content };
    }),
  };
}

/** Interpret Markdown lists while retaining text outside those lists. */
export function parseMarkdownLists(source: string): JSONContent[] | null {
  const text = source.replace(/\r\n?/g, '\n');
  if (!/^ {0,3}(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/m.test(text)) return null;
  const tokens = marked.lexer(text, { gfm: true });
  if (!tokens.some(token => token.type === 'list')) return null;
  const blocks: JSONContent[] = [];
  let plain = '';
  for (const token of tokens) {
    if (token.type !== 'list') {
      plain += token.raw;
      continue;
    }
    if (plain.trim()) blocks.push(...textParagraphs(plain.replace(/\n+$/, '')));
    plain = '';
    blocks.push(listNode(token as Tokens.List));
  }
  if (plain.trim()) blocks.push(...textParagraphs(plain));
  return blocks;
}
