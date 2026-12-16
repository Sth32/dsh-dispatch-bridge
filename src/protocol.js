import { check, version, limits, id, integer, string } from './common.js'

export const routes = {
  '/v1/capabilities': 'GET', '/v1/list': 'GET', '/v1/progress': 'GET',
  '/v1/wait': 'GET', '/v1/models': 'GET', '/v1/send': 'POST', '/v1/spawn': 'POST'
}

export function capabilities() {
  return {
    ok: true, protocolVersion: 1, bridgeVersion: version, coordinatorVersion: version,
    coordinatorEnabled: true, capabilities: { progressCursor: true, requestId: true, expectedTurn: true },
    endpoints: Object.keys(routes), limits, reportBack: false, cwdDefault: 'bridge-config-or-user-home'
  }
}

export function queryOf(params) {
  const args = Object.create(null)
  for (const key of new Set(params.keys())) {
    const values = params.getAll(key)
    if (key === 'sessionId' && values.length > 1) {
      check(!params.has('sessionIds'), 'invalid_sessionIds', 'Use one form of session IDs.')
      args.sessionIds = values
    } else {
      check(values.length === 1, 'duplicate_field', 'Duplicate query field.')
      args[key] = values[0]
    }
  }
  return args
}

export function bool(value, fallback = false) {
  if (value === undefined) return fallback
  check([true,false,'true','false','0','1'].includes(value), 'invalid_boolean', 'Expected a boolean.')
  return value === true || value === 'true' || value === '1'
}

export function visibleText(message) {
  return (message?.content ?? []).filter(b => b.type === 'text').map(b => b.text).join('').slice(0, 16384)
}

export const finalState = reason => reason === 'completed' ? 'completed'
  : reason === 'aborted' ? 'canceled' : 'failed'
export const terminal = state => ['completed','failed','canceled'].includes(state)

export function inspect(events, messageId, cursor = 0, initialTurn = 0) {
  const rows = []
  let reply = '', firstReply = '', activeTurn = initialTurn, targetTurn, state, reason, after = !messageId, latest = 0
  const inbox = { 'next-turn': [], 'next-step': [] }
  for (const event of events) {
    const { data, type, seq } = event
    latest = seq
    if (type === 'turn/start') activeTurn = data.turn
    if (type === 'agent/inbox/spliced' && messageId) {
      const inserted = data.inserted.map(msg => msg.id)
      const removed = inbox[data.target]?.splice(data.start, data.removedCount ?? 0, ...inserted) ?? []
      if (inserted.includes(messageId)) state = 'queued'
      if (removed.includes(messageId)) {
        if (data.outcome === 'canceled') state = 'canceled'
        else { state = 'running'; targetTurn = activeTurn }
      }
    }
    // DSH can also log injected runtime context and approval details as
    // user-role records. Do not export those as another user's messages.
    if (type === 'user/message' && !['user','agent-message','dispatch-bridge'].includes(data.source?.kind)) continue
    if (type === 'user/message' && data.id === messageId) {
      after = true
      targetTurn = activeTurn
      state = 'running'
    }
    if (!after) continue
    if (type === 'assistant/message' && (!messageId || data.turn === targetTurn)) {
      const text = visibleText(data.message)
      if (text) {
        firstReply ||= text
        reply = text
        if (messageId) state = 'responded'
      }
    }
    if (seq > cursor && rows.length < 64 &&
      ['turn/start','turn/end','assistant/message','user/message'].includes(type)) {
      const message = type === 'assistant/message' ? data.message : type === 'user/message' ? data : undefined
      rows.push({ seq, type, turn: data.turn ?? activeTurn,
        ...(message ? { messageId: message.id, text: visibleText(message).slice(0, 2048) } : {}),
        ...(type === 'turn/end' ? { reason: data.reason.kind } : {}) })
    }
    if (type === 'turn/end' && (!messageId || data.turn === targetTurn)) {
      reason = data.reason.kind
      state = finalState(reason)
      if (messageId) after = false
    }
  }
  check(cursor <= latest || cursor === 0, 'invalid_cursor', 'Cursor is past the end of this session.', 409)
  const more = rows.length === 64 && rows.at(-1).seq < latest
  return { events: rows, cursor: more ? rows.at(-1).seq : latest, hasMore: more,
    state, reason, targetTurn, firstReply, lastReply: reply }
}

export function waitArgs(args) {
  const input = args.sessionIds ?? args.sessionId
  const ids = Array.isArray(input) ? input : string(input, 'sessionIds', 6000).split(',')
  check(ids.length > 0 && ids.length <= 32, 'invalid_sessionIds', 'Wait supports 1–32 sessions.')
  const mode = args.mode ?? 'all'
  check(['any','all'].includes(mode), 'invalid_mode', 'Wait mode must be any or all.')
  check(!args.messageId || ids.length === 1, 'invalid_messageId', 'A message receipt requires one session.')
  return { ids: [...new Set(ids.map(s => id(s)))], mode,
    timeoutMs: Math.min(limits.waitMaxMs, integer(args.timeoutMs ?? 30000, 'timeoutMs', 1, 2147483647)) }
}
