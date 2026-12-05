'use strict';
/**
 * ADF (Atlassian Document Format) → plain text extraction.
 * PURE — no Forge imports. Jira description fields and Confluence v2 storage bodies
 * both arrive as ADF; quotes are validated against this normalised text only (FLOW D8).
 */

/**
 * Recursively walk an ADF node and emit text.
 * Unknown node types degrade to their children (never throw).
 */
function adfToText(node, out = []) {
  if (node === null || node === undefined) return out;
  if (typeof node === 'string') {
    out.push(node);
    return out;
  }
  if (Array.isArray(node)) {
    for (const child of node) adfToText(child, out);
    return out;
  }
  if (typeof node !== 'object') return out;

  if (node.type === 'text' && typeof node.text === 'string') {
    out.push(node.text);
    if (node.marks && Array.isArray(node.marks)) {
      if (node.marks.some((m) => m.type === 'codeBlock')) out.push(' ');
    }
    return out;
  }

  // Block separators for readability.
  switch (node.type) {
    case 'paragraph':
    case 'heading':
    case 'listItem':
    case 'blockquote':
    case 'codeBlock':
    case 'mediaSingle':
    case 'expand':
    case 'panel':
      break;
    case 'bulletList':
    case 'orderedList':
      break;
    default:
      break;
  }

  const children = node.content;
  if (Array.isArray(children)) {
    for (const child of children) {
      adfToText(child, out);
      // newline after block-ish children
      if (child && ['paragraph', 'heading', 'listItem', 'blockquote', 'codeBlock', 'panel', 'expand'].includes(child.type)) {
        out.push('\n');
      }
    }
  }
  if (node.type === 'paragraph' || node.type === 'heading') out.push('\n');
  return out;
}

/** Convert ADF (or plain string) to flat text with paragraph breaks. */
function toText(body) {
  if (body === null || body === undefined) return '';
  if (typeof body === 'string') return body;
  const parts = adfToText(body);
  return parts.join('').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Headings of an ADF document as an array of {level, text}. */
function headings(body) {
  const result = [];
  if (!body || typeof body !== 'object' || !Array.isArray(body.content)) return result;
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'heading') {
      const text = (node.content || [])
        .map((c) => (c && c.type === 'text' ? c.text : ''))
        .join('')
        .trim();
      result.push({ level: node.attrs && node.attrs.level ? node.attrs.level : 1, text });
    }
    for (const c of node.content || []) walk(c);
  };
  for (const c of body.content) walk(c);
  return result;
}

module.exports = { adfToText, toText, headings };
