import { createIndex, read } from './pageBridge';
import { titleMatches, withPageFallback, searchError } from './pageSearch';
import React, { useEffect, useState } from 'react';
import demo from '../../../demo/radar-demo-data.json';
import { Button, Box, Strong, Heading, Label, Link, LoadingButton, Stack, Text, Textfield } from '@forge/react';
import { requestJira, view } from '@forge/bridge';
import { keywords, pages, searchPath, findingSearch, rankPages } from './evidence';

export default function History({ issuePanel }) {
  const [preview, setPreview] = useState(false);
  const [topic, setTopic] = useState('');
  const [busy, setBusy] = useState(Boolean(issuePanel));
  const [message, setMessage] = useState('');
  const [matches, setMatches] = useState([]);

  // Read only the current summary to suggest editable terms. The user chooses
  // what is sent to Confluence, and every request runs as the current viewer.
  useEffect(() => {
    if (!issuePanel) return;
    view.getContext().then(async ({ extension }) => {
      const id = extension.issue.id;
      const response = await requestJira('/rest/api/3/issue/' + encodeURIComponent(id) + '?fields=summary');
      if (!response.ok) throw new Error();
      setTopic(keywords((await response.json()).fields.summary).join(' '));
    }).catch(() => setMessage('Could not load the summary. Enter a topic below.'))
      .finally(() => setBusy(false));
  }, [issuePanel]);

  async function search() {
    const words = keywords(topic);
    setMatches([]);
    if (!words.length) return setMessage('Enter a specific term such as login.');
    setBusy(true);
    setMessage('');
    try {
      const { siteUrl } = await view.getContext();
      let count;
      const result = await withPageFallback(() => read(searchPath(words)), async () => {
        const index = await createIndex()();
        count = index.results.length;
        // A Jira key is usually in the body, outside the title index.
        // Resolve only visible summaries and apply the same ranking as the dashboard.
        const key = topic.trim().toUpperCase();
        if (/^[A-Z][A-Z0-9_]*-\d+$/.test(key)) {
          const response = await requestJira('/rest/api/3/issue/' + key + '?fields=summary');
          if (response.ok) {
            const summary = (await response.json()).fields?.summary;
            const plan = findingSearch([{ key, summary }]);
            if (plan) {
              const ranked = rankPages(plan.topics, pages(index.results, siteUrl));
              return { ranked };
            }
          }
        }
        return { results: titleMatches(index, words).slice(0, 8) };
      });
      const rows = result.ranked || pages(result.results, siteUrl);
      setMatches(rows);
      const note = count === undefined ? '' : 'Full search unavailable. Checked ' + count + ' visible page titles. ';
      setMessage(note + (rows.length ? (result.ranked ? 'Titles related to the Jira summary.' : 'Pages matching all terms.') : 'No matches. Try fewer terms.'));
    } catch (error) {
      setMessage(searchError(error));
    } finally {
      setBusy(false);
    }
  }

  return <Stack space="space.200">
    <Heading size="medium">Seen before in Confluence</Heading>
    <Label labelFor="topic">Topic or work item key</Label>
    <Textfield id="topic" value={topic} isDisabled={busy} placeholder="login provider"
      onChange={event => { setTopic(event.target.value); setMatches([]); setMessage(''); }} />
    <Text>Search uses up to six keywords. {keywords(topic).join(' · ')}</Text>
    <LoadingButton appearance="primary" isLoading={busy} isDisabled={busy} onClick={search}>Search pages</LoadingButton>
    {message && <Text>{message}</Text>}
    {matches.map(page => <Stack key={page.url} space="space.050">
      <Link href={page.url} openNewTab>{page.title}</Link>
      {page.date && <Text>Updated {page.date}</Text>}
    </Stack>)}
    {!issuePanel && <Stack space="space.100">
      <Button onClick={() => setPreview(value => !value)}>
        {preview ? 'Hide fictional cases' : 'Preview 10 fictional cases'}
      </Button>
      {preview && <Text>These examples come from the bundled demo dataset. They are separate from live Confluence results.</Text>}
      {preview && demo.pages.map(page => <Box key={page.id} backgroundColor="color.background.neutral" padding="space.150">
        <Stack space="space.075">
          <Text><Strong>{page.title}</Strong></Text>
          <Text>{page.outcome} - {page.reason}</Text>
          <Text>{page.body}</Text>
        </Stack>
      </Box>)}
    </Stack>}
  </Stack>;
}
