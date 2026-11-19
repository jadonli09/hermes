// Owner-approved resend of a corrected story for a night that was already
// delivered (for example after a rendering fix).
//
// The nightly ledger stays untouched: job.json keeps its one claim, receipt and
// verification, and the runbook's "never resend a slot" rule still holds for
// scheduled runs. A resend is a separate, numbered record next to the job
// (resend-<n>.json) with its own claim token, its own exact files and its own
// one-send limit, enforced by the same PreToolUse hook.
//
//   node automation/resend.js claim --job <night> --dir <images dir> --reason "<owner request>"
//   node automation/resend.js acknowledge --job <night> --n <n> --claim <token> --message-id <id>
//   node automation/resend.js verify-received --job <night> --n <n> --claim <token>
//   node automation/resend.js status --job <night> --n <n>
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readState, writeState, lock } from './state.js';
import { coverageLine } from './coverage.js';
import { parseMimeAttachments, ADDRESS } from './connector-delivery.js';

const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const nightDir = (root, night) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(night || '')) throw Error('Invalid job ID');
  return path.join(root, '.hermes/nightly', night);
};
const recordPath = (root, night, n) => {
  if (!Number.isInteger(n) || n < 1) throw Error('Invalid resend number');
  return path.join(nightDir(root, night), `resend-${n}.json`);
};
export const PLACEHOLDER = /^HERMES_RESEND_(\d{4}-\d{2}-\d{2})_(\d+)_0$/;

function withRecord(root, night, n, fn) {
  const release = lock(path.join(root, '.hermes/nightly', 'nightly.lock'));
  try {
    const file = recordPath(root, night, n), record = readState(file);
    if (!record) throw Error('Unknown resend');
    const result = fn(record); writeState(file, record); return result;
  } finally { release(); }
}

function filesIn(root, night, dir, targetDate) {
  const real = fs.realpathSync(dir), parent = fs.realpathSync(nightDir(root, night));
  if (!real.startsWith(parent + path.sep)) throw Error('Resend images must live under the night directory');
  const names = fs.readdirSync(real).filter(f => f.endsWith('.png')).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  if (!names.length) throw Error('No images to resend');
  return names.map((name, i) => {
    if (name !== `story-${targetDate}-p${i + 1}.png`) throw Error(`Unexpected image ${name}`);
    const data = fs.readFileSync(path.join(real, name));
    if (data.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' || data.readUInt32BE(16) !== 1080 || data.readUInt32BE(20) !== 1920) throw Error(`Not a 1080x1920 PNG: ${name}`);
    return { path: path.join(real, name), filename: name, mimeType: 'image/png', size: data.length, sha256: sha(data) };
  });
}

/** Opens one resend: the next free number, an exact file manifest and a claim token. */
export function claimResend(root, night, { dir, reason, now = new Date() } = {}) {
  const job = readState(path.join(nightDir(root, night), 'job.json'));
  if (!job?.connector?.receipt) throw Error('Only a night that was already delivered can be resent');
  if (now.getTime() >= Date.parse(job.slot.cutoff)) throw Error('Delivery window expired; the story is for a day that has started');
  if (!String(reason || '').trim()) throw Error('A resend needs the owner\'s reason');
  const targetDate = job.slot.targetDate, files = filesIn(root, night, dir, targetDate);
  const release = lock(path.join(root, '.hermes/nightly', 'nightly.lock'));
  try {
    let n = 1;
    while (fs.existsSync(recordPath(root, night, n))) n++;
    const record = {
      version: 1, night, n, targetDate, reason, from: ADDRESS, to: ADDRESS,
      subject: `Hermes ${targetDate} [night-${night}] (corrected${n > 1 ? ` ${n}` : ''})`,
      coverageLine: coverageLine(job.observedCoverageReport || job.coverageReport),
      replaces: job.connector.receipt.messageId, files,
      token: crypto.randomUUID(), status: 'sending', claimedAt: now.toISOString()
    };
    fs.writeFileSync(recordPath(root, night, n), JSON.stringify(record, null, 2), { flag: 'wx', mode: 0o600 });
    return {
      n, claimToken: record.token, to: [record.to], subject: record.subject, targetDate, coverageLine: record.coverageLine,
      attachments: files.map(({ filename, mimeType }, i) => ({ content: `HERMES_RESEND_${night}_${n}_${i}`, filename, mimeType }))
    };
  } finally { release(); }
}

/** PreToolUse gate for a resend: exactly the claimed message, once. */
export function resolveResend(root, input, now = new Date()) {
  const match = String(input.attachments?.[0]?.content || '').match(PLACEHOLDER);
  if (!match) throw Error('Send has no Hermes resend placeholder');
  const [, night, number] = match, n = Number(number);
  return withRecord(root, night, n, record => {
    if (record.status !== 'sending' || record.receipt) throw Error('No open resend claim');
    if (record.sendAttemptedAt) throw Error('Send already attempted for this resend; reconcile, never resend');
    const job = readState(path.join(nightDir(root, night), 'job.json'));
    if (now.getTime() >= Date.parse(job.slot.cutoff)) throw Error('Delivery window expired');
    const extra = Object.keys(input).filter(key => !['to', 'subject', 'body', 'attachments'].includes(key));
    if (extra.length) throw Error(`Unexpected field: ${extra.join(', ')}`);
    if (JSON.stringify(input.to) !== JSON.stringify([record.to])) throw Error('Recipient mismatch');
    if (input.subject !== record.subject) throw Error('Subject mismatch');
    const body = String(input.body || '');
    if (!body.includes(record.targetDate)) throw Error('Body must name the target date');
    if (record.coverageLine && !body.includes(record.coverageLine)) throw Error('Coverage line missing from body');
    if (input.attachments.length !== record.files.length) throw Error('Attachment count mismatch');
    const attachments = record.files.map((file, i) => {
      const given = input.attachments[i];
      if (given.content !== `HERMES_RESEND_${night}_${n}_${i}` || given.filename !== file.filename || given.mimeType !== file.mimeType) throw Error('Attachment mismatch');
      const data = fs.readFileSync(file.path);
      if (data.length !== file.size || sha(data) !== file.sha256) throw Error('Attachment integrity mismatch');
      return { ...given, content: data.toString('base64') };
    });
    record.sendAttemptedAt = now.toISOString();
    return { ...input, attachments };
  });
}

export function acknowledgeResend(root, night, n, token, messageId) {
  return withRecord(root, night, n, record => {
    if (record.token !== token || !/^[a-f0-9]+$/i.test(messageId || '')) throw Error('Invalid receipt/claim');
    if (record.receipt && record.receipt.messageId !== messageId) throw Error('Conflicting receipt');
    record.receipt ||= { messageId, acknowledgedAt: new Date().toISOString() };
    if (record.status !== 'verified') record.status = 'submitted';
    return { status: record.status, messageId };
  });
}

const capturePath = (root, night, messageId, kind) => path.join(nightDir(root, night), `received-${messageId}-${kind}.json`);

/**
 * PostToolUse side: keep what Gmail returned for an acknowledged resend.
 * @param {() => Object} readResult - parses the tool response, called only for a resend's message
 */
export function saveResendReceived(root, input, readResult) {
  const kind = { PLAIN_TEXT: 'plain', RAW: 'raw' }[input.messageFormat];
  const base = path.join(root, '.hermes/nightly');
  if (!kind || !/^[a-f0-9]+$/i.test(input.messageId || '') || !fs.existsSync(base)) return null;
  for (const night of fs.readdirSync(base).filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x))) {
    for (const file of fs.readdirSync(path.join(base, night)).filter(f => /^resend-\d+\.json$/.test(f))) {
      if (readState(path.join(base, night, file))?.receipt?.messageId !== input.messageId) continue;
      const result = readResult();
      if (result?.id !== input.messageId) throw Error('Gmail result message ID mismatch');
      writeState(capturePath(root, night, input.messageId, kind), result);
      return kind === 'raw' ? { saved: true, messageId: input.messageId, format: 'RAW' } : null;
    }
  }
  return null;
}

