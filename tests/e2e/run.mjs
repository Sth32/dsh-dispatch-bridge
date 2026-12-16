import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { withHost, seedSession, scrub, until, replyFor, reviewPrompt, existingPrompt } from './fixture.mjs'
import { endpointPath, discover, assertAuth, exerciseExternal, spawnExternal, checkReply } from './bridge.mjs'
import { modelStep, checkTurns } from './live.mjs'
import { cliDispatch, invokeCli } from './cli.mjs'

const control = (page, key) => page.locator('[data-dsp="' + key + '"]')
const text = (page, value) => page.getByText(value, {exact:true}).first()
const button = (page,name) => page.getByRole('button',{name, exact:true}).first()
const archive = process.argv[2]
assert.ok(archive?.endsWith('.tgz') && existsSync(archive), 'provide an npm pack .tgz')

async function capture(page, name) {
  if (!process.env.DSH_TEST_SCREENSHOTS) return
  const dir = resolve(process.env.DSH_TEST_SCREENSHOTS)
  mkdirSync(dir, {recursive:true})
  await page.mouse.move(1,1)
  await page.screenshot({path:join(dir,name+'.png'), animations:'disabled'})
}

async function settings(page) {
  await button(page,'账号菜单').click()
  await text(page,'设置').click()
  await text(page,'派单桥').click()
  await control(page,'settings').waitFor()
  await until(async () => await control(page,'bridge').isEnabled(), 'writable settings')
}

async function enable(page, profile, instance) {
  if (!instance) assert.equal(existsSync(endpointPath(profile)), false)
  const sw = control(page,'bridge')
  assert.equal(await sw.getAttribute('aria-checked'),'false')
  await sw.click()
  const bridge = await discover(profile,instance)
  const address = control(page,'address')
  await until(async () => await address.isVisible() && (await address.innerText()) === bridge.baseURL,
    'GUI current URL matches discovery')
  await control(page,'probe').click()
  await control(page,'health').filter({hasText:'本机鉴权通过'}).waitFor()
  return bridge
}

async function openBoard(page) {
  const tab = page.getByRole('tab',{name:'派单',exact:true})
  if (await tab.isVisible()) await tab.click()
  else {
    await button(page,'更多会话视图').click()
    await text(page,'派单').click()
  }
  await control(page,'board').waitFor()
}

