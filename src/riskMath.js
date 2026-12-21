/*
 * riskMath.js
 *
 * The pure "thinking" part of the Risk check ("How risky is this?").
 * Nothing in this file talks to Jira or Confluence, so it can be unit tested
 * with plain Node (see risk.test.mjs). src/risk.js fetches the past work and
 * passes it in here.
 *
 * Big idea: look at how similar past efforts ended. If most of them never
 * finished, starting another one is risky, and the usual reason tells the
 * team what to sort out first.
 */

// With fewer comparable efforts than this, a verdict would just be a guess.
export const MIN_EXAMPLES = 2;

// Words that say nothing about the subject of the work. "Move login to a new
// identity provider" should be compared on login, identity and provider.
const GENERIC_WORDS = new Set([
  'about', 'add', 'and', 'are', 'build', 'building', 'change', 'changing', 'create', 'creating',
  'doing', 'for', 'from', 'how', 'into', 'migrate', 'migrating', 'move', 'moving', 'new', 'our',
  'project', 'replace', 'replacing', 'risk', 'risky', 'start', 'starting', 'switch', 'switching',
  'team', 'that', 'the', 'this', 'update', 'use', 'using', 'what', 'with', 'work', 'would', 'your',
]);

const wordsOf = (text) => String(text || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];

// The meaningful words of a topic (at most six, without repeats).
export const topicWords = (topic) => [...new Set(wordsOf(topic))]
  .filter((word) => word.length > 2 && !GENERIC_WORDS.has(word))
  .slice(0, 6);

// Phrases people write when work stops, and when it is delivered.
const STOPPED = /\b(cancell?(?:ed|ing)|abandon(?:ed|ing)|dropping this|closing this|won['’]?t (?:do|fix)|declined|depriorit\w+|park(?:ed|ing)|paus(?:ed|ing)|on hold|stalled|no(?:body has| one has)? capacity)\b/gi;
const FINISHED = /\b(shipped|rolled out|went live|released|delivered|outcome:?\s+(?:done|successful|completed))\b/gi;

// Position of the last match of a pattern in the text, or -1.
const lastMatch = (text, pattern) => [...text.matchAll(pattern)].at(-1)?.index ?? -1;

/*
 * How did one past effort end? Returns 'finished', 'stopped' or null.
 * null means it is probably still in progress, so it is not evidence.
 *
 * Teams often close cancelled work as "Done", so we read the text first. The
 * text is ordered oldest to newest, which means the LAST phrase wins.
 */
export function outcomeOf({ fullText = '', status, resolution }) {
  if (/won['’]?t|cancel|declin|abandon/i.test(`${resolution || ''} ${status || ''}`)) return 'stopped';
  const stopped = lastMatch(fullText, STOPPED);
  const finished = lastMatch(fullText, FINISHED);
  if (stopped >= 0 || finished >= 0) return stopped > finished ? 'stopped' : 'finished';
  return resolution || /^(done|closed|resolved|complete[d]?)$/i.test(status || '') ? 'finished' : null;
}

// Common reasons work stops, how to spot them, and what to do about it first.
const REASONS = [
  ['Cost', /\b(quote|budget|renewal|too expensive|pricing|price)\b/i,
    'Confirm the price and who pays for it before starting.'],
  ['Too big', /\b(re-?estimat\w*|bigger than|too big|scope (?:keeps|grew|creep)|more sprints)\b/i,
    'Cut it into slices of two sprints or less, and re-estimate after the first one.'],
  ['Technical problem', /\b(keep failing|technical risk|performance|crash\w*|too slow|incompatib\w*)\b/i,
    'Run a short spike on the hardest technical part first.'],
  ['Waiting on another team', /\b(waiting (?:on|for)|still waiting|blocked on|security review|legal)\b/i,
    'Book the other team\'s review or decision before building.'],
  ['No people', /\b(capacity|no owner|left the team|no one to|nobody)\b/i,
    'Name an owner and protect their time before starting.'],
  ['Priorities changed', /\b(depriorit\w+|roadmap|priorit(?:y|ies) changed)\b/i,
    'Get it on the roadmap and agree who can stop it.'],
];

// First reason whose phrases appear in the text, or null when it is unclear.
export const reasonOf = (text) => REASONS.find(([, pattern]) => pattern.test(text || ''))?.[0] || null;

/*
 * Turn past work into one verdict.
 *   topic   - what the team wants to start
 *   results - past work in the shape returned by searchPastWork
 * A result only counts when its title shares a meaningful word with the topic.
 */
export function assessRisk(topic, results) {
  const wanted = topicWords(topic);
  const evidence = results
    .map((item) => {
      const title = wordsOf(item.title);
      const outcome = outcomeOf(item);
      return {
        title: item.title,
        url: item.url,
        sharedWords: wanted.filter((word) => title.includes(word)),
        outcome,
        reason: outcome === 'stopped' ? reasonOf(item.fullText) : null,
      };
    })
    .filter((item) => item.outcome && item.sharedWords.length)
    // Closest matches first.
    .sort((a, b) => b.sharedWords.length - a.sharedWords.length)
    .slice(0, 5);

  const total = evidence.length;
  if (total < MIN_EXAMPLES) {
    return {
      topic, risk: 'Unknown', evidence, mainReason: null, advice: null,
      summary: `Not enough history to judge: ${total} similar past effort${total === 1 ? '' : 's'} found, at least ${MIN_EXAMPLES} needed.`,
    };
  }

  const stopped = evidence.filter((item) => item.outcome === 'stopped');
  // Closer matches count more: a past effort sharing three words with the topic
  // weighs three times as much as one sharing a single word.
  const weight = (items) => items.reduce((sum, item) => sum + item.sharedWords.length, 0);
  const share = weight(stopped) / weight(evidence);
  const risk = share >= 0.6 ? 'High' : share >= 0.3 ? 'Medium' : 'Low';

  // Most common known reason. On a tie the closest match wins, because the
  // evidence is already sorted by closeness.
  const counts = new Map();
  for (const { reason } of stopped) if (reason) counts.set(reason, (counts.get(reason) || 0) + 1);
  const mainReason = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] || null;

  // Say so when the closest match stopped, because it explains a high rating.
  const closestStopped = evidence[0].outcome === 'stopped';

  return {
    topic,
    risk,
    summary: `${stopped.length} of ${total} similar past efforts did not finish${closestStopped ? ', including the closest match' : ''}.`,
    mainReason,
    advice: REASONS.find(([name]) => name === mainReason)?.[2] || null,
    evidence,
  };
}
