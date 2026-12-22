import React, { useState } from 'react';
import { Box, Heading, Link, LoadingButton, Select, Stack, Text, xcss } from '@forge/react';
import { requestJira, requestTeamworkGraph, view } from '@forge/bridge';
import { lookupPullRequests, developmentSummary } from './graph';

const panelStyle = xcss({
  borderColor: 'color.border',
  borderRadius: 'radius.large',
  borderStyle: 'solid',
  borderWidth: 'border.width'
});

export default function CodeContributionsPanel({ records = [] }) {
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
      let development;
      try {
        const fields = await requestJira('/rest/api/3/field');
        if (fields.ok) development = (await fields.json()).find(field =>
          field.schema?.custom?.endsWith(':devsummary') || field.name === 'Development'
        )?.id;
      } catch {
        // The optional summary must never block the work item picker.
      }
      const extra = /^customfield_\d+$/.test(development) ? ',' + development : '';
      const response = await requestJira('/rest/api/3/search/jql?fields=summary,components' + extra + '&maxResults=100&jql=' + encodeURIComponent(jql));
      if (!response.ok) throw new Error();
      const { issues } = await response.json();
      setItems(issues.map(({ id, key, fields }) => ({
        key,
        summary: developmentSummary(fields[development]),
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

  async function lookup(option) {
    // Select may return only its label and value. Recover Jira metadata from
    // the original viewer-scoped options rather than parsing the label.
    const item = items.find(entry => entry.value === option?.value);
    setSelected(item);
    setRows([]);
    setMessage('');
    if (!item) return;
    setBusy(true);
    try {
      const { rows, message } = await lookupPullRequests(requestTeamworkGraph, item, records);
      setRows(rows);
      setMessage(message);
    } catch {
      setMessage('Graph could not load PR details. Open the Jira link above and check Development.');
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
        {selected && !rows.length && (selected.summary || records.some(record => record.issue.key === selected.key)) &&
          <Text>{selected.summary || 'Jira reports linked pull requests. Open Development on this work item to view them.'}</Text>}
        {selected && !busy && !rows.length && <LoadingButton onClick={() => lookup(selected)}>Retry lookup</LoadingButton>}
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
