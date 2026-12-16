import { constants } from 'node:fs'
import { mkdir, lstat, open, rename, unlink } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { check } from './common.js'

function trusted(stat) {
  return typeof process.getuid !== 'function' ||
    (stat.uid === process.getuid() && (stat.mode & 0o077) === 0)
}

export async function privateDirectory(profile) {
  check(isAbsolute(profile), 'bad_profile', 'Absolute profile path required.', 503)
  const dir = join(profile, 'dispatch-bridge')
  await mkdir(dir, { mode: 0o700, recursive: true })
  const info = await lstat(dir)
  check(info.isDirectory() && trusted(info), 'unsafe_directory', 'Use an owner-only dispatch-bridge directory.', 503)
  return dir
}

export async function privateRead(path, max = 4 * 1024 * 1024) {
  const parent = await lstat(dirname(path))
  const info = await lstat(path)
  check(trusted(parent) && parent.isDirectory() && info.isFile() && info.nlink === 1 && trusted(info),
    'unsafe_file', 'Refusing an unsafe bridge file.', 503)
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const current = await handle.stat()
    check(current.dev === info.dev && current.ino === info.ino && current.size <= max,
      'unsafe_file', 'Refusing an unsafe bridge file.', 503)
    return await handle.readFile('utf8')
  } finally { await handle.close() }
}

export async function privateWrite(path, value) {
  const temp = path + '.' + randomUUID() + '.tmp'
  const handle = await open(temp, 'wx', 0o600)
  try {
    try { await handle.writeFile(value); await handle.sync() } finally { await handle.close() }
    await rename(temp, path)
  } catch (e) {
    await unlink(temp).catch(() => {})
    throw e
  }
}

// Only bounded delivery metadata, never prompts, model replies or tokens.
// A pending record reserves the id before calling DSH. On an uncertain crash
// retry, the caller checks progress instead of injecting a duplicate message.
export class Journal {
  constructor(profile) {
    this.rows = new Map()
    this.pending = Promise.resolve()
    this.ready = this.open(profile)
    this.ready.catch(() => {})
  }
  async open(profile) {
    this.path = join(await privateDirectory(profile), 'receipts.json')
    try {
      const data = JSON.parse(await privateRead(this.path))
      check(data.version === 1 && Array.isArray(data.rows) && data.rows.length <= 512,
        'invalid_journal', 'Incompatible receipt journal.', 503)
      for (const row of data.rows) this.rows.set(row.key, row)
    } catch (e) {
      if (e.code !== 'ENOENT') throw e
    }
  }
  async flush() {
    this.pending = this.pending.catch(() => {}).then(async () => {
      await this.ready
      const data = JSON.stringify({ version: 1, rows: [...this.rows.values()] })
      await privateWrite(this.path, data + '\n')
    })
    return this.pending
  }
  reserve(row) {
    if (this.rows.size >= 512) {
      const old = [...this.rows.values()].find(r => ['failed','completed','canceled'].includes(r.state))
      check(old, 'journal_full', 'All recent receipts are outstanding. Review active work.', 503)
      this.rows.delete(old.key)
    }
    this.rows.set(row.key, row)
    return this.flush()
  }
  recent(n = 30) {
    return [...this.rows.values()].reverse().slice(0, n)
  }
}

export function publicReceipt(row) {
  if (!row) return undefined
  const { key, digest, caller, reportTo, messageSeq, endSeq, lastSeq, ...receipt } = row
  return { ...receipt, senderSessionId: caller, spawnedBy: row.kind === 'spawn' ? caller : undefined }
}

// Load and recheck the descriptor around reading the token. Never follow
// arbitrary token paths from a descriptor, and do not mix two generations.
export async function readEndpoint(path) {
  const raw = await privateRead(path, 4096)
  const info = JSON.parse(raw)
  check(info.protocolVersion === 1 && typeof info.instance === 'string' &&
    /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(info.baseURL) && Number(new URL(info.baseURL).port) <= 65535,
  'bad_descriptor', 'Invalid local bridge descriptor.', 503)
  const token = (await privateRead(join(dirname(path), 'token'), 100)).trim()
  check(/^[a-f0-9]{64}$/.test(token) && raw === await privateRead(path, 4096),
    'stale_descriptor', 'Bridge restarted. Refresh the local descriptor.', 503)
  return { info, token }
}
