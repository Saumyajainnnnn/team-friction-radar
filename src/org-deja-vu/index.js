import { viewerPages, read } from '../confluence.js';
import { keywords } from '../frontend/main-ui-kit/evidence.js';
import { titleMatches, withPageFallback } from '../frontend/main-ui-kit/pageSearch.js';
import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { graph } from '@forge/teamwork-graph';
import { buildKeywordSearchExpression, searchWithKeywordFallback } from './search-utils.js';
import { limitText, toPlainText } from './text-utils.js';

const resolver = new Resolver();
const TEAMWORK_GRAPH_CONNECTIONS_KEY = 'teamwork-graph:connections';
const TEAMWORK_GRAPH_OBJECT_TYPE = 'atlassian:document';
const TEAMWORK_GRAPH_SCHEMA_VERSION = 7;
const MAX_SEARCH_TEXT_LENGTH = 5000;
const MAX_CANDIDATES_PER_SOURCE = 10;

function shortErrorMessage(error) {
  const message = error instanceof Error ? error.message : String(error || 'Unknown error');
  return message.replace(/\s+/g, ' ').trim().slice(0, 200) || 'Unknown error';
}

async function getResponseError(response, source) {
  throw new Error(`${source} search failed (${response.status}).`);
}

function escapeQuery(query) {
  return query.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function getPerson(user, role) {
  const name = user?.displayName || user?.publicName;
  return name ? { name, role } : null;
}

function formatPeople(people) {
  const peopleByName = new Map();
  for (const person of people.filter(Boolean)) {
    const key = person.name.toLocaleLowerCase();
    const existing = peopleByName.get(key);
    if (existing) {
      if (!existing.roles.includes(person.role)) existing.roles.push(person.role);
    } else {
      peopleByName.set(key, { name: person.name, roles: [person.role] });
    }
  }
  return [...peopleByName.values()].map(({ name, roles }) => ({
    name,
    role: roles.join(', '),
  }));
}

async function getJiraSiteOrigin() {
  const response = await api.asUser().requestJira(route`/rest/api/3/serverInfo`);
  if (!response.ok) return '';
  const serverInfo = await response.json();
  return typeof serverInfo?.baseUrl === 'string'
    ? serverInfo.baseUrl.replace(/\/+$/, '')
    : '';
}

function makeAbsoluteUrl(baseUrl, webui) {
  if (!webui) return '';
  if (/^https?:\/\//i.test(webui)) return webui;
  const origin = String(baseUrl || '').replace(/\/+$/, '');
  return origin ? `${origin}${webui.startsWith('/') ? '' : '/'}${webui}` : webui;
}

async function loadConfluencePage(itemId) {
  const v2Response = await api.asUser().requestConfluence(
    route`/wiki/api/v2/pages/${itemId}?body-format=storage`,
  );
  if (v2Response.ok) {
    const page = await v2Response.json();
    return {
      title: page.title || `Confluence page ${itemId}`,
      body: page.body?.storage?.value || '',
    };
  }

  const v1Response = await api.asUser().requestConfluence(
    route`/wiki/rest/api/content/${itemId}?expand=body.storage`,
  );
  if (!v1Response.ok) {
    throw new Error(`Could not load Confluence page ${itemId} (${v1Response.status}).`);
  }
  const page = await v1Response.json();
  return {
    title: page.title || `Confluence page ${itemId}`,
    body: page.body?.storage?.value || '',
  };
}

async function deriveQueryFromItem(itemId) {
  if (/^[A-Z][A-Z0-9_]{1,15}-\d+$/i.test(itemId)) {
    const issueKey = itemId.toUpperCase();
    const response = await api.asUser().requestJira(
      route`/rest/api/3/issue/${issueKey}?fields=summary`,
    );
    if (!response.ok) {
      throw new Error(`Could not load Jira issue ${issueKey} (${response.status}).`);
    }
    const issue = await response.json();
    return issue.fields?.summary || issueKey;
  }

  if (/^\d+$/.test(itemId)) {
    return (await loadConfluencePage(itemId)).title;
  }

  throw new Error('Provide a search query, Jira issue key, or Confluence page ID.');
}

async function searchJira(query, keywordFallback = false, epicsOnly = false) {
  const textClause = keywordFallback
    ? buildKeywordSearchExpression(query)
    : `text ~ "${escapeQuery(query)}"`;
  const clause = epicsOnly ? `issuetype = Epic AND (${textClause})` : textClause;
  const jql = `${clause} ORDER BY issuetype ASC, updated DESC`;
  const fields = 'summary,description,status,resolution,issuetype,updated,assignee,reporter';
  const response = await api.asUser().requestJira(
    route`/rest/api/3/search/jql?jql=${jql}&fields=${fields}&maxResults=${MAX_CANDIDATES_PER_SOURCE}`,
  );
  if (!response.ok) await getResponseError(response, 'Jira');
  const data = await response.json();
  return Array.isArray(data.issues) ? data.issues : [];
}

async function recentPages(query) {
  const index = await viewerPages()();
  const terms = keywords(query.replace(/\[radar demo\]/gi, ''));
  const matches = titleMatches(index, terms, Math.min(2, terms.length)).slice(0, 3);
  const results = await Promise.allSettled(matches.map(async ({ content }) => {
    const page = await read(route`/wiki/api/v2/pages/${content.id}?body-format=storage`);
    return {
      ...page,
      version: { when: page.version?.createdAt },
      _links: { base: index._links.base, webui: '/pages/viewpage.action?pageId=' + content.id }
    };
  }));
  if (results.length && results.every(result => result.status === 'rejected')) throw results[0].reason;
  return results.filter(result => result.status === 'fulfilled').map(result => result.value);
}

async function searchConfluence(query, keywordFallback = false) {
  const clause = keywordFallback
    ? `(${buildKeywordSearchExpression(query)})`
    : `text ~ "${escapeQuery(query)}"`;
  const cql = `type = page AND ${clause} ORDER BY lastmodified DESC`;
  const response = await api.asUser().requestConfluence(
    route`/wiki/rest/api/content/search?cql=${cql}&limit=${MAX_CANDIDATES_PER_SOURCE}&expand=body.storage,history,version,space`,
  );
  if (!response.ok) throw Object.assign(new Error('Confluence returned ' + response.status), { status: response.status });
  const data = await response.json();
  return Array.isArray(data.results) ? data.results : [];
}

function chooseCandidates(jiraIssues, confluencePages, itemId, limit) {
  const currentId = String(itemId || '');
  const jira = jiraIssues.filter((issue) => issue.key !== currentId.toUpperCase());
  const confluence = confluencePages.filter((page) => String(page.id) !== currentId);
  const results = [];
  let jiraIndex = 0;
  let confluenceIndex = 0;

  while (results.length < limit && (jiraIndex < jira.length || confluenceIndex < confluence.length)) {
    if (jiraIndex < jira.length) results.push({ source: 'Jira', record: jira[jiraIndex++] });
    if (results.length < limit && confluenceIndex < confluence.length) {
      results.push({ source: 'Confluence', record: confluence[confluenceIndex++] });
    }
  }

  return results;
}

async function buildJiraResult(issue, jiraOrigin) {
  const key = issue.key;
  const commentResponse = await api.asUser().requestJira(
    route`/rest/api/3/issue/${key}/comment?maxResults=100`,
  );
  if (!commentResponse.ok) {
    throw new Error(`Could not load comments for ${key} (${commentResponse.status}).`);
  }
  const commentData = await commentResponse.json();
  const comments = Array.isArray(commentData.comments) ? commentData.comments : [];
  const fields = issue.fields || {};
  const fullText = limitText([
    fields.summary,
    toPlainText(fields.description),
    ...comments.map((comment) => toPlainText(comment.body)),
  ].filter(Boolean).join('\n\n'), MAX_SEARCH_TEXT_LENGTH);

  return {
    title: fields.summary || key,
    url: `${jiraOrigin}/browse/${encodeURIComponent(key)}`,
    source: 'Jira',
    lastUpdated: fields.updated || null,
    people: formatPeople([
      getPerson(fields.assignee, 'Assignee'),
      getPerson(fields.reporter, 'Reporter'),
      ...comments.map((comment) => getPerson(comment.author, 'Commenter')),
    ]),
    fullText,
    status: fields.status?.name || null,
    resolution: fields.resolution?.name || null,
    issueType: fields.issuetype?.name || null,
  };
}

function buildConfluenceResult(page) {
  const people = formatPeople([
    getPerson(page.history?.createdBy, 'Page author'),
    getPerson(page.version?.by, 'Latest editor'),
  ]);
  const rawText = toPlainText(page.body?.storage?.value || '');
  const fullText = limitText([page.title, rawText].filter(Boolean).join('\n\n'), MAX_SEARCH_TEXT_LENGTH);

  return {
    title: page.title || `Confluence page ${page.id}`,
    url: makeAbsoluteUrl(page._links?.base, page._links?.webui),
    source: 'Confluence',
    lastUpdated: page.version?.when || page.history?.lastUpdated?.when || null,
    people,
    fullText,
  };
}

async function getTeamworkGraphConnectionId() {
  const connections = await kvs.get(TEAMWORK_GRAPH_CONNECTIONS_KEY);
  return Array.isArray(connections) ? connections[0]?.connectionId || null : null;
}

function makeGraphDocument(result, recordId, accountId) {
  const now = new Date().toISOString();
  const externalId = `org-deja-vu:${encodeURIComponent(accountId)}:${result.source.toLowerCase()}:${encodeURIComponent(String(recordId))}`;
  const record = {
    title: result.title,
    url: result.url,
    source: result.source,
    lastUpdated: result.lastUpdated,
    people: result.people,
  };
  return {
    schemaVersion: '1.0',
    id: externalId,
    updateSequenceNumber: Date.now(),
    displayName: result.title.slice(0, 250),
    description: result.title.slice(0, 300),
    url: result.url,
    createdAt: result.lastUpdated || now,
    lastUpdatedAt: now,
    createdBy: { accountId },
    lastUpdatedBy: { accountId },
    permissions: [{
      accessControls: [{
        principals: [{ type: 'USER', atlassianAccountId: accountId }],
      }],
    }],
    'atlassian:document': {
      type: { category: 'document' },
      content: {
        mimeType: 'application/json',
        text: JSON.stringify({ schemaVersion: TEAMWORK_GRAPH_SCHEMA_VERSION, ...record }),
      },
      labels: ['org-deja-vu-analysis'],
    },
    ...(result.source === 'Jira'
      ? {
        associations: [{
          associationType: 'issueIdOrKeys',
          values: [String(recordId)],
        }],
      }
      : {}),
  };
}

async function saveTeamworkGraphRecords(records, accountId) {
  if (!accountId) return;
  try {
    const connectionId = await getTeamworkGraphConnectionId();
    if (!connectionId) return;
    const objects = records
      .filter(({ result }) => /^https?:\/\//i.test(result.url || ''))
      .map(({ result, recordId }) => makeGraphDocument(result, recordId, accountId));
    if (!objects.length) return;

    const response = await graph.setObjects({ objects, connectionId });
    if (
      !response.success
      || response.results?.rejected?.length
      || response.results?.accepted?.length !== objects.length
    ) {
      throw new Error('Teamwork Graph rejected one or more records.');
    }
  } catch (error) {
    console.error('Teamwork Graph record save failed', shortErrorMessage(error));
  }
}

// `options` is for other features in this app (see src/risk.js):
//   limit      - how many results to return (3 by default)
//   anyKeyword - match any keyword straight away instead of the whole phrase first
//   epicsOnly  - only search project-sized Jira work, not small tasks
export const searchPastWork = async (
  payload = {},
  invocationContext = {},
  { limit = 3, anyKeyword = false, epicsOnly = false } = {},
) => {
  const findMatches = anyKeyword ? (query, search) => search(true) : searchWithKeywordFallback;
  try {
    const itemId = payload?.itemId == null ? '' : String(payload.itemId).trim();
    const providedQuery = typeof payload?.query === 'string' ? payload.query.trim() : '';
    if (providedQuery.length > 500) {
      throw new Error('The search query must be 500 characters or fewer.');
    }
    const query = providedQuery || (itemId ? await deriveQueryFromItem(itemId) : '');
    if (!query) throw new Error('Provide a search query or an item ID.');
    if (itemId && !/^(?:[A-Z][A-Z0-9_]{1,15}-\d+|\d+)$/i.test(itemId)) {
      throw new Error('The item ID must be a Jira issue key or numeric Confluence page ID.');
    }

    let limited = false;
    const [jiraSearch, jiraOrigin] = await Promise.all([
      Promise.allSettled([
        findMatches(query, keywordFallback => searchJira(query, keywordFallback, epicsOnly)),
        withPageFallback(
          () => findMatches(query, keywordFallback => searchConfluence(query, keywordFallback)),
          () => {
            limited = true;
            return recentPages(query);
          }
        ),
      ]),
      getJiraSiteOrigin(),
    ]);
    const warnings = [];
    const [jiraResult, confluenceResult] = jiraSearch;
    if (jiraResult.status === 'rejected') {
      warnings.push(`Jira search unavailable (${shortErrorMessage(jiraResult.reason)}).`);
    }
    if (confluenceResult.status === 'rejected') {
      warnings.push(`Confluence search unavailable (${shortErrorMessage(confluenceResult.reason)}).`);
    }
    if (jiraResult.status === 'rejected' && confluenceResult.status === 'rejected') {
      return { results: [], error: warnings.join(' ') };
    }

    const jiraIssues = jiraResult.status === 'fulfilled' ? jiraResult.value : [];
    const confluencePages = confluenceResult.status === 'fulfilled' ? confluenceResult.value : [];
    if (limited && confluenceResult.status === 'fulfilled') {
      warnings.push('Full Confluence search unavailable. Checked up to 500 visible titles for related pages.');
    }
    const selected = chooseCandidates(jiraIssues, confluencePages, itemId, limit);
    if (!selected.length) {
      return {
        results: [],
        ...(warnings.length ? { warnings } : { message: 'No candidates found' }),
      };
    }

    const records = await Promise.all(selected.map(async ({ source, record }) => ({
      recordId: source === 'Jira' ? record.key : record.id,
      result: source === 'Jira'
        ? await buildJiraResult(record, jiraOrigin)
        : buildConfluenceResult(record),
    })));
    await saveTeamworkGraphRecords(records, invocationContext?.accountId);
    return {
      results: records.map(({ result }) => result),
      ...(warnings.length ? { warnings } : {}),
    };
  } catch (error) {
    return { results: [], error: shortErrorMessage(error) };
  }
};

resolver.define('searchPastWork', async ({ payload, context }) => searchPastWork(payload, context));

export const handler = resolver.getDefinitions();

export const getIssueInfo = async (payload = {}) => {
  const issueKey = typeof payload?.issueKey === 'string' ? payload.issueKey.trim().toUpperCase() : '';
  if (!/^[A-Z][A-Z0-9_]{1,15}-\d+$/.test(issueKey)) {
    return { error: 'Provide a valid Jira issue key.' };
  }

  try {
    const response = await api.asUser().requestJira(
      route`/rest/api/3/issue/${issueKey}?fields=summary,status,resolution,issuetype,priority,assignee,labels`,
    );
    if (!response.ok) return { error: `Could not fetch ${issueKey} (status ${response.status}).` };
    const issue = await response.json();
    return {
      key: issue.key,
      summary: issue.fields?.summary || '',
      status: issue.fields?.status?.name || null,
      resolution: issue.fields?.resolution?.name || null,
      issueType: issue.fields?.issuetype?.name || null,
      priority: issue.fields?.priority?.name || null,
      assignee: issue.fields?.assignee?.displayName || 'Unassigned',
      labels: issue.fields?.labels || [],
    };
  } catch (error) {
    return { error: shortErrorMessage(error) };
  }
};

export const onTeamworkGraphConnectionChange = async (event = {}) => {
  const request = event?.body || event?.payload || event;
  const { action, connectionId, name } = request || {};
  if (!['CREATED', 'UPDATED', 'DELETED'].includes(action)) {
    throw new Error('Invalid Teamwork Graph connection action.');
  }
  if (typeof connectionId !== 'string' || !connectionId) {
    throw new Error('Teamwork Graph connection ID is required.');
  }

  const storedConnections = await kvs.get(TEAMWORK_GRAPH_CONNECTIONS_KEY);
  const connections = new Map(
    (Array.isArray(storedConnections) ? storedConnections : [])
      .filter((connection) => connection?.connectionId)
      .map((connection) => [connection.connectionId, connection]),
  );
  if (action === 'DELETED') {
    connections.delete(connectionId);
  } else {
    connections.set(connectionId, {
      connectionId,
      name: typeof name === 'string' ? name : 'Org Déjà Vu Analysis',
    });
  }
  await kvs.set(TEAMWORK_GRAPH_CONNECTIONS_KEY, [...connections.values()]);
  return { success: true };
};
