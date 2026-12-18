import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defaults } from '../src/common.js'
import { Dispatch } from '../src/service.js'

export async function environment(t, overrides = {}) {
  const root = await mkdtemp(join(tmpdir(), 'dispatch-tests-'))
  const config = { ...defaults, bridgeEnabled: true, ...overrides }
  const spaces = []
  const agents = new Map()
  const registered = new Map()
  const questions = []
  const hooks = new Map()
  let selected
  const serviceDefaults = { provider: 'fixture', model: 'regular' }
  const ctx = {
    profileContext: { dir: root },
    workspaceRegistry: { list: () => spaces, archivedSessionIds: [] },
    agents: { get: sid => agents.get(sid), turnBoundaryOf: session => session.boundary },
    sessionQuery: {
      async observeSession(sid) {
        const a = agents.get(sid)
        return { data: { readEvents: async () => a.events }, projections: { values: a.projections },
          [Symbol.dispose]() { a.disposals++ } }
      }
    },
    sessionController: {
      async list() {
        return { items: [...agents.values()].map(a => ({
          sessionId: a.id, cwd: a.session.header.cwd, projections: { values: a.projections },
          running: a.status === 'running', origin: a.session.header.origin
        })) }
      },
      async resolveAgent(sid) { return { agent: agents.get(sid) } },
      async create({ sessionId, workspaceId, cwd }) {
        const target = spaces.find(s => s.id === workspaceId)
        const a = add(sessionId, target?.path ?? cwd)
        if (target) await target.attachSession(a.id)
        return { sessionId: a.id }
      },
      async rename({sessionId, title}) { agents.get(sessionId).projections.title = title; return { title } },
      cancel({ sessionId }) { end(agents.get(sessionId), 'aborted') },
      selectModel() { throw Error('Never mutate global default.') }
    },
    agentDefaultModel: { currentSelection: () => serviceDefaults },
    llm: {
      listProviders() { return [{id:'fixture'}, {id:'unavailable'}] },
      async listModels(provider) {
        if (provider !== 'fixture') throw Error('secret upstream info')
        return [{ id:'regular', name:'Regular' }, {id:'review'}, {id:'broken'}]
      },
      async resolveModelInfo(provider, model) {
        if (model === 'broken') throw Error('secret upstream info')
        return { reasoning: { efforts: model === 'review' ? [{id:'high'}] : [] } }
      },
      async isModelInCatalog(provider, model) { return provider === 'fixture' && ['regular','review'].includes(model) },
      async resolveCallConfig(selection) { return { ...selection } }
    },
    tools: { register(tool) { registered.set(tool.name, tool) } },
    commands: { register(command) { registered.set('/' + command.name, command) } },
    userQuestions: { async ask({questions: [q]}) {
      questions.push(q)
      return { answers: [{ id:q.id, selected: selected ? selected(q) : [] }] }
    } },
    on(name, fn) { hooks.set(name, fn) },
    get(name) { return this[name] },
    inject(names, cb) { cb(this) }
  }
  let service = new Dispatch(ctx, () => config)
  await service.ready()
  t.after(async () => { await service.dispose(); await rm(root, {recursive:true,force:true}) })
  function add(sid = randomUUID(), cwd = root) {
    let model = serviceDefaults
    const a = {
      id: sid, status: 'idle', session: { id:sid, header: { cwd }, boundary: {lastTurn:0,openTurnStartSeq:null} },
      projections: { title: 'Fixture' }, inbox: { nextTurn: [], nextStep: [] }, events: [], disposals:0,
      model: { current: () => model, select: next => { model = next } },
      followup(message) { enqueue(a, message, false) }, steer(message) { enqueue(a, message, true) }
    }
    a.inbox.remove = id => {
      for (const [target, queue] of [['next-turn', a.inbox.nextTurn], ['next-step', a.inbox.nextStep]]) {
        const index = queue.findIndex(m => m.id === id)
        if (index < 0) continue
        const [message] = queue.splice(index, 1)
        emit(a,'agent/inbox/spliced',{target,start:index,removedCount:1,inserted:[],outcome:'canceled'})
        service.discarded({agent:a,message})
        return true
      }
      return false
    }
    agents.set(sid, a)
    return a
  }
  function emit(a, type, data) {
    const e = {seq:a.events.length + 1, type, data}
    a.events.push(e)
    service.onEvent(a.session, e)
  }
  function enqueue(a, m, steer) {
    const queue = steer ? a.inbox.nextStep : a.inbox.nextTurn
    emit(a, 'agent/inbox/spliced', { target:steer?'next-step':'next-turn', start:queue.length, inserted:[m] })
    queue.push(m)
  }
  function begin(a) {
    a.status = 'running'
    a.session.boundary.openTurnStartSeq = a.events.length + 1
    emit(a,'turn/start',{ turn:++a.session.boundary.lastTurn })
  }
  function claim(a, steer = false) {
    const queue = steer ? a.inbox.nextStep : a.inbox.nextTurn, message = queue.shift()
    emit(a,'agent/inbox/spliced',{target:steer?'next-step':'next-turn',start:0,inserted:[],removedCount:1})
    emit(a,'user/message',message)
    return message
  }
  function reply(a, text) {
    emit(a,'assistant/message',{turn:a.session.boundary.lastTurn,
      message:{ id:randomUUID(), content: [{type:'reasoning',text:'sensitive'}, {type:'text',text}] }})
  }
  function end(a, kind = 'completed') {
    a.status = 'idle'
    a.session.boundary.openTurnStartSeq = null
    emit(a, 'turn/end', { turn:a.session.boundary.lastTurn, reason:{kind} })
  }
  async function workspace(name) {
    const path = join(root,name)
    await mkdir(path,{recursive:true})
    const w = { id:randomUUID(), title:name, path, sessionIds:[],
      async attachSession(sid) {
        if (agents.get(sid).session.header.cwd !== path) throw Error('wrong cwd')
        if (!this.sessionIds.includes(sid)) this.sessionIds.push(sid)
      },
      async detachSession(sid) { this.sessionIds = this.sessionIds.filter(s => s !== sid) }
    }
    spaces.push(w)
    return w
  }
  return { ctx, config, hooks, add, begin, claim, end, reply, workspace, root, agents, questions, registered,
    consent(fn) { selected = fn }, get service() { return service },
    invoke(action, args, actor = { source:'external' }) { return service.invoke(action,args,actor) },
    async restart() {
      await service.dispose()
      service = new Dispatch(ctx, () => config)
      await service.ready()
    }
  }
}