/** Checks the delivered message against the resend manifest, from the saved captures. */
export function verifyResendReceived(root, night, n, token) {
  return withRecord(root, night, n, record => {
    if (record.token !== token || !record.receipt) throw Error('Receipt mismatch');
    const id = record.receipt.messageId;
    const plain = readState(capturePath(root, night, id, 'plain')), raw = readState(capturePath(root, night, id, 'raw'));
    if (!plain) throw Error('Missing PLAIN_TEXT capture; call get_message with messageFormat PLAIN_TEXT');
    if (!raw) throw Error('Missing RAW capture; call get_message with messageFormat RAW');
    const attachments = parseMimeAttachments(Buffer.from(raw.raw, 'base64url')).map(({ filename, mimeType, data }) => ({ filename, mimeType, size: data.length, sha256: sha(data) }));
    const evidence = { messageId: id, from: plain.sender, to: plain.toRecipients?.length === 1 ? plain.toRecipients[0] : null, subject: plain.subject, labels: plain.labelIds, bodyText: plain.plaintextBody, attachments };
    writeState(path.join(nightDir(root, night), `evidence-${id}.json`), evidence);
    if (evidence.from !== ADDRESS || evidence.to !== ADDRESS || evidence.subject !== record.subject || !evidence.labels?.includes('SENT') || !evidence.labels?.includes('INBOX')) throw Error('Message verification mismatch');
    if (record.coverageLine && !String(evidence.bodyText || '').includes(record.coverageLine)) throw Error('Coverage line missing from received body');
    if (JSON.stringify(attachments) !== JSON.stringify(record.files.map(({ filename, mimeType, size, sha256 }) => ({ filename, mimeType, size, sha256 })))) throw Error('Attachment verification mismatch');
    record.status = 'verified'; record.verifiedAt = new Date().toISOString();
    return { status: 'verified', messageId: id };
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const [command, ...args] = process.argv.slice(2);
  const option = name => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
  const night = option('--job'), n = Number(option('--n'));
  try {
    let result;
    if (command === 'claim') result = claimResend(root, night, { dir: option('--dir'), reason: option('--reason') });
    else if (command === 'acknowledge') result = acknowledgeResend(root, night, n, option('--claim'), option('--message-id'));
    else if (command === 'verify-received') result = verifyResendReceived(root, night, n, option('--claim'));
    else if (command === 'status') result = readState(recordPath(root, night, n));
    else throw Error('Use claim, acknowledge, verify-received or status');
    console.log(JSON.stringify(result, null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
