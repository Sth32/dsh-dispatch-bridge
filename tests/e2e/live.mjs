// Hold a synthetic response until the native inbox has both kinds of work.
// No timer races: the test releases the first step after asserting the queues.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { replyFor, until } from './fixture.mjs'
import { checkReply } from './bridge.mjs'

const gate = new Map()
const markerFor = name => 'dispatchcheck-' + name + '-' + randomUUID()

export async function modelStep({marker, title}) {
  const latch = gate.get(marker)
  if (title || !latch || latch.started) return
  latch.started = true
  await latch.promise
  return latch.action
}

async function blockedTurn(bridge, sessionId, action, test) {
  const text = markerFor('hold')
  const latch = { ...Promise.withResolvers(), action, started:false }
  gate.set(text, latch)
  try {
    const receipt = await bridge.call('send', {sessionId, text, mode:'queue'})
    await until(() => latch.started, 'synthetic model reached its held turn')
    const active = await bridge.call('progress', {sessionId, messageId:receipt.messageId})
    assert.equal(active.status, 'running')
    assert.equal(active.targetTurn, active.turn)
    assert.equal(active.receipt.state, 'running')
    await test(active)
    return active
  } finally {
    latch.resolve()
    gate.delete(text)
  }
}

export async function checkTurns(bridge, sessionId, otherId, get) {
  const {call} = bridge
  const steering = markerFor('extra')
  const queued = markerFor('later')
  const stale = markerFor('stale')
  let current, next
  const active = await blockedTurn(bridge, sessionId,
    {name:'dispatch_list', args:{filter:sessionId}}, async ({turn}) => {
      const both = {sessionIds:sessionId + ',' + otherId, timeoutMs:100}
      const waiting = await call('wait', {...both, mode:'all'})
      assert.ok(waiting.timedOut && !waiting.done)
      const ready = await call('wait', {...both, mode:'any'})
      assert.ok(!ready.timedOut && ready.done)
      assert.deepEqual(ready.sessions.map(s => s.done), [false, true])
      const missing = await call('send', {sessionId, mode:'steer', text:stale}, 409)
      assert.equal(missing.code, 'target_turn_required')
      const mismatch = await call('send', {sessionId, mode:'steer', text:stale, expectedTurn:turn+1}, 409)
      assert.equal(mismatch.code, 'stale_turn')
      current = await call('send', {sessionId, mode:'steer', text:steering, expectedTurn:turn})
      assert.equal(current.delivered, 'next-step')
      next = await call('send', {sessionId, mode:'queue', text:queued})
      assert.equal(next.delivered, 'next-turn')
      const pending = await call('progress', {sessionId})
      assert.deepEqual(pending.queueDepth, {nextStep:1, nextTurn:1})
    })
  const done = await call('wait', {sessionId, messageId:next.messageId, timeoutMs:9000})
  assert.ok(done.done && !done.timedOut, 'queued message completes')
  const followup = await checkReply(bridge, sessionId, next.messageId, queued, '[External dispatch] ')
  assert.equal(followup.targetTurn, active.turn + 1)
  const same = await call('progress', {sessionId, messageId:current.messageId})
  assert.equal(same.targetTurn, active.turn, 'steer delivered on the original turn, not the next one')
  assert.equal(same.receipt.state, 'completed')
  assert.equal(same.lastReply, replyFor(steering), 'readback for previous turn never returns newer reply')
  const ledger = (await call('progress', {sessionId})).events
  assert.equal(ledger.filter(row => row.messageId === current.messageId).length, 1)
  assert.ok(!ledger.some(row => row.text?.includes(stale)))
  console.log('PASS live turn: stale steer refused, next-step vs next-turn, any/all and original receipt after newer reply')

  // Stop through the authenticated GUI. This is not a loopback API method.
  const kept = markerFor('keep')
  const abandoned = markerFor('abandoned')
  let dropped
  const interrupted = await blockedTurn(bridge, sessionId, 'Not expected', async ({turn, receipt}) => {
    dropped = await call('send', {sessionId, mode:'steer', text:abandoned, expectedTurn:turn})
    next = await call('send', {sessionId, mode:'queue', text:kept})
    assert.deepEqual((await call('progress', {sessionId})).queueDepth, {nextTurn:1, nextStep:1})
    await get('refresh').click()
    await get('stop').click()
    const stillActive = await call('progress', {sessionId, messageId:receipt.messageId})
    assert.equal(stillActive.turn, turn)
    assert.equal(stillActive.status, 'running')
    await get('confirm-stop').click()
    await until(async () => (await call('progress', {sessionId, messageId:receipt.messageId})).receipt.state === 'canceled',
      'cancel took effect before releasing held response')
  })
  // DSH preserves pending inbox items, not a wake-up: the stopped driver
  // remains idle until a subsequent message explicitly reactivates it.
  const pending = await until(async () => {
    const row = await call('progress', {sessionId, messageId:next.messageId})
    return row.status === 'idle' && row
  }, 'idle after cancel')
  assert.equal(pending.queueDepth.nextTurn, 1)
  assert.equal(pending.queueDepth.nextStep, 0, 'canceled turn must not leak its steer to the next turn')
  assert.equal((await call('progress', {sessionId,messageId:dropped.messageId})).receipt.state, 'canceled')
  assert.equal(pending.receipt.state, 'queued')
  assert.equal((await call('wait', {sessionId, timeoutMs:100})).done, false, 'idle with backlog is not done')
  const wake = markerFor('wake')
  const resumed = await call('send', {sessionId, mode:'queue', text:wake})
  await checkReply(bridge, sessionId, resumed.messageId, wake, '[External dispatch] ')
  const preserved = await call('progress', {sessionId, messageId:next.messageId})
  assert.equal(preserved.targetTurn, interrupted.turn + 1)
  assert.equal(preserved.receipt.state, 'completed')
  const rows = (await call('progress', {sessionId})).events
  assert.ok(!rows.some(row => row.messageId === dropped.messageId || row.text?.includes(abandoned)))
  const retained = rows.filter(row => row.messageId === next.messageId)
  assert.equal(retained.length, 1)
  assert.equal(retained[0].text, '[External dispatch] ' + kept)
  assert.ok(retained[0].seq < rows.find(row => row.messageId === resumed.messageId).seq)
  console.log('PASS GUI stop requires confirmation, cancels unconsumed steer, keeps queue and resumes on new input')
}
