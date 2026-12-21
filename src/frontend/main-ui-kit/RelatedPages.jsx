import React, { useEffect, useState } from 'react';
import { Box, Button, Inline, Link, Lozenge, Stack, Strong, Text } from '@forge/react';
import { requestConfluence, view } from '@forge/bridge';
import { historyFor } from './historyData';

export default function RelatedPages({ items }) {
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    // Keep Jira usable if Confluence is unavailable. Bridge applies the
    // current viewer’s permissions and results stay in this component.
    async function findPages() {
      const { siteUrl } = await view.getContext();
      async function read(path, cql) {
        const response = await requestConfluence(path + '&cql=' + encodeURIComponent(cql));
        if (!response.ok) throw new Error();
        return response.json();
      }
      return historyFor(items,
        cql => read('/wiki/rest/api/search?limit=50', cql),
        cql => read('/wiki/rest/api/content/search?limit=3&expand=body.atlas_doc_format,history.createdBy', cql),
        siteUrl);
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
    <Text><Strong>Seen before in Confluence</Strong></Text>
    {!result && <Text>Searching visible page titles…</Text>}
    {result?.failed && <Stack space="space.050">
      <Text>Could not search Confluence. Check your access or try again.</Text>
      <Button onClick={() => setAttempt(value => value + 1)}>Retry search</Button>
    </Stack>}
    {result?.matches?.length === 0 && <Text>No close title matches. Try the manual search below.</Text>}
    {result?.matches?.map(page => <Box key={page.url} padding="space.150" backgroundColor="color.background.neutral">
      <Stack space="space.075">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Link href={page.url} openNewTab>{page.title}</Link>
          {page.outcome && <Lozenge>{page.outcome}</Lozenge>}
        </Inline>
        <Text>{page.key} · {page.shared.join(' · ')}{page.date ? ' · Updated ' + page.date : ''}</Text>
        {page.unavailable ? <Text>Details unavailable. Open the page to check the decision.</Text> :
          <Stack space="space.075">
            <Text><Strong>{page.reason || 'Reason unclear'}</Strong> {page.evidence}</Text>
            {page.lesson && <Text><Strong>Lesson </Strong>{page.lesson}</Text>}
            {page.author && <Text>Who to ask · {page.author} (page author)</Text>}
            <Text>{page.confidence} confidence in the historical record</Text>
          </Stack>}
      </Stack>
    </Box>)}
  </Stack>;
}
