// Real DSH Web + native permission picker + tool pipeline, isolated local model and sessions.
import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {withHost, seedSession, until, scrub} from './e2e/fixture.mjs'

const archive = process.argv[2], scenarios = ['reject','approve','full','reset']
const targetText = 'dispatchcheck-target-' + randomUUID()
const verdict = phase => '验收：' + ({reject:'宿主已拒绝此次读取。',approve:'一次审批后读回目标回执。',full:'按本会话完全权限读回目标回执。',reset:'切回普通模式后宿主再次拒绝读取。'})[phase]
let target, phase, issued, failure, received = []
const send = async (page, message) => {
  await page.locator('[contenteditable=true]').last().fill(message)
  await page.getByRole('button', {name:'发送消息',exact:true}).click()
}
const snap = async (page, key) => {
  const out = process.env.DSH_TEST_SCREENSHOTS
  if (out) { mkdirSync(out,{recursive:true}); await page.screenshot({path:join(out,key+'.png'),animations:'disabled'}) }
}
async function respond({title,messages,marker,tools}) {
  if (title || !phase || marker !== 'dispatchcheck-native-' + phase) return
  try {
    if (!issued) {
      assert.ok(tools.some(tool => tool.function?.name === 'dispatch_progress'))
      issued = true
      return {name:'dispatch_progress',args:{sessionId:target}}
    }
    const m = messages.findLast(m => m.role === 'tool')
    const text = Array.isArray(m?.content) ? m.content.map(p => p.text).join('') : m?.content
    if (['reject','reset'].includes(phase)) {
      assert.match(text,/reject/i,'Must be DSH standard error, not a plugin quiz')
      assert.ok(!text.includes(targetText))
    } else {
      const read = JSON.parse(text)
      assert.equal(read.ok,true)
      assert.equal(read.sessionId,target)
      assert.equal(read.lastReply,'ack ' + targetText)
    }
    received.push(phase)
    return verdict(phase)
  } catch (error) { failure = error; return 'fixture check failed' }
}
try {
  await withHost(archive, async host => {
    let page = await host.newPage(await host.start())
    target = (await seedSession(page)).id
    await send(page,targetText)
    await page.getByText('ack ' + targetText,{exact:true}).last().waitFor()
    await page.close()
    await host.stop()
    page = await host.newPage(await host.start())
    const caller = (await seedSession(page)).id
    assert.notEqual(caller,target)
    const mode = page.getByRole('button',{name:/访问模式，当前/})
    const setMode = async (label) => {
      if ((await mode.getAttribute('aria-label')).includes(label)) return
      await mode.click()
      await page.getByText(label,{exact:true}).last().click()
      if (label==='完全权限') {
        await page.getByText('我已了解风险，并愿意继续',{exact:true}).click()
        await page.getByRole('button',{name:'启用完全权限',exact:true}).click()
      }
      await until(async () => (await mode.getAttribute('aria-label')).includes(label),'native mode '+label)
    }
    for (const scenario of scenarios) {
      await setMode(scenario==='full'?'完全权限':'工作区内修改')
      phase=scenario; issued=false
      await send(page,'dispatchcheck-native-' + phase)
      const card = page.locator('[data-approval-key]')
      if (phase !== 'full') {
        await card.waitFor()
        const prompt = await card.innerText()
        assert.ok(prompt.includes(target),'Native approval must identify exact target')
        assert.equal(await page.getByText('同意 / Approve',{exact:true}).count(),0)
        if (phase === 'reject') await snap(page, 'dispatch-ordinary-native-approval')
        await card.getByRole('button',{name:phase==='approve'?/允许/:/拒绝/}).click()
      } else {
        // Abort on any native card or obsolete plugin questionnaire, rather than answering it.
        await until(async () => {
          if (failure) throw failure
          assert.equal(await card.count(),0)
          assert.equal(await page.getByText('同意 / Approve',{exact:true}).count(),0)
          return received.includes(phase)
        },'Full access without an approval card',20000)
      }
      await until(async () => {
        if (failure) throw failure
        return page.getByText(verdict(phase),{exact:true}).last().isVisible()
      },'native read result: '+phase,25000)
      if (phase==='full') await snap(page, 'dispatch-full-access-read')
      console.log('PASS actual DSH native cross-session read:',phase)
    }
    assert.deepEqual(received,scenarios)
  },{respond})
} catch (error) { console.error(scrub(error.stack).slice(0,2200)); process.exitCode=1 }
