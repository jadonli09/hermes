import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ADDRESS, claim, acknowledge, resolveSend, saveReceived, verifyReceived, parseMimeAttachments } from '../automation/connector-delivery.js';
import { handleHookEvent } from '../automation/gmail-hook.js';
import { digest, writeState, readState } from '../automation/state.js';
import { slotFor } from '../automation/nightly.js';

const now = new Date('2026-10-19T06:00:00Z'), id = '2026-10-18', SEND = 'mcp__claude_ai_Gmail_e22fb171__send_message', GET = 'mcp__claude_ai_Gmail_e22fb171__get_message';
let root, jobFile, image, png, toolResults;

function makePng(fill = 7) {
  const data = Buffer.alloc(4096, fill);
  Buffer.from('89504e470d0a1a0a', 'hex').copy(data);
  data.writeUInt32BE(1080, 16); data.writeUInt32BE(1920, 20);
  return data;
}
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-hook-'));
  toolResults = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-tool-results-'));
  jobFile = path.join(root, '.hermes/nightly', id, 'job.json');
  image = path.join(path.dirname(jobFile), 'images-1/story-2026-10-19-p1.png');
  fs.mkdirSync(path.dirname(image), { recursive: true });
  png = makePng(); fs.writeFileSync(image, png);
  writeState(jobFile, { slot: slotFor(now), refreshed: true, status: 'awaiting-delivery', images: [{ file: image, sha256: digest(png.toString('base64')) }] });
});
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(toolResults, { recursive: true, force: true }); });

const sendInput = (claimed, overrides = {}) => ({
  to: [ADDRESS], subject: claimed.manifest.subject, body: 'Hermes story for 2026-10-19.', attachments: claimed.attachments, ...overrides,
});
const rawMessage = (attachmentBytes, filename = 'story-2026-10-19-p1.png', mimeType = 'image/png') => [
  'From: Jadon Li <ai.jadonli09@gmail.com>', 'MIME-Version: 1.0',
  'Content-Type: multipart/mixed; \r\n\tboundary="----=_Part_1"', '',
  '------=_Part_1', 'Content-Type: multipart/alternative; \r\n\tboundary="----=_Part_2"', '',
  '------=_Part_2', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: quoted-printable', '', 'Hello', '------=_Part_2--', '',
  '------=_Part_1', `Content-Type: ${mimeType}; name=${filename}`, 'Content-Transfer-Encoding: base64', `Content-Disposition: attachment; filename=${filename}`, '',
  attachmentBytes.toString('base64').replace(/(.{76})/g, '$1\r\n'), '------=_Part_1--', '',
].join('\r\n');
const rawResult = (messageId, bytes) => ({ id: messageId, labelIds: ['SENT', 'INBOX'], raw: Buffer.from(rawMessage(bytes), 'latin1').toString('base64url') });
const plainResult = (messageId, subject, extra = {}) => ({ id: messageId, sender: ADDRESS, toRecipients: [ADDRESS], subject, labelIds: ['UNREAD', 'SENT', 'INBOX'], plaintextBody: 'Hermes story for 2026-10-19.', ...extra });
function savedPointer(result) {
  const file = path.join(toolResults, 'get_message.txt');
  fs.writeFileSync(file, JSON.stringify(result));
  return `Error: result (419,012 characters) exceeds maximum allowed tokens. Output has been saved to ${file}.\nFormat: JSON with schema: {id: string}`;
}
const opts = () => ({ toolResultsBase: toolResults });
function acknowledged(messageId = 'abc123') {
  const claimed = claim(root, id, now);
  resolveSend(root, sendInput(claimed), now);
  acknowledge(root, id, claimed.claimToken, messageId);
  return claimed;
}
function capture(claimed, messageId, bytes = png) {
  saveReceived(root, { messageId, messageFormat: 'PLAIN_TEXT' }, JSON.stringify(plainResult(messageId, claimed.manifest.subject)), opts());
  saveReceived(root, { messageId, messageFormat: 'RAW' }, savedPointer(rawResult(messageId, bytes)), opts());
}

