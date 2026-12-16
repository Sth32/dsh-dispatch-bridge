import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { replyFor } from './fixture.mjs'
import { checkReply } from './bridge.mjs'

// Every command runs in a new OS process. Only the test profile location is
// inherited; the package must discover the listener and read its own token.
const execute = promisify(execFile)
export async function invokeCli({ profile, dsh }, action, args, {stdin = false} = {}) {
  const script = join(profile, 'node_modules', 'dsh-dispatch-bridge', 'bin', 'dispatch.js')
  // Keep the fixture's local streaming server responsive while CLI wait blocks.
  const task = execute(process.execPath, [script, action, stdin ? '-' : JSON.stringify(args)], {
    env:{DSH_HOME:dsh, DSH_PROFILE:'web'}, timeout:15000, encoding:'utf8'
  })
  if (stdin) task.child.stdin.end(JSON.stringify(args) + '\n')
  const {stdout} = await task
  return JSON.parse(stdout)
}

// Render a transcript of the subprocesses' actual arguments and selected
// stdout fields. Deliberately not styled or described as native terminal UI.
async function transcript(page, version, records, capture) {
  const report = await page.context().browser().newPage()
  try {
    await report.setViewportSize({width:1440, height:980})
    await report.setContent(`<!doctype html><html lang="zh-CN"><meta charset="utf-8">
      <style>
        *{box-sizing:border-box}body{margin:0;background:#101823;color:#eff5fa;padding:50px 60px;
        font:20px/1.45 system-ui,"Noto Sans CJK SC",sans-serif}
        header{display:flex;align-items:center;justify-content:space-between}
        h1{margin:0;font-weight:650;font-size:36px}strong{color:#71dfc9;font-size:18px}
        p{color:#b5c6d8;margin:12px 0 24px}article{border-top:1px solid #354459;padding:18px 0 16px}
        h2{margin:0 0 7px;font-size:19px;color:#91b8e8}
        pre{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:18px/1.56 monospace;color:#e7eff8}
        pre.cmd{color:#75e2ce}footer{color:#b5c6d8;margin-top:6px;font-size:17px}
      </style><header><h1>外部 CLI 派单 · 实测记录</h1><strong></strong></header>
      <p>每条命令独立启动进程，自动发现端口。下方为实际命令参数和返回字段摘录，并非终端截图。</p>
      <main></main><footer>BRIDGE 指向已安装插件的 bin/dispatch.js。会话为隔离测试数据，回复来自本地合成模型。</footer></html>`)
    await report.evaluate(({version, records}) => {
      document.querySelector('strong').textContent = 'DSH Web ' + version + '   /   DSH_PROFILE=web'
      for (const [label, action, args, lines] of records) {
        const section = document.createElement('article')
        const append = (tag, value, cls='') => {
          const node = document.createElement(tag)
          node.textContent = value
          node.className = cls
          section.append(node)
        }
        append('h2',label)
        append('pre', '$ node "$BRIDGE" ' + action + " '" + JSON.stringify(args) + "'", 'cmd')
        append('pre',lines.map(line => JSON.stringify(line)).join('\n'))
        document.querySelector('main').append(section)
      }
    }, {version,records})
    const height = await report.evaluate(() => document.body.offsetHeight)
    await report.setViewportSize({width:1440, height:Math.ceil(height)})
    await capture(report, 'external-cli')
  } finally {
    await report.close()
  }
}

export async function cliDispatch(host, bridge, sessionId, page, capture) {
  const records = []
  const run = async (label, action, args, select) => {
    const result = await invokeCli(host, action, args)
    assert.equal(result.ok, true)
    records.push([label,action,args,select(result)])
    return result
  }
  const list = await run('01   找到已有会话', 'list', {filter:sessionId},
    ({sessions:[{sessionId,title,status}]}) => [{sessionId,title,status}])
  assert.deepEqual(list.sessions.map(s => s.sessionId),[sessionId])
  const text = '请确认收到外部派单，返回验收编号 dispatchcheck-cli-' + randomUUID().slice(0,8)
  const args = {sessionId,mode:'queue',text,requestId:randomUUID()}
  const sent = await run('02   投递到原会话，取得消息 ID', 'send', args,
    ({ok,source,delivered,state,messageId}) => [{ok,source,delivered,state,messageId}])
  assert.equal(sent.sessionId, sessionId)
  assert.equal(sent.source, 'external')
  assert.equal(sent.delivered, 'next-turn')
  const receipt = {sessionId,messageId:sent.messageId}
  const wait = await run('03   等待该条派单结束', 'wait', {...receipt,timeoutMs:8000},
    ({done,timedOut,elapsedMs}) => [{done,timedOut,elapsedMs}])
  assert.ok(wait.done && !wait.timedOut)
  const read = await run('04   按原会话和消息 ID 读回本轮回复', 'progress', receipt,
    ({sessionId,receipt:{messageId},state,targetTurn,lastReply}) => [{sessionId,messageId},{state,targetTurn,lastReply}])
  assert.equal(read.receipt.messageId,sent.messageId)
  assert.equal(read.state,'completed')
  assert.equal(read.lastReply,replyFor(text))
  const replay = await invokeCli(host, 'send', args)
  assert.equal(replay.messageId, sent.messageId)
  assert.equal(replay.replayed, true)
  await checkReply(bridge, sessionId, sent.messageId, text, '[External dispatch] ')
  await page.getByText(read.lastReply, {exact:true}).last().waitFor()
  await page.getByText('收到执行请求',{exact:true}).first().click()
  await page.getByText(text, {exact:false}).first().waitFor()
  await capture(page,'external-target')
  if (process.env.DSH_TEST_SCREENSHOTS) await transcript(page, host.dshVersion, records, capture)
  console.log('PASS installed CLI: list, send, wait, progress, idempotent retry, native session readback')
  return read
}
