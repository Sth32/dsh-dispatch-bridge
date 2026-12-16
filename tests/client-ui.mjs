// Browser component tests with DSH's installed React bundle. The transport and
// ConfigForm are synthetic to cover retries and races deliberately. The actual
// DSH installation, clipboard, authentication and listener are tested in e2e/.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

assert(process.env.DSH_TEST_CLI, 'Set DSH_TEST_CLI to DSH lib/bin.js')
const host = createRequire(realpathSync(process.env.DSH_TEST_CLI))
const { chromium } = host('playwright')
const react = dirname(host.resolve('@deepseek-ai/dsh-client-ui-react/package.json'))
const home = mkdtempSync(join(tmpdir(), 'dispatch-ui-'))
const destination = randomUUID()
const rows = ['地图分块 · 热区迁移', 'SVN 增量索引', '排行榜周结算', '客户端协议同步'].map((title, i) => ({
  title, sessionId: i ? randomUUID() : destination, team: i < 2 ? '服务端' : '交易',
  cwd: i === 2 ? '/repos/ReviewLab' : '/repos/DispatchLab',
  status: i === 0 ? 'running' : 'idle', model: 'Demo', provider: 'fixture', reasoningEffort: 'high',
  turn: 3, queueDepth: { nextTurn: 1, nextStep: 0 },
}))
const errors = [], writes = [], receipts = [], reads = []
let networkFailure = false
let hostUnavailable = false
const origin = 'http://127.0.0.1/'
const html = [
  '<!doctype html><html lang="zh"><meta charset="UTF-8"><style>',
  'body{font:14px sans-serif;margin:0;background:white}main{height:100vh;--dsh-composer-height:0px}',
  '.dark{color-scheme:dark;--dsw-alias-bg-layer-2:#23242a;--dsw-alias-border-l2:#414449;',
  '--dsw-alias-interactive-bg-hover:#373a40;--dsw-alias-label-primary:#fafafa;',
  '--dsw-alias-label-secondary:#b7bcc8;--dsw-alias-state-business-primary:#8ebaff;',
  '--dsw-alias-state-success-primary:#62ce9a;--dsw-alias-state-error-primary:#f4988c;background:#191b20}',
  '</style><main></main></html>',
].join('')

async function respond(route) {
  const req = route.request()
  if (req.url() === origin) return route.fulfill({ contentType: 'text/html', body: html })
  if (!req.url().startsWith(origin + 'api/dispatch-bridge/')) return route.abort()
  assert.equal(req.method(), 'POST')
  assert(!Object.hasOwn(req.headers(), 'x-task-bridge-token'))
  const action = req.url().split('/').at(-1)
  const args = req.postDataJSON()
  if (hostUnavailable) return route.fulfill({ status: 500, json: { ok: false, code: 'host_error', error: 'Disconnected' } })
  let data
  if (action === 'status') data = {
    enabled: true, bridgeEnabled: true, listening: true, baseURL: 'http://127.0.0.1:35654',
    discoveryFile: 'fixture/dispatch-bridge/endpoint.json', tokenFile: 'fixture/dispatch-bridge/token',
    version: 'fixture', receipts: receipts.slice(0, 30), probe: args.probe && 'ok',
  }
  if (action === 'history') data = { receipts: receipts.slice(0, args.limit), total: receipts.length }
  if (action === 'workspace') data = { workspaces: [
    { title: 'ReviewLab', path: '/repos/ReviewLab', id: 'space-review' },
    { title: 'CurrentLab', path: '/repos/CurrentLab', id: 'space-current' },
  ] }
  if (action === 'models') data = { models: [
    { model: 'demo', name: 'Demo', provider: 'fixture', efforts: ['high', 'medium'] },
  ] }
  if (action === 'list') data = { sessions: args.filter === 'other'
    ? [{ sessionId: 'other', workspaceId: 'space-current', title: '发起任务的会话' }]
    : rows.filter(x => !args.filter || x.title.includes(args.filter)) }
  if (action === 'progress') reads.push(args.messageId)
  if (action === 'progress') data = {
    ...rows.find(x => x.sessionId === args.sessionId),
    lastReply: '<b>text only</b>', receipt: receipts.find(x => x.messageId === args.messageId),
    targetTurn: args.messageId ? 4 : undefined,
  }
  if (['send', 'spawn', 'cancel'].includes(action)) {
    writes.push({ action, args })
    if (networkFailure) return route.abort()
    data = { at: Date.now(), title: args.title || rows[0].title, sessionId: args.sessionId || destination,
      source: 'ui', kind: action, mode: args.mode || 'queue', messageId: randomUUID(), requestId: args.requestId, state: 'queued', delivered: 'next-turn' }
    if (action !== 'cancel') receipts.unshift(data)
  }
  assert(data, action)
  return route.fulfill({ json: { ok: true, ...data } })
}