describe('resolveSend', () => {
  test('claim hands back one placeholder per image and no image bytes', () => {
    const claimed = claim(root, id, now);
    expect(claimed.attachments).toEqual([{ content: `HERMES_ATTACHMENT_${id}_0`, filename: 'story-2026-10-19-p1.png', mimeType: 'image/png' }]);
  });
  test('replaces placeholders with the exact file bytes and keeps the message fields', () => {
    const claimed = claim(root, id, now), input = sendInput(claimed);
    const output = resolveSend(root, input, now);
    expect(Buffer.from(output.attachments[0].content, 'base64').equals(png)).toBe(true);
    expect(output).toMatchObject({ to: input.to, subject: input.subject, body: input.body });
    expect(output.attachments[0]).toMatchObject({ filename: 'story-2026-10-19-p1.png', mimeType: 'image/png' });
  });
  test('a claim can reach Gmail only once', () => {
    const claimed = claim(root, id, now);
    resolveSend(root, sendInput(claimed), now);
    expect(() => resolveSend(root, sendInput(claimed), now)).toThrow(/never resend/);
  });
  test('refuses when nothing has been claimed', () => {
    const attachments = [{ content: `HERMES_ATTACHMENT_${id}_0`, filename: 'story-2026-10-19-p1.png', mimeType: 'image/png' }];
    expect(() => resolveSend(root, { to: [ADDRESS], subject: 'x', body: '2026-10-19', attachments }, now)).toThrow(/claim/i);
  });
  test('refuses a send carrying no Hermes placeholder', () => {
    claim(root, id, now);
    expect(() => resolveSend(root, { to: [ADDRESS], subject: 'x', body: 'y', attachments: [{ content: 'aGVsbG8=', filename: 'a.png' }] }, now)).toThrow(/placeholder/i);
    expect(() => resolveSend(root, { to: [ADDRESS], subject: 'x', body: 'y' }, now)).toThrow(/placeholder/i);
  });
  test.each([
    ['another recipient', c => ({ to: ['someone@example.com'] }), /recipient/i],
    ['an added recipient', c => ({ to: [ADDRESS, 'someone@example.com'] }), /recipient/i],
    ['a cc', c => ({ cc: ['someone@example.com'] }), /field/i],
    ['a bcc', c => ({ bcc: ['someone@example.com'] }), /field/i],
    ['a draft swap', c => ({ draftId: 'r123' }), /field/i],
    ['an html body', c => ({ htmlBody: '<p>x</p>' }), /field/i],
    ['an altered subject', c => ({ subject: 'Different' }), /subject/i],
    ['a body without the target date', c => ({ body: 'tomorrow' }), /date/i],
    ['a renamed file', c => ({ attachments: [{ ...c.attachments[0], filename: 'other.png' }] }), /attachment/i],
    ['the wrong mime type', c => ({ attachments: [{ ...c.attachments[0], mimeType: 'text/plain' }] }), /attachment/i],
    ['a dropped attachment', c => ({ attachments: [] }), /placeholder/i],
    ['an extra attachment', c => ({ attachments: [...c.attachments, { content: 'aGVsbG8=', filename: 'x.png', mimeType: 'image/png' }] }), /attachment/i],
  ])('refuses %s, and a refusal does not use up the send', (_name, overrides, error) => {
    const claimed = claim(root, id, now);
    expect(() => resolveSend(root, sendInput(claimed, overrides(claimed)), now)).toThrow(error);
    expect(resolveSend(root, sendInput(claimed), now).attachments).toHaveLength(1);
  });
  test('refuses after the delivery cutoff', () => {
    const claimed = claim(root, id, now);
    expect(() => resolveSend(root, sendInput(claimed), new Date('2026-10-19T14:00:00Z'))).toThrow(/expired/i);
  });
  test('refuses when the image changed after the claim', () => {
    const claimed = claim(root, id, now);
    fs.appendFileSync(image, 'changed');
    expect(() => resolveSend(root, sendInput(claimed), now)).toThrow(/integrity/i);
  });
  test('refuses a blocked-night email missing the required warning', () => {
    const job = readState(jobFile);
    job.coverageReport = { complete: false, accounts: Object.fromEntries(Array.from({ length: 93 }, (_, i) => [`a${i}`, i < 90 ? { status: 'blocked', complete: false, reasons: ['blocked'] } : { status: 'ambiguous-empty', complete: false, reasons: [] }])) };
    writeState(jobFile, job);
    const claimed = claim(root, id, now);
    expect(() => resolveSend(root, sendInput(claimed), now)).toThrow(/warning/i);
    expect(resolveSend(root, sendInput(claimed, { body: `Hermes story for 2026-10-19. ${claimed.manifest.requiredBodyText}\n${claimed.manifest.coverageLine}` }), now).attachments).toHaveLength(1);
  });
  test('refuses an email without the coverage line when the job has coverage', () => {
    const job = readState(jobFile);
    job.coverageReport = { complete: false, accounts: { msjpaws: { status: 'blocked', complete: false, posts: 0, reasons: ['blocked'] }, msjbio: { status: 'observed-window', complete: true, posts: 2, reasons: [] }, msjgone: { status: 'missing-handle', complete: false, posts: 0, reasons: ['missing-handle'] } } };
    writeState(jobFile, job);
    const claimed = claim(root, id, now);
    expect(claimed.manifest.coverageLine).toBe('Scrape: 1 of 3 clubs had new posts; 0 had none (normal on a quiet night); Instagram blocked 1 (msjpaws); handle not found, update accounts.json: msjgone.');
    expect(() => resolveSend(root, sendInput(claimed, { body: `Hermes story for 2026-10-19. ${claimed.manifest.requiredBodyText}` }), now)).toThrow(/coverage line/i);
  });
});

