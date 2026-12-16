import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { environment } from './fixture.js'
import { inspect, waitArgs } from '../src/protocol.js'

test('parallel retries, payload conflict, persisted restart and no prompt leakage', async t => {
  const f = await environment(t)
  const target = f.add()
  const args = {sessionId:target.id, requestId:'hello-1', text:'PRIVATE fixture text'}
  const responses = await Promise.all(Array.from({length:12},()=>f.invoke('send',args)))
  assert.equal(new Set(responses.map(r => r.messageId)).size,1)
  assert.equal(target.inbox.nextTurn.length,1)
  assert.equal(target.inbox.nextTurn[0].source.kind,'dispatch-bridge')
  assert.equal(responses.filter(r=>r.replayed).length,11)
  await assert.rejects(f.invoke('send',{ ...args,text:'changed'}),{code:'request_conflict'})
  await f.restart()
  assert.equal((await f.invoke('send',args)).messageId,responses[0].messageId)
  assert.equal(target.inbox.nextTurn.length,1)
  assert.doesNotMatch(await readFile(join(f.root,'dispatch-bridge','receipts.json'),'utf8'), /PRIVATE/)
})

test('a receipt never borrows a previous or later reply, has a bounded cursor and distinguishes failure', async t => {
  const f = await environment(t)
  const a = f.add(), sessionId = a.id
  f.begin(a); f.reply(a,'older'); f.end(a)
  const r = await f.invoke('send',{sessionId,text:'next'})
  const args = { sessionId,messageId:r.messageId }
  const pending = await f.invoke('progress',args)
  assert.equal(pending.receipt.state,'queued')
  assert.equal(pending.lastReply,'')
  f.begin(a); f.claim(a)
  assert.equal((await f.invoke('progress',args)).receipt.state,'running')
  f.reply(a,'first')
  assert.equal((await f.invoke('progress',args)).receipt.state,'responded')
  f.reply(a,'partial'); f.end(a,'error')
  f.begin(a); f.reply(a,'different'); f.end(a)
  const closed = await f.invoke('progress',args)
  assert.equal(closed.receipt.state,'failed')
  assert.equal(closed.firstReply,'first')
  assert.equal(closed.lastReply,'partial')
  assert.doesNotMatch(JSON.stringify(closed),/older|sensitive|different/)
  assert.equal((await f.invoke('progress',{...args,cursor:closed.cursor})).events.length,0)
  assert.equal(a.disposals,5)
  assert.equal((await f.invoke('wait',{...args,timeoutMs:300})).done,true)
})

test('queue admission, archived sessions, steering and cancellation bind the live turn', async t => {
  const f = await environment(t,{ maxQueuePerTask:2 })
  const a = f.add(), sessionId=a.id
  const steer = {sessionId,text:'correction',mode:'steer',expectedTurn:1}
  await assert.rejects(f.invoke('send',steer),{code:'not_running'})
  f.begin(a)
  await assert.rejects(f.invoke('send',{...steer,expectedTurn:2}),{code:'stale_turn'})
  const s = await f.invoke('send',steer)
  assert.equal(s.delivered,'next-step')
  assert.equal(s.queueDepth.nextStep,1)
  await f.invoke('send',{sessionId,text:'next turn'})
  await assert.rejects(f.invoke('send',{sessionId,text:'no space'}),{code:'queue_full'})
  assert.equal(f.claim(a,true).id,s.messageId)
  await assert.rejects(f.invoke('cancel',{sessionId,expectedTurn:2}),{code:'stale_turn'})
  assert.ok((await f.invoke('cancel',{sessionId,expectedTurn:1})).keepInbox)
  assert.equal(a.inbox.nextTurn.length,1)
  assert.equal((await f.invoke('progress',{sessionId,messageId:s.messageId})).receipt.state,'canceled')
  f.ctx.workspaceRegistry.archivedSessionIds.push(sessionId)
  await assert.rejects(f.invoke('send',{sessionId,text:'must not send'}),{code:'archived'})
  assert.equal((await f.invoke('list')).total,0)
})