async function mount(page) {
  await page.route('**/*', respond)
  await page.goto(origin)
  await page.addScriptTag({ content: `
    window.modules = {}
    window.__ModuleLoader__ = { load: spec => {
      const lookup = id => modules[id]
      modules[spec.chunk ? './' + spec.chunk : spec.id] = spec.factory(lookup)
      for (const [id, get] of Object.entries(spec.provides ?? {})) modules[id] = get(lookup)
    }}
  ` })
  for (const name of ['rolldown-runtime', 'react', 'react-dom', 'react-dom-client', 'react-jsx-runtime', 'react-virtual', '']) {
    await page.addScriptTag({ path: join(react, 'lib', 'client.' + (name ? name + '.' : '') + 'js') })
  }
  await page.addScriptTag({ path: fileURLToPath(new URL('../client/index.js', import.meta.url)) })
  await page.addScriptTag({ content: `
    const app = modules['react-dom/client'].createRoot(document.querySelector('main'))
    const slots = {}, listeners = new Set()
    let texts, snap = { status: 'ready', value: { bridgeEnabled: true, enabled: true, port: 0 }, revision: 1, writable: true }
    const form = {
      getSnapshot: () => snap,
      subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn) },
      mutate(ops, revision) {
        if (revision !== snap.revision) return false
        const fields = Object.fromEntries(ops.map(op => [op.path[0], op.value]))
        snap = { ...snap, revision: revision + 1, value: { ...snap.value, ...fields } }
        listeners.forEach(f => f())
        return true
      }
    }
    modules['dsh-dispatch-bridge'].apply({
      connection: { isLoopback: true }, configForms: { get: () => form }, effect: fn => fn(),
      locale: { register: (ns, d) => { texts = d.zh }, bind: () => n => texts[n] },
      slots: { inject: (name, fn) => fn(), register: (opts, view) => { slots[opts.name] = view } },
      uiWorkspace: { openSession() {} },
    })
    window.mount = name => app.render(modules.react.createElement(slots[name], { sessionId: 'other' }))
    window.currentConfig = () => snap.value
    mount('conversation.view')
  ` })
}

