import React, { useState } from 'react';
import ForgeReconciler, { Heading, Link, LoadingButton, Select, Stack, Text } from '@forge/react';
import { requestJira, requestTeamworkGraph, view } from '@forge/bridge';
import { query, queryKey } from './graph';
import { contributions } from './evidence';

function Contributions() {
  const [items, setItems] = useState([]);
  const [selected, setSelected] = useState(null);
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  // Bound the picker to recent visible work in the current project. Only
  // the selected Jira issue's ARI is sent to the saved graph query.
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
    if (!queryKey) {
      setMessage('Setup required. Register the linked pull request query and configure its key in graph.js.');
      return;
    }
    setBusy(true);
    try {
      const result = await requestTeamworkGraph(query, { queryKey, queryParams: { id: item.value } });
      const requests = contributions(result);
      setRows(requests);
      if (!requests.length) setMessage('No visible linked pull requests. Check connector coverage and graph permissions.');
    } catch {
      setMessage('Teamwork Graph lookup failed. Check the registered query and access, then retry.');
    } finally {
      setBusy(false);
    }
  }

  return <Stack space="space.200">
    <Heading size="medium">Code contributions</Heading>
    <Text>Search up to 100 recent work items by component, summary or key. Choose one to see linked pull requests.</Text>
    <LoadingButton isLoading={busy} isDisabled={busy} onClick={loadProject}>Load project work</LoadingButton>
    {items.length > 0 && <Select inputId="work" placeholder="Find a work item" options={items}
      value={selected} isDisabled={busy} onChange={lookup} />}
    {selected && <Link href={selected.href} openNewTab>{selected.label}</Link>}
    {message && <Text>{message}</Text>}
    {rows.map(row => <Stack key={row.url} space="space.050">
      <Link href={row.url} openNewTab>{row.title}</Link>
      <Text>Author · {row.author}</Text>
      <Text>Reviews · {row.reviews.join(', ') || 'No visible review decisions'}</Text>
    </Stack>)}
  </Stack>;
}

ForgeReconciler.render(<Contributions />);
