import React, { useEffect, useState } from 'react';
import { Button, Link, Stack, Strong, Text } from '@forge/react';
import { requestConfluence, view } from '@forge/bridge';
import { findingSearch, pages, rankPages } from './evidence';

export default function RelatedPages({ items }) {
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    // Keep Jira usable if Confluence is unavailable. Bridge applies the
    // current viewer’s permissions and results stay in this component.
    async function findPages() {
      const search = findingSearch(items);
      if (!search) return [];
      const { siteUrl } = await view.getContext();
      const response = await requestConfluence(search.path);
      if (!response.ok) throw new Error();
      const { results } = await response.json();
      return rankPages(search.topics, pages(results, siteUrl));
    }
    setResult(null);
    findPages().then(matches => {
      if (active) setResult({ matches });
    }).catch(() => {
      if (active) setResult({ failed: true });
    });
    return () => { active = false; };
  }, [items, attempt]);

  return <Stack space="space.100">
    <Text><Strong>Related Confluence pages</Strong></Text>
    {!result && <Text>Searching visible page titles…</Text>}
    {result?.failed && <Stack space="space.050">
      <Text>Could not search Confluence. Check your access or try again.</Text>
      <Button onClick={() => setAttempt(value => value + 1)}>Retry search</Button>
    </Stack>}
    {result?.matches?.length === 0 && <Text>No close title matches. Try the manual search below.</Text>}
    {result?.matches?.map(page => <Stack key={page.url} space="space.050">
      <Link href={page.url} openNewTab>{page.title}</Link>
      <Text>{page.key} · {page.shared.join(' · ')}{page.date ? ' · Updated ' + page.date : ''}</Text>
    </Stack>)}
  </Stack>;
}
