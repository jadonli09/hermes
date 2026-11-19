import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { sourceHealth, blockedWarning, coverageLine } from './coverage.js';
import { runNightly, slotFor, LOOKBACK_DAYS } from './nightly.js';
import { digest, readState, writeState, lock } from './state.js';
export const ADDRESS = 'ai.jadonli09@gmail.com';
export const LINK = 'link_6ac224b8c2208191b3e218955d418956';
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const base = root => path.join(root, '.hermes/nightly');
function jobPath(root, id) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(id || '')) throw Error('Invalid job ID');
  return path.join(base(root), id, 'job.json');
}
function manifest(root, id, job) {
  if (!job?.refreshed || !job.images?.length || job.slot.night !== id) throw Error('No healthy prepared images');
  const files = job.images.map((image, i) => {
    const expected = `story-${job.slot.targetDate}-p${i + 1}.png`;
    const real = fs.realpathSync(image.file), parent = fs.realpathSync(path.join(base(root), id));
    if (!real.startsWith(parent + path.sep) || path.basename(real) !== expected) throw Error('Image path mismatch');
    const data = fs.readFileSync(real);
    if (digest(data.toString('base64')) !== image.sha256 || data.length < 24 || data.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' || data.readUInt32BE(16) !== 1080 || data.readUInt32BE(20) !== 1920) throw Error('Image integrity mismatch');
    return { path: real, filename: expected, mimeType: 'image/png', size: data.length, sha256: sha(data) };
  });
  // Warn only when Instagram blocked the scrape. Empty and capped accounts are
  // normal every night, and a warning on every email is one nobody reads.
  const report = job.observedCoverageReport || job.coverageReport;
  const health = report ? (job.sourceHealth || sourceHealth(report)) : { healthy: true, blocked: 0, requested: 0 };
  const gaps = Object.entries(job.coverageReport?.accounts || {}).filter(([,v])=>!v.complete).map(([name,v])=>({name,status:v.status,reasons:v.reasons || []}));
  const result = { version: 1, jobId: id, targetDate: job.slot.targetDate, cutoff: job.slot.cutoff, from: ADDRESS, to: ADDRESS, linkId: LINK, subject: `Hermes ${job.slot.targetDate} [night-${id}]${health.healthy ? '' : ` — scrape blocked for ${health.blocked} of ${health.requested} clubs`}`, requiredBodyText: health.healthy ? '' : blockedWarning(health, LOOKBACK_DAYS), coverage: {...health,gaps}, files };
  // coverageLine sits outside the hashed manifest so adding it did not change
  // the hash of jobs claimed before it existed.
  return { ...result, manifestHash: digest(result), coverageLine: coverageLine(report) };
}
function transaction(root, id, fn) {
  const release = lock(path.join(base(root), 'nightly.lock'));
  try {
    const file = jobPath(root, id), job = readState(file);
    if (!job) throw Error('Unknown job');
    const result = fn(job); writeState(file, job); return result;
  } finally { release(); }
}
export async function prepare(root, { profileEmail, linkId, checkedAt, now = new Date(), clock = () => new Date(), runner = runNightly } = {}) {
  const config = readState(path.join(root, '.hermes/nightly-config.json'), {});
  if (config.enabled !== true || config.deliveryMode !== 'connector' || config.deliveryEnabled !== false) throw Error('Connector execution disabled or configuration invalid');
  if (config.recipient !== ADDRESS || config.fromAddress !== ADDRESS) throw Error('Identity configuration mismatch');
  const age = now.getTime() - Date.parse(checkedAt);
  if (profileEmail !== ADDRESS || linkId !== LINK || !Number.isFinite(age) || age < 0 || age > 300000) throw Error('Fresh successful Gmail profile preflight required before paid work');
  const result = await runner({ projectDir: root, execute: true, deliver: false, coverageMode: config.coverageMode || 'strict', budgetUsd: config.budgetUsd ?? 2, now: clock });
  if (['outside-window', 'empty', 'sent', 'fallback-existing'].includes(result.status)) return result;
  const slot = slotFor(clock());
  if (!slot) throw Error('Delivery window expired');
  return transaction(root, slot.night, job => {
    if (job.emailStatus || job.images?.some(i => i.status)) throw Error('Legacy delivery needs review');
    const output = manifest(root, slot.night, job);
    if (job.connector && job.connector.manifestHash !== output.manifestHash) throw Error('Manifest changed');
    job.status = 'awaiting-delivery';
    return { status: job.connector?.status || job.status, manifest: output, receipt: job.connector?.receipt || null };
  });
}
export function claim(root, id, now = new Date()) {
  return transaction(root, id, job => {
    if (job.connector || job.emailStatus || job.images?.some(i => i.status) || job.status === 'sent') throw Error('Already claimed/submitted; reconcile, never resend');
    if (slotFor(now)?.night !== id || now.getTime() >= Date.parse(job.slot.cutoff)) throw Error('Delivery window expired');
    const output = manifest(root, id, job), token = crypto.randomUUID();
    job.connector = { status: 'sending', token, manifestHash: output.manifestHash, claimedAt: now.toISOString() };
    return { claimToken: token, manifest: output, attachments: output.files.map(({ filename, mimeType }, i) => ({ content: `HERMES_ATTACHMENT_${id}_${i}`, filename, mimeType })) };
  });
}
// A headless turn cannot carry PNG bytes through a Gmail tool call, so the agent
// sends placeholders and the PreToolUse hook calls this to swap in the file bytes.
// It is the last gate before Gmail: the message must be exactly the claimed one.
export function resolveSend(root, input, now = new Date()) {
  const placeholder = String(input.attachments?.[0]?.content || '').match(/^HERMES_ATTACHMENT_(\d{4}-\d{2}-\d{2})_0$/);
  if (!placeholder) throw Error('Send has no Hermes attachment placeholder');
  const id = placeholder[1];
  return transaction(root, id, job => {
    const c = job.connector;
    if (!c || c.status !== 'sending' || c.receipt) throw Error('No open claim for this job');
    if (c.sendAttemptedAt) throw Error('Send already attempted for this claim; reconcile, never resend');
    if (slotFor(now)?.night !== id || now.getTime() >= Date.parse(job.slot.cutoff)) throw Error('Delivery window expired');
    const m = manifest(root, id, job);
    if (m.manifestHash !== c.manifestHash) throw Error('Manifest changed');
    const extra = Object.keys(input).filter(key => !['to', 'subject', 'body', 'attachments'].includes(key));
    if (extra.length) throw Error(`Unexpected field: ${extra.join(', ')}`);
    if (JSON.stringify(input.to) !== JSON.stringify([m.to])) throw Error('Recipient mismatch');
    if (input.subject !== m.subject) throw Error('Subject mismatch');
    if (!String(input.body || '').includes(m.targetDate)) throw Error('Body must name the target date');
    if (m.requiredBodyText && !input.body.includes(m.requiredBodyText)) throw Error('Required coverage warning missing from body');
    if (m.coverageLine && !input.body.includes(m.coverageLine)) throw Error('Coverage line missing from body: include manifest.coverageLine verbatim');
    if (input.attachments.length !== m.files.length) throw Error('Attachment count mismatch');
    const attachments = m.files.map((file, i) => {
      const given = input.attachments[i];
      if (given.content !== `HERMES_ATTACHMENT_${id}_${i}` || given.filename !== file.filename || given.mimeType !== file.mimeType) throw Error('Attachment mismatch');
      const data = fs.readFileSync(file.path);
      if (data.length !== file.size || sha(data) !== file.sha256) throw Error('Attachment integrity mismatch');
      return { ...given, content: data.toString('base64') };
    });
    c.sendAttemptedAt = now.toISOString();
    return { ...input, attachments };
  });
}
export function acknowledge(root, id, token, messageId) {
  return transaction(root, id, job => {
    if (!job.connector || job.connector.token !== token || !/^[a-f0-9]+$/i.test(messageId || '')) throw Error('Invalid receipt/claim');
    if (job.connector.receipt && job.connector.receipt.messageId !== messageId) throw Error('Conflicting receipt');
    job.connector.receipt ||= { messageId, acknowledgedAt: new Date().toISOString() };
    if (job.connector.status !== 'verified') job.connector.status = 'submitted'; job.status = 'sent';
    return { status: 'submitted', messageId };
  });
}
export function verify(root, id, token, evidence) {
  return transaction(root, id, job => {
    const c = job.connector;
    if (!c?.receipt || c.token !== token || evidence.messageId !== c.receipt.messageId) throw Error('Receipt mismatch');
    const m = manifest(root, id, job);
    if (m.requiredBodyText && !String(evidence.bodyText || '').includes(m.requiredBodyText)) throw Error('Required coverage warning missing from received body');
    if (m.manifestHash !== c.manifestHash || evidence.from !== ADDRESS || evidence.to !== ADDRESS || evidence.subject !== m.subject || !evidence.labels?.includes('SENT') || !evidence.labels?.includes('INBOX')) throw Error('Message verification mismatch');
    if (JSON.stringify(evidence.attachments) !== JSON.stringify(m.files.map(({filename,mimeType,size,sha256}) => ({filename,mimeType,size,sha256})))) throw Error('Attachment verification mismatch');
    c.status = 'verified'; c.verifiedAt = new Date().toISOString();
    return { status: 'verified', messageId: c.receipt.messageId };
  });
}
const headerParam = (value, name) => value.match(new RegExp(`;\\s*${name}="?([^";]+)"?`, 'i'))?.[1];
function collectParts(text, found) {
  const split = text.search(/\r?\n\r?\n/);
  if (split < 0) return;
  const headers = Object.fromEntries(text.slice(0, split).replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/).map(line => {
    const colon = line.indexOf(':');
    return [line.slice(0, colon).toLowerCase(), line.slice(colon + 1).trim()];
  }));
  const body = text.slice(split).replace(/^\r?\n\r?\n/, '');
  const type = headers['content-type'] || 'text/plain';
  if (/^multipart\//i.test(type)) {
    for (const part of body.split(`--${headerParam(type, 'boundary')}`).slice(1)) {
      if (part.startsWith('--')) break;
      collectParts(part.replace(/^\r?\n/, ''), found);
    }
  } else if (/^attachment/i.test(headers['content-disposition'] || '')) {
    if (!/^base64$/i.test(headers['content-transfer-encoding'] || '')) throw Error('Attachment is not base64 encoded');
    found.push({ filename: headerParam(headers['content-disposition'], 'filename'), mimeType: type.split(';')[0].trim().toLowerCase(), data: Buffer.from(body.replace(/\s/g, ''), 'base64') });
  }
}
export function parseMimeAttachments(message) {
  const found = [];
  collectParts(message.toString('latin1'), found);
  return found;
}
// Claude Code writes oversized tool results to a file and returns this pointer.
export function readToolResult(response, toolResultsBase) {
  if (Array.isArray(response) && response[0]?.type === 'text') return readToolResult(response[0].text, toolResultsBase);
  if (typeof response !== 'string') return response;
  const saved = response.match(/^Error: result \([\d,]+ characters\) exceeds maximum allowed tokens\. Output has been saved to (.+?\.txt)\.(?:\n|$)/);
  if (!saved) return JSON.parse(response);
  const real = fs.realpathSync(saved[1]);
  if (!real.startsWith(fs.realpathSync(toolResultsBase) + path.sep)) throw Error('Saved tool result is outside the tool results directory');
  return readToolResult(JSON.parse(fs.readFileSync(real, 'utf8')), toolResultsBase);
}
const receivedPath = (root, id, messageId, kind) => path.join(base(root), id, `received-${messageId}-${kind}.json`);
const RECEIVED_KINDS = { PLAIN_TEXT: 'plain', RAW: 'raw' };
// PostToolUse side of delivery: keep what Gmail really returned for verifyReceived,
// and keep the large RAW payload out of the conversation.
export function saveReceived(root, input, response, { toolResultsBase = path.join(os.homedir(), '.claude/projects') } = {}) {
  const kind = RECEIVED_KINDS[input.messageFormat];
  if (!kind || !/^[a-f0-9]+$/i.test(input.messageId || '') || !fs.existsSync(base(root))) return null;
  const id = fs.readdirSync(base(root)).find(name => /^\d{4}-\d{2}-\d{2}$/.test(name) && readState(jobPath(root, name))?.connector?.receipt?.messageId === input.messageId);
  if (!id) return null;
  const result = readToolResult(response, toolResultsBase);
  if (result?.id !== input.messageId) throw Error('Gmail result message ID mismatch');
  writeState(receivedPath(root, id, input.messageId, kind), result);
  return kind === 'raw' ? { saved: true, messageId: input.messageId, format: 'RAW' } : null;
}
export function verifyReceived(root, id, token) {
  const messageId = readState(jobPath(root, id))?.connector?.receipt?.messageId;
  if (!messageId) throw Error('No receipt to verify');
  const load = (kind, format) => {
    const result = readState(receivedPath(root, id, messageId, kind));
    if (!result) throw Error(`Missing ${format} capture; call get_message with messageFormat ${format}`);
    return result;
  };
  const plain = load('plain', 'PLAIN_TEXT'), raw = load('raw', 'RAW');
  const evidence = {
    messageId, from: plain.sender, to: plain.toRecipients?.length === 1 ? plain.toRecipients[0] : null, subject: plain.subject,
    labels: plain.labelIds, bodyText: plain.plaintextBody,
    attachments: parseMimeAttachments(Buffer.from(raw.raw, 'base64url')).map(({ filename, mimeType, data }) => ({ filename, mimeType, size: data.length, sha256: sha(data) })),
  };
  writeState(path.join(base(root), id, `evidence-${messageId}.json`), evidence);
  return verify(root, id, token, evidence);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const [command, ...args] = process.argv.slice(2);
  const option = name => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
  try {
    let result;
    if (command === 'prepare') result = await prepare(root, { profileEmail: option('--profile-email'), linkId: option('--link-id'), checkedAt: option('--checked-at') });
    else if (command === 'claim') result = claim(root, option('--job'));
    else if (command === 'acknowledge') result = acknowledge(root, option('--job'), option('--claim'), option('--message-id'));
    else if (command === 'verify') result = verify(root, option('--job'), option('--claim'), JSON.parse(fs.readFileSync(option('--evidence'), 'utf8')));
    else if (command === 'verify-received') result = verifyReceived(root, option('--job'), option('--claim'));
    else if (command === 'status') { const id = option('--job'), job = readState(jobPath(root, id)); result = { job, manifest: job?.images?.length ? manifest(root, id, job) : null }; }
    else throw Error('Use prepare, claim, acknowledge, verify, verify-received, or status');
    console.log(JSON.stringify(result, null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
