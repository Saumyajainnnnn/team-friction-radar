import api, { route } from '@forge/api';
import { getFriction } from './resolvers';
import { historyFor, overview } from './frontend/main-ui-kit/historyData';

// Bound the number of viewer-scoped calls per action. A missing Confluence
// connection must never prevent Rovo from explaining current Jira findings.
async function read(path) {
  const result = await api.asUser().requestConfluence(path);
  if (!result.ok) throw new Error('Confluence unavailable');
  return result.json();
}

export const run = async () => {
  const scan = await getFriction();
  const { groups } = overview(scan.findings);
  const findings = await Promise.all(groups.map(async (group, index) => {
    if (index >= 3) return { ...group, historyStatus: 'Not searched' };
    try {
      const history = await historyFor(group.items,
        cql => read(route`/wiki/rest/api/search?limit=50&cql=${cql}`),
        cql => read(route`/wiki/rest/api/content/search?limit=3&expand=body.atlas_doc_format,history.createdBy&cql=${cql}`));
      return { ...group, history };
    } catch {
      return { ...group, historyStatus: 'Unavailable' };
    }
  }));
  return { ...scan, findings };
};
