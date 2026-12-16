import { test } from 'node:test'
import assert from 'node:assert/strict'
import { environment } from './fixture.js'
import { registerTools, Supervisor } from '../src/tools.js'

async function prepare(t) {
  const f = await environment(t)
  const caller = f.add()
  const service = new Supervisor(f.ctx,f.service)
  const act = (name,args,agent=caller) => service.run(name,args,{agent,signal:AbortSignal.timeout(5000)})
  const plan = { tasks:[{title:'one',prompt:'first'}, {title:'two',prompt:'second'}], team:'checks' }
  return { f, caller, service, act, plan }
}

test('native registration, read-only slash command and independent synthetic caller',async t => {
  const {f,caller} = await prepare(t)
  registerTools(f.ctx,f.service)
  assert.equal(f.registered.size,12)
  const tool = f.registered.get('dispatch_list')
  assert.equal(tool.host,'independent')
  const response = JSON.parse(await tool.execute({},{agent:caller}))
  assert.equal(response.sessions.length,1)
  const r = await f.registered.get('/dispatch').handler({rawInput:' ' + caller.id.slice(0,8)})
  assert.equal(r.kind,'success')
  assert.ok(r.text.includes(caller.id))
})

test('partial approvals are bound to caller, immutable, one-shot and cannot be broadened',async t => {
  const {f,act,plan,caller} = await prepare(t)
  f.consent(q=>[q.options[1].label])
  const grant = await act('confirm_select',plan)
  assert.equal(grant.selected.length,1)
  plan.tasks[1].prompt = 'replacement'
  const args = { confirmationId:grant.confirmationId }
  await assert.rejects(act('spawn_batch',{...args,tasks:plan.tasks}),{code:'invalid_arguments'})
  await assert.rejects(act('spawn_batch',args,f.add()),{code:'confirmation_invalid'})
  const result = await act('spawn_batch',args)
  assert.equal(result.accepted,1)
  const task = result.results[0]
  assert.equal(task.spawnedBy,caller.id)
  const target = f.agents.get(task.sessionId)
  assert.equal(target.inbox.nextTurn[0].content.at(-1).text,'second')
  assert.equal(target.inbox.nextTurn[0].source.senderSessionId,caller.id)
  await assert.rejects(act('spawn_batch',args),{code:'confirmation_invalid'})
  f.begin(target); f.claim(target); f.reply(target,'done'); f.end(target)
  assert.equal(caller.inbox.nextTurn.length,1,'report back is status-only')
  assert.ok(caller.inbox.nextTurn[0].content.at(-1).text.includes(task.messageId))
  const details = await act('progress',{sessionId:target.id,messageId:task.messageId})
  assert.equal(details.lastReply,'done')
  assert.equal(f.questions.length,1)
})

test('approval denies unknown custom answers; settings changes invalidate outstanding plans',async t => {
  const {f,act,plan} = await prepare(t)
  await assert.rejects(act('confirm',plan),{code:'not_approved'})
  f.consent(()=>['unoffered'])
  await assert.rejects(act('confirm_select',plan),{code:'not_approved'})
  f.consent(q=>[q.options[0].label])
  const {confirmationId} = await act('confirm',plan)
  f.config.defaultProvider='different'
  await assert.rejects(act('spawn_batch',{confirmationId}),{code:'confirmation_invalid'})
  assert.equal(f.agents.size,1)
})

test('invalid model affects only that batch item; bad calls and delegated callers are rejected',async t => {
  const {f,act,plan} = await prepare(t)
  f.consent(q=>[q.options[0].label])
  plan.tasks[0].provider='fixture'; plan.tasks[0].model='absent'
  const {confirmationId} = await act('confirm',plan)
  const result = await act('spawn_batch',{confirmationId})
  assert.equal(result.accepted,1)
  assert.equal(result.results[0].code,'unknown_model')
  assert.equal(result.results[1].ok,true)
  const child=f.add()
  child.session.header.origin='subagent'
  await assert.rejects(act('list',{},child),{code:'root_required'})
  await assert.rejects(act('send',{sessionId:child.id,mode:'steer',text:'change'}),{code:'target_turn_required'})
})

test('attach/detach use the host workspace entry with confirmation, no implicit move',async t => {
  const {f,act} = await prepare(t), w = await f.workspace('project')
  const a = f.add(undefined,w.path)
  const args = {workspaceId:w.id,sessionId:a.id}
  await assert.rejects(act('workspace',{...args,action:'attach'}),{code:'not_approved'})
  f.consent(q=>[q.options[0].label])
  await act('workspace',{...args,action:'attach'})
  assert.deepEqual(w.sessionIds,[a.id])
  f.begin(a)
  await assert.rejects(act('workspace',{...args,action:'detach'}),{code:'session_changed'})
  f.end(a)
  await act('workspace',{...args,action:'detach'})
  assert.deepEqual(w.sessionIds,[])
  assert.equal(a.session.header.cwd,w.path)
})
