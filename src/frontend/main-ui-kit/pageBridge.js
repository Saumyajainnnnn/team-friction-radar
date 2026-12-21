import { requestConfluence } from '@forge/bridge';
import { readConfluence, titleIndex } from './pageSearch.js';

export async function read(path) {
  return readConfluence(await requestConfluence(path));
}

export function createIndex() {
  return titleIndex(cursor => read('/wiki/api/v2/pages?limit=100&status=current' +
    (cursor ? '&cursor=' + encodeURIComponent(cursor) : '')));
}

export function readDetails(id) {
  return read('/wiki/api/v2/pages/' + id + '?body-format=atlas_doc_format');
}