async function dispatchFromGui(page, bridge, workspace, sid, requests, otherId) {
  const get = key => control(page,key)
  await openBoard(page)
  await get('search').fill(sid)
  const target = page.locator('.dsp-list [data-dsp-session="' + sid + '"]')
  await target.click()
  assert.equal(await get('id').innerText(), sid)
  assert.equal(await get('queue').getAttribute('aria-pressed'),'true')
  assert.ok(await get('steer').isDisabled(), 'idle target has no open turn')
  const marker = existingPrompt
  await get('search').fill('')
  await get('text').fill(marker)
  await get('reply').filter({hasText:'已收到接口清单'}).waitFor()
  await page.locator('.dsp-list [data-dsp-session]').nth(1).waitFor()
  await capture(page,'inbox')
  await get('send').click()
  const mid = await get('message-id').innerText()
  await checkReply(bridge, sid, mid, marker)
  await get('reply').filter({hasText:replyFor(marker)}).waitFor()
  await capture(page,'delivery-existing')
  await get('search').fill('')
  await get('receipts').click()
  await page.locator('.dsp-list [data-dsp-receipt="' + mid + '"]').click()
  assert.equal(await get('id').innerText(), sid)
  await get('sessions').click()
  await get('new').click()
  assert.ok(await get('spawn').isDisabled(), 'must provide a prompt')
  await get('title').fill('核对工作区模型路由')
  await get('team').fill('回归测试')
  await get('workspace').selectOption(workspace.path)
  await get('model').selectOption(JSON.stringify(['fixture','review']))
  await get('effort').selectOption('high')
  const prompt = reviewPrompt
  await get('prompt').fill(prompt)
  await capture(page,'new-task')
  await get('spawn').click()
  const next = await get('id').innerText()
  assert.notEqual(next, sid)
  const nextMessage = await get('message-id').innerText()
  const actual = await checkReply(bridge, next, nextMessage, prompt)
  assert.equal(actual.title,'核对工作区模型路由')
  assert.equal(actual.cwd,workspace.path)
  assert.equal(actual.team,'回归测试')
  assert.equal(actual.model,'review')
  assert.equal(actual.reasoningEffort,'high')
  assert.equal(requests.find(req => req.marker === prompt && !req.title)?.model, 'review')
  await get('reply').filter({hasText:replyFor(prompt)}).waitFor()
  await capture(page,'delivery')
  await get('refresh').click()
  await get('map').click()
  const edge = get('graph').locator('[data-dsp-edge="' + nextMessage + '"]')
  await edge.filter({hasText:'轮次结束'}).waitFor()
  await capture(page,'graph')
  await edge.click()
  assert.equal(await get('message-id').innerText(),nextMessage)
  assert.equal(await get('id').innerText(),next)
  await get('open').click()
  await until(() => page.evaluate(() => JSON.parse(localStorage.getItem('dsh.sessions.current') || '{}').sessionId)
    .then(value => value === next), 'opened exact target session')
  console.log('PASS GUI: exact session, queue, live reply, history, new workspace/model/effort, map, open target')
  await openBoard(page)
  await page.locator('.dsp-list [data-dsp-session="' + sid + '"]').click()
  assert.equal(await get('id').innerText(), sid)
  await checkTurns(bridge, sid, otherId, get)
  // The current native session lives in ReviewLab, but the board selection
  // is in DispatchLab. Implicit routing must follow the former, not the latter.
  await get('new').click()
  await until(() => get('workspace').locator('option:checked').textContent()
    .then(option => option.startsWith('当前工作区') && option.includes(workspace.path)), 'current workspace as default')
  const inherited = 'dispatchcheck-default-' + randomUUID()
  await get('prompt').fill(inherited)
  await get('spawn').click()
  const implicit = await checkReply(bridge, await get('id').innerText(), await get('message-id').innerText(), inherited)
  assert.equal(implicit.cwd, workspace.path)
  assert.equal(implicit.workspaceId, actual.workspaceId)
  assert.ok(implicit.title.trim())
  console.log('PASS GUI default follows current native workspace, not the selected target; nonempty automatic title')
}

