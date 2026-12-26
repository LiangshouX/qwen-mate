/**
 * Sync an AI-generated title into the Qwen Code CLI session storage.
 *
 * The CLI `/rename` command persists a session title in two places:
 *   1. appends a `custom_title` system record to the session transcript
 *      (`<qwenHome>/projects/<project>/chats/<sessionId>.jsonl`);
 *   2. writes the `<sessionId>.title.json` sidecar next to the transcript.
 *
 * Non-interactive SDK turns reject `/rename` as a slash command, so after the
 * plugin generates a summary title we mirror the same persistence format
 * (`titleSource: "auto"`), which lets `qwen --resume` / CLI session lists show
 * the summary title immediately. Manual CLI `/rename` titles are never
 * overwritten.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const TITLE_SIDECAR_VERSION = 1;
const TAIL_READ_BYTES = 128 * 1024;
const SESSION_ID_PATTERN = /^[A-Za-z0-9._-]+$/;

function isSafeSessionId(sessionId) {
  return typeof sessionId === 'string'
    && sessionId.length > 0
    && SESSION_ID_PATTERN.test(sessionId)
    && sessionId !== '.'
    && sessionId !== '..';
}

function resolveQwenHome(homeDir) {
  if (typeof homeDir === 'string' && homeDir.trim()) {
    return path.join(homeDir.trim(), '.qwen');
  }
  const envHome = process.env.QWEN_HOME;
  if (envHome && envHome.trim()) {
    let resolved = envHome.trim();
    if (resolved === '~' || resolved.startsWith('~/') || resolved.startsWith('~\\')) {
      resolved = path.join(os.homedir(), ...resolved.slice(2).split(/[/\\]+/).filter(Boolean));
    }
    return path.resolve(resolved);
  }
  return path.join(os.homedir(), '.qwen');
}

/**
 * Locate the CLI transcript for a session id across every project transcript
 * directory under the Qwen home. Returns the newest match or null.
 */
export function findCliSessionTranscript(sessionId, { qwenHome } = {}) {
  if (!isSafeSessionId(sessionId) || !qwenHome) {
    return null;
  }
  const projectsDir = path.join(qwenHome, 'projects');
  let entries;
  try {
    entries = fs.readdirSync(projectsDir, { withFileTypes: true });
  } catch {
    return null;
  }

  let best = null;
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    const chatsDir = path.join(projectsDir, entry.name, 'chats');
    const transcriptPath = path.join(chatsDir, `${sessionId}.jsonl`);
    try {
      const stat = fs.statSync(transcriptPath);
      if (!stat.isFile()) {
        continue;
      }
      if (!best || stat.mtimeMs > best.mtimeMs) {
        best = { transcriptPath, chatsDir, mtimeMs: stat.mtimeMs };
      }
    } catch {
      // Project without this session; keep scanning.
    }
  }
  return best ? { transcriptPath: best.transcriptPath, chatsDir: best.chatsDir } : null;
}

function readSidecar(sidecarPath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(sidecarPath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function readTranscriptTail(transcriptPath) {
  let fd;
  try {
    fd = fs.openSync(transcriptPath, 'r');
    const stat = fs.fstatSync(fd);
    const size = stat.size;
    const readSize = Math.min(size, TAIL_READ_BYTES);
    const buffer = Buffer.alloc(readSize);
    fs.readSync(fd, buffer, 0, readSize, size - readSize);
    return buffer.toString('utf8');
  } catch {
    return '';
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close failure
      }
    }
  }
}

function findLastJsonRecord(tailText) {
  const lines = tailText.split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].trim();
    if (!line) {
      continue;
    }
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === 'object') {
        return parsed;
      }
    } catch {
      // Skip a partially written trailing line.
    }
  }
  return null;
}

function tailHasManualCustomTitle(tailText) {
  const lines = tailText.split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    if (!line.includes('"subtype":"custom_title"')) {
      continue;
    }
    if (line.includes('"titleSource":"manual"')) {
      return true;
    }
  }
  return false;
}

function writeTitleSidecar(sidecarPath, title) {
  const payload = JSON.stringify({
    version: TITLE_SIDECAR_VERSION,
    displayName: title,
    source: 'auto',
    updatedAt: new Date().toISOString(),
  }, null, 2);
  const tmpPath = `${sidecarPath}.tmp-${process.pid}`;
  fs.writeFileSync(tmpPath, payload, 'utf8');
  try {
    fs.renameSync(tmpPath, sidecarPath);
  } catch (error) {
    try {
      fs.unlinkSync(sidecarPath);
    } catch {
      // Destination may not exist yet.
    }
    try {
      fs.renameSync(tmpPath, sidecarPath);
    } catch (retryError) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // ignore cleanup failure
      }
      throw retryError;
    }
  }
}

/**
 * Persist an auto-generated title into the CLI transcript + sidecar.
 * Never throws; returns `{ synced, reason?, error? }`.
 */
export function syncCliSessionTitle(sessionId, title, options = {}) {
  try {
    if (!isSafeSessionId(sessionId) || typeof title !== 'string' || !title.trim()) {
      return { synced: false, reason: 'invalid' };
    }
    const trimmedTitle = title.trim();
    const qwenHome = options.qwenHome || resolveQwenHome(options.homeDir);
    const found = findCliSessionTranscript(sessionId, { qwenHome });
    if (!found) {
      return { synced: false, reason: 'transcript-not-found' };
    }

    const sidecarPath = path.join(found.chatsDir, `${sessionId}.title.json`);
    const sidecar = readSidecar(sidecarPath);
    if (sidecar && sidecar.source === 'manual') {
      return { synced: false, reason: 'manual' };
    }

    const tailText = readTranscriptTail(found.transcriptPath);
    if (tailHasManualCustomTitle(tailText)) {
      return { synced: false, reason: 'manual' };
    }

    const lastRecord = findLastJsonRecord(tailText);
    const needsLeadingNewline = tailText.length > 0 && !tailText.endsWith('\n');
    const record = {
      uuid: randomUUID(),
      parentUuid: lastRecord && typeof lastRecord.uuid === 'string' ? lastRecord.uuid : null,
      sessionId,
      timestamp: new Date().toISOString(),
      type: 'system',
      provenance: 'system',
      cwd: lastRecord && typeof lastRecord.cwd === 'string'
        ? lastRecord.cwd
        : (typeof options.cwd === 'string' ? options.cwd : ''),
      version: lastRecord && typeof lastRecord.version === 'string'
        ? lastRecord.version
        : 'unknown',
      subtype: 'custom_title',
      systemPayload: {
        customTitle: trimmedTitle,
        titleSource: 'auto',
      },
    };
    const line = `${needsLeadingNewline ? '\n' : ''}${JSON.stringify(record)}\n`;
    fs.appendFileSync(found.transcriptPath, line, 'utf8');
    writeTitleSidecar(sidecarPath, trimmedTitle);
    return { synced: true, transcriptPath: found.transcriptPath };
  } catch (error) {
    return { synced: false, reason: 'error', error: error && error.message ? error.message : String(error) };
  }
}
