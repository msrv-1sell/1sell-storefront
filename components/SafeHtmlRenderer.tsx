import { createElement, useEffect, useState, type ReactNode } from 'react';

const textTags = new Set([
  'p', 'br', 'strong', 'em', 'b', 'i', 'u', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'ul', 'ol', 'li', 'blockquote', 'code', 'pre', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'div', 'span',
]);

function safeUrl(value: string | null, link = false): string | undefined {
  if (!value?.trim()) return undefined;
  try {
    const url = new URL(value, document.baseURI);
    if (url.protocol === 'https:' || url.protocol === 'http:' || (link && url.protocol === 'mailto:')) return value;
  } catch {
    return undefined;
  }
}

function renderNode(node: Node, key: number): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent;
  if (!(node instanceof HTMLElement)) return null;

  const tag = node.localName;
  if (tag === 'img') {
    const src = safeUrl(node.getAttribute('src'));
    return src ? createElement('img', { key, src, alt: node.getAttribute('alt') ?? '', loading: 'lazy',
      style: { maxWidth: '100%', height: 'auto' }, title: node.getAttribute('title') ?? undefined }) : null;
  }
  if (tag === 'br') return createElement('br', { key });
  if (tag === 'a') {
    const href = safeUrl(node.getAttribute('href'), true);
    const target = href && node.getAttribute('target') === '_blank' ? '_blank' : undefined;
    return createElement('a', { key, href, target, rel: 'noopener noreferrer', title: node.getAttribute('title') ?? undefined },
      Array.from(node.childNodes, renderNode));
  }
  return textTags.has(tag) ? createElement(tag, { key }, Array.from(node.childNodes, renderNode)) : null;
}

export default function SafeHtmlRenderer({ html, className = '' }: { html: string; className?: string }) {
  const [content, setContent] = useState<{ html: string; children: ReactNode[] }>();
  useEffect(() => {
    // Parse in an inert template. Only the React elements built from allowed nodes enter the page.
    const template = document.createElement('template');
    template.innerHTML = html;
    setContent({ html, children: Array.from(template.content.childNodes, renderNode) });
  }, [html]);

  if (content?.html !== html) return null;
  return <div className={`prose prose-sm max-w-none ${className}`} style={{ overflowWrap: 'anywhere' }}>{content.children}</div>;
}
