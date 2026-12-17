/*
 * TrendCost.jsx
 *
 * "Friction trend & cost" section of the Team Friction Radar page.
 * Shows (1) team-days lost to friction right now, (2) a line chart of the
 * last 8 weeks, and (3) the most expensive causes. Data comes from the
 * resolver "getTrendCost" (see src/trend.js). UI Kit components only.
 */
import React, { useEffect, useState } from 'react';
import { Box, DynamicTable, Heading, LineChart, Stack, Text } from '@forge/react';
import { invoke } from '@forge/bridge';

const head = {
  cells: [
    { key: 'cause', content: 'Cause' },
    { key: 'items', content: 'Items held up' },
    { key: 'days', content: 'Team-days so far' },
  ],
};

export default function TrendCost() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    invoke('getTrendCost').then(setData).catch((e) => setError(e.message));
  }, []);

  if (error) return <Text>Could not build the trend: {error}</Text>;
  if (!data) return <Text>Reading the last 8 weeks of history...</Text>;

  // LineChart takes rows of [x, y, series name].
  const chart = data.weeks.flatMap((w) => [
    [w.week, w.heldUp, 'Items held up (end of week)'],
    [w.week, w.teamDays, 'Team-days lost that week'],
  ]);
  const hasHistory = data.weeks.some((w) => w.heldUp > 0 || w.teamDays > 0);

  return (
    <Stack space="space.200">
      <Heading size="medium">Friction trend &amp; cost</Heading>
      <Box padding="space.200" backgroundColor="color.background.warning">
        <Heading size="large">{`${data.total} team-days`}</Heading>
        <Text>lost to friction right now (estimate: 1 item held up for 1 day = 1 team-day)</Text>
      </Box>

      {hasHistory ? (
        <Stack space="space.100">
          <LineChart data={chart} xAccessor={0} yAccessor={1} colorAccessor={2}
            title="Last 8 weeks" subtitle="Rebuilt from Jira change history" />
          {data.summary && <Text>{data.summary}</Text>}
        </Stack>
      ) : <Text>No waiting, blocked or reopened work in the last 8 weeks.</Text>}

      {data.causes.length > 0 && (
        <Stack space="space.100">
          <Heading size="small">Most expensive causes right now</Heading>
          <DynamicTable
            head={head}
            rows={data.causes.map((c) => ({
              key: c.cause,
              cells: [
                { key: 'cause', content: c.cause },
                { key: 'items', content: String(c.items) },
                { key: 'days', content: String(c.teamDays) },
              ],
            }))}
          />
        </Stack>
      )}
    </Stack>
  );
}
