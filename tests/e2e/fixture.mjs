// DSH Web integration fixture. All workspaces, tokens, and model responses are synthetic.

import assert from 'node:assert/strict'
import {spawn, execFileSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync, existsSync} from 'node:fs'
import {createServer} from 'node:http'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import {delimiter, dirname, join, resolve} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'

export async function until(check, label, timeout = 14000) {
  const deadline = Date.now() + timeout
  do {
    const value = await check()
    if (value) return value
    await delay(100)
  } while (Date.now() < deadline)
  throw new Error('Timed out: ' + label)
}

const readJson = path => JSON.parse(readFileSync(path, 'utf8'))
export const reviewPrompt = '核对这次改动的兼容范围，并列出需要补测的入口。'
export const seedPrompt = '整理一份派单桥的回归测试计划。'
export const existingPrompt = '先检查已有会话的投递和回执，不要修改原任务。'
export function replyFor(text) {
  const cliMarker = text.match(/dispatchcheck-cli-[a-z0-9-]+/)?.[0]
  if (cliMarker) return '已收到这条外部派单。验收编号：' + cliMarker
  if (text === seedPrompt) return '先验证已有会话，再从新工作区发起一次独立测试。'
  if (text === reviewPrompt) return '收到。先核对宿主版本，再分别检查已有会话、新建任务和跨工作区投递。'
  if (text.startsWith('dispatchcheck-spawn-')) return '已收到接口清单。需要我先检查哪一条调用链？'
  if (text === existingPrompt) return '收到。只核对目标会话、消息 ID 和回执，不改原任务。'
  return 'ack ' + text
}
export const scrub = message => String(message)
  .replace(/([?&]token=)[^&\s]+/gi, '$1[redacted]')
  .replace(/[a-fA-F0-9]{64}/g, '[redacted]')

function fixtureModel(requests, respond) {
  return createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
      res.writeHead(404).end(); return
    }
    try {
      const bytes = []
      for await (const chunk of req) bytes.push(chunk)
      const {model, messages, tools} = JSON.parse(Buffer.concat(bytes))
      const source = JSON.stringify(messages)
      const latest = messages.filter(m => m.role === 'user').map(m => JSON.stringify(m.content)).reverse()
      const marker = latest.map(text => [reviewPrompt, existingPrompt, seedPrompt].find(m => text.includes(m)) ||
        text.match(/dispatchcheck-[a-z0-9-]+/g)?.at(-1)).find(Boolean) || 'fixture'
      const title = source.includes('Generate the session title')
      requests.push({model, marker, title, tools: tools?.map(t => t.function?.name)})
      const response = await respond?.({model, messages, tools, marker, title}) ??
        (title ? '工作区回归计划' : replyFor(marker))
      const frames = typeof response === 'string' ? [[{role:'assistant',content:response}, null], [{}, 'stop']] :
        [[{role:'assistant', tool_calls:[{
          index:0, id:response.id || 'call_' + randomUUID(), type:'function',
          function:{name:response.name, arguments:JSON.stringify(response.args || {})}
        }]},null], [{},'tool_calls']]
      res.writeHead(200, {'Content-Type': 'text/event-stream'})
      for (const [delta, finish_reason] of frames) {
        const frame = {id:'fixture', object:'chat.completion.chunk', created:1, model,
          choices:[{index:0, delta, finish_reason}]}
        res.write('data: ' + JSON.stringify(frame) + '\n\n')
      }
      res.end('data: [DONE]\n\n')
    } catch (error) {
      console.error('Synthetic model failed:', scrub(error.message))
      if (!res.headersSent) res.writeHead(400)
      res.end()
    }
  })
}

