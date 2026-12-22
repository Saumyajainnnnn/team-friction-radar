import React, { useState } from 'react';
import { Box, Heading, Link, LoadingButton, Select, Stack, Text, xcss } from '@forge/react';
import { requestJira, requestTeamworkGraph, view } from '@forge/bridge';
import { query } from './graph';
import { contributions } from './evidence';

const panelStyle = xcss({
  borderColor: 'color.border',
  borderRadius: 'radius.large',
  borderStyle: 'solid',
  borderWidth: 'border.width'
});

export default function CodeContributionsPanel() {
  const [items, setItems] = useState([]);
  const [selected, setSelected] = useState(null);
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  // Bound the picker to recent visible work in the current project. Only
  // the selected Jira issue's ARI is sent to the curated graph query.
  async function loadProject() {
    setBusy(true);
    setMessage('');
    setSelected(null);
    setRows([]);
    setItems([]);
    try {
      const { cloudId, siteUrl, extension } = await view.getContext();
      const project = extension.project.id;
      if (!cloudId || !/^\d+$/.test(project)) throw new Error();
      const jql = 'project = ' + project + ' ORDER BY updated DESC';
      const response = await requestJira('/rest/api/3/search/jql?fields=summary,components&maxResults=100&jql=' + encodeURIComponent(jql));
      if (!response.ok) throw new Error();
      const { issues } = await response.json();
      setItems(issues.map(({ id, key, fields }) => ({
        label: [key, ...(fields.components || []).map(c => c.name), fields.summary].join(' · '),
        value: 'ari:cloud:jira:' + cloudId + ':issue/' + id,
        href: siteUrl + '/browse/' + key
      })));
      if (!issues.length) setMessage('No visible work items in this project.');
    } catch {
      setMessage('Could not load this project. Check Jira access and retry.');
    } finally {
      setBusy(false);
    }
  }

  async function lookup(item) {
    setSelected(item);
    setRows([]);
    setMessage('');
    if (!item) return;
    setBusy(true);
    try {
      const result = await requestTeamworkGraph(query, { id: item.value });
      const requests = contributions(result);
      setRows(requests);
      if (result.data.requests.pageInfo?.hasNextPage) setMessage('Showing the first 25 linked pull requests.');
      // Some connectors expose a relationship without granting access to the PR.
      // Keep the Jira link available and never infer authors from the issue owner.
      const hidden = result.data.requests.edges.some(edge => !/^https:\/\/[^/\s]+\//i.test(edge?.node?.url || ''));
      if (hidden) setMessage('Some linked pull request details are unavailable. Open the work item above and check Development.');
      else if (!requests.length) setMessage('No visible linked pull requests. Check connector coverage and graph permissions.');
    } catch {
      setMessage('Teamwork Graph lookup failed. Check your graph access, then retry.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Box
      backgroundColor="color.background.neutral"
      padding="space.300"
      xcss={panelStyle}
    >
      <Stack space="space.200">
        <Heading size="medium">Code contributions</Heading>
        <Text>
          Look up linked pull requests for one Jira work item. Load up to 100
          recent project items, then search by key, component, or summary.
        </Text>
        <LoadingButton
          isLoading={busy}
          isDisabled={busy}
          onClick={loadProject}
        >
          Load project work
        </LoadingButton>
        {items.length > 0 && (
          <Select
            inputId="work"
            placeholder="Find a work item"
            options={items}
            value={selected}
            isDisabled={busy}
            onChange={lookup}
          />
        )}
        {selected && <Link href={selected.href} openNewTab>{selected.label}</Link>}
        {message && <Text>{message}</Text>}
        {rows.map(row => (
          <Stack key={row.url} space="space.050">
            <Link href={row.url} openNewTab>{row.title}</Link>
            <Text>Author · {row.author}</Text>
            <Text>Reviews · {row.reviews.join(', ') || 'No visible review decisions'}</Text>
          </Stack>
        ))}
      </Stack>
    </Box>
  );
}
