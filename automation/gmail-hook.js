// Claude Code hook for the nightly agent turn (see nightly-hook-settings.json).
// PreToolUse on send_message swaps attachment placeholders for file bytes;
// PostToolUse on get_message saves what Gmail returned for verification.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveSend, saveReceived } from './connector-delivery.js';

const deny = reason => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } });

export function handleHookEvent(root, event, { now = new Date(), toolResultsBase } = {}) {
  if (event.hook_event_name === 'PreToolUse' && event.tool_name.endsWith('__send_message')) {
    try {
      return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', updatedInput: resolveSend(root, event.tool_input, now) } };
    } catch (error) { return deny(error.message); }
  }
  if (event.hook_event_name === 'PostToolUse' && event.tool_name.endsWith('__get_message')) {
    try {
      const updatedToolOutput = saveReceived(root, event.tool_input, event.tool_response, { toolResultsBase });
      return updatedToolOutput ? { hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput } } : {};
    } catch (error) {
      return { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: `Hermes could not save this Gmail result: ${error.message}` } };
    }
  }
  return {};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  let output;
  try { output = handleHookEvent(root, JSON.parse(fs.readFileSync(0, 'utf8'))); }
  catch (error) { output = deny(`Hermes hook failed: ${error.message}`); }
  process.stdout.write(JSON.stringify(output));
}