async function suite(host) {
  const {profile, start, stop, newPage, workspaces, requests} = host
  const url = await start()
  const page = await newPage(url)
  const {id} = await seedSession(page)
  const tools = requests.find(req => !req.title)?.tools || []
  for (const action of ['cancel','confirm','confirm_select','list','models','progress','send','spawn','spawn_batch','wait','workspace']) {
    assert.ok(tools.includes('dispatch_' + action), 'missing native dispatch tool: ' + action)
  }
  console.log('PASS all eleven dispatch tools present in the native model request')
  const origin = new URL(url).origin
  await page.context().grantPermissions(['clipboard-read','clipboard-write'],{origin})
  await control(page,'copy-id').click()
  await until(() => page.evaluate(() => navigator.clipboard.readText()).then(value => value === id), 'copied active id')
  const controlResponse = await fetch(origin + '/api/dispatch-bridge/status', {
    method:'POST', headers:{'content-type':'application/json'}, body:'{}', redirect:'error'
  })
  assert.equal(controlResponse.status, 401, 'DSH still protects the internal UI endpoint')
  await settings(page)
  await control(page,'port').fill('65536')
  assert.ok(await control(page,'save-port').isDisabled())
  await control(page,'port').fill('0')
  const bridge = await enable(page,profile)
  assert.notEqual(bridge.baseURL, origin)
  await page.locator('.dsp-header .dsp-tooltip').waitFor({state:'hidden'})
  await capture(page,'settings')
  console.log('PASS native GUI copy ID, DSH auth, disabled by default, invalid port, toggle and self-test')
  await button(page,'关闭').click()
  await assertAuth(bridge,id)
  const cli = await cliDispatch(host,bridge,id,page,capture)
  await openBoard(page)
  await control(page,'receipts').click()
  await page.locator('.dsp-list [data-dsp-receipt="' + cli.receipt.messageId + '"]').click()
  await control(page,'reply').filter({hasText:cli.lastReply}).waitFor()
  await page.locator('.dsp-reply details summary').click()
  await capture(page,'external-receipt')
  await page.getByRole('tab',{name:'对话',exact:true}).click()
  const {payload,first} = await exerciseExternal(bridge,id,requests)
  await text(page,'ack '+payload.text).waitFor()
  const peer = await spawnExternal(bridge, Object.keys(workspaces)[0])
  await dispatchFromGui(page,bridge,Object.values(workspaces)[1],peer.sessionId,requests,id)
  await page.close()
  await stop()
  const nextURL = await start()
  const fresh = await discover(profile,bridge.instance)
  assert.deepEqual((await invokeCli(host,'list',{filter:id})).sessions.map(s => s.sessionId),[id])
  const restored = await invokeCli(host,'progress',{sessionId:id,messageId:cli.receipt.messageId})
  assert.equal(restored.state,'completed')
  assert.equal(restored.lastReply,cli.lastReply)
  assert.equal(restored.targetTurn,cli.targetTurn)
  const replay = await fresh.call('send',payload)
  assert.equal(replay.replayed,true)
  assert.equal(replay.messageId,first.messageId)
  const before = await checkReply(fresh,id,first.messageId,payload.text,'[External dispatch] ')
  // No GUI is open after restart. A new CLI process must still be able to
  // resume the original session using only its ID and the profile location.
  const followup = 'dispatchcheck-resume-' + randomUUID()
  const resumed = await invokeCli(host,'send',{sessionId:id, text:followup, requestId:randomUUID()},{stdin:true})
  assert.equal(resumed.sessionId,id)
  const ticket = {sessionId:id, messageId:resumed.messageId}
  assert.ok((await invokeCli(host,'wait',{...ticket,timeoutMs:8000},{stdin:true})).done)
  const result = await invokeCli(host,'progress',ticket,{stdin:true})
  assert.equal(result.lastReply,replyFor(followup))
  const after = await checkReply(fresh,id,resumed.messageId,followup,'[External dispatch] ')
  assert.equal(after.targetTurn,before.targetTurn + 1)
  const second = await newPage(nextURL)
  await settings(second)
  assert.equal(await control(second,'address').innerText(),fresh.baseURL)
  console.log('PASS restart rediscovery, CLI resumes original session before opening GUI, durable replay and actual UI endpoint')
  await control(second,'bridge').click()
  await until(() => !existsSync(endpointPath(profile)), 'descriptor removed after disabling')
  await assert.rejects(fetch(fresh.baseURL + '/v1/capabilities', {signal:AbortSignal.timeout(2000)}),
    e => e.cause?.code === 'ECONNREFUSED')
  await control(second,'status').filter({hasText:'外部桥已关闭'}).waitFor()
  const reenabled = await enable(second, profile, fresh.instance)
  assert.equal((await reenabled.call('capabilities')).protocolVersion,1)
  const journal = readFileSync(join(profile,'dispatch-bridge','receipts.json'),'utf8')
  assert.ok(!journal.includes(payload.text), 'receipt journal must not contain private prompt bodies')
  console.log('PASS disable closes listener, re-enable restores access, metadata-only journal')
}

withHost(archive, suite, {respond:modelStep}).catch(error => {
  console.error(scrub(error.stack))
  process.exitCode = 1
})
