/*
 * Trend.jsx
 *
 * "Friction trend" section of the Team Friction Radar page: a line chart of
 * how many work items were held up at the end of each of the last 8 weeks,
 * plus one sentence saying whether things are improving.
 * Data comes from the resolver "getTrend" (see src/trend.js). UI Kit only.
 */
import React, { useEffect, useState } from 'react';
import { Heading, LineChart, Stack, Text } from '@forge/react';
import { invoke } from '@forge/bridge';

export default function Trend() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    invoke('getTrend').then(setData).catch((e) => setError(e.message));
  }, []);

  if (error) return <Text>Could not build the trend: {error}</Text>;
  if (!data) return <Text>Reading the last 8 weeks of history...</Text>;

  // LineChart takes rows of [x, y, series name].
  const chart = data.weeks.map((w) => [w.week, w.heldUp, 'Items held up (end of week)']);
  const hasHistory = data.weeks.some((w) => w.heldUp > 0);

  return (
    <Stack space="space.150">
      <Heading size="medium">Friction trend</Heading>
      {hasHistory ? (
        <Stack space="space.100">
          <LineChart data={chart} xAccessor={0} yAccessor={1} colorAccessor={2}
            title="Last 8 weeks" subtitle="Rebuilt from Jira change history" />
          {data.summary && <Text>{data.summary}</Text>}
        </Stack>
      ) : <Text>No waiting, blocked or reopened work in the last 8 weeks.</Text>}
    </Stack>
  );
}