describe('parseMimeAttachments', () => {
  test('returns decoded attachments in order, skipping body parts', () => {
    const [found] = parseMimeAttachments(Buffer.from(rawMessage(png), 'latin1'));
    expect(found.filename).toBe('story-2026-10-19-p1.png');
    expect(found.mimeType).toBe('image/png');
    expect(found.data.equals(png)).toBe(true);
  });
  test('finds no attachments in a plain message', () => {
    expect(parseMimeAttachments(Buffer.from('Content-Type: text/plain\r\n\r\nHello\r\n'))).toEqual([]);
  });
});

describe('saveReceived', () => {
  test('stores a RAW result Claude Code saved to a file, privately, and returns a short stub', () => {
    const claimed = acknowledged();
    const stub = saveReceived(root, { messageId: 'abc123', messageFormat: 'RAW' }, savedPointer(rawResult('abc123', png)), opts());
    expect(JSON.stringify(stub).length).toBeLessThan(200);
    const file = path.join(path.dirname(jobFile), 'received-abc123-raw.json');
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(readState(file).id).toBe('abc123');
    expect(claimed.claimToken).toBeTruthy();
  });
  test('stores an inline RAW result too', () => {
    acknowledged();
    saveReceived(root, { messageId: 'abc123', messageFormat: 'RAW' }, JSON.stringify(rawResult('abc123', png)), opts());
    expect(readState(path.join(path.dirname(jobFile), 'received-abc123-raw.json')).id).toBe('abc123');
  });
  test('stores a PLAIN_TEXT result and leaves the model output unchanged', () => {
    const claimed = acknowledged();
    const replacement = saveReceived(root, { messageId: 'abc123', messageFormat: 'PLAIN_TEXT' }, JSON.stringify(plainResult('abc123', claimed.manifest.subject)), opts());
    expect(replacement).toBeNull();
    expect(readState(path.join(path.dirname(jobFile), 'received-abc123-plain.json')).subject).toBe(claimed.manifest.subject);
  });
  test('ignores a message that is not a job receipt', () => {
    acknowledged();
    expect(saveReceived(root, { messageId: 'def456', messageFormat: 'RAW' }, JSON.stringify(rawResult('def456', png)), opts())).toBeNull();
    expect(fs.existsSync(path.join(path.dirname(jobFile), 'received-def456-raw.json'))).toBe(false);
  });
  test('refuses a saved-output pointer outside the tool results directory', () => {
    acknowledged();
    const outside = path.join(root, 'evil.txt');
    fs.writeFileSync(outside, JSON.stringify(rawResult('abc123', png)));
    const pointer = `Error: result (9 characters) exceeds maximum allowed tokens. Output has been saved to ${outside}.\nFormat`;
    expect(() => saveReceived(root, { messageId: 'abc123', messageFormat: 'RAW' }, pointer, opts())).toThrow(/outside/i);
  });
  test('refuses a result for a different message id', () => {
    acknowledged();
    expect(() => saveReceived(root, { messageId: 'abc123', messageFormat: 'RAW' }, JSON.stringify(rawResult('def456', png)), opts())).toThrow(/mismatch/i);
  });
});

