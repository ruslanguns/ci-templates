import { readFileSync } from 'node:fs';
import { measure } from './plan.mjs';
import { usage, reserveCapacity } from '../cli/usage.mjs';

// A manual workflow may publish multiple products or run checks at the same
// SHA. Its own version policy decides duplicates. Reserve the entire graph.
const { GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: runId, GITHUB_WORKFLOW_REF: ref, LIMITS } = process.env;
const path = ref.split('@')[0];
if (!path.startsWith(repo + '/.github/workflows/')) throw new Error('Unexpected workflow source');
const demand = measure(readFileSync(path.slice(repo.length + 1), 'utf8'));
const used = await usage({ repo, runId });
reserveCapacity(used, demand, JSON.parse(LIMITS));
console.log('Repository capacity checked for ' + used.month + ' across ' + used.jobs + ' jobs.');
