import { createServer } from 'node:http'
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { join } from 'node:path'
import { unlink } from 'node:fs/promises'
import { check, failure, parseBody, MAX_BYTES, version } from './common.js'
import { privateDirectory, privateRead, privateWrite, readEndpoint } from './storage.js'
import { queryOf, routes } from './protocol.js'

export function authenticate(request, secret, authority) {
  check(request.socket.remoteAddress === '127.0.0.1' && request.headers.host === authority &&
    !('origin' in request.headers) && !('sec-fetch-site' in request.headers) &&
    !('forwarded' in request.headers) && !('x-forwarded-for' in request.headers),
  'local_only', 'Local non-browser client required.', 403)
  const token = request.headers['x-task-bridge-token']
  check(typeof token === 'string' && /^[a-f0-9]{64}$/.test(token) &&
    timingSafeEqual(Buffer.from(token, 'ascii'), secret), 'unauthorized', 'A valid bridge token is required.', 401)
}

const respond = (res, status, body) => {
  if (res.destroyed) return
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
    'x-content-type-options': 'nosniff', 'connection': 'close' })
  res.end(JSON.stringify(body))
}

// A detached, opt-in listener never modifies DSH's own router or its auth.
export class Listener {
  constructor(profile, invoke) {
    this.profile = profile
    this.invoke = invoke
    this.chain = Promise.resolve()
    this.busy = 0
    this.active = null
    this.error = null
  }
  configure(settings) {
    if (this.active) this.active.accepting = false
    this.chain = this.chain.then(async () => {
      await this.closeCurrent()
      this.error = null
      if (settings.enabled && settings.bridgeEnabled) await this.open(settings.port)
    }).catch(async error => {
      this.error = error.code === 'EADDRINUSE' ? 'port_in_use' : 'bridge_unavailable'
      await this.closeCurrent().catch(() => {})
    })
    return this.chain
  }
  async open(port) {
    const directory = await privateDirectory(this.profile)
    const instance = randomUUID()
    const tokenFile = join(directory, 'token')
    const discoveryFile = join(directory, 'endpoint.json')
    const secret = Buffer.from(randomBytes(32).toString('hex'), 'ascii')
    const controller = new AbortController()
    const server = createServer({ maxHeaderSize: 8192, requestTimeout: 15000, headersTimeout: 5000 },
      (req, res) => this.handle(req, res, instance))
    server.maxConnections = 64
    server.setTimeout(60000, socket => socket.destroy())
    const active = { instance, controller, server, secret, discoveryFile, tokenFile, accepting: false }
    this.active = active
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen({ host: '127.0.0.1', port, exclusive: true }, resolve)
    })
    server.on('error', () => { active.accepting = false; this.error = 'listener_error' })
    const authority = '127.0.0.1:' + server.address().port
    const baseURL = 'http://' + authority
    Object.assign(active, { authority, baseURL })
    await privateWrite(tokenFile, secret.toString('ascii') + '\n')
    await privateWrite(discoveryFile, JSON.stringify({ version, protocolVersion: 1, baseURL, tokenFile,
      pid: process.pid, instance, startedAt: Date.now() }) + '\n')
    active.accepting = true
  }
  async closeCurrent() {
    const active = this.active
    this.active = null
    if (!active) return
    active.accepting = false
    active.controller.abort()
    const closed = new Promise(resolve => active.server.close(resolve))
    active.server.closeAllConnections()
    await closed
    const owned = await privateRead(active.discoveryFile, 4096).then(s => JSON.parse(s).instance === active.instance).catch(() => false)
    if (owned) await unlink(active.discoveryFile).catch(() => {})
    const same = await privateRead(active.tokenFile, 100).then(s => s.trim() === active.secret.toString()).catch(() => false)
    if (same) await unlink(active.tokenFile).catch(() => {})
    active.secret.fill(0)
  }
  async status(probe) {
    await this.chain
    const a = this.active
    const listening = !!a?.accepting && a.server.listening
    const status = { listening, baseURL: listening ? a.baseURL : null, error: this.error,
      tokenFile: listening ? a.tokenFile : null, discoveryFile: listening ? a.discoveryFile : null }
    if (probe) {
      status.probe = 'off'
      if (listening) {
        status.probe = 'failed'
        try {
          const { info, token } = await readEndpoint(a.discoveryFile)
          check(info.instance === a.instance && info.baseURL === a.baseURL &&
            timingSafeEqual(Buffer.from(token, 'ascii'), a.secret),
          'stale_descriptor', 'Refresh the local descriptor.', 503)
          const response = await fetch(a.baseURL + '/v1/capabilities', {
            redirect: 'error', signal: AbortSignal.timeout(2500), headers: { 'X-Task-Bridge-Token': token }
          })
          if (response.ok && (await response.json()).protocolVersion === 1) status.probe = 'ok'
        } catch {}
      }
    }
    return status
  }
  async handle(req, res, instance) {
    let admitted = false
    const abort = new AbortController()
    res.once('close', () => abort.abort())
    try {
      const active = this.active
      check(active?.instance === instance && active.accepting, 'disabled', 'Bridge unavailable.', 503)
      authenticate(req, active.secret, active.authority)
      check(req.url.startsWith('/v1/') && !req.url.includes('#'), 'not_found', 'Unknown endpoint.', 404)
      const url = new URL(req.url, active.baseURL)
      check(Object.hasOwn(routes, url.pathname), 'not_found', 'Unknown endpoint.', 404)
      check(req.method === routes[url.pathname], 'method_not_allowed', 'Unsupported method.', 405)
      check(this.busy < 32 && (url.pathname !== '/v1/wait' || this.busy < 24), 'busy', 'Try again shortly.', 429)
      admitted = true
      this.busy++
      let args
      if (req.method === 'POST') {
        check(!url.search, 'invalid_query', 'Send parameters as JSON.')
        check(/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? ''), 'expected_json', 'Send application/json.', 415)
        check(Number(req.headers['content-length'] ?? 0) <= MAX_BYTES, 'body_too_large', 'Request exceeds 128 KiB.', 413)
        args = await parseBody(req)
      } else args = queryOf(url.searchParams)
      const signal = AbortSignal.any([abort.signal, active.controller.signal, AbortSignal.timeout(55000)])
      const body = await this.invoke(url.pathname.slice(4), args, { source: 'external', signal })
      respond(res, 200, body)
    } catch (e) {
      const { status, body } = failure(e)
      respond(res, status, body)
    } finally { if (admitted) this.busy-- }
  }
}