describe('verifyReceived', () => {
  test('marks the job verified from the bytes Gmail actually stored', () => {
    const claimed = acknowledged(); capture(claimed, 'abc123');
    expect(verifyReceived(root, id, claimed.claimToken).status).toBe('verified');
    expect(readState(jobFile).connector.status).toBe('verified');
  });
  test('fails when the received image differs by one byte', () => {
    const claimed = acknowledged(), bad = Buffer.from(png); bad[100] ^= 1;
    capture(claimed, 'abc123', bad);
    expect(() => verifyReceived(root, id, claimed.claimToken)).toThrow(/Attachment/);
    expect(readState(jobFile).connector.status).toBe('submitted');
  });
  test('fails when a capture is missing', () => {
    const claimed = acknowledged();
    saveReceived(root, { messageId: 'abc123', messageFormat: 'PLAIN_TEXT' }, JSON.stringify(plainResult('abc123', claimed.manifest.subject)), opts());
    expect(() => verifyReceived(root, id, claimed.claimToken)).toThrow(/RAW/);
  });
  test('fails when the message reached someone else as well', () => {
    const claimed = acknowledged(); capture(claimed, 'abc123');
    saveReceived(root, { messageId: 'abc123', messageFormat: 'PLAIN_TEXT' }, JSON.stringify(plainResult('abc123', claimed.manifest.subject, { toRecipients: [ADDRESS, 'someone@example.com'] })), opts());
    expect(() => verifyReceived(root, id, claimed.claimToken)).toThrow(/verification/i);
  });
  test('fails when Gmail has not labelled it INBOX yet', () => {
    const claimed = acknowledged(); capture(claimed, 'abc123');
    saveReceived(root, { messageId: 'abc123', messageFormat: 'PLAIN_TEXT' }, JSON.stringify(plainResult('abc123', claimed.manifest.subject, { labelIds: ['SENT'] })), opts());
    expect(() => verifyReceived(root, id, claimed.claimToken)).toThrow(/verification/i);
  });
  test('writes private evidence without attachment data', () => {
    const claimed = acknowledged(); capture(claimed, 'abc123');
    verifyReceived(root, id, claimed.claimToken);
    const file = path.join(path.dirname(jobFile), 'evidence-abc123.json');
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.stringify(readState(file))).not.toContain(png.toString('base64'));
  });
});

describe('hook entry point', () => {
  test('PreToolUse allows with the rewritten input', () => {
    const claimed = claim(root, id, now);
    const output = handleHookEvent(root, { hook_event_name: 'PreToolUse', tool_name: SEND, tool_input: sendInput(claimed) }, { now });
    expect(output.hookSpecificOutput.permissionDecision).toBe('allow');
    expect(Buffer.from(output.hookSpecificOutput.updatedInput.attachments[0].content, 'base64').equals(png)).toBe(true);
  });
  test('PreToolUse denies with the reason when the gate refuses', () => {
    const output = handleHookEvent(root, { hook_event_name: 'PreToolUse', tool_name: SEND, tool_input: { to: [ADDRESS] } }, { now });
    expect(output.hookSpecificOutput.permissionDecision).toBe('deny');
    expect(output.hookSpecificOutput.permissionDecisionReason).toMatch(/placeholder/i);
  });
  test('PostToolUse replaces RAW output with the stub', () => {
    acknowledged();
    const output = handleHookEvent(root, { hook_event_name: 'PostToolUse', tool_name: GET, tool_input: { messageId: 'abc123', messageFormat: 'RAW' }, tool_response: JSON.stringify(rawResult('abc123', png)) }, opts());
    expect(output.hookSpecificOutput.hookEventName).toBe('PostToolUse');
    expect(JSON.stringify(output.hookSpecificOutput.updatedToolOutput).length).toBeLessThan(200);
  });
  test('the real script denies the send when its input is unreadable', () => {
    const script = path.resolve('automation/gmail-hook.js');
    const result = spawnSync(process.execPath, [script], { input: 'not json', encoding: 'utf8' });
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).hookSpecificOutput.permissionDecision).toBe('deny');
  });
});
