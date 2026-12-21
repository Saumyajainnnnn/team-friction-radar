/*
 * Forecast.jsx
 *
 * "Blocker forecast" section of the Team Friction Radar page.
 * It asks the backend (resolver "getForecast", see src/forecast.js) which
 * waiting items are likely to slip, and shows them in a table, most urgent
 * first. UI Kit components only.
 */
import React, { useEffect, useState } from 'react';
import { DynamicTable, Heading, Link, Lozenge, Stack, Text } from '@forge/react';
import { invoke } from '@forge/bridge';

// Lozenge colour for each risk level.
const APPEARANCE = {
  'Likely to slip': 'removed',
  'At risk': 'moved',
  'On track': 'success',
  'Not enough history': 'default',
};

// Table header: one cell per column.
const head = {
  cells: [
    { key: 'risk', content: 'Risk' },
    { key: 'item', content: 'Work item' },
    { key: 'waiting', content: 'Waiting for' },
    { key: 'days', content: 'Waited / usual' },
    { key: 'why', content: 'Why' },
  ],
};

export default function Forecast() {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);

  // Load once when the page opens.
  useEffect(() => {
    invoke('getForecast').then((r) => setRows(r.rows)).catch((e) => setError(e.message));
  }, []);

  return (
    <Stack space="space.150">
      <Heading size="medium">Blocker forecast</Heading>
      <Text>How long waits like these usually took on this site, and whether the work will clear before its sprint or due date.</Text>
      {error && <Text>Could not build the forecast: {error}</Text>}
      {!error && !rows && <Text>Learning from past waits...</Text>}
      {rows && !rows.length && <Text>Nothing is waiting right now.</Text>}
      {rows && rows.length > 0 && (
        <DynamicTable
          head={head}
          rows={rows.map((r) => ({
            key: `${r.key}-${r.waitingFor}`,
            cells: [
              { key: 'risk', content: <Lozenge appearance={APPEARANCE[r.risk]}>{r.risk}</Lozenge> },
              { key: 'item', content: <Link href={`/browse/${r.key}`} openNewTab>{r.key}</Link> },
              { key: 'waiting', content: r.waitingFor },
              { key: 'days', content: `${r.waited} / ${r.typical ?? '?'} days` },
              { key: 'why', content: r.explanation },
            ],
          }))}
        />
      )}
    </Stack>
  );
}
