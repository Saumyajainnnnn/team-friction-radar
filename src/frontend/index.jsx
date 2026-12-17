import RelatedPages from './main-ui-kit/RelatedPages';
import History from './main-ui-kit/History';
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button, Inline, Link, SectionMessage, Stack, Text,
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
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    invoke('getFriction').then(setData).catch((e) => setError(e.message));
  }, []);

  if (error) return <Text>Could not scan Jira: {error}</Text>;
  if (!data) return <Text>Scanning your work items...</Text>;

  return (
    <Stack space="space.200">
      <Text>
        {data.findings.length} friction points found in {data.scanned} work items
      </Text>
      {data.findings.map((f) => (
        <SectionMessage key={f.title} title={f.title} appearance="warning">
          <Stack space="space.100">
            <Text>Suggested fix: {f.fix}</Text>
            {f.items.map((item) => (
              <Inline key={item.key + item.target} space="space.100" alignBlock="center">
                <Link href={`/browse/${item.key}`} openNewTab>{item.key}</Link>
                <Text>{item.evidence}</Text>
                <Reminder item={item} />
              </Inline>
            ))}
            <RelatedPages items={f.items} />
          </Stack>
        </SectionMessage>
      ))}
    </Stack>
  );
};

ForgeReconciler.render(
  <Stack space="space.300">
    <Radar />
    <History />
  </Stack>
);