test('models are resolved individually; invalid route cannot create an orphan; exact workspace and model survive', async t => {
  const f = await environment(t), w = await f.workspace('repo'), ungrouped = f.add()
  const catalog = await f.invoke('models')
  assert.deepEqual(catalog.unavailableProviders,['unavailable'])
  assert.equal(catalog.models.find(m=>m.model==='broken').unavailable,true)
  assert.deepEqual(catalog.models.find(m=>m.model==='review').efforts,['high'])
  const args = { provider:'fixture', model:'review', cwd:w.path, title:'核对实现', team:'研发', externalRef:'abc', prompt:'Review', requestId:'batch-1' }
  await assert.rejects(f.invoke('spawn',{...args,model:'not-a-model'}),{code:'unknown_model'})
  await assert.rejects(f.invoke('spawn',{...args,reasoningEffort:'max'}),{code:'invalid_effort'})
  assert.equal(f.agents.size,1)
  const row = await f.invoke('spawn',{ ...args,reasoningEffort:'high' })
  assert.equal(row.workspace.id,w.id)
  assert.equal(row.reportBack,false)
  assert.equal((await f.invoke('list',{ungrouped:true})).sessions[0].sessionId,ungrouped.id)
  const list = await f.invoke('list',{team:'研发'})
  assert.equal(list.total,1)
  assert.equal(list.sessions[0].externalRef,'abc')
  assert.equal(list.sessions[0].model,'review')
  assert.equal(list.sessions[0].reasoningEffort,'high')
  assert.equal((await f.invoke('models')).appDefault.model,'regular')
  assert.equal(((await f.invoke('spawn',{...args,reasoningEffort:'high'}))).replayed,true)
})

test('wait distinguishes live targets (any/all); timeout never means success', async t => {
  const f = await environment(t), first=f.add(), second=f.add()
  f.begin(first)
  const args = { sessionIds:[first.id,second.id] }
  assert.equal((await f.invoke('wait',{...args,mode:'any'})).done,true)
  const timeout = await f.invoke('wait',{...args,mode:'all',timeoutMs:12})
  assert.equal(timeout.timedOut,true)
  assert.equal(timeout.done,false)
  const wait = f.invoke('wait',{sessionIds:args.sessionIds.join(','),mode:'all'})
  setTimeout(()=>f.end(first),20)
  assert.equal((await wait).done,true)
  assert.equal(waitArgs({sessionId:first.id,timeoutMs:'900000'}).timeoutMs,50000)
})

test('cursor pagination does not lose records or expose hidden blocks', () => {
  const events = Array.from({length:77},(_,i)=>({seq:i+1,type:'assistant/message',
    data:{turn:1,message:{id:String(i),content:[{type:'thinking',text:'private'}, {type:'text',text:'hello'}]}}}))
  const a = inspect(events), b = inspect(events,undefined,a.cursor)
  assert.equal(a.events.length,64)
  assert.equal(b.events.length,13)
  assert.equal(a.hasMore,true)
  assert.equal(b.hasMore,false)
  assert.doesNotMatch(JSON.stringify([a,b]),/private/)
})

test('steering is bound to its exact turn even if the driver keeps its pending inbox after cancellation', async t => {
  for (const returnedClaim of [false,true]) {
    const f = await environment(t)
    const a = f.add(), sessionId=a.id
    f.begin(a)
    await assert.rejects(f.invoke('send',{sessionId,text:'missing',mode:'steer'}), {code:'target_turn_required'})
    const stale = await f.invoke('send',{sessionId,text:'expired',mode:'steer',expectedTurn:1})
    const later = await f.invoke('send',{sessionId,text:'new work'})
    if (returnedClaim) a.inbox.nextTurn.unshift(a.inbox.nextStep.shift())
    a.inbox.nextStep.push({id:'foreign',source:{kind:'runtime-context'}})
    f.end(a,'aborted')
    await Promise.resolve()
    assert.deepEqual(a.inbox.nextTurn.map(m=>m.id),[later.messageId])
    assert.deepEqual(a.inbox.nextStep.map(m=>m.id),['foreign'])
    assert.equal(f.service.hasRow(sessionId,stale.messageId).state,'canceled')
    assert.equal(f.service.hasRow(sessionId,stale.messageId).reason,'turn_closed')
    assert.equal(f.service.hasRow(sessionId,later.messageId).state,'queued')
  }
})

