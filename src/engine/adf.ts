/**
 * Minimal helpers for Atlassian Document Format (ADF): reading it as plain
 * text, and building the small set of nodes Chesterton writes.
 */

export interface AdfNode {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  content?: AdfNode[];
}

export interface AdfDoc {
  type: 'doc';
  version: 1;
  content: AdfNode[];
}

const BLOCKS = new Set([
  'paragraph', 'heading', 'blockquote', 'codeBlock', 'panel', 'rule', 'listItem', 'tableRow',
  'mediaSingle', 'decisionItem', 'taskItem', 'expand', 'nestedExpand',
]);

/** Plain text of an ADF document (or a string, returned as is). */
export function adfToText(node: unknown): string {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string') return node;
  if (typeof node !== 'object') return '';
  const out: string[] = [];
  walk(node as AdfNode, out, '');
  return out
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function walk(node: AdfNode, out: string[], indent: string): void {
  switch (node.type) {
    case 'text':
      out.push(node.text ?? '');
      return;
    case 'hardBreak':
      out.push('\n');
      return;
    case 'mention':
      out.push(String(node.attrs?.text ?? '@someone'));
      return;
    case 'emoji':
      out.push(String(node.attrs?.text ?? node.attrs?.shortName ?? ''));
      return;
    case 'inlineCard':
    case 'blockCard':
    case 'embedCard':
      out.push(String(node.attrs?.url ?? ''));
      return;
    case 'status':
      out.push(String(node.attrs?.text ?? ''));
      return;
    case 'date':
      out.push(String(node.attrs?.timestamp ?? ''));
      return;
    case 'listItem':
      out.push(`${indent}- `);
      for (const child of node.content ?? []) walk(child, out, `${indent}  `);
      out.push('\n');
      return;
    default:
      for (const child of node.content ?? []) walk(child, out, indent);
      if (BLOCKS.has(node.type)) out.push('\n');
  }
}

// ---------------------------------------------------------------- builders

export type Inline = AdfNode;

export const text = (value: string): Inline => ({ type: 'text', text: value });
export const strong = (value: string): Inline => ({ type: 'text', text: value, marks: [{ type: 'strong' }] });
export const em = (value: string): Inline => ({ type: 'text', text: value, marks: [{ type: 'em' }] });
export const code = (value: string): Inline => ({ type: 'text', text: value, marks: [{ type: 'code' }] });
export const link = (value: string, href: string): Inline => ({
  type: 'text',
  text: value,
  marks: [{ type: 'link', attrs: { href } }],
});

export function paragraph(...inlines: (Inline | string)[]): AdfNode {
  const content = inlines
    .map((i) => (typeof i === 'string' ? text(i) : i))
    .filter((i) => i.type !== 'text' || (i.text ?? '') !== '');
  return { type: 'paragraph', content };
}

export function heading(level: 1 | 2 | 3 | 4 | 5 | 6, value: string): AdfNode {
  return { type: 'heading', attrs: { level }, content: [text(value)] };
}

export function bulletList(items: (Inline | string)[][]): AdfNode {
  return {
    type: 'bulletList',
    content: items.map((inlines) => ({ type: 'listItem', content: [paragraph(...inlines)] })),
  };
}

export type PanelType = 'info' | 'note' | 'warning' | 'error' | 'success';

export function panel(panelType: PanelType, ...content: AdfNode[]): AdfNode {
  return { type: 'panel', attrs: { panelType }, content };
}

export function rule(): AdfNode {
  return { type: 'rule' };
}

export function doc(...content: AdfNode[]): AdfDoc {
  return { type: 'doc', version: 1, content };
}

/** A document made of one paragraph per line of text. */
export function plainDoc(value: string): AdfDoc {
  const paragraphs = value
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      const lines = block.split('\n');
      const content: Inline[] = [];
      lines.forEach((line, i) => {
        if (i > 0) content.push({ type: 'hardBreak' });
        if (line) content.push(text(line));
      });
      return { type: 'paragraph', content } as AdfNode;
    });
  return doc(...(paragraphs.length ? paragraphs : [paragraph('')]));
}
