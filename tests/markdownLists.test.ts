import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseMarkdownLists } from '../src/lib/markdownLists';
import { exportToMarkdown } from '../src/lib/export';

test('Markdown list round trip keeps nesting, item paragraphs and the original starting number', () => {
  const markdown = '9. **第一项**\n   - 子项\n     3. 嵌套编号\n10. 第二项\n\n    独立段落';
  const content = parseMarkdownLists(markdown);
  assert.ok(content);
  const [list] = content;
  assert.equal(list.attrs?.start, 9);
  assert.equal(list.content?.[0].content?.[0].content?.[0].marks?.[0].type, 'bold');
  assert.equal(list.content?.[0].content?.[1].content?.[0].content?.[1].attrs?.start, 3);
  assert.deepEqual(parseMarkdownLists(exportToMarkdown({ type: 'doc', content })), content);
});

test('only list blocks are converted and fenced list examples stay literal', () => {
  assert.equal(parseMarkdownLists('```md\n- Markdown 示例\n```'), null);
  const content = parseMarkdownLists('前言\r\n\r\n+ 列表\r\n\r\n0) 编号从零开始');
  assert.deepEqual(content?.map(node => node.type), ['paragraph', 'bulletList', 'orderedList']);
  assert.equal(content?.[2].attrs?.start, 0);
});
