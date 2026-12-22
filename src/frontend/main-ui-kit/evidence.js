// Use individual words instead of accepting raw CQL, including when a Jira
// summary contains quotes, search operators or punctuation.
export function keywords(input) {
  const words = input.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || [];
  const stop = new Set('an and or not to the for of is in with on from this that as by at'.split(' '));
  return [...new Set(words.filter(word => !stop.has(word) && word.length <= 60))].slice(0, 6);
}

export function searchPath(words) {
  if (!words.length) throw new Error('Missing search terms');
  const terms = words.map(word => 'text ~ "' + word + '"');
  const cql = 'type = page AND ' + terms.join(' AND ') + ' ORDER BY lastmodified DESC';
  return '/wiki/rest/api/search?limit=8&cql=' + encodeURIComponent(cql);
}

// Confluence can return highlighted titles. Render plain text only and
// construct a canonical same-site link from the page ID.
export function pages(results, site) {
  return results.flatMap(row => {
    const id = row.content?.id;
    if (!/^\d+$/.test(id)) return [];
    return [{
      url: site + '/wiki/pages/viewpage.action?pageId=' + id,
      title: row.content.title || 'Confluence page',
      date: row.lastModified?.slice(0, 10)
    }];
  });
}

export function contributions(response) {
  const edges = response.data?.requests?.edges;
  if (!Array.isArray(edges) || (response.errors?.length && !edges.length)) throw new Error('Graph query failed');
  const requests = new Map();
  for (const edge of edges) {
    const data = edge?.node;
    if (!data || !/^https:\/\/[^/\s]+\//i.test(data.url)) continue;
    // A requested review alone is not evidence that someone reviewed code.
    const reviews = (data.reviewers || []).flatMap(review => {
      const name = review?.user?.name || review?.user?.displayName;
      if (!name) return [];
      if (review.approvalStatus === 'APPROVED') return [name + ' (approved)'];
      if (review.approvalStatus === 'NEEDSWORK') return [name + ' (requested changes)'];
      return [];
    });
    requests.set(data.url, {
      title: data.title || data.displayName || 'Pull request', url: data.url,
      author: data.authorDisplayName || data.author?.name || data.author?.displayName || 'Author unavailable', reviews
    });
  }
  return [...requests.values()];
}

// Search only titles. Strip common workflow words and demo prefixes so
// unrelated records cannot match just because both are approval requests.
const generic = new Set('approve approval review confirm choose decide enable fix resume task issue update needs waiting blocked request please add new test demo radar'.split(' '));

function topicWords(text) {
  return keywords(text.replace(/\[radar demo\]/gi, '')).filter(word => !generic.has(word));
}

export function findingSearch(items) {
  const topics = items.map(item => ({ key: item.key, words: topicWords(item.summary || '') }))
    .filter(topic => topic.words.length >= 2);
  if (!topics.length) return null;

  // Bound each request even for large findings. Prefer recurring terms.
  const counts = new Map();
  for (const { words } of topics) {
    for (const word of words) counts.set(word, (counts.get(word) || 0) + 1);
  }
  const clauses = [...counts.keys()].sort((a, b) => counts.get(b) - counts.get(a))
    .slice(0, 12).map(word => 'title ~ "' + word + '"');
  const cql = 'type = page AND (' + clauses.join(' OR ') + ') ORDER BY lastmodified DESC';
  return { topics, cql, path: '/wiki/rest/api/search?limit=50&cql=' + encodeURIComponent(cql) };
}

export function rankPages(topics, candidates) {
  // Score each issue separately. Two unrelated one-word matches across
  // different issues are insufficient evidence for a recommendation.
  const ranked = new Map();
  for (const page of candidates) {
    const title = new Set(topicWords(page.title));
    for (const { key, words } of topics) {
      const shared = words.filter(word => title.has(word));
      if (shared.length < 2 || shared.length < Math.min(words.length, title.size) / 2) continue;
      if ((ranked.get(page.url)?.shared.length || 0) < shared.length) {
        ranked.set(page.url, { ...page, key, shared });
      }
    }
  }
  return [...ranked.values()].sort((a, b) => b.shared.length - a.shared.length).slice(0, 3);
}
