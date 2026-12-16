// Exercise an installed package through its discovery file; no test-only API shortcuts.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { until, replyFor, seedPrompt } from './fixture.mjs'

const getRoutes = ['capabilities', 'list', 'progress', 'wait', 'models']
const postRoutes = ['send', 'spawn']
const routes = [...getRoutes, ...postRoutes]

export const endpointPath = profile => join(profile, 'dispatch-bridge', 'endpoint.json')

export async function discover(profile, priorInstance) {
  const file = endpointPath(profile)
  const descriptor = await until(() => {
    if (!existsSync(file)) return false
    const current = JSON.parse(readFileSync(file, 'utf8'))
    return current.instance !== priorInstance && current
  }, 'new loopback descriptor')
  const { baseURL, instance, tokenFile } = descriptor
  assert.match(baseURL, /^http:\/\/127\.0\.0\.1:\d+$/)
  assert.equal(tokenFile, join(profile, 'dispatch-bridge', 'token'))
  if (process.platform !== 'win32') {
    for (const path of [file, tokenFile]) assert.equal(statSync(path).mode & 0o077, 0)
  }
  const secret = readFileSync(tokenFile, 'utf8').trim()
  assert.ok(/^[a-f0-9]{64}$/.test(secret), 'invalid fixture token format')
  async function call(route, args = {}, expected = 200, auth = 'valid') {
    const method = postRoutes.includes(route) ? 'POST' : 'GET'
    const url = new URL('/v1/' + route, baseURL)
    const headers = {}
    const options = { method, headers, redirect: 'error', signal: AbortSignal.timeout(12000) }
    if (auth === 'valid') headers['X-Task-Bridge-Token'] = secret
    if (auth === 'invalid') headers['X-Task-Bridge-Token'] = '0'.repeat(64)
    if (method === 'POST') {
      headers['Content-Type'] = 'application/json'
      options.body = JSON.stringify(args)
    } else url.search = new URLSearchParams(args)
    const response = await fetch(url, options)
    assert.match(response.headers.get('content-type') || '', /^application\/json/)
    const result = await response.json()
    assert.equal(response.status, expected, method + ' ' + route + ': ' + (result.code || response.status))
    assert.equal(result.ok, expected === 200, route)
    return result
  }
  return { instance, baseURL, call }
}

export async function assertAuth({call}, sessionId) {
  const caps = await call('capabilities')
  assert.equal(caps.protocolVersion, 1)
  const userRows = async () => (await call('progress', {sessionId})).events.filter(row => row.type === 'user/message')
  // DSH may add its own startup context as user/message blocks. Compare the actual ledger.
  const before = await userRows()
  assert.ok(before.some(row => row.text === seedPrompt), 'native seed is present')
  const previous = await call('list')
  for (const route of routes) {
    assert.ok(caps.endpoints.includes('/v1/' + route), route + ' not advertised')
    const payload = route === 'spawn' ? {prompt:'denied-spawn'} :
      route === 'send' ? {sessionId, text:'denied-send'} :
        ['progress','wait'].includes(route) ? {sessionId} : {}
    for (const auth of ['missing', 'invalid']) {
      const error = await call(route, payload, 401, auth)
      assert.equal(error.code, 'unauthorized')
    }
  }
  assert.deepEqual(await userRows(), before, 'no unauthorized messages')
  assert.equal((await call('list')).total, previous.total, 'no unauthorized spawn')
  console.log('PASS all seven routes reject missing & invalid tokens with JSON 401; seed unchanged')
}

export async function checkReply({call}, sessionId, messageId, text, prefix = '') {
  const args = { sessionId, ...(messageId && {messageId}) }
  const view = await until(async () => {
    const row = await call('progress', args)
    return row.lastReply === replyFor(text) && row.status === 'idle' && row
  }, 'target reply for ' + text)
  if (messageId) {
    assert.equal(view.receipt.messageId, messageId)
    assert.equal(view.receipt.state, 'completed')
  }
  const snapshot = await call('progress', {sessionId})
  const matches = snapshot.events.filter(row => row.type === 'user/message' && row.text === prefix + text)
  assert.equal(matches.length, 1, 'exactly one matching message on target')
  if (messageId) assert.equal(matches[0].messageId, messageId)
  assert.ok(snapshot.events.some(row => row.type === 'assistant/message' && row.text === replyFor(text)))
  const delta = await call('progress', {sessionId, cursor:snapshot.cursor})
  assert.deepEqual(delta.events, [], 'cursor should return only new events')
  return view
}

export async function exerciseExternal(bridge, sessionId, requests) {
  const {call} = bridge
  const catalog = await call('models')
  assert.ok(catalog.models.some(m => m.provider === 'fixture' && m.model === 'review' && m.efforts.includes('high')))
  const list = await call('list', {filter:sessionId})
  assert.deepEqual(list.sessions.map(item => item.sessionId), [sessionId])
  const payload = { sessionId, requestId:randomUUID(), mode:'queue', text:'dispatchcheck-external-' + randomUUID() }
  const first = await call('send', payload)
  assert.ok(first.messageId, 'missing dispatch id')
  assert.equal(first.sessionId, sessionId)
  const retry = await call('send', payload)
  assert.equal(retry.messageId, first.messageId)
  assert.equal(retry.replayed, true)
  const conflict = await call('send', {...payload, text:'conflicting request'}, 409)
  assert.equal(conflict.code, 'request_conflict')
  const wait = await call('wait', {sessionId, messageId:first.messageId, timeoutMs:8000})
  assert.ok(wait.done && !wait.timedOut)
  await checkReply(bridge, sessionId, first.messageId, payload.text, '[External dispatch] ')
  const stale = await call('send', {sessionId, text:'no open turn', mode:'steer', expectedTurn:1}, 409)
  assert.equal(stale.code,'not_running')
  const records = requests.filter(row => !row.title && row.marker === payload.text)
  assert.equal(records.length, 1)
  assert.equal(records[0].model, 'general')
  console.log('PASS existing-session queue, duplicate replay, conflict lock, wait, cursor and exact target readback')
  return {payload, first}
}

export async function spawnExternal(bridge, workspace) {
  const request = {requestId:randomUUID(), title:'接口兼容性检查', team:'服务端',
    prompt:'dispatchcheck-spawn-' + randomUUID(), workspaceId:workspace}
  const receipt = await bridge.call('spawn', request)
  const replay = await bridge.call('spawn', request)
  assert.equal(replay.sessionId, receipt.sessionId)
  assert.equal(replay.replayed,true)
  const result = await checkReply(bridge, receipt.sessionId, receipt.messageId, request.prompt, '[External dispatch] ')
  assert.equal(result.title, request.title)
  assert.equal(result.team, request.team)
  assert.equal(result.workspaceId, workspace)
  assert.equal(result.model,'general', 'no explicit model should use host default')
  console.log('PASS external spawn to a registered workspace with replay, title and host default')
  return receipt
}
