import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ADDRESS } from '../automation/connector-delivery.js';
import { claimResend, acknowledgeResend, verifyResendReceived } from '../automation/resend.js';
import { handleHookEvent } from '../automation/gmail-hook.js';
import { writeState, readState } from '../automation/state.js';
import { slotFor } from '../automation/nightly.js';

const now = new Date('2026-10-19T06:00:00Z'), night = '2026-10-18', target = '2026-10-19';
const SEND = 'mcp__claude_ai_Gmail_e22fb171__send_message', GET = 'mcp__claude_ai_Gmail_e22fb171__get_message';
let root, nightDir, dir, toolResults;

function makePng(fill) {
  const data = Buffer.alloc(4096, fill);
  Buffer.from('89504e470d0a1a0a', 'hex').copy(data);
  data.writeUInt32BE(1080, 16); data.writeUInt32BE(1920, 20);
  return data;
}
const job = (over = {}) => ({ slot: slotFor(now), status: 'sent', connector: { status: 'verified', receipt: { messageId: 'orig1' } },
  observedCoverageReport: { accounts: { msjbio: { status: 'observed-window', posts: 1, reasons: [] }, msjpaws: { status: 'blocked', posts: 0, reasons: ['blocked'] } } }, ...over });
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-resend-'));
  toolResults = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-tool-results-'));
  nightDir = path.join(root, '.hermes/nightly', night);
  dir = path.join(nightDir, 'resend-1-images');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `story-${target}-p1.png`), makePng(1));
  fs.writeFileSync(path.join(dir, `story-${target}-p2.png`), makePng(2));
  writeState(path.join(nightDir, 'job.json'), job());
});
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(toolResults, { recursive: true, force: true }); });

const send = (claimed, over = {}) => ({ hook_event_name: 'PreToolUse', tool_name: SEND, tool_input: {
  to: claimed.to, subject: claimed.subject, body: `Corrected pages for ${target}.\n${claimed.coverageLine}`, attachments: claimed.attachments, ...over } });

test('claims a corrected resend without touching the delivered job', () => {
  const before = fs.readFileSync(path.join(nightDir, 'job.json'), 'utf8');
  const claimed = claimResend(root, night, { dir, reason: 'owner asked', now });
  expect(claimed.subject).toBe(`Hermes ${target} [night-${night}] (corrected)`);
  expect(claimed.coverageLine).toBe('Scrape: 1 of 2 clubs had new posts; 0 had none (normal on a quiet night); Instagram blocked 1 (msjpaws).');
  expect(claimed.attachments.map(a => a.content)).toEqual([`HERMES_RESEND_${night}_1_0`, `HERMES_RESEND_${night}_1_1`]);
  expect(fs.readFileSync(path.join(nightDir, 'job.json'), 'utf8')).toBe(before);
  expect(claimResend(root, night, { dir, reason: 'again', now }).subject).toBe(`Hermes ${target} [night-${night}] (corrected 2)`);
});

test.each([
  ['an undelivered night', () => writeState(path.join(nightDir, 'job.json'), job({ connector: undefined })), /already delivered/],
  ['no reason', () => {}, /reason/, ''],
  ['a missing page', () => fs.rmSync(path.join(dir, `story-${target}-p1.png`)), /Unexpected image/],
  ['images outside the night', () => {}, /under the night directory/, 'owner', os.tmpdir()]
])('refuses %s', (_, setup, error, reason = 'owner', where) => {
  setup();
  expect(() => claimResend(root, night, { dir: where || dir, reason, now })).toThrow(error);
});

test('refuses after the cutoff', () => {
  expect(() => claimResend(root, night, { dir, reason: 'owner', now: new Date('2026-10-19T14:00:00Z') })).toThrow(/expired/);
});

test('the hook swaps in the exact bytes once, then verifies the delivered message', () => {
  const claimed = claimResend(root, night, { dir, reason: 'owner asked', now });
  const allowed = handleHookEvent(root, send(claimed), { now });
  expect(allowed.hookSpecificOutput.permissionDecision).toBe('allow');
  const sent = allowed.hookSpecificOutput.updatedInput.attachments;
  expect(Buffer.from(sent[1].content, 'base64')).toEqual(makePng(2));
  expect(handleHookEvent(root, send(claimed), { now }).hookSpecificOutput.permissionDecision).toBe('deny');

  acknowledgeResend(root, night, claimed.n, claimed.claimToken, 'def456');
  const raw = ['MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="B"', '',
    ...[1, 2].flatMap(i => ['--B', `Content-Type: image/png; name=story-${target}-p${i}.png`, 'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; filename=story-${target}-p${i}.png`, '', makePng(i).toString('base64')]), '--B--', ''].join('\r\n');
  const plain = { id: 'def456', sender: ADDRESS, toRecipients: [ADDRESS], subject: claimed.subject, labelIds: ['SENT', 'INBOX'], plaintextBody: send(claimed).tool_input.body };
  expect(handleHookEvent(root, { hook_event_name: 'PostToolUse', tool_name: GET, tool_input: { messageId: 'def456', messageFormat: 'PLAIN_TEXT' }, tool_response: JSON.stringify(plain) }, { toolResultsBase: toolResults })).toEqual({});
  const stub = handleHookEvent(root, { hook_event_name: 'PostToolUse', tool_name: GET, tool_input: { messageId: 'def456', messageFormat: 'RAW' },
    tool_response: JSON.stringify({ id: 'def456', raw: Buffer.from(raw, 'latin1').toString('base64url') }) }, { toolResultsBase: toolResults });
  expect(stub.hookSpecificOutput.updatedToolOutput).toEqual({ saved: true, messageId: 'def456', format: 'RAW' });
  expect(verifyResendReceived(root, night, claimed.n, claimed.claimToken)).toEqual({ status: 'verified', messageId: 'def456' });
  expect(readState(path.join(nightDir, 'job.json')).connector.receipt.messageId).toBe('orig1');
});

test.each([
  ['a missing coverage line', c => ({ body: `Corrected pages for ${target}.` }), /coverage/i],
  ['another recipient', c => ({ to: ['someone@example.com'] }), /recipient/i],
  ['a changed subject', c => ({ subject: 'Hermes' }), /subject/i],
  ['an extra field', c => ({ cc: ['x@example.com'] }), /unexpected/i]
])('the hook denies a resend with %s', (_, over, reason) => {
  const claimed = claimResend(root, night, { dir, reason: 'owner', now });
  const result = handleHookEvent(root, send(claimed, over(claimed)), { now });
  expect(result.hookSpecificOutput.permissionDecision).toBe('deny');
  expect(result.hookSpecificOutput.permissionDecisionReason).toMatch(reason);
});

test('the hook denies a resend whose image changed after the claim', () => {
  const claimed = claimResend(root, night, { dir, reason: 'owner', now });
  fs.appendFileSync(path.join(dir, `story-${target}-p2.png`), 'x');
  expect(handleHookEvent(root, send(claimed), { now }).hookSpecificOutput.permissionDecisionReason).toMatch(/integrity/i);
});
