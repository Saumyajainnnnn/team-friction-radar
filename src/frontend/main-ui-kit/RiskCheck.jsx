/*
 * RiskCheck.jsx
 *
 * "How risky is this?" section of the Team Friction Radar page.
 * The person types what they want to start, and the backend (resolver
 * "assessRisk", see src/risk.js) rates it by how similar past work ended.
 * The Friction Radar agent in Rovo uses the same backend code, so both always
 * agree. UI Kit components only.
 */
import React, { useState } from 'react';
import {
  Heading, Inline, Label, Link, LoadingButton, Lozenge, Stack, Strong, Text, Textfield,
} from '@forge/react';
import { invoke } from '@forge/bridge';

// Lozenge colour for each risk level.
const APPEARANCE = { High: 'removed', Medium: 'moved', Low: 'success', Unknown: 'default' };

export default function RiskCheck() {
  const [topic, setTopic] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  const check = async () => {
    setBusy(true);
    setResult(null);
    try {
      setResult(await invoke('assessRisk', { topic }));
    } catch (e) {
      setResult({ error: e.message });
    }
    setBusy(false);
  };

  return (
    <Stack space="space.150">
      <Heading size="medium">How risky is this?</Heading>
      <Text>Describe work you are about to start. The rating is based on how similar past epics and pages ended.</Text>
      <Label labelFor="risk-topic">Planned work, or a work item key</Label>
      <Textfield
        id="risk-topic"
        value={topic}
        isDisabled={busy}
        placeholder="Move login to a new identity provider"
        onChange={(e) => setTopic(e.target.value)}
      />
      <Inline>
        <LoadingButton appearance="primary" isLoading={busy} isDisabled={!topic.trim()} onClick={check}>
          Check risk
        </LoadingButton>
      </Inline>
      {result?.error && <Text>Could not check the risk: {result.error}</Text>}
      {result?.risk && (
        <Stack space="space.100">
          <Inline space="space.100" alignBlock="center">
            <Lozenge appearance={APPEARANCE[result.risk]}>{`${result.risk} risk`}</Lozenge>
            <Text>{result.summary}</Text>
          </Inline>
          {result.mainReason && <Text><Strong>Main reason</Strong> {result.mainReason}</Text>}
          {result.advice && <Text><Strong>Do this first</Strong> {result.advice}</Text>}
          {result.evidence.map((item) => (
            <Inline key={item.url} space="space.100" alignBlock="center">
              <Link href={item.url} openNewTab>{item.title}</Link>
              <Text>
                {item.outcome === 'stopped' ? `Did not finish: ${item.reason || 'reason unclear'}` : 'Finished'}
              </Text>
            </Inline>
          ))}
          {result.warnings?.map((warning) => <Text key={warning}>{warning}</Text>)}
        </Stack>
      )}
    </Stack>
  );
}
