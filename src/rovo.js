/*
 * rovo.js
 *
 * Functions behind the Rovo agent actions declared in manifest.yml.
 * Rovo calls each function with the action inputs as properties of the
 * first argument (for example payload.topic).
 */
import { getFriction } from './resolvers';
import { findPastWork, explainOutcome } from './history';

// Action: get-friction -> current blockers, waiting and reopened work.
export const run = async () => getFriction();

// Action: find-past-work -> similar finished, cancelled or stalled work.
export const findPast = async (payload) => findPastWork(payload?.topic, payload?.excludeKey);

// Action: explain-outcome -> evidence for why one past item ended and who to ask.
export const explain = async (payload) => explainOutcome(String(payload?.key || '').trim().toUpperCase());
