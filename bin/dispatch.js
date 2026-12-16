#!/usr/bin/env node
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { readEndpoint } from '../src/storage.js'
import { parseBody, record } from '../src/common.js'
import { routes } from '../src/protocol.js'

const [, , action = 'capabilities', json = '{}'] = process.argv
if (['--help','-h','help'].includes(action)) {
  console.log('dsh-dispatch ' + Object.keys(routes).map(p => p.slice(4)).join('|') + ' [JSON or - for stdin]\n' +
    'Use DSH_PROFILE (default desktop), DSH_HOME or DSH_DISPATCH_ENDPOINT (path to endpoint.json).')
  process.exit(0)
}
try {
  const descriptor = resolve(process.env.DSH_DISPATCH_ENDPOINT ??
    join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'profiles', process.env.DSH_PROFILE ?? 'desktop',
      'dispatch-bridge', 'endpoint.json'))
  const { info, token } = await readEndpoint(descriptor)
  const path = '/v1/' + action
  const method = Object.hasOwn(routes, path) && routes[path]
  if (!method) throw Error('Unsupported operation. Use --help.')
  const url = new URL(info.baseURL + path)
  const args = json === '-' ? await parseBody(process.stdin) : record(JSON.parse(json))
  if (method === 'GET') for (const [key,value] of Object.entries(args)) url.searchParams.set(key, String(value))
  const result = await fetch(url, { method, redirect: 'error', signal: AbortSignal.timeout(55000),
    headers: { 'X-Task-Bridge-Token': token, 'content-type': 'application/json' },
    ...(method === 'POST' ? { body: JSON.stringify(args) } : {}) })
  console.log(JSON.stringify(await result.json(), null, 2))
  if (!result.ok) process.exitCode = 1
} catch {
  console.error('Cannot dispatch. Verify the profile, bridge switch, local descriptor and JSON. Check pending receipts before retrying.')
  process.exitCode = 1
}