async function test(page) {
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(6000)
  await page.clock.install()
  await mount(page)
  const ui = name => page.locator('[data-dsp="' + name + '"]')
  const session = id => page.locator('.dsp-list [data-dsp-session="' + id + '"]')
  await session(destination).click()
  await ui('reply').waitFor()
  assert.equal(await ui('reply').innerText(), '<b>text only</b>')
  assert.equal(await ui('reply').locator('b').count(), 0)
  await ui('text').fill('不要发给另一个会话')
  await session(rows[1].sessionId).click()
  assert.equal(await ui('text').inputValue(), '')
  assert.equal(writes.length, 0)
  await session(destination).click()
  await ui('text').fill('补充并发场景')
  await ui('text').dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, isComposing: true })
  assert.equal(writes.length, 0)

  await ui('steer').click()
  rows[0].turn++
  await ui('refresh').click()
  await page.getByText('轮次已变化。请重新选择投递方式。').waitFor()
  assert(await ui('send').isDisabled())
  await ui('queue').click()
  networkFailure = true
  await ui('send').click()
  await page.getByText('未收到回执。', { exact: false }).waitFor()
  networkFailure = false
  await ui('send').click()
  await ui('receipt').waitFor()
  assert.equal(writes.length, 2)
  assert.equal(writes[0].args.requestId, writes[1].args.requestId)
  assert.equal(writes[1].args.sessionId, destination)
  assert(!Object.hasOwn(writes[1].args, 'expectedTurn'))
  await page.evaluate(() => document.body.classList.add('dark'))
  await ui('stop').click()
  assert.equal(writes.length, 2)
  await ui('confirm-stop').click()
  await page.getByText('已请求停止本轮').waitFor()
  assert.equal(writes.at(-1).args.expectedTurn, 4)

  await ui('new').click()
  await ui('workspace').selectOption('/repos/ReviewLab')
  await ui('model').selectOption(JSON.stringify(['fixture', 'demo']))
  await ui('effort').selectOption('high')
  await ui('prompt').fill('请检查本次变更')
  await page.setViewportSize({ width: 370, height: 640 })
  assert(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth))
  await ui('spawn').click()
  await ui('receipt').waitFor()
  assert.equal(writes.at(-1).args.reasoningEffort, 'high')
  assert.equal(writes.at(-1).args.cwd, '/repos/ReviewLab')
  assert(!Object.hasOwn(writes.at(-1).args, 'workspaceId'))
  await ui('back').click()
  await ui('search').fill('协议')
  await page.waitForFunction(() => document.querySelectorAll('.dsp-list [data-dsp-session]').length === 1)

  // Only recorded inbox writes form links. An app-initiated send has no
  // supervisor, even if a conversation was open when the user pressed Send.
  const verified = { sessionId: rows[2].sessionId, at: Date.now(), delivered: 'next-step', source: 'tool',
    mode: 'steer', state: 'completed', senderSessionId: 'other', messageId: randomUUID(), reported: true }
  receipts.unshift(verified)
  receipts.push(...Array.from({ length: 29 }, () => ({ ...verified, messageId: randomUUID(), delivered: undefined, state: 'uncertain' })))
  receipts.push({ ...verified, messageId: randomUUID(), reported: false, title: '较早的订单' })
  await ui('refresh').click()
  await ui('map').click()
  const links = ui('graph').locator('[data-dsp-edge]')
  await links.nth(2).waitFor()
  assert.equal(await links.count(), 3)
  await ui('mine').click()
  assert.equal(await links.count(), 1)
  assert.match(await links.first().innerText(), /通知已排队/)
  await ui('older').click()
  await links.nth(1).waitFor()
  assert.equal(await links.count(), 2)
  assert(!await links.nth(1).innerText().then(s => s.includes('通知已排队')))
  await ui('graph-search').fill('较早')
  assert.equal(await links.count(), 1)
  assert(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth &&
    document.querySelector('.dsp-flow').scrollWidth <= document.querySelector('.dsp-flow').clientWidth))
  await links.first().click()
  const settled = receipts.at(-1).messageId
  assert.equal(await ui('message-id').innerText(), settled)
  await ui('reply').waitFor()
  const readCount = () => reads.filter(id => id === settled).length
  const first = readCount()
  assert(first > 0)
  // Cross the normal refresh interval. A settled receipt stays quiet until
  // the user explicitly asks to re-read it, even on a narrow display.
  await page.clock.fastForward(5000)
  await Promise.all([
    page.waitForResponse(res => res.url().endsWith('/progress') && res.request().postDataJSON().messageId === settled),
    ui('refresh').click(),
  ])
  assert.equal(readCount(), first + 1)

  // A caller whose workspace is not in the filtered list must still resolve
  // by exact session ID. Only an explicit folder choice should override it.
  await ui('new').click()
  await ui('workspace').locator('option:checked').filter({ hasText: '/repos/CurrentLab' }).waitFor({ state: 'attached' })
  await ui('prompt').fill('落到当前工作区')
  await ui('spawn').click()
  await ui('receipt').waitFor()
  assert.equal(writes.at(-1).args.workspaceId, 'space-current')
  assert(!Object.hasOwn(writes.at(-1).args, 'cwd'))

  await page.setViewportSize({ width: 720, height: 800 })
  await page.evaluate(() => { document.body.classList.remove('dark'); mount('settings.section') })
  await ui('address').waitFor()
  await ui('probe').click()
  await ui('health').waitFor()
  await ui('port').fill('70000')
  assert(await ui('save-port').isDisabled())
  await ui('port').fill('12345')
  await ui('save-port').click()
  await page.getByText('已保存', { exact: true }).waitFor()
  await ui('bridge').click()
  assert.equal(await ui('bridge').getAttribute('aria-checked'), 'false')
  await ui('default-model').selectOption(JSON.stringify(['fixture', 'demo']))
  await ui('default-effort').selectOption('high')
  await ui('save-defaults').click()
  assert.equal((await page.evaluate(() => window.currentConfig())).defaultEffort, 'high')
  hostUnavailable = true
  await page.evaluate(() => mount('conversation.view'))
  await page.getByText(/host_error/).first().waitFor()
  assert(await ui('new').isDisabled())
  assert.deepEqual(errors, [])
  console.log('PASS synthetic GUI: text safety, targets, IME, stale turn, retry IDs, stop, narrow view, flow evidence and paging, terminal refresh, cwd, settings, offline state')
}

let browser
try {
  browser = await chromium.launch({
    executablePath: process.env.DSH_TEST_CHROMIUM || undefined,
    env: { PATH: process.env.PATH, USERPROFILE: home, HOME: home, LANG: 'C.UTF-8' },
  })
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1000, height: 720 } })
  await test(page)
} finally {
  await browser?.close()
  rmSync(home, { recursive: true, force: true, maxRetries: 3 })
}

