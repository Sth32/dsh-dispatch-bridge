import { randomUUID } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import { homedir } from 'node:os'
import { isAbsolute } from 'node:path'
import { realpath } from 'node:fs/promises'
import { check, DispatchError, fingerprint, id, integer, limits, record, string } from './common.js'
import { bool, capabilities, finalState, inspect, terminal, waitArgs, visibleText } from './protocol.js'
import { Journal, publicReceipt } from './storage.js'

const depths = agent => ({
  nextTurn: agent?.inbox?.nextTurn?.length ?? 0, nextStep: agent?.inbox?.nextStep?.length ?? 0
})
const signalFor = actor => actor.signal ?? AbortSignal.timeout(55000)
const defaultMode = arg => arg.mode ?? 'queue'
const cleanTitle = str => str.replace(/\s+/gu, ' ').trim()
const extras = p => {
  const todoItems = Array.isArray(p.todos) ? p.todos : null
  const goal = p.goal?.goal
  return {
    todos: todoItems ? { completed: todoItems.filter(t => t.status === 'completed').length, total: todoItems.length } : null,
    goal: goal ? { phase: goal.phase, objective: goal.objective, roundsStarted: p.goal.roundsStarted } : null
  }
}
const truthy = value => typeof value === 'string' && value.trim().length > 0

// Match DSH's immutable UserMessage wire shape without installing a second
// copy of the host runtime. Relays never impersonate a human RPC.
export function messageFor(actor, messageId, text, reference) {
  const source = actor.caller ? { kind: 'agent-message', form: 'relay', senderSessionId: actor.caller.id }
    : actor.source === 'external' ? { kind: 'dispatch-bridge', form: 'relay' } : { kind: 'user', rpcId: messageId }
  const prefix = actor.caller ? 'Session ' + actor.caller.id + ' sent a message: '
    : actor.source === 'external' ? '[External dispatch] ' : ''
  const content = [prefix, reference && 'Reference: ' + reference + '\n', text]
    .filter(Boolean).map(value => Object.freeze({ type: 'text', text: value }))
  return Object.freeze({ id: messageId, role: 'user', content: Object.freeze(content), source: Object.freeze(source) })
}

