// Native host tool loop, driven only by a synthetic model in a throwaway profile.
import assert from 'node:assert/strict'
import { withHost, seedSession, scrub, until } from './e2e/fixture.mjs'
import { randomUUID } from 'node:crypto'

const archive = process.argv[2]
assert.ok(archive?.endsWith('.tgz'), 'Pass a local npm pack archive.')
const supervisor = 'dispatchcheck-supervisor-' + randomUUID()
const selected = 'dispatchcheck-chosen-' + randomUUID()
const omitted = 'dispatchcheck-omitted-' + randomUUID()
const passed = '计划确认完成，只有第一项已创建。'
let phase = 0, acceptedCount = 0, omittedCount = 0
let chosenWorkspace, parentId, receipt, failure

function payload(messages) {
  const message = messages.findLast(m => m.role === 'tool')
  const text = Array.isArray(message?.content) ? message.content.map(x => x.text).join('') : message?.content
  assert.ok(text, 'Missing model-facing tool result')
  const json = JSON.parse(text)
  assert.equal(json.ok, true, 'Tool rejected: ' + (json.code ?? 'unknown'))
  return json
}

async function respond({ messages, title, tools }) {
  if (title) return undefined
  const input = JSON.stringify(messages)
  if (!input.includes(supervisor)) {
    if (input.includes(selected)) acceptedCount++
    if (input.includes(omitted)) omittedCount++
    return undefined
  }
  try {
    const call = (name, args) => {
      assert.ok(tools.some(t => t.function?.name === name), 'Tool not registered: ' + name)
      return {name,args}
    }
    switch (phase++) {
      case 0: return call('dispatch_list', {filter:parentId})
      case 1: {
        const {sessions} = payload(messages)
        assert.equal(sessions[0].sessionId, parentId)
        return call('dispatch_confirm_select', { team:'fixture', tasks:[
          {title:'核对提交', prompt:selected, workspaceId:chosenWorkspace, reportBack:false},
          {title:'暂不执行', prompt:omitted, workspaceId:chosenWorkspace, reportBack:false}
        ] })
      }
      case 2: {
        const {confirmationId, selected} = payload(messages)
        assert.equal(selected.length,1)
        return call('dispatch_spawn_batch',{confirmationId})
      }
      case 3: {
        const result = payload(messages)
        assert.equal(result.accepted,1)
        receipt = result.results[0]
        assert.equal(receipt.workspace.id,chosenWorkspace)
        assert.equal(receipt.spawnedBy,parentId)
        return call('dispatch_wait',{sessionId:receipt.sessionId,messageId:receipt.messageId,timeoutMs:10000})
      }
      case 4: {
        assert.equal(payload(messages).done,true)
        return call('dispatch_progress',{sessionId:receipt.sessionId,messageId:receipt.messageId})
      }
      case 5: {
        const detail = payload(messages)
        assert.equal(detail.receipt.state,'completed')
        assert.equal(detail.lastReply, 'ack ' + selected)
        return passed
      }
      default: return passed
    }
  } catch (err) {
    failure = err
    console.error('Tool loop stopped at phase', phase, scrub(err.message).slice(0,500))
    return 'fixture tool execution failed'
  }
}

try {
  await withHost(archive, async host => {
    const page = await host.newPage(await host.start())
    const seed = await seedSession(page)
    parentId = seed.id
    chosenWorkspace = Object.keys(host.workspaces)[1]
    await page.locator('[contenteditable=true]').last().fill(supervisor)
    await page.getByRole('button',{name:'发送消息',exact:true}).click()
    const first = page.getByRole('checkbox',{name:/核对提交/})
    await until(async () => {
      if (failure) throw failure
      return first.isVisible()
    },'native user approval card')
    await first.click()
    assert.equal(await first.getAttribute('aria-checked'),'true')
    assert.equal(await page.getByRole('checkbox',{name:/暂不执行/}).getAttribute('aria-checked'),'false')
    await page.getByRole('button',{name:/提交|确认|Submit/}).last().click()
    await until(async () => {
      if (failure) throw failure
      return page.getByText(passed, {exact:true}).last().isVisible()
    },'supervisor receives completed target result',25000)
    assert.equal(acceptedCount,1)
    assert.equal(omittedCount,0)
    console.log('PASS real native dispatch_list / confirm_select / spawn_batch / wait / progress and selected-only delivery')
  }, {respond})
} catch (err) {
  console.error(scrub(err.stack).slice(0,1500))
  process.exitCode=1
}
