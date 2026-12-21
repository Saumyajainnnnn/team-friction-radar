// This module has no cross-invocation state. Forge supplies the caller's
// identity on every request, including when indexed search is forbidden.
import api, { route } from '@forge/api';
import { readConfluence, titleIndex } from './frontend/main-ui-kit/pageSearch.js';

export async function read(path) {
  return readConfluence(await api.asUser().requestConfluence(path));
}

export function viewerPages() {
  return titleIndex(cursor => read(cursor
    ? route`/wiki/api/v2/pages?limit=100&status=current&cursor=${cursor}`
    : route`/wiki/api/v2/pages?limit=100&status=current`));
}

export function decisionPage(id) {
  return read(route`/wiki/api/v2/pages/${id}?body-format=atlas_doc_format`);
}
