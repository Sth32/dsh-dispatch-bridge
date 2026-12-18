// Plugin policy unit tests; the separate real-host GUI test exercises actual approval resolution.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {environment} from './fixture.js'
import {registerTools} from '../src/tools.js'

async function setup(t) {
  const f = await environment(t)
  const caller = f.add(), target = f.add()
  f.begin(target); f.reply(target,'fixture target reply'); f.end(target)
  const state = {mode:'workspace-write', spec:{sandbox:'danger-full-access',approval:'never'},
    outcome:'allowed-once', prompted:0, observed:0}
  f.ctx.permissionPresets = {current(session) { assert.equal(session,caller.session); return state.mode },
    resolve() {return state.spec}}
  f.ctx.approval = {async request() {state.prompted++; return state.outcome}}
  const realObserve = f.ctx.sessionQuery.observeSession.bind(f.ctx.sessionQuery)
  f.ctx.sessionQuery.observeSession = async (...args) => { state.observed++; return realObserve(...args) }
  registerTools(f.ctx,f.service)
  const hook = f.hooks.get('tools/pre-execute'), tool = f.registered.get('dispatch_progress')
  const attempt = (sid=target.id, agent=caller) => ({name:tool.name, definition:tool, callId:'synthetic',
    agent, signal:new AbortController().signal, token:Symbol(), arguments:{sessionId:sid}})
  const pre = (e,other={kind:'allow'}) => hook(e,async()=>other)
  const body = async e => JSON.parse(await tool.execute(e.arguments,e))
  async function through(e, other, guard) {
    const gate = await pre(e,other)
    if (gate.kind==='deny' || gate.kind==='cancel') return gate.kind
    if (gate.kind==='ask') {
      const outcome = await f.ctx.approval.request()
      if (outcome!=='allowed-once') return outcome
    }
    if (guard) return 'guard-denied'
    return body(e)
  }
  return {f,caller,target,state,pre,body,attempt,through}
}

test('restricted native one-shot approval identifies the target; a grant does not carry to the next call',async t=>{
  const {f,target,pre,attempt,through,state} = await setup(t)
  const decision = await pre(attempt())
  assert.equal(decision.kind,'ask')
  assert.match(decision.reason,new RegExp(target.id))
  assert.ok(!decision.reason.includes('fixture target reply'))
  assert.equal((await through(attempt())).lastReply,'fixture target reply')
  state.outcome='rejected'
  assert.equal(await through(attempt()),'rejected')
  assert.equal(state.prompted,2); assert.equal(state.observed,1); assert.equal(f.questions.length,0)
})

test('rejected, cancelled, unavailable and stricter independent host guard never read a target',async t=>{
  const {state,attempt,through} = await setup(t)
  for (const result of ['rejected','cancelled','unavailable']) {
    state.outcome=result
    assert.equal(await through(attempt()),result)
  }
  state.outcome='allowed-once'
  assert.equal(await through(attempt(),undefined,true),'guard-denied')
  assert.equal(state.observed,0)
})

test('only canonical Full access omits our request and never overrules host ask/deny/cancel/guard',async t=>{
  const {state,pre,attempt,through,target} = await setup(t)
  state.mode='danger-full-access'
  assert.equal((await through(attempt())).sessionId,target.id)
  assert.equal(state.prompted,0)
  for (const other of [{kind:'ask',reason:'Additional host policy'}, {kind:'deny',reason:'owner denied'}, {kind:'cancel'}]) {
    assert.deepEqual(await pre(attempt(),other),other)
    state.outcome='rejected'
    assert.equal(await through(attempt(),other),other.kind==='ask'?'rejected':other.kind)
  }
  assert.equal(await through(attempt(),undefined,true),'guard-denied')
  assert.equal(state.observed,1)
  state.spec={sandbox:'workspace-write',approval:'never'}
  assert.equal((await pre(attempt())).kind,'ask','Admin renamed a weaker preset')
  state.spec={sandbox:'danger-full-access',approval:'ask'}
  assert.equal((await pre(attempt())).kind,'ask','Dangerous sandbox alone is insufficient')
  for (const mode of ['auto','custom','read-only','workspace-write']) {
    state.mode=mode
    assert.equal((await pre(attempt())).kind,'ask')
  }
})

test('simultaneous asks are combined once, preserving the host reason and read target',async t=>{
  const {pre,attempt,target}=await setup(t)
  const combined=await pre(attempt(),{kind:'ask',reason:'Other policy',displayReason:{en:'External policy',fr:'Règle'}})
  assert.equal(combined.kind,'ask')
  assert.ok(combined.reason.includes('Other policy') && combined.reason.includes(target.id))
  assert.ok(combined.displayReason.en.includes('External policy') && combined.displayReason.fr.includes('Règle'))
})

test('unavailable/unmounted services, missing native call and permission downgrade fail closed',async t=>{
  const {f,state,pre,attempt,body}=await setup(t)
  assert.equal((await body(attempt())).code,'read_not_authorized')
  const e=attempt()
  state.mode='danger-full-access'
  assert.equal((await pre(e)).kind,'allow')
  state.mode='read-only'
  assert.equal((await body(e)).code,'read_not_authorized')
  for (const name of ['permissionPresets','approval']) {
    const saved=f.ctx[name]
    delete f.ctx[name]
    assert.equal((await pre(attempt())).kind,'deny')
    assert.equal((await body(attempt())).code,'permission_unavailable')
    f.ctx[name]=saved
  }
  assert.equal(state.observed,0)
})

test('caller still must be live and independent; Full access cannot reveal archived sessions',async t=>{
  const {f,state,pre,attempt,through,target}=await setup(t)
  const child=f.add()
  child.session.header.origin='subagent'
  state.mode='danger-full-access'
  assert.equal((await pre(attempt(target.id,child))).kind,'deny')
  f.ctx.workspaceRegistry.archivedSessionIds.push(target.id)
  assert.equal((await through(attempt())).code,'not_found')
  assert.equal(state.observed,0)
})

test('self/confirmed direct-spawn reads do not require extra permission service; sends do not establish the relationship',async t=>{
  const {f,caller,target,state,pre,attempt,through}=await setup(t)
  delete f.ctx.permissionPresets
  assert.equal((await through(attempt(caller.id))).ok,true)
  const record={...f.service.journal.recent(1)[0],caller:caller.id,sessionId:target.id,kind:'send',delivered:true}
  const prev=f.service.journal.recent.bind(f.service.journal)
  f.service.journal.recent=(n)=>[record,...prev(n)]
  assert.equal((await pre(attempt())).kind,'deny')
  record.kind='spawn';record.delivered=false
  assert.equal((await pre(attempt())).kind,'deny')
  record.delivered=true
  assert.equal((await through(attempt())).sessionId,target.id)
  assert.equal(state.prompted,0)
})
