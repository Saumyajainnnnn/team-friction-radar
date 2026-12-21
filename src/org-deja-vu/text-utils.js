const MAX_TEXT_LENGTH = 5000;
const SECTION_HEADING = /^(?:#{1,6}\s*)?.{0,100}\b(?:outcome|decision|status|results?|lessons?|reasons?)\b.{0,100}:?$/i;

function decodeEntities(value) {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (entity, number) => decodeCodePoint(Number(number)))
    .replace(/&#x([0-9a-f]+);/gi, (entity, number) => decodeCodePoint(parseInt(number, 16)));
}

function decodeCodePoint(codePoint) {
  return codePoint <= 0x10ffff && !(codePoint >= 0xd800 && codePoint <= 0xdfff)
    ? String.fromCodePoint(codePoint)
    : '';
}

function htmlToText(value) {
  return decodeEntities(value
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\b[^>]*\/?>/gi, '\n')
    .replace(/<\/?(?:h[1-6]|p|div|li|ul|ol|table|tr|td|th|blockquote|pre|section|article)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, ''))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function adfToText(node) {
  if (Array.isArray(node)) return node.map(adfToText).join('');
  if (!node || typeof node !== 'object') return '';
  if (node.type === 'text') return String(node.text || '');
  if (node.type === 'hardBreak') return '\n';
  if (node.type === 'mention') return node.attrs?.text || node.attrs?.displayName || '';
  if (node.type === 'inlineCard') return node.attrs?.url || '';

  const content = Array.isArray(node.content) ? node.content.map(adfToText).join('') : '';
  return /^(?:paragraph|heading|listItem|tableRow|blockquote|codeBlock)$/.test(node.type || '')
    ? `${content}\n`
    : content;
}

export function toPlainText(value) {
  if (typeof value === 'string') return htmlToText(value);
  if (Array.isArray(value)) return value.map(toPlainText).filter(Boolean).join('\n');
  if (value && typeof value === 'object') return adfToText(value).trim();
  return '';
}

export function limitText(value, maxLength = MAX_TEXT_LENGTH) {
  const text = String(value || '').replace(/\r\n/g, '\n').trim();
  if (text.length <= maxLength) return text;

  const leading = text.slice(0, Math.min(3500, maxLength)).trimEnd();
  const sections = [];
  const lines = text.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    if (!SECTION_HEADING.test(lines[index].trim())) continue;
    let section = lines[index].trim();
    for (let next = index + 1; next < lines.length && !SECTION_HEADING.test(lines[next].trim()); next += 1) {
      if (section.length + lines[next].length > 1200) break;
      section += `\n${lines[next]}`;
    }
    if (!leading.includes(section) && !sections.includes(section)) sections.push(section);
  }

  let result = leading;
  for (const section of sections) {
    const addition = `\n\n${section}`;
    if (result.length + addition.length > maxLength) {
      result += addition.slice(0, maxLength - result.length);
      break;
    }
    result += addition;
  }
  return result.slice(0, maxLength);
}
