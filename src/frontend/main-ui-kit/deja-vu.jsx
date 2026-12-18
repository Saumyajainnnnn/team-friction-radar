import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  Heading,
  Label,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  Textfield,
} from '@forge/react';
import { rovo, view } from '@forge/bridge';

const AGENT_NAME = 'Déjà Vu Assistant';
const AGENT_KEY = 'codegiest-agent';
const ROVO_DISABLED_NOTE = 'Rovo is not enabled on this site, so history checks are unavailable.';

function contextualPrompt(appContext) {
  const issue = appContext?.extension?.issue;
  if (issue?.key) {
    const issueKey = String(issue.key).trim().toUpperCase();
    const summary = JSON.stringify(issue.summary || issue.key);
    return {
      prompt: `Find past work related to Jira issue ${summary} (${issueKey}). Pass the unquoted Jira key ${issueKey} as itemId to search-past-work.`,
      closeView: false,
    };
  }

  const content = appContext?.extension?.content;
  if (content?.id) {
    const contentId = String(content.id).trim();
    const title = JSON.stringify(content.title || 'Untitled page');
    return {
      prompt: `Find past work related to Confluence page ${title} (ID ${contentId}). Pass the unquoted page ID ${contentId} as itemId to search-past-work.`,
      closeView: true,
    };
  }

  return null;
}

function searchPrompt(searchTerm) {
  const value = searchTerm.trim();
  const quotedValue = JSON.stringify(value);
  if (/^[A-Z][A-Z0-9_]{1,15}-\d+$/i.test(value)) {
    return `Find past work related to Jira issue ${quotedValue}. Pass the unquoted Jira key ${value.toUpperCase()} as itemId to search-past-work.`;
  }
  if (/^\d+$/.test(value)) {
    return `Find past work related to Confluence page ID ${quotedValue}. Pass the unquoted page ID ${value} as itemId to search-past-work.`;
  }
  return `Find past work related to ${quotedValue}. Pass the key topic words as query to search-past-work.`;
}

function errorMessage(error, fallback) {
  return error instanceof Error && error.message ? error.message : fallback;
}

function DejaVuLauncher() {
  const [contextReady, setContextReady] = useState(false);
  const [target, setTarget] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [launching, setLaunching] = useState(false);
  const [agentOpened, setAgentOpened] = useState(false);

  const launchAgent = useCallback(async (prompt, closeView = false) => {
    setError('');
    setMessage('');
    setLaunching(true);
    try {
      if (!(await rovo.isEnabled())) {
        setMessage(ROVO_DISABLED_NOTE);
        return;
      }

      await rovo.open({
        type: 'forge',
        agentName: AGENT_NAME,
        agentKey: AGENT_KEY,
        prompt,
      });
      setAgentOpened(true);

      if (closeView) {
        try {
          await view.close();
        } catch (closeError) {
          console.error('Could not close the history popup after opening Rovo.', closeError);
          setMessage('Rovo opened, but this history popup could not be closed.');
        }
      }
    } catch (requestError) {
      setError(errorMessage(requestError, 'Could not open Déjà Vu Assistant.'));
    } finally {
      setLaunching(false);
    }
  }, []);

  useEffect(() => {
    let active = true;

    const loadContext = async () => {
      try {
        const appContext = await view.getContext();
        if (!active) return;

        const nextTarget = contextualPrompt(appContext);
        setTarget(nextTarget);
        if (nextTarget) {
          await launchAgent(nextTarget.prompt, nextTarget.closeView);
        }
      } catch (contextError) {
        if (active) setError(errorMessage(contextError, 'Could not load Forge context.'));
      } finally {
        if (active) setContextReady(true);
      }
    };

    loadContext();
    return () => {
      active = false;
    };
  }, [launchAgent]);

  const submitSearch = () => {
    const value = searchTerm.trim();
    if (!value) {
      setError('Enter a search phrase, Jira issue key, or Confluence page ID.');
      return;
    }
    if (value.length > 500) {
      setError('Search questions must be 500 characters or fewer.');
      return;
    }
    launchAgent(searchPrompt(value));
  };

  if (!contextReady) return <Spinner />;
  if (target && agentOpened) return null;

  return (
    <Stack space="space.200">
      <Heading size="medium">Org Déjà Vu</Heading>
      <Text>Search accessible Jira issues and Confluence pages for related past work.</Text>
      {target ? (
        <Stack space="space.100">
          <Text>Open Déjà Vu Assistant to check the current item’s history.</Text>
          <Button
            appearance="primary"
            isDisabled={launching}
            onClick={() => launchAgent(target.prompt, target.closeView)}
          >
            Open Déjà Vu Assistant
          </Button>
        </Stack>
      ) : (
        <Stack space="space.100">
          <Label labelFor="org-deja-vu-query">Search past work</Label>
          <Textfield
            id="org-deja-vu-query"
            maxLength={500}
            placeholder="Issue key, page ID, or search phrase"
            value={searchTerm}
            isDisabled={launching}
            onChange={(event) => setSearchTerm(event.target.value)}
          />
          <Button
            appearance="primary"
            isDisabled={launching}
            onClick={submitSearch}
          >
            Check history
          </Button>
        </Stack>
      )}
      {error && (
        <SectionMessage appearance="error" title="History check failed">
          <Text>{error}</Text>
        </SectionMessage>
      )}
      {message && (
        <SectionMessage appearance="information">
          <Text>{message}</Text>
        </SectionMessage>
      )}
    </Stack>
  );
}

export default DejaVuLauncher;
