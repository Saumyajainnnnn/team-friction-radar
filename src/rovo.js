/*
 * rovo.js
 *
 * Functions behind the Rovo agent actions declared in manifest.yml.
 * Rovo calls each function with the action inputs as properties of the
 * first argument (for example payload.topic).
 */
import api, { route } from '@forge/api';
import { getFriction } from './resolvers';
import { historyFor, overview } from './frontend/main-ui-kit/historyData';
import { findPastWork, explainOutcome } from './history';
import { assessRisk } from './insights';

// Bound the number of viewer-scoped calls per action. A missing Confluence
// connection must never prevent Rovo from explaining current Jira findings.
async function read(path) {
  const result = await api.asUser().requestConfluence(path);
  if (!result.ok) throw new Error('Confluence unavailable');
  return result.json();
}

// Action: get-friction -> current blockers, waiting and reopened work,
// enriched with related Confluence history for the top three findings.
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

// Action: find-past-work -> similar finished, cancelled or stalled work.
export const findPast = async (payload) => findPastWork(payload?.topic, payload?.excludeKey);

// Action: explain-outcome -> evidence for why one past item ended and who to ask.
export const explain = async (payload) => explainOutcome(String(payload?.key || '').trim().toUpperCase());

// Action: assess-risk -> pre-mortem: how similar past efforts ended and why.
export const risk = async (payload) => assessRisk(payload?.topic);
