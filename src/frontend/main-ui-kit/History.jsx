import React, { useEffect, useState } from 'react';
import { Heading, Label, Link, LoadingButton, Stack, Text, Textfield } from '@forge/react';
import { requestConfluence, requestJira, view } from '@forge/bridge';
import { keywords, pages, searchPath } from './evidence';

export default function History({ issuePanel }) {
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
      const response = await requestConfluence(searchPath(words));
      if (!response.ok) throw new Error();
      const rows = pages((await response.json()).results, siteUrl);
      setMatches(rows);
      setMessage(rows.length ? 'Recent pages matching all terms. Check the source for the outcome.'
        : 'No visible pages matched. Try fewer terms or a different project name.');
    } catch {
      setMessage('Search unavailable. Check the Confluence connection and your page access, then retry.');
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
  </Stack>;
}
