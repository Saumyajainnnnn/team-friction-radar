import { withPageFallback } from './pageSearch.js';
﻿import { findingSearch, pages, rankPages } from './evidence.js';

// Read only visible prose from the page. Ignore code, embedded documents,
// comments and media. Preserve paragraph boundaries for labeled decisions.
function pageLines(value) {
  const doc = typeof value === 'string' ? JSON.parse(value) : value;
  const lines = [];
  function visit(node) {
    if (node.type === 'heading' || node.type === 'paragraph') {
      const line = (node.content || []).map(part => part.type === 'text' ? part.text : ' ').join('').trim();
      if (line) lines.push(line);
    } else if (['doc', 'bulletList', 'orderedList', 'listItem', 'panel'].includes(node.type)) {
      (node.content || []).forEach(visit);
    }
  }
  if (doc?.type === 'doc') visit(doc);
  return lines;
}

export function decision(content) {
  const lines = pageLines(content.body?.atlas_doc_format?.value);
  const field = pattern => lines.map(line => line.match(pattern)?.[1]).find(Boolean);
  const outcomes = lines.map(line => line.match(/^(?:outcome\s*[:·-]\s*)?(cancelled|canceled|completed|paused|reopened|reduced scope|deferred|shipped|abandoned|blocked)$/i)?.[1]).filter(Boolean);
  const outcome = new Set(outcomes.map(s => s.toLowerCase())).size === 1 ? outcomes[0] : undefined;
  const reason = field(/^reason(?: category)?\s*[:·-]\s*(.+)$/i);
  let lesson = field(/^(?:lesson(?: learned)?|recommendation|next step)\s*[:·-]\s*(.+)$/i);
  let evidence;
  // The demo case studies end their narrative with a recommendation.
  // For unstructured pages, require an explicit lesson label instead.
  if (lines[0] === 'Fictional case study for Team Friction Radar' && outcome) {
    const narrative = lines[lines.indexOf(outcome) + 1] || '';
    const sentences = narrative.split(/(?<=[.!?])\s+/);
    if (sentences.length > 1) {
      lesson = lesson || sentences.pop();
      evidence = sentences.join(' ');
    }
  }
  const creator = content.history?.createdBy;
  const author = creator?.type === 'known' && creator.accountStatus !== 'inactive'
    ? creator.displayName : undefined;
  // Confidence describes the completeness of recorded evidence. It does
  // not indicate a probability that this cause applies to today's work.
  const confidence = outcome && reason && lesson ? 'High' : outcome || reason ? 'Medium' : 'Low';
  return { outcome, reason: reason?.slice(0, 180), lesson: lesson?.slice(0, 260),
    evidence: evidence?.slice(0, 300), author, confidence };
}

// First rank titles, then fetch only the selected page bodies in one request.
// The caller supplies the viewer-scoped transport for UI Kit or Rovo.
export async function historyFor(items, search, details, siteUrl, fallback) {
  const plan = findingSearch(items);
  if (!plan) return [];
  let usingTitles = false;
  const response = fallback ? await withPageFallback(() => search(plan.cql), async () => {
    usingTitles = true;
    const index = await fallback.list();
    fallback.onList?.(index.results.length);
    return index;
  }) : await search(plan.cql);
  const base = siteUrl || response._links?.base?.replace(/\/wiki\/?$/, '');
  if (!base || !/^https:\/\/[a-z0-9.-]+$/i.test(base)) throw new Error('Missing site origin');
  const matches = rankPages(plan.topics, pages(response.results, base));
  if (!matches.length) return [];
  const ids = matches.map(page => page.url.split('pageId=')[1]);
  let records;
  try {
    const expand = async () => (await details('type = page AND id in (' + ids.join(',') + ')')).results;
    const direct = async () => {
      const results = await Promise.allSettled(ids.map(id => fallback.page(id)));
      return results.filter(r => r.status === 'fulfilled').map(r => r.value);
    };
    if (usingTitles) records = await direct();
    else records = fallback ? await withPageFallback(expand, direct) : await expand();
  } catch {
    // A failed detail request should not hide previously visible source links.
    return matches.map(page => ({ ...page, unavailable: true }));
  }
  return matches.map((page, index) => {
    const record = records?.find(row => String(row.id) === ids[index]);
    if (!record?.body?.atlas_doc_format?.value) return { ...page, unavailable: true };
    try {
      return { ...page, ...decision(record) };
    } catch {
      return { ...page, unavailable: true };
    }
  });
}

export function overview(findings) {
  const affected = new Set();
  const groups = findings.map(finding => {
    const keys = new Set(finding.items.map(item => item.key));
    keys.forEach(key => affected.add(key));
    return { ...finding, count: keys.size };
  }).sort((a, b) => b.count - a.count);
  return { affected: affected.size, groups };
}
