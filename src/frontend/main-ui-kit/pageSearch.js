// Keep this promise inside one dashboard render or one Rovo invocation.
// A global cache could expose a different viewer's restricted titles.
export function titleIndex(fetchBatch) {
  let pending;
  async function load() {
    const titles = new Map();
    let cursor;
    let base;
    // Read up to five batches of metadata, never the entire site's bodies.
    for (let batch = 0; batch < 5; batch++) {
      const data = await fetchBatch(cursor);
      if (!Array.isArray(data?.results)) throw new Error('Invalid page listing');
      base ||= data._links?.base;
      for (const page of data.results) {
        if (!/^\d+$/.test(page.id) || !page.title || (page.status && page.status !== 'current')) continue;
        titles.set(String(page.id), { content: { id: String(page.id), title: page.title },
          lastModified: page.version?.createdAt });
      }
      // Only reuse the cursor, never follow a server-provided URL directly.
      const next = data._links?.next?.match(/[?&]cursor=([^&]+)/)?.[1];
      if (!next || cursor === decodeURIComponent(next)) break;
      cursor = decodeURIComponent(next);
    }
    return { results: [...titles.values()], _links: { base } };
  }
  return () => {
    if (!pending) pending = load().catch(error => { pending = undefined; throw error; });
    return pending;
  };
}

export async function readConfluence(response) {
  if (!response.ok) {
    const error = new Error('Confluence returned ' + response.status);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

// A site can grant ordinary page access while its CQL service rejects
// requests. Keep the same viewer for both calls. Do not retry rate limits.
export async function withPageFallback(search, fallback) {
  try {
    return await search();
  } catch (error) {
    if (error.status && ![403, 404, 500, 502, 503, 504].includes(error.status)) throw error;
    return fallback();
  }
}

export function titleMatches(index, words, minimum = words.length) {
  if (!words.length) return [];
  return index.results.map(row => {
    const tokens = new Set(row.content.title.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
    return { row, count: words.filter(word => tokens.has(word)).length };
  }).filter(hit => hit.count >= minimum)
    .sort((a, b) => b.count - a.count).map(hit => hit.row);
}

export function searchError(error) {
  if ([401, 403, 404].includes(error.status)) {
    return 'Confluence access unavailable. Check your page permissions and the app’s Confluence connection.';
  }
  if (error.status === 429) return 'Confluence is limiting requests. Please retry later.';
  return 'Could not load Confluence pages. Please retry.';
}