test('UI-only history is paged, unauthenticated sources cannot use it, and auto titles never contain prompts', async t => {
  const f = await environment(t)
  const row = await f.invoke('spawn',{prompt:'PRIVATE should not be copied'})
  const other = await f.invoke('send',{sessionId:row.sessionId,text:'SECRET followup'})
  await assert.rejects(f.invoke('history',{}), {code:'owner_only'})
  const result = await f.invoke('history',{limit:1},{source:'ui'})
  assert.equal(result.total,2)
  assert.equal(result.receipts.length,1)
  assert.equal(result.receipts[0].messageId,other.messageId)
  assert.equal(result.receipts[0].source,'external')
  assert.doesNotMatch(JSON.stringify(result),/digest|PRIVATE|SECRET/)
  await assert.rejects(f.invoke('history',{limit:513},{source:'ui'}),{code:'invalid_limit'})
  await f.restart()
  assert.doesNotMatch(await readFile(join(f.root,'dispatch-bridge','receipts.json'),'utf8'),/PRIVATE|SECRET/)
})

test('runtime, approval and unrecognized user-role context is not exposed in transcript snippets', () => {
  const events = ['runtime-context','user-approval','third-party','user','agent-message','dispatch-bridge'].map((kind,i)=>({
    type:'user/message',seq:i+1,data:{id:String(i),source:{kind},content:[{type:'text',text:kind}]}
  }))
  assert.deepEqual(inspect(events).events.map(e=>e.text),['user','agent-message','dispatch-bridge'])
})

test('competing new-session requests cannot acquire the same explicit identity', async t => {
  const f = await environment(t)
  const sessionId = crypto.randomUUID()
  const params = {sessionId,prompt:'one task only'}
  const outcomes = await Promise.allSettled([1,2].map(n=>f.invoke('spawn',{...params,requestId:String(n)})))
  assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1)
  assert.equal(outcomes.find(r=>r.status==='rejected').reason.code,'existing_session')
  assert.equal(f.agents.get(sessionId).inbox.nextTurn.length,1)
})

test('a host model change during creation cannot silently reroute an approved dispatch', async t => {
  const f = await environment(t)
  const old = f.ctx.sessionController.rename
  f.ctx.sessionController.rename = args => {
    f.agents.get(args.sessionId).model.select({provider:'fixture',model:'regular'})
    return old(args)
  }
  await assert.rejects(f.invoke('spawn',{prompt:'private',provider:'fixture',model:'review'}),{code:'session_created'})
  assert.equal([...f.agents.values()][0].inbox.nextTurn.length,0)
})

test('progress reuses an immutable cut, excludes fork inheritance and scopes exact receipt reads to a single turn', async t => {
  const f = await environment(t)
  const a = f.add(), sessionId = a.id
  f.begin(a); f.reply(a,'inherited'); f.end(a)
  const inheritedEventCount = a.events.length + 1
  let calls = 0
  const original = f.ctx.sessionQuery.observeSession
  f.ctx.sessionQuery.observeSession = async sid => {
    const view = await original(sid)
    return {...view, source:'live',cursor:a.events.at(-1).seq, inheritedEventCount, data:{
      async readEvents(from,to) {
        calls++
        assert.ok(from >= inheritedEventCount)
        return a.events.filter(e=> e.seq >= from && (to === undefined || e.seq < to))
      }
    }}
  }
  const receipt = await f.invoke('send',{sessionId,text:'new task'})
  f.begin(a); f.claim(a); f.reply(a,'exact result'); f.end(a)
  const args = {sessionId,messageId:receipt.messageId}
  for (let n=0; n<3; n++) {
    const result = await f.invoke('progress',args)
    assert.equal(result.targetTurn,2)
    assert.equal(result.lastReply,'exact result')
    assert.equal(result.state,'completed')
    assert.equal(result.events[0].messageId,receipt.messageId)
    assert.equal(result.receipt.messageSeq,undefined)
  }
  assert.equal(calls,1)
  f.begin(a); f.reply(a,'newer'); f.end(a)
  assert.equal((await f.invoke('progress',args)).lastReply,'exact result')
  assert.equal(calls,2)
  const all = await f.invoke('progress',{sessionId})
  assert.doesNotMatch(JSON.stringify(all),/inherited/)
  assert.equal(all.lastReply,'newer')
})
