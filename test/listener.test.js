import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, stat, chmod, symlink, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { environment } from './fixture.js'
import { Listener, authenticate } from '../src/listener.js'
import { privateDirectory, privateRead } from '../src/storage.js'
import { routes } from '../src/protocol.js'

const token = '5'.repeat(64)
const auth = { 'x-task-bridge-token':token }
const authority = '127.0.0.1:41234'

test('non-loopback, browser, proxy and mismatched authority are rejected before any operation', () => {
  for (const [remoteAddress,headers] of [
    ['172.16.1.1',{}], ['::ffff:127.0.0.1',{}], ['127.0.0.1',{host:'user.example'}],
    ['127.0.0.1',{origin:'null'}], ['127.0.0.1',{'sec-fetch-site':'same-site'}],
    ['127.0.0.1',{'x-forwarded-for':'192.0.2.1'}]
  ]) {
    assert.throws(() => authenticate({ socket:{remoteAddress}, headers:{host:authority,...auth,...headers} },
      Buffer.from(token),authority), {code:'local_only'})
  }
  assert.doesNotThrow(()=>authenticate({socket:{remoteAddress:'127.0.0.1'},headers:{host:authority,...auth}},
    Buffer.from(token),authority))
})

async function start(f,t) {
  const listener = new Listener(f.root, (...args) => f.invoke(...args))
  t.after(() => listener.configure({enabled:false}))
  await listener.configure(f.config)
  const snapshot = await listener.status(true)
  assert.equal(snapshot.probe,'ok')
  assert.equal(snapshot.listening,true)
  return { listener, snapshot, headers:{ 'X-Task-Bridge-Token':(await readFile(snapshot.tokenFile,'utf8')).trim(),
    'Content-Type':'application/json' } }
}

test('all seven endpoints require a valid token; hostile inputs create no side effects', async t => {
  const f = await environment(t)
  const a = f.add()
  const {snapshot, headers} = await start(f,t)
  const base = snapshot.baseURL
  for (const [route,method] of Object.entries(routes)) {
    for (const credentials of [{}, auth]) {
      const response = await fetch(base + route,{method,headers:credentials,
        body:method==='POST'?JSON.stringify({sessionId:a.id,text:'denied',prompt:'denied'}):undefined})
      assert.equal(response.status,401)
      assert.match(response.headers.get('content-type'),/application\/json/)
      assert.equal((await response.json()).code,'unauthorized')
    }
  }
  for (const [url, body, status] of [['/v1/send','{',400],['/v1/spawn','[]',400],
    ['/v1/send','x'.repeat(130*1024),413],['/v1/send','{}',400],['/v1/list','{}',405],['/v1/missing','{}',404]]) {
    const r = await fetch(base+url,{method:'POST',headers,body})
    assert.equal(r.status,status,url)
    await r.text()
  }
  assert.equal((await fetch(base+'/v1/progress?sessionId=a&sessionId=b',{headers})).status,400)
  assert.equal((await fetch(base+'/v1/send',{method:'POST',headers:{...headers,'content-type':'text/plain'},body:'{}'})).status,415)
  assert.equal(a.inbox.nextTurn.length,0)
  assert.equal(f.agents.size,1)
})

test('endpoint discovery rotates token, clean disable closes socket, fixed-port collision fails closed', async t => {
  const f = await environment(t)
  const {snapshot:old,headers,listener} = await start(f,t)
  const secret = headers['X-Task-Bridge-Token']
  assert.ok(!(await readFile(old.discoveryFile,'utf8')).includes(secret))
  if (process.platform !== 'win32') {
    assert.equal((await stat(old.tokenFile)).mode & 0o077,0)
    assert.equal((await stat(old.discoveryFile)).mode & 0o077,0)
  }
  const port = Number(new URL(old.baseURL).port)
  const other = new Listener(f.root, () => { throw Error('never called') })
  await other.configure({...f.config,port})
  assert.equal((await other.status()).error,'port_in_use')
  assert.equal((await listener.status(true)).probe,'ok')
  await listener.configure({enabled:false})
  assert.equal((await listener.status(true)).probe,'off')
  for (const file of [old.discoveryFile,old.tokenFile]) await assert.rejects(readFile(file),{code:'ENOENT'})
  await assert.rejects(fetch(old.baseURL+'/v1/list',{headers}))
  await listener.configure({...f.config,port})
  assert.equal((await listener.status(true)).baseURL,old.baseURL)
  assert.equal((await fetch(old.baseURL+'/v1/list',{headers})).status,401,'stale token refused even on same port')
})

test('owner-only descriptor and token, no symlinks', async t => {
  if (process.platform === 'win32') return t.skip('POSIX mode and unprivileged symlink fixture')
  const f = await environment(t)
  const dir = await privateDirectory(f.root), secret = join(dir,'sample')
  await writeFile(secret,'token',{mode:0o644})
  await chmod(secret,0o644)
  await assert.rejects(privateRead(secret),{code:'unsafe_file'})
  await chmod(secret,0o600)
  assert.equal(await privateRead(secret),'token')
  const alias = join(dir,'alias')
  await symlink(secret,alias)
  await assert.rejects(privateRead(alias),{code:'unsafe_file'})
  const profile = join(f.root,'second')
  await mkdir(profile)
  await symlink(dir,join(profile,'dispatch-bridge'))
  await assert.rejects(privateDirectory(profile),{code:'unsafe_directory'})
})

test('probe checks both discovery files, not just private in-memory credentials', async t => {
  const f = await environment(t)
  const {snapshot,listener,headers} = await start(f,t)
  const original = await readFile(snapshot.discoveryFile,'utf8')
  await writeFile(snapshot.tokenFile, '0'.repeat(64))
  assert.equal((await listener.status(true)).probe,'failed')
  await writeFile(snapshot.tokenFile,headers['X-Task-Bridge-Token'])
  assert.equal((await listener.status(true)).probe,'ok')
  await writeFile(snapshot.discoveryFile,JSON.stringify({...JSON.parse(original),instance:'stale'}))
  assert.equal((await listener.status(true)).probe,'failed')
  await writeFile(snapshot.discoveryFile,original)
  assert.equal((await listener.status(true)).probe,'ok')
})
