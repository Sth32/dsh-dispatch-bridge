import { createHash } from 'node:crypto'
import pkg from '../package.json' with { type: 'json' }

export const version = pkg.version
export const MAX_BYTES = 128 * 1024
export const limits = Object.freeze({ waitMaxMs: 50000, spawnMaxPerWindow: 10, spawnWindowMs: 60000 })
export const defaults = Object.freeze({
  enabled: true, bridgeEnabled: false, port: 0, maxQueuePerTask: 8,
  defaultCwd: '', defaultProvider: '', defaultModel: '', defaultEffort: ''
})

export class DispatchError extends Error {
  constructor(code, message, status = 400, details = {}) {
    super(message)
    this.code = code
    this.status = status
    this.details = details
  }
}

export function check(condition, code, message, status, details) {
  if (!condition) throw new DispatchError(code, message, status, details)
}

export function failure(error) {
  if (error instanceof DispatchError) {
    return { status: error.status, body: { ok: false, code: error.code, error: error.message, ...error.details } }
  }
  if (error?.name === 'AbortError' || error?.name === 'TimeoutError') {
    return { status: 408, body: { ok: false, code: 'interrupted', error: 'Request interrupted; check the receipt before retrying.' } }
  }
  // Unexpected exceptions can contain paths, credentials or provider request payloads.
  return { status: 500, body: { ok: false, code: 'host_error', error: 'Host operation failed. Check the DSH log.' } }
}

export function record(value) {
  check(value && typeof value === 'object' && !Array.isArray(value), 'invalid_body', 'Expected a JSON object.')
  return value
}

export function string(value, field, max = 200) {
  check(typeof value === 'string' && value.trim() && !value.includes('\0') && value.length <= max,
    'invalid_' + field, field + ' must be non-empty and at most ' + max + ' characters.')
  return value.trim()
}

export function id(value, field = 'sessionId') {
  check(typeof value === 'string' && /^[\w.:@-]{1,160}$/.test(value), 'invalid_' + field, 'Invalid ' + field + '.')
  return value
}

export function integer(value, field, min, max) {
  const result = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  check(Number.isSafeInteger(result) && result >= min && result <= max, 'invalid_' + field, field + ' must be an integer in [' + min + ', ' + max + '].')
  return result
}

export function fingerprint(value) {
  const stable = obj => Array.isArray(obj) ? obj.map(stable)
    : obj && typeof obj === 'object' ? Object.fromEntries(Object.keys(obj).sort().map(k => [k, stable(obj[k])])) : obj
  return createHash('sha256').update(JSON.stringify(stable(value))).digest('hex')
}

export async function parseBody(stream) {
  const chunks = []
  let size = 0
  check(stream, 'invalid_body', 'Expected a JSON object.')
  for await (const chunk of stream) {
    size += chunk.length
    check(size <= MAX_BYTES, 'body_too_large', 'Request exceeds 128 KiB.', 413)
    chunks.push(chunk)
  }
  let payload
  try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  catch { throw new DispatchError('invalid_json', 'Malformed JSON.') }
  return record(payload)
}
