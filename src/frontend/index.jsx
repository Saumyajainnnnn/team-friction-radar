import { createIndex } from './main-ui-kit/pageBridge';
import { overview } from './main-ui-kit/historyData';
import RelatedPages from './main-ui-kit/RelatedPages';
import History from './main-ui-kit/History';
import DejaVuLauncher from './main-ui-kit/deja-vu';
import Forecast from './main-ui-kit/Forecast';
import Trend from './main-ui-kit/Trend';
import RiskCheck from './main-ui-kit/RiskCheck';
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, Heading, Inline, Link, ProgressBar, Stack, Strong, Text,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const Reminder = ({ item }) => {
  const [label, setLabel] = useState('Send reminder');

  const send = () => {
    setLabel('Sending...');
    invoke('sendReminder', { target: item.target, message: item.message })
      .then(() => setLabel('Reminder sent'))
      .catch(() => setLabel('Failed, try again'));
  };

  return (
    <Button
      onClick={send}
      isDisabled={label === 'Sending...' || label === 'Reminder sent'}
    >
      {label}
    </Button>
  );
};

const Radar = () => {
  const [getTitles] = useState(createIndex);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    invoke('getFriction').then(setData).catch((e) => setError(e.message));
  }, []);

  if (error) return <Text>Could not scan Jira: {error}</Text>;
  if (!data) return <Text>Scanning your work items...</Text>;

  const { affected, groups } = overview(data.findings);
  const metrics = [
    ['Work items scanned', data.scanned],
    ['Items affected', affected],
    ['Recurring patterns', groups.length]
  ];
  return (
    <Stack space="space.300">
      <Inline space="space.150" shouldWrap>
        {metrics.map(([label, value]) => <Box key={label} padding="space.200" backgroundColor="color.background.discovery">
          <Heading size="large">{String(value)}</Heading>
          <Text>{label}</Text>
        </Box>)}
      </Inline>
      {!groups.length ? <Text>No recurring friction found in recently updated work.</Text> :
        <Stack space="space.100">
          <Heading size="small">Share of scanned work by pattern</Heading>
          {groups.map(group => <Stack key={group.title} space="space.050">
            <Text>{group.title} ({Math.round(100 * group.count / data.scanned)}%)</Text>
            <ProgressBar value={group.count / data.scanned} ariaLabel={group.title} />
          </Stack>)}
          <Text>Items can appear in several patterns. Each counts once in the affected total.</Text>
        </Stack>}
      {groups.length > 0 && <Text>Historical confidence reflects recorded outcomes, reasons and lessons. Check the linked source before applying a past decision.</Text>}
      {groups.map((f) => (
        <Box key={f.title} padding="space.200" backgroundColor="color.background.neutral.subtle">
          <Stack space="space.150">
            <Heading size="medium">{f.title}</Heading>
            <Text><Strong>Suggested fix</Strong> {f.fix}</Text>
            {f.items.map((item) => (
              <Inline key={item.key + item.target} space="space.100" alignBlock="center">
                <Link href={`/browse/${item.key}`} openNewTab>{item.key}</Link>
                <Text>{item.evidence}</Text>
                <Reminder item={item} />
              </Inline>
            ))}
            <RelatedPages getTitles={getTitles} items={f.items} />
          </Stack>
        </Box>
      ))}
    </Stack>
  );
};

ForgeReconciler.render(
  <Stack space="space.300">
    <Radar />
    <Forecast />
    <Trend />
    <RiskCheck />
    <History />
    <DejaVuLauncher />
  </Stack>
);
