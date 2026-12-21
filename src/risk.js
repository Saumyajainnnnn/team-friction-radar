/*
 * risk.js
 *
 * Rovo action "assess-risk": answers "How risky is this?" before a team
 * starts something, based on how similar past efforts ended.
 *
 * Finding past work is Org Déjà Vu's job, so we reuse its search and only add
 * the verdict (see riskMath.js). That search runs as the current user, so
 * people only get answers from work they are allowed to see.
 */
import { getIssueInfo, searchPastWork } from './org-deja-vu';
import { assessRisk, topicWords } from './riskMath';

const ISSUE_KEY = /^[A-Z][A-Z0-9_]{1,15}-\d+$/i;

export const run = async (payload = {}) => {
  let topic = typeof payload.topic === 'string' ? payload.topic.trim().slice(0, 300) : '';
  if (!topic) return { error: 'Say what you are planning to start, or give a work item key.' };

  // "How risky is APP-12?": use that item's summary as the topic.
  let ownKey = null;
  if (ISSUE_KEY.test(topic)) {
    ownKey = topic.toUpperCase();
    const issue = await getIssueInfo({ issueKey: ownKey });
    if (issue.error) return { error: issue.error };
    topic = issue.summary;
  }

  const words = topicWords(topic);
  if (!words.length) return { error: 'Describe the work in a few more specific words.' };

  // Look for work about ANY of the words, and read more than the three results
  // Déjà Vu shows. Only epics count in Jira: finishing a small task says little
  // about whether a whole project will finish. No context is passed, so nothing is saved to Teamwork Graph.
  const { results, warnings, error } = await searchPastWork(
    { query: words.join(' ') }, {}, { limit: 20, anyKeyword: true, epicsOnly: true },
  );
  if (error) return { error };

  // An item is not evidence about itself.
  const past = results.filter(({ url }) => !ownKey || !url.endsWith(`/browse/${ownKey}`));
  return { ...assessRisk(topic, past), ...(warnings ? { warnings } : {}) };
};
