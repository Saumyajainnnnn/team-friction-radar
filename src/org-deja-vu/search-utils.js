const STOP_WORDS = new Set([
  'about', 'after', 'again', 'and', 'are', 'but', 'did', 'for', 'from', 'have',
  'how', 'into', 'its', 'not', 'our', 'that', 'the', 'their', 'then', 'there',
  'these', 'this', 'those', 'through', 'was', 'were', 'what', 'when', 'where',
  'which', 'with', 'would', 'your',
]);

export function buildKeywordSearchExpression(query) {
  const terms = String(query || '').match(/[\p{L}\p{N}_-]+/gu) || [];
  const keywords = [...new Set(terms
    .filter((term) => term.length > 2 || /^[A-Z][A-Z0-9]+$/.test(term))
    .map((term) => term.toLocaleLowerCase()))]
    .filter((term) => !STOP_WORDS.has(term))
    .slice(0, 8);

  return keywords
    .map((term) => `text ~ "${term.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`)
    .join(' OR ');
}

export async function searchWithKeywordFallback(query, search) {
  const exactMatches = await search(false);
  if (exactMatches.length) return exactMatches;

  return buildKeywordSearchExpression(query) ? search(true) : exactMatches;
}
