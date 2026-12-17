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
  const edges = response.data?.customQuery?.edges;
  if (response.errors?.length || !Array.isArray(edges)) throw new Error('Graph query failed');
  const requests = new Map();
  for (const edge of edges) {
    const column = edge.node.columns.find(item => item.key === 'requests');
    if (!Array.isArray(column?.value?.nodes)) throw new Error('Unexpected query shape');
    for (const { data } of column.value.nodes) {
      if (!data || !/^https:\/\/[^/\s]+\//i.test(data.url)) continue;
      // A requested review alone is not evidence that someone reviewed code.
      const reviews = (data.reviewers || []).flatMap(review => {
        const name = review?.user?.displayName;
        if (!name) return [];
        if (review.approvalStatus === 'APPROVED') return [name + ' (approved)'];
        if (review.approvalStatus === 'NEEDSWORK') return [name + ' (requested changes)'];
        return [];
      });
      requests.set(data.url, {
        title: data.displayName || 'Pull request', url: data.url,
        author: data.author?.displayName || 'Author unavailable', reviews
      });
    }
  }
  return [...requests.values()];
}