// Profiles are always new. The host and Chromium never see the caller's cloud API credentials.
export async function withHost(archive, body, {respond} = {}) {
  const run = process.env
  assert.ok(run.DSH_TEST_CLI, 'Set DSH_TEST_CLI to the installed dsh lib/bin.js')
  const cli = realpathSync(run.DSH_TEST_CLI)
  const tools = createRequire(cli)
  const {chromium} = tools('playwright')
  const dshVersion = readJson(join(dirname(cli), '..', 'package.json')).version
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'dispatch-browser-')))
  const home = join(dir, 'home')
  const dsh = join(home, '.dsh')
  const profile = join(dsh, 'profiles', 'web')
  const workspaces = {}
  const requests = []
  const model = fixtureModel(requests, respond)
  const env = {
    HOME: home, USERPROFILE: home, DSH_HOME:dsh, XDG_CONFIG_HOME:join(home,'config'),
    XDG_CACHE_HOME:join(home,'cache'), XDG_DATA_HOME:join(home,'data'),
    PATH:[join(dirname(cli), '../../..', '.bin'), run.PATH].join(delimiter),
    LANG:'C.UTF-8', DSH_TEST_MODEL_KEY:'synthetic-local-model',
    PNPM_HOME:run.DSH_TEST_PNPM_HOME || join(home,'pnpm'),
    NO_UPDATE_NOTIFIER:'1', CI:'1'
  }
  let child, browser, output = ''
  const stop = async () => {
    if (!child) return
    if (child.exitCode == null && !child.signalCode) {
      child.kill('SIGTERM')
      await until(() => child.exitCode != null || child.signalCode, 'DSH shutdown', 10000)
        .catch(() => { child.kill('SIGKILL'); throw new Error('DSH shutdown did not finish') })
    }
    child = undefined
  }
  const start = async () => {
    assert.equal(child, undefined, 'stop previous host first')
    output = ''
    const processHandle = spawn(process.execPath, [cli, 'web', '--host', '127.0.0.1', '--port', '0', '--no-open'], {
      env, cwd:home, stdio:['ignore', 'pipe', 'pipe']
    })
    child = processHandle
    for (const pipe of [child.stdout, child.stderr]) {
      pipe.on('data', data => { if (child === processHandle) output += data.toString() })
    }
    return until(() => {
      if (child.exitCode != null) throw new Error('DSH exited: ' + child.exitCode)
      return output.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_-]+/)?.[0]
    }, 'DSH entry URL', 30000)
  }
  try {
    mkdirSync(join(dsh, 'storages'), {recursive:true})
    {
      assert.ok(archive?.endsWith('.tgz') && existsSync(archive), 'provide an npm pack .tgz')
      const args = [cli, 'plugin', '--profile', 'web', 'add', resolve(archive)]
      if (run.DSH_TEST_OFFLINE === '1') args.push('--offline')
      const installEnv = {...env, XDG_CACHE_HOME:run.DSH_TEST_PNPM_CACHE || env.XDG_CACHE_HOME}
      execFileSync(process.execPath, args, {env:installEnv, cwd:home, timeout:120000, stdio:['ignore','pipe','pipe']})
      const name = 'dsh-dispatch-bridge'
      assert.ok(readJson(join(profile,'package.json')).dsh.profile.bundles.includes(name))
      const plugin = readJson(join(profile, 'node_modules', name, 'package.json'))
      assert.equal(plugin.name, name)
      console.log('Installed', plugin.name + '@' + plugin.version, 'on DSH Web', dshVersion)
    }
    await new Promise((ok, fail) => { model.once('error', fail).listen(0, '127.0.0.1', ok) })
    const now = new Date().toISOString()
    for (const title of ['DispatchLab','ReviewLab']) {
      const path = join(home, title)
      mkdirSync(path)
      workspaces[randomUUID()] = {path, title, sessionIds:[], createdAt:now, updatedAt:now}
    }
    writeFileSync(join(dsh,'storages','workspace.json'), JSON.stringify({
      unit:{name:'workspace',version:2},
      global:{initialized:true,workspaceIds:Object.keys(workspaces),archivedSessionIds:[],pinnedSessionIds:[]},
      tables:{workspaces}
    }))
    const providers = {fixture:{displayName:'Test fixture',apiKeyEnv:'DSH_TEST_MODEL_KEY',
      api:'openai-completions',baseURL:'http://127.0.0.1:' + model.address().port + '/v1',
      models:[{id:'general',name:'General'},{id:'review',name:'Review',reasoningEfforts:{high:'high'}}]
    }}
    writeFileSync(join(profile,'cordis.patch.yml'), JSON.stringify([
      {id:'ui-settings-general',config:{welcomeNoticeVersion:'2026-09-28.1'}},
      {id:'agent-preset-registry',config:{default:'standard'}},
      {id:'agent-default-model',config:{provider:'fixture',model:'general'}},
      {id:'llm-pi-ai',config:{providers}}
    ]))
    browser = await chromium.launch({executablePath:run.DSH_TEST_CHROMIUM || undefined, env})
    const errors = []
    const newPage = async url => {
      const page = await browser.newPage({locale:'zh-CN', timezoneId:'Asia/Singapore',
        colorScheme:run.DSH_TEST_THEME || 'light', viewport:{width:1600,height:1120}})
      page.setDefaultTimeout(12000)
      page.on('pageerror', error => errors.push(scrub(error.message).slice(0,400)))
      page.on('response', async response => {
        if (!response.ok() && response.url().includes('/api/dispatch-bridge/')) {
          const result = await response.json().catch(() => ({}))
          console.error('Plugin request:', new URL(response.url()).pathname, response.status(), result.code)
        }
      })
      await page.route('**/*', route => {
        const u = new URL(route.request().url())
        return u.origin === new URL(url).origin || ['blob:','data:'].includes(u.protocol)
          ? route.continue() : route.abort()
      })
      await page.goto(url)
      await page.getByText('DispatchLab',{exact:true}).first().waitFor()
      return page
    }
    await body({dir, dsh, home, profile, workspaces, requests, start, stop, newPage, dshVersion})
    assert.deepEqual(errors, [], 'no browser page errors')
  } catch (error) {
    const filtered = output.split('\n').filter(s=>/error|failed|warn|dispatch-bridge/i.test(s))
    if (filtered.length) console.error(scrub(filtered.join('\n').slice(-2000)))
    throw error
  } finally {
    await browser?.close().catch(() => {})
    await stop().catch(e=>console.warn(e.message))
    model.closeAllConnections()
    model.close()
    if (existsSync(dir)) rmSync(dir,{recursive:true, force:true, maxRetries:3})
  }
}

export async function seedSession(page) {
  const marker = seedPrompt
  await page.getByText('DispatchLab',{exact:true}).first().hover()
  await page.getByRole('button',{name:'在“DispatchLab”中新建会话',exact:true}).click()
  await page.locator('[contenteditable=true]').last().fill(marker)
  await page.getByRole('button',{name:'发送消息',exact:true}).click()
  await page.getByText(replyFor(marker),{exact:true}).last().waitFor()
  const id = await page.evaluate(() => JSON.parse(localStorage.getItem('dsh.sessions.current') || '{}').sessionId)
  assert.ok(id, 'DSH must persist the selected session')
  return {id, marker}
}