export class Dispatch {
  constructor(ctx, config) {
    this.ctx = ctx
    this.config = config
    this.journal = new Journal(ctx.profileContext.dir)
    this.flights = new Map()
    this.spawns = []
    this.reservedIds = new Set()
    this.logIds = new WeakMap()
    this.cuts = new Map()
    this.updates = new EventEmitter().setMaxListeners(100)
    this.stopping = new AbortController()
    this.changed = false
    this.filesError = false
  }
  async ready() {
    try { await this.journal.ready }
    catch { throw new DispatchError('storage_unavailable', 'Check dispatch-bridge profile directory and owner permissions.', 503) }
  }
  async dispose() {
    this.stopping.abort()
    this.cuts.clear()
    clearTimeout(this.timer)
    await Promise.allSettled([...this.flights.values()].map(f => f.promise))
    if (this.changed) await this.journal.flush().catch(() => {})
  }
  active(actor) {
    check(this.config().enabled && !this.stopping.signal.aborted, 'disabled', 'Dispatch is disabled.', 503)
    if (actor.source === 'external') check(this.config().bridgeEnabled, 'disabled', 'Bridge is disabled.', 503)
    if (actor.caller) check(this.ctx.agents.get(actor.caller.id) === actor.caller && !this.archived(actor.caller.id),
      'caller_changed', 'The originating session is no longer active.', 403)
    actor.signal?.throwIfAborted()
  }
  touch() {
    this.changed = true
    if (this.timer || this.stopping.signal.aborted) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.changed = false
      this.journal.flush().catch(() => { this.filesError = true })
    }, 150)
    this.timer.unref()
  }
  hasRow(sid, mid) {
    return this.journal.recent(512).find(r => r.sessionId === sid && (!mid || mid === r.messageId))
  }
  onEvent(session, event) {
    const { type, data } = event
    if (!['turn/start','turn/end','assistant/message','user/message','agent/inbox/spliced'].includes(type)) return
    const sid = session.id
    this.updates.emit('change', sid)
    for (const row of this.journal.rows.values()) {
      if (row.sessionId !== sid || terminal(row.state)) continue
      if (type === 'turn/end' && row.mode === 'steer' && row.expectedTurn === data.turn) {
        const agent = this.ctx.agents.get(sid)
        // DSH returns unconsumed claims to next-turn before turn/end. Cancel
        // only the exact steer still in either queue; preserve all other input.
        // session-store forbids reentrant appends. This microtask precedes
        // the native driver's await turn() continuation on DSH 0.3.
        if (agent && [agent.inbox.nextStep, agent.inbox.nextTurn].some(q => q.some(m => m.id === row.messageId))) {
          queueMicrotask(() => {
            try {
              if (agent.inbox.remove(row.messageId)) {
                row.state = 'canceled'
                row.reason = 'turn_closed'
                row.finishedAt = Date.now()
                this.report(row)
              } else if (!terminal(row.state)) row.state = 'uncertain'
            } catch {
              row.state = 'uncertain'
              row.reason = 'steer_cleanup_failed'
            }
            this.touch()
            this.updates.emit('change', sid)
          })
          continue
        }
      }
      if (type === 'user/message' && data.id === row.messageId) {
        row.turn = this.ctx.agents.turnBoundaryOf(session).lastTurn
        row.messageSeq = event.seq
        row.state = 'running'
      } else if (type === 'assistant/message' && row.turn === data.turn && visibleText(data.message)) {
        row.state = 'responded'
      } else if (type === 'turn/end' && row.turn === data.turn) {
        row.state = finalState(data.reason.kind)
        row.reason = data.reason.kind
        row.endSeq = event.seq
        row.finishedAt = Date.now()
        this.report(row)
      } else continue
      row.lastSeq = event.seq
      this.touch()
    }
  }
  discarded({ agent, message }) {
    const row = this.hasRow(agent.id, message.id)
    if (!row || terminal(row.state)) return
    row.state = 'canceled'
    row.reason = 'discarded'
    this.touch()
    this.updates.emit('change', agent.id)
  }
  report(row) {
    // A status-only notification to the initiating session. Results remain
    // untrusted data, not a new human instruction or executable prompt.
    if (!row.reportTo || row.reported || !this.config().enabled) return
    const agent = this.ctx.agents.get(row.reportTo)
    if (!agent || this.archived(agent.id)) return
    try {
      agent.followup(messageFor({ caller: { id: row.sessionId } }, randomUUID(),
        'Dispatch receipt ' + row.messageId + ': ' + row.state + '. Read dispatch_progress for the result.'))
      row.reported = true
    } catch { row.reported = false }
  }
  archived(sid) { return this.ctx.workspaceRegistry.archivedSessionIds.includes(sid) }
  workspaces() { return this.ctx.workspaceRegistry.list() }
  boundary(agent) { return this.ctx.agents.turnBoundaryOf(agent.session) }
  async sessions(actor) {
    const { items } = await this.ctx.sessionController.list({}, signalFor(actor))
    const registry = this.workspaces()
    const spaces = new Map(registry.flatMap(w => w.sessionIds.map(sid => [sid, w.id])))
    const archived = new Set(this.ctx.workspaceRegistry.archivedSessionIds)
    const metadata = new Map()
    for (const row of this.journal.rows.values()) if (row.kind === 'spawn') metadata.set(row.sessionId, row)
    return items.filter(item => !archived.has(item.sessionId)).map(item => {
      const sid = item.sessionId
      const agent = this.ctx.agents.get(sid)
      const p = item.projections?.values ?? {}
      const meta = metadata.get(sid)
      const model = agent?.model.current() ?? p.modelSelection?.next ?? p.modelSelection?.lastUsed
      const title = typeof p.title === 'string' ? p.title : p.title?.title
      return {
        sessionId: sid, title: title || meta?.title || '', workspaceId: spaces.get(sid),
        ...extras(p), spawnedBy: meta?.caller, externalRef: meta?.externalRef, correlationId: meta?.correlationId,
        depth: meta?.depth ?? 0, origin: item.origin, cwd: item.cwd ?? '', team: meta?.team, parentSessionId: item.parentSessionId,
        status: agent?.status ?? (item.running ? 'running' : 'idle'), updatedAt: item.updatedAt,
        turn: agent ? this.boundary(agent).lastTurn : p.turnBoundary?.lastTurn ?? 0,
        queueDepth: agent ? depths(agent) : { nextTurn: p.inbox?.['next-turn']?.length ?? 0,
          nextStep: p.inbox?.['next-step']?.length ?? 0 },
        provider: model?.provider, model: model?.model, reasoningEffort: model?.reasoningEffort
      }
    })
  }
  async list(args, actor) {
    const limit = integer(args.limit ?? 50, 'limit', 1, 500)
    const filter = args.filter ? string(args.filter, 'filter', 4096).toLowerCase() : ''
    const include = bool(args.includeSubagents)
    const ungrouped = bool(args.ungrouped)
    const all = (await this.sessions(actor)).filter(s =>
      (include || s.origin !== 'subagent') && (!ungrouped || !s.workspaceId) &&
      (!args.team || args.team === s.team) && (!args.workspaceId || args.workspaceId === s.workspaceId) &&
      (!filter || filter === 'all' || filter === s.status ||
        [s.title, s.sessionId, s.cwd, s.team].some(f => f?.toLowerCase().includes(filter))))
    return { ok: true, sessions: all.slice(0, limit), total: all.length }
  }
  async models(actor) {
    const { llm } = this.ctx
    const providers = llm.listProviders()
    const groups = await Promise.allSettled(providers.map(provider => llm.listModels(provider.id)))
    const models = groups.flatMap((group, i) => group.status === 'fulfilled' ? group.value.map(m => ({
      provider: providers[i].id, model: m.id, name: m.name ?? m.id, providerName: providers[i].name, efforts: []
    })) : [])
    // listModels intentionally omits reasoning metadata. Resolve exact routes
    // in a bounded pool; a broken route must not hide the rest of its provider.
    const queue = models.values()
    await Promise.all(Array.from({ length: Math.min(models.length, 8) }, async () => {
      for (const route of queue) {
        actor.signal?.throwIfAborted()
        try {
          const info = await llm.resolveModelInfo(route.provider, route.model, actor.signal)
          route.efforts = (info.reasoning?.efforts ?? []).map(e => e.id)
          route.defaultEffort = info.reasoning?.defaultEffort
        } catch { route.unavailable = true }
      }
    }))
    const config = this.config()
    const appDefault = this.ctx.get?.('agentDefaultModel')?.currentSelection?.() ?? null
    const pluginDefault = config.defaultModel ? { provider: config.defaultProvider, model: config.defaultModel, reasoningEffort: config.defaultEffort || undefined } : null
    return { ok: true, appDefault, pluginDefault, models,
      unavailableProviders: providers.filter((_, i) => groups[i].status === 'rejected').map(p => p.id) }
  }
  async selection(args, actor) {
    const config = this.config()
    const explicit = truthy(args.provider) || truthy(args.model)
    const provider = explicit ? args.provider : config.defaultProvider
    const model = explicit ? args.model : config.defaultModel
    const effort = args.reasoningEffort || (!explicit && config.defaultEffort)
    if (!provider && !model && !effort) return {}
    check(truthy(provider) && truthy(model), 'invalid_model', 'Specify both provider and model.')
    const selection = { provider, model, ...(effort ? { reasoningEffort: string(effort, 'reasoningEffort', 80) } : {}) }
    try {
      const llm = this.ctx.llm
      check(await llm.isModelInCatalog(provider, model), 'unknown_model', 'Unknown provider/model.')
      const info = await llm.resolveModelInfo(provider, model, actor.signal)
      const expected = effort || info.reasoning?.defaultEffort
      if (expected) check(info.reasoning?.efforts?.some(e => e.id === expected),
        'invalid_effort', 'Unsupported reasoning effort.')
      await llm.resolveCallConfig(selection, actor.signal)
      return { selection, modelSource: explicit ? 'explicit' : 'plugin-default' }
    } catch (e) {
      if (e instanceof DispatchError) throw e
      throw new DispatchError('model_unavailable', 'Cannot resolve this model or effort.', 422)
    }
  }
  async placement(args, actor) {
    const entries = this.workspaces()
    if (args.workspaceId) {
      const match = entries.find(w => w.id === args.workspaceId)
      check(match && (!args.cwd || args.cwd === match.path), 'invalid_workspace', 'Choose a registered workspace.')
      return { workspaceId: match.id }
    }
    const cwd = args.cwd || this.config().defaultCwd || actor.caller?.session.header.cwd || homedir()
    check(isAbsolute(string(cwd, 'cwd', 4096)), 'invalid_cwd', 'An absolute workspace path is required.')
    const canonical = await realpath(cwd).catch(() => null)
    check(canonical, 'invalid_cwd', 'Working directory unavailable.')
    for (const w of entries) {
      if (w.path === cwd || await realpath(w.path).catch(() => null) === canonical) return { workspaceId: w.id }
    }
    check(cwd === homedir() || cwd === actor.caller?.session.header.cwd, 'unregistered_workspace',
      'Register this directory as a DSH workspace first.', 403)
    return { cwd }
  }
  async setup(args, actor) {
    const prompt = string(args.prompt, 'prompt', 65536)
    // The journal records the display title. Never derive it from a private prompt.
    const title = cleanTitle(string(args.title ?? '派单 · ' + randomUUID().slice(0, 8), 'title', 120))
    const team = args.team ? string(args.team, 'team', 80) : undefined
    const externalRef = args.externalRef ? string(args.externalRef, 'externalRef') : undefined
    const placement = await this.placement(args, actor)
    const { selection, modelSource = 'host-default' } = await this.selection(args, actor)
    return { prompt, title, team, externalRef, placement, selection, modelSource }
  }
  async spawn(args, actor, row) {
    const parent = actor.caller && this.journal.recent(512).find(r => r.kind === 'spawn' && r.sessionId === actor.caller.id)
    const depth = actor.caller ? (parent?.depth ?? 0) + 1 : 0
    check(depth <= 3, 'depth_exceeded', 'Maximum dispatch nesting depth is 3.', 409)
    const data = await this.setup(args, actor)
    const now = Date.now()
    this.spawns = this.spawns.filter(t => now - t < limits.spawnWindowMs)
    check(this.spawns.length < limits.spawnMaxPerWindow, 'spawn_throttled', 'Too many new sessions.', 429,
      { retryAfterMs: limits.spawnWindowMs - (now - (this.spawns[0] ?? now)) })
    if (args.sessionId) {
      check(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(args.sessionId), 'invalid_sessionId', 'Expected a fresh UUID.')
      const existing = (await this.sessions(actor)).some(s => s.sessionId === args.sessionId)
      check(!existing && !this.archived(args.sessionId), 'existing_session', 'Use send for existing sessions.', 409)
    }
    this.active(actor)
    // Re-check after asynchronous preflight to prevent burst requests racing the quota.
    check(this.spawns.length < limits.spawnMaxPerWindow, 'spawn_throttled', 'Too many new sessions.', 429,
      { retryAfterMs: Math.max(1, limits.spawnWindowMs - (Date.now() - this.spawns[0])) })
    this.spawns.push(now)
    const workspace = this.workspaces().find(w => w.id === data.placement.workspaceId)
    Object.assign(row, { title: data.title, team: data.team, externalRef: data.externalRef,
      correlationId: randomUUID(), modelSource: data.modelSource, depth,
      placement: workspace ? 'workspace' : 'cwd', workspace: workspace ? { id: workspace.id, title: workspace.title } : null })
    const { sessionId } = await this.ctx.sessionController.create({ ...data.placement, sessionId: row.sessionId })
    check(sessionId === row.sessionId, 'identity_mismatch', 'Unexpected session identity.', 409)
    this.active(actor)
    const agent = this.ctx.agents.get(sessionId)
    check(agent && !this.boundary(agent).lastTurn && agent.status === 'idle', 'session_changed', 'New session already active.', 409)
    if (data.selection) agent.model.select(data.selection)
    const renamed = await this.ctx.sessionController.rename({ sessionId, title: data.title })
    row.title = renamed.title ?? data.title
    if (data.selection) {
      const current = agent.model.current()
      check(current?.provider === data.selection.provider && current?.model === data.selection.model &&
        (!data.selection.reasoningEffort || current?.reasoningEffort === data.selection.reasoningEffort),
      'selection_changed', 'The session model changed before dispatch.', 409)
    }
    return { agent, text: data.prompt }
  }
  async send(args, actor, row) {
    const text = string(args.text, 'text', 65536)
    const reference = args.reference ? string(args.reference, 'reference', 2048) : undefined
    this.validateDestination(row.sessionId, actor)
    const resolved = await this.ctx.sessionController.resolveAgent(row.sessionId)
    check(resolved.agent, 'session_unavailable', 'Cannot resume this session.', 404)
    return { agent: resolved.agent, text, reference }
  }
  validateDestination(sid, actor) {
    check(sid !== actor.caller?.id, 'self_dispatch', 'Cannot dispatch to the current session.', 409)
    check(!this.archived(sid), 'archived', 'Unarchive the session first.', 409)
  }
  guardTurn(agent, expected) {
    const boundary = this.boundary(agent)
    check(agent.status === 'running' && boundary.openTurnStartSeq != null,
      'not_running', 'There is no open turn. Queue a new turn instead.', 409)
    check(expected !== undefined, 'target_turn_required', 'Read progress and specify the exact open turn.', 409)
    check(boundary.lastTurn === integer(expected, 'expectedTurn', 1, Number.MAX_SAFE_INTEGER),
      'stale_turn', 'The target moved on. Refresh it before retrying.', 409)
    return boundary.lastTurn
  }
  async write(kind, args, actor) {
    const requestId = id(args.requestId ?? randomUUID(), 'requestId')
    const caller = actor.caller?.id
    const key = fingerprint([actor.source, caller, requestId])
    const digest = fingerprint([kind, args])
    const prior = this.flights.get(key) ?? this.journal.rows.get(key)
    if (prior) {
      check(prior.digest === digest, 'request_conflict', 'This requestId has a different payload.', 409)
      if (prior.promise) return { ...await prior.promise, replayed: true }
      check(prior.delivered, 'delivery_unknown', 'Check progress before retrying.', 409,
        { requestId, sessionId: prior.sessionId, messageId: prior.messageId })
      return { ok: true, ...publicReceipt(prior), replayed: true }
    }
    const mode = kind === 'spawn' ? 'queue' : defaultMode(args)
    check(['queue','steer'].includes(mode), 'invalid_mode', 'Choose queue or steer.')
    const sessionId = kind === 'spawn' && !args.sessionId ? randomUUID() : id(args.sessionId)
    const row = { key, digest, caller, source: actor.source, kind, mode, sessionId, requestId, messageId: randomUUID(),
      state: 'pending', at: Date.now(), ...(caller && bool(args.reportBack, kind === 'spawn') ? { reportTo: caller } : {}) }
    if (kind === 'spawn') {
      check(!this.reservedIds.has(sessionId), 'existing_session', 'Session creation already in progress.', 409)
      this.reservedIds.add(sessionId)
    }
    const promise = this.deliver(row, args, actor)
    this.flights.set(key, { digest, promise })
    try { return await promise } finally {
      this.flights.delete(key)
      if (kind === 'spawn') this.reservedIds.delete(sessionId)
    }
  }
  async deliver(row, args, actor) {
    const spawn = row.kind === 'spawn'
    let attempted = false
    try {
      // Reserve before session creation; a crash never silently repeats an accepted request.
      await this.journal.reserve(row)
      const { agent, text, reference } = spawn ? await this.spawn(args, actor, row) : await this.send(args, actor, row)
      this.active(actor)
      this.validateDestination(row.sessionId, actor)
      check(agent === this.ctx.agents.get(row.sessionId), 'session_changed', 'Target session changed.', 409)
      const depth = depths(agent)
      check(depth.nextTurn + depth.nextStep < this.config().maxQueuePerTask, 'queue_full', 'Session input queue is full.', 429)
      if (spawn) check(agent.status === 'idle' && !this.boundary(agent).lastTurn, 'session_changed', 'New session already active.', 409)
      if (row.mode === 'steer') row.expectedTurn = this.guardTurn(agent, args.expectedTurn)
      else check(args.expectedTurn === undefined, 'invalid_expectedTurn', 'Only steer accepts expectedTurn.')
      const message = messageFor(actor, row.messageId, text, reference)
      // No await between rechecking the exact live turn and its native inbox operation.
      row.state = 'queued'
      attempted = true
      if (row.mode === 'steer') agent.steer(message)
      else agent.followup(message)
      row.delivered = row.mode === 'steer' ? 'next-step' : 'next-turn'
      row.queueDepth = depths(agent)
      const response = { ok: true, ...publicReceipt(row), reportBack: !!row.reportTo }
      await this.journal.flush().catch(() => { this.filesError = true; response.receiptPersistence = 'pending' })
      return response
    } catch (err) {
      if (attempted) {
        row.state = 'uncertain'
        this.touch()
        throw new DispatchError('delivery_unknown', 'Check the message receipt before retrying.', 409,
          { requestId: row.requestId, sessionId: row.sessionId, messageId: row.messageId })
      }
      this.journal.rows.delete(row.key)
      this.touch()
      if (spawn && this.ctx.agents.get(row.sessionId) && !args.sessionId) {
        throw new DispatchError('session_created', 'Session created but no prompt sent. Inspect it before retrying.',
          409, { sessionId: row.sessionId })
      }
      throw err
    }
  }
  async readCut(view, sessionId, mid, cursor, row) {
    // A receipt cannot adopt another session's inherited prefix. Once
    // consumed, the exact user/message seq and turn are the lower bound.
    // Reuse only an identical immutable live cut or persisted revision.
    const agent = this.ctx.agents.get(sessionId)
    let generation = view.revision
    if (view.source === 'live' && agent) {
      if (!this.logIds.has(agent)) this.logIds.set(agent, randomUUID())
      generation = this.logIds.get(agent)
    }
    const cut = Number.isSafeInteger(view.cursor) ? view.cursor : null
    const observed = mid && row && Number.isSafeInteger(row.messageSeq) &&
      Number.isSafeInteger(row.turn) && cut !== null && row.messageSeq <= cut
    const from = Math.max(view.inheritedEventCount ?? 0, observed ? row.messageSeq : 0)
    const to = observed && Number.isSafeInteger(row.endSeq) && row.endSeq <= cut && row.endSeq >= cursor
      ? row.endSeq + 1 : undefined
    const key = generation && cut !== null && JSON.stringify([sessionId, view.source, generation,
      cut, mid, cursor, from, to])
    if (key && this.cuts.has(key)) return this.cuts.get(key)
    const data = inspect(await view.data.readEvents(from, to), mid, cursor, observed ? row.turn : 0)
    if (key && !this.stopping.signal.aborted) {
      if (this.cuts.size >= 12) this.cuts.delete(this.cuts.keys().next().value)
      this.cuts.set(key, data)
    }
    return data
  }
  async progress(args, actor) {
    const sessionId = id(args.sessionId)
    const mid = args.messageId ? id(args.messageId, 'messageId') : undefined
    const cursor = integer(args.cursor ?? 0, 'cursor', 0, Number.MAX_SAFE_INTEGER)
    const session = (await this.sessions(actor)).find(s => s.sessionId === sessionId)
    check(session, 'not_found', 'No visible session with this ID.', 404)
    const view = await this.ctx.sessionQuery.observeSession(sessionId, { signal: actor.signal })
    try {
      const row = this.hasRow(sessionId, mid)
      const p = view.projections?.values ?? {}
      const data = await this.readCut(view, sessionId, mid, cursor, row)
      if (mid) {
        check(row || data.state, 'message_not_found', 'No message with this ID in this session.', 404)
        if (row && data.state && data.state !== row.state && !terminal(row.state) &&
            !(row.lastSeq > view.cursor)) {
          row.state = data.state
          row.turn = data.targetTurn
          this.touch()
        }
      }
      return { ok: true, ...session, ...extras(p), todoItems: p.todos ?? [], ...data, receipt: publicReceipt(row) }
    } finally { view[Symbol.dispose]() }
  }
  async wait(args, actor) {
    const { ids, mode, timeoutMs } = waitArgs(args)
    const start = Date.now()
    if (args.messageId) {
      const row = this.hasRow(ids[0], args.messageId)
      // Reconcile a persisted, nonterminal receipt after a plugin reload.
      if (row && !terminal(row.state)) await this.progress({ sessionId: ids[0], messageId: args.messageId }, actor)
    }
    const signal = AbortSignal.any([signalFor(actor), this.stopping.signal])
    let result
    while (true) {
      signal.throwIfAborted()
      const list = await this.sessions({ ...actor, signal })
      const items = new Map(list.map(s => [s.sessionId, s]))
      const sessions = ids.map(sid => {
        const s = items.get(sid)
        check(s, 'not_found', 'A session is unavailable.', 404)
        const row = this.hasRow(sid, args.messageId)
        if (args.messageId) check(row, 'message_not_found', 'Receipt not found.', 404)
        const done = args.messageId ? terminal(row.state) : s.status === 'idle' && !s.queueDepth.nextTurn && !s.queueDepth.nextStep
        return { ...s, receipt: publicReceipt(row), done }
      })
      const done = mode === 'any' ? sessions.some(s => s.done) : sessions.every(s => s.done)
      const remaining = timeoutMs - (Date.now() - start)
      result = { ok: true, mode, sessions, done, timedOut: !done && remaining <= 0, elapsedMs: Date.now() - start }
      if (done || remaining <= 0) return result
      const idle = AbortSignal.timeout(Math.min(remaining, 1500))
      try { await once(this.updates, 'change', { signal: AbortSignal.any([idle, signal]) }) }
      catch { signal.throwIfAborted() }
    }
  }
  async invoke(action, args = {}, actor = { source: 'ui' }) {
    this.active(actor)
    record(args)
    if (action === 'capabilities') return capabilities()
    await this.ready()
    this.active(actor)
    switch (action) {
      case 'history': {
        check(actor.source === 'ui', 'owner_only', 'Use the authenticated DSH interface.', 403)
        const limit = integer(args.limit ?? 30, 'limit', 1, 512)
        return { ok: true, receipts: this.journal.recent(limit).map(publicReceipt), total: this.journal.rows.size }
      }
      case 'workspace': return { ok: true, workspaces: this.workspaces().map(({ id, title, path }) => ({ id, title, path })) }
      case 'models': return this.models(actor)
      case 'list': return this.list(args, actor)
      case 'progress': return this.progress(args, actor)
      case 'wait': return this.wait(args, actor)
      case 'send': case 'spawn': return this.write(action, args, actor)
      case 'cancel': {
        const sessionId = id(args.sessionId)
        this.validateDestination(sessionId, actor)
        const agent = this.ctx.agents.get(sessionId)
        check(agent && args.expectedTurn !== undefined, 'target_turn_required', 'Confirm the active turn number.', 409)
        const turn = this.guardTurn(agent, args.expectedTurn)
        this.ctx.sessionController.cancel({ sessionId })
        return { ok: true, sessionId, turn, cancelRequested: true, keepInbox: true }
      }
      default: throw new DispatchError('not_found', 'Unknown operation.', 404)
    }
  }
}
