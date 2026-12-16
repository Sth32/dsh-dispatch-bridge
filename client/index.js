/* Native DSH web client. No runtime dependencies beyond the host's React.
 * Entry points: session-bound view and copy utility, settings and bundle editor.
 * Host-only settings revisions, authenticated same-origin requests, exact IDs.
 * The local bridge token never enters the browser.
 */
window.__ModuleLoader__.load({
  id: 'dsh-dispatch-bridge',
  factory(require) {
    'use strict'
    const React = require('react')
    const { createElement: h, useState, useEffect, useRef, useCallback, useSyncExternalStore } = React
    const NS = 'dispatchBridge'
    const key = 'dispatch-bridge'
    const copy = {
      nav: ['派单桥', 'Dispatch bridge'], tab: ['派单', 'Dispatch'],
      loading: ['读取中…', 'Loading…'], refresh: ['刷新', 'Refresh'], retry: ['重新加载', 'Reload'],
      failed: ['连接失败，请检查插件和宿主状态。', 'Connection failed. Check the plugin and host.'],
      uncertain: ['未收到回执。先核对投递记录，避免重复发送。', 'Receipt unavailable. Check dispatch history before resending.'],
      readonly: ['当前设置只读。', 'These settings are read-only.'], changed: ['设置未保存。请刷新，核对最新配置。', 'Not saved. Refresh and check the current settings.'],
      save: ['保存', 'Save'], saved: ['已保存', 'Saved'], copy: ['复制', 'Copy'], copied: ['已复制', 'Copied'],
      copyId: ['复制会话 ID', 'Copy session ID'], noCopy: ['复制失败，请手动复制。', 'Copy failed. Select and copy the text.'],
      external: ['外部派单', 'External dispatch'], hint: ['仅允许本机持有令牌的客户端查询和操作会话。关闭后仍可在 DSH 内派单。', 'Only local clients with the token can query and control sessions. DSH dispatch works without this bridge.'],
      online: ['正在监听', 'Listening'], off: ['外部桥已关闭', 'Bridge off'], stopped: ['未监听', 'Not listening'], disabled: ['派单已停用', 'Dispatch disabled'],
      switch: ['允许本机客户端连接', 'Allow local clients'], address: ['当前地址', 'Live address'], discovery: ['发现文件', 'Discovery file'],
      token: ['令牌文件', 'Token file'], note: ['重启后端口可能变化。客户端每次连接前读取发现文件，不要保存旧地址。', 'The port can change after restart. Read the discovery file at connection time instead of saving this address.'],
      probe: ['测试连接', 'Test connection'], passed: ['本机鉴权通过', 'Local authentication passed'], failedProbe: ['连接测试失败，请检查端口和令牌文件。', 'Connection test failed. Check the port and token file.'],
      port: ['监听端口', 'Port'], auto: ['0 为自动分配，也可指定 1–65535。', '0 selects a free port. Set 1–65535 for a fixed port.'],
      invalid: ['请输入范围内的整数。', 'Enter a whole number in range.'],
      defaults: ['新任务默认值', 'Defaults for new tasks'], defaultHint: ['手动指定优先。没有设置时沿用宿主默认模型。', 'Explicit choices take priority. Otherwise the host model is used if no default is set.'],
      route: ['模型', 'Model'], effort: ['思考等级', 'Reasoning'], space: ['工作区', 'Workspace'], host: ['宿主默认', 'Host default'], inherited: ['按派单设置', 'Use dispatch defaults'],
      autoSpace: ['按派单来源决定', 'Based on dispatch source'], missing: ['当前配置不可用', 'Configured option unavailable'],
      queueLimit: ['每个会话的排队上限', 'Queue limit per session'], applyDefaults: ['保存默认值', 'Save defaults'], discard: ['还原', 'Discard'],
      internal: ['会话派单', 'Session dispatch'], inApp: ['打开已有对话的「派单」标签，可选择目标会话并跟踪回执。', 'Open Dispatch in a conversation to choose a session and follow delivery.'],
      new: ['新建任务', 'New task'], sessions: ['会话', 'Sessions'], receipts: ['投递记录', 'History'],
      search: ['搜索标题、团队、目录或 ID', 'Search title, team, path or ID'], none: ['没有匹配的会话', 'No matching sessions'],
      emptyHistory: ['还没有投递记录', 'No dispatches yet'], historyNote: ['投递回执仅表示消息状态，不代表任务完成。', 'Delivery status is not proof that the task is complete.'],
      choose: ['选择目标会话', 'Choose a destination'], chooseHint: ['选中已有会话查看进度，或新建任务指定工作区。', 'Select a session to view progress, or start a task in a workspace.'],
      noTitle: ['未命名会话', 'Untitled session'], ungrouped: ['无工作区', 'No workspace'], current: ['当前', 'Current'], all: ['全部', 'All'],
      running: ['执行中', 'Running'], idle: ['空闲', 'Idle'], cold: ['未加载', 'Not loaded'], unknown: ['未知', 'Unknown'], busy: ['忙碌', 'Busy'],
      back: ['返回列表', 'Back to list'], open: ['打开会话', 'Open session'], more: ['显示更多', 'Show more'], turn: ['轮次', 'Turn'],
      queued: ['已排队', 'Queued'], accepted: ['已受理', 'Accepted'], consumed: ['已读取', 'Read'], delivered: ['已投递', 'Delivered'],
      pending: ['等待投递', 'Pending'], rejected: ['已拒绝', 'Rejected'], error: ['失败', 'Failed'], cancelled: ['已取消', 'Cancelled'],
      queue: ['下一轮', 'Next turn'], steer: ['当前轮', 'Current turn'], queueCount: ['等待下轮', 'Next-turn queue'], steerCount: ['等待下一步', 'Next-step queue'],
      changedTurn: ['轮次已变化。请重新选择投递方式。', 'The turn changed. Choose a delivery mode again.'],
      queuedHint: ['排在已有消息之后，不打断当前轮。', 'Queue after existing messages. No interruption.'],
      steerHint: ['补充到这一轮的下一步，不转交后续轮次。', 'Send to the next step of this turn only.'],
      send: ['发送指令', 'Send'], sending: ['提交中…', 'Submitting…'], text: ['给目标会话的指令', 'Instruction for the destination'],
      stop: ['停止本轮', 'Stop turn'], stopHint: ['仅停止本轮。排队消息保留，可能需要新消息唤醒。', 'Stop this turn only. Queued messages remain and may need a new message to resume.'], cancel: ['取消', 'Cancel'],
      confirm: ['确认停止', 'Confirm stop'], stoppedTurn: ['已请求停止本轮', 'Stop requested'],
      receipt: ['本次回执', 'Delivery receipt'], lastReply: ['最近回复', 'Latest reply'], noReply: ['暂无回复', 'No reply yet'],
      replyHint: ['来自该会话，未必对应本次派单。', 'From this session; it may not be a reply to this dispatch.'],
      relation: ['关联此条指令', 'Reference this dispatch'], reference: ['引用', 'Reference'], request: ['请求 ID', 'Request ID'],
      team: ['团队', 'Team'], title: ['任务标题', 'Task title'], optional: ['选填', 'Optional'], prompt: ['任务内容', 'Instructions'],
      create: ['创建并派单', 'Create & send'], existing: ['已有会话', 'Existing session'], latest: ['最近投递', 'Recent dispatches'],
      unavailable: ['目标会话不可用，请核对 ID。', 'The destination is unavailable. Check its ID.'],
      origin: ['来自', 'From'], code: ['消息 ID', 'Message ID'], result: ['状态', 'Status'],
      limit: ['仅显示最近的会话。可输入标题或 ID 缩小范围。', 'Showing recent sessions. Enter a title or ID to narrow the list.'],
      summary: ['会话概况', 'Session overview'], goal: ['目标', 'Goal'], tasks: ['任务清单', 'Tasks'],
      linkedReply: ['对应轮次的回复', 'Reply from this turn'], sentCommand: ['派单内容', 'Dispatched instruction'],
      responded: ['已回复', 'Replied'], completed: ['轮次结束', 'Turn ended'], canceled: ['已取消', 'Canceled'],
      unknownDelivery: ['投递待核实', 'Unverified'], trace: ['本轮记录', 'Turn history'], sent: ['指令', 'Instruction'], assistant: ['回复', 'Reply'],
      scope: ['筛选', 'Filter'], inProgress: ['执行中', 'Running'], teamView: ['按团队分组', 'Group by team'],
      deepLink: ['外部关联', 'External reference'], owner: ['发起会话', 'Source session'], hostUI: ['手动派单', 'Manual'],
      externalUI: ['外部客户端', 'Local client'], system: ['会话派单', 'Session relay'], overview: ['团队', 'Teams'],
      queueTip: ['排队消息', 'Pending messages'], noneTeam: ['无团队', 'No team'], other: ['其他任务', 'Other tasks'],
      loadingTarget: ['正在核对会话…', 'Checking destination…'],
      archive: ['目标已归档，请先在 DSH 中恢复会话。', 'This session is archived. Restore it in DSH first.'],
      queueFull: ['目标队列已满。等已有消息被读取后再发。', 'Queue full. Wait for earlier messages to be read.'],
      noTurn: ['没有运行中的轮次。请改选「下一轮」。', 'There is no active turn. Choose Next turn.'],
      oldTurn: ['目标轮次已变化。这条指令没有发送，请刷新后重选。', 'The turn changed. Nothing was sent. Refresh and select the turn again.'],
      noSpace: ['工作区不可用。请选择已在 DSH 注册的目录。', 'Select an available, registered DSH workspace.'],
      proxyIssue: ['该端口已被占用。改为 0 自动分配，或选择其他端口。', 'The port is busy. Use 0 to assign a free port or choose another.'],
      badStore: ['无法读取回执，请检查配置目录的访问权限。', 'Cannot read receipts. Check the permissions of the profile directory.'],
      blocked: ['连接未建立。请检查插件日志和本机目录权限。', 'Bridge unavailable. Check the plugin log and directory permissions.'],
      deliveryUnknown: ['未确认投递结果，请根据 ID 核对原请求，不要重复派单。', 'Unconfirmed delivery. Check the original request by ID before sending again.'],
      createdOnly: ['会话已创建，但尚未收到指令。按下面的 ID 查找会话后再发。', 'Session created without a message. Find it by the ID below and send there.'],
      noRoute: ['模型或思考等级不可用，重新选择后再派单。', 'Choose an available model and reasoning level.'],
      homeHint: ['当前会话未关联工作区，也没有插件默认值。未选工作区将使用用户主目录。', 'Neither the source session nor the plugin has a workspace. Without a selection, the user home directory will be used.'],
      sourceSpace: ['当前工作区', 'Current workspace'], home: ['用户主目录', 'Home directory'],
      journalHint: ['最近投递，不是完整会话历史。', 'Recent dispatches, not full session history.'],
      map: ['协作图', 'Flow'], links: ['派单关系', 'Dispatch flow'], involved: ['本会话相关', 'This session'],
      graphHint: ['只展示近期回执能确认的投递，按来源归组。点目标查看原单。', 'Only verified recent deliveries, grouped by source. Select a destination to inspect its receipt.'],
      graphSearch: ['查找来源、目标、团队或 ID', 'Search sources, destinations, teams or IDs'],
      noEdges: ['没有可确认的投递关系。', 'No verified delivery links.'],
      spawnLink: ['新建会话', 'Created'], reported: ['通知已排队', 'Notice queued'],
      channel: ['来源渠道', 'Channel'], count: ['投递', 'Deliveries'], older: ['加载更早的回执', 'Load older receipts'],
      historySearch: ['查找标题、会话、消息或请求 ID', 'Search title, session, message or request ID'],
      invalidSession: ['该会话已不可用，请检查并重新选择。', 'Session unavailable. Check the target and select again.'],
      reset: ['清空', 'Clear'], time: ['投递时间', 'Sent at'], path: ['目录', 'Directory'],
      bridgeHelp: ['在设置 → 派单桥中管理外部连接', 'Manage local access in Settings → Dispatch bridge'],
      ping: ['检测中…', 'Testing…'], late: ['请先检查投递状态。', 'Check delivery status first.'],
    }
    const dictionaries = Object.fromEntries(['zh', 'en'].map((locale, i) => [locale,
      Object.fromEntries(Object.entries(copy).map(([name, values]) => [name, values[i]]))]))
    const glyphs = {
      bridge: 'M6 12h4c2 0 2-1 2-2V7q0-2 2-2h5m-3-3 3 3-3 3M8 12h2q2 0 2 2v3q0 2 2 2h5m-3-3 3 3-3 3M6 12a1.8 1.8 0 1 0-3.6 0 1.8 1.8 0 1 0 3.6 0',
      copy: 'M9 7h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2ZM3 15V5a2 2 0 0 1 2-2h10',
      check: 'm5 12 4 4L19 6', arrow: 'M5 19 19 5M6 5h13v13',
      back: 'm10 5-7 7 7 7M3 12h18', plus: 'M12 4v16M4 12h16', refresh: 'M20 4v6h-6M20 10a8 8 0 1 0-.6 6',
      search: 'M18 10.5a7.5 7.5 0 1 0-15 0 7.5 7.5 0 1 0 15 0ZM16 16l5 5',
      send: 'M3 4l18 8-18 8 3-8-3-8ZM6 12h15', warning: 'M12 3 2 21h20L12 3Zm0 6v5m0 3v.1',
      inbox: 'M3 14h5l2 3h4l2-3h5M7 4h10l4 10v6H3v-6Z', stop: 'M5 5h14v14H5z',
      folder: 'M3 18V5h6l2 2h10v12H3z', clock: 'M21 12a9 9 0 1 0-18 0 9 9 0 0 0 18 0ZM12 7v5l3 2',
      route: 'M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4M9 16v4',
    }
    const icon = (name, size = 16) => h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
      stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
    h('path', { d: glyphs[name] }))
    const box = (className, ...children) => h('div', { className }, ...children)
    const btn = (label, onClick, opts = {}, glyph) => h('button', { type: 'button', onClick, ...opts }, glyph && icon(glyph), label)
    const desc = text => h('p', { className: 'dsp-sub' }, text)
    const title = (text, props) => h('strong', { className: 'dsp-title', ...props }, text)
    const attr = id => ({ 'data-dsp': id })
    const field = (label, control, hint) => h('label', { className: 'dsp-field' }, h('span', null, label), control, hint && desc(hint))
    const alert = text => text ? h('div', { role: 'alert', className: 'dsp-alert' }, icon('warning'), h('span', null, text)) : null
    const time = value => value && !isNaN(+new Date(value)) ? new Date(value).toLocaleString(undefined,
      { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''
    const short = value => String(value || '').replace(/^session-(?=.)/, '').slice(0, 8)
    const modelId = row => row.provider && row.model ? JSON.stringify([row.provider, row.model]) : ''
    const findModel = (rows, value) => rows.find(row => modelId(row) === value)
    const label = (t, id) => Object.hasOwn(copy, id) ? t(id) : String(id || t('unknown'))
    function badge(t, state, name) {
      const color = /^(online|passed|consumed|delivered|completed|responded)$/.test(state) ? 'green'
        : /^(running|busy|pending|accepted|queued)$/.test(state) ? 'blue'
          : /^(error|failed|stopped|rejected|failedProbe|uncertain)$/.test(state) ? 'red' : ''
      return h('span', { className: 'dsp-badge ' + color, ...attr(name) }, h('i'), label(t, state === 'failed' ? 'error' : state === 'uncertain' ? 'unknownDelivery' : state))
    }
    const statusCode = snap => !snap ? 'loading' : !snap.enabled ? 'disabled'
      : snap.listening ? 'online' : snap.bridgeEnabled || snap.error ? 'stopped' : 'off'

    async function request(action, payload = {}, signal) {
      const response = await globalThis.fetch('/api/dispatch-bridge/' + action, {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), signal,
      })
      const body = await response.json()
      if (!response.ok || body?.ok !== true) {
        const err = new Error('Dispatch request failed')
        err.code = body?.code || ('HTTP ' + response.status)
        err.detail = typeof body?.error === 'string' ? body.error.slice(0, 256) : ''
        err.ids = [body?.sessionId, body?.messageId, body?.requestId].filter(id => typeof id === 'string' && id.length <= 160)
        throw err
      }
      return body
    }
    const errorLabels = new Map(Object.entries({
      stale_turn: 'oldTurn', not_running: 'noTurn', queue_full: 'queueFull', archived: 'archive',
      not_found: 'invalidSession', disabled: 'disabled', unknown_model: 'noRoute', invalid_effort: 'noRoute',
      invalid_workspace: 'noSpace', unregistered_workspace: 'noSpace', invalid_cwd: 'noSpace',
      port_in_use: 'proxyIssue', storage_unavailable: 'badStore', bridge_unavailable: 'blocked',
      delivery_unknown: 'deliveryUnknown', session_created: 'createdOnly', model_unavailable: 'noRoute',
      invalid_model: 'noRoute', target_turn_required: 'oldTurn',
    }))
    const reason = (t, err, unknown = 'failed') => {
      if (!err?.code) return t(unknown)
      const name = errorLabels.get(err.code)
      return [name ? t(name) : err.detail, err.code, ...(err.ids || [])].filter(Boolean).join(' · ')
    }

    // Only the mounted owner can publish results. The next poll is scheduled
    // after settlement, never on top of a slow read. Mutations are never polled.
    function useRead(action, payload = {}, { interval = 0, active = true, debounce = 0, observation = '' } = {}) {
      const args = JSON.stringify(payload)
      const [state, set] = useState({})
      const [generation, rerun] = useState(0)
      const refresh = useCallback(() => rerun(n => n + 1), [])
      useEffect(() => {
        if (!active) return
        let alive = true, terminal = false, timer, inflight
        const input = JSON.parse(args)
        const poll = async () => {
          if (!alive || terminal || inflight || document.hidden) return
          clearTimeout(timer)
          inflight = new AbortController()
          const timeout = setTimeout(() => inflight.abort(), 12000)
          try {
            const data = await request(action, input, inflight.signal)
            // Frozen receipts need no transcript polling. A manual refresh or a
            // newer host session-list projection will still trigger a fresh read.
            terminal = action === 'progress' && !!input.messageId &&
              ['completed', 'failed', 'canceled'].includes(data.receipt?.state ?? data.state)
            if (alive) set({ data, args })
          } catch (error) {
            if (alive) set(prev => ({ data: prev.args === args ? prev.data : undefined, error, args }))
          } finally {
            clearTimeout(timeout)
            inflight = undefined
            if (alive && !terminal && interval && !document.hidden) timer = setTimeout(poll, interval)
          }
        }
        const visibility = () => { if (!document.hidden) poll(); else clearTimeout(timer) }
        document.addEventListener('visibilitychange', visibility)
        timer = setTimeout(poll, debounce)
        return () => {
          alive = false
          clearTimeout(timer)
          inflight?.abort()
          document.removeEventListener('visibilitychange', visibility)
        }
      }, [action, args, generation, interval, active, debounce, observation])
      return { ...(active && state.args === args ? state : {}), refresh }
    }
    function useWrite(t) {
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const lock = useRef(false)
      const pending = useRef(null)
      const submit = async (action, body, success) => {
        if (lock.current) return
        lock.current = true
        setBusy(true)
        setError('')
        try {
          if (action === 'send' || action === 'spawn') {
            const fingerprint = JSON.stringify([action, body])
            if (pending.current?.fingerprint !== fingerprint) pending.current = { fingerprint, id: globalThis.crypto.randomUUID() }
            body = { ...body, requestId: pending.current.id }
          }
          const result = await request(action, body, AbortSignal.timeout(30000))
          pending.current = null
          success(result)
        } catch (err) {
          setError(reason(t, err, 'uncertain') + (!err.code && pending.current ? ' ' + t('request') + ': ' + pending.current.id : ''))
        } finally {
          lock.current = false
          setBusy(false)
        }
      }
      return { busy, error, submit, clear: () => setError('') }
    }
    function Copy({ t, value, text, name, glyphOnly = true }) {
      const [feedback, set] = useState('')
      const timer = useRef(0)
      useEffect(() => () => clearTimeout(timer.current), [])
      const doCopy = async () => {
        try { await navigator.clipboard.writeText(value); set('copied') } catch { set('noCopy') }
        clearTimeout(timer.current)
        timer.current = setTimeout(() => set(''), 2400)
      }
      const message = feedback ? t(feedback) : text || t('copy')
      return h('span', { className: 'dsp-copy' },
        btn(glyphOnly ? null : message, doCopy, { className: 'dsp-ghost', title: message, 'aria-label': message, disabled: !value, ...attr(name) },
          feedback === 'copied' ? 'check' : feedback ? 'warning' : 'copy'),
        feedback && glyphOnly && h('span', { role: 'status', className: 'dsp-tooltip' }, message))
    }
    function ReadFailure({ t, query }) {
      return query.error ? box('dsp-line', alert(reason(t, query.error)), btn(t('retry'), query.refresh)) : null
    }
    function Detail({ t, label, value, name }) {
      return value ? box('dsp-detail', h('span', null, label),
        h('code', { ...attr(name), title: value }, ...String(value).split(/(?<=[/\\])/).map((chunk, i) =>
          h(React.Fragment, { key: i }, i > 0 && h('wbr'), chunk))), h(Copy, { t, value, name: name && 'copy-' + name })) : null
    }
    function Select({ name, title, value, set, rows, placeholder, disabled }) {
      return field(title, h('select', { ...attr(name), value, disabled, onChange: event => set(event.target.value) },
        h('option', { value: '' }, placeholder),
        ...rows.map(([v, text, blocked]) => h('option', { key: v, value: v, disabled: !!blocked }, text))))
    }
    function Routing({ t, config = false, values, update, disabled, sourceId, defaultCwd, waiting }) {
      const spaces = useRead('workspace')
      const models = useRead('models')
      const routes = models.data?.models || []
      const folders = spaces.data?.workspaces || []
      const sel = findModel(routes, values.route)
      const missing = (id, rows) => !id || rows.some(([v]) => v === id) ? rows : [[id, t('missing') + ' · ' + id], ...rows]
      const choices = routes.map(row => [modelId(row), (row.name || row.model) + ' · ' + row.provider +
        (row.unavailable ? ' · ' + t('missing') : ''), row.unavailable])
      const prefix = config ? 'default-' : ''
      const spaceLabel = config ? t('autoSpace') : defaultCwd ? t('inherited') + ' · ' + defaultCwd
        : waiting ? t('loadingTarget') : sourceId ? t('sourceSpace') + ' · ' + (folders.find(w => w.id === sourceId)?.path || sourceId)
          : t('home')
      return h(React.Fragment, null,
        h(Select, { name: prefix + 'workspace', title: t('space'), value: values.cwd, disabled,
          set: cwd => update({ cwd }), placeholder: spaceLabel,
          rows: missing(values.cwd, folders.map(row => [row.path, (row.title || '') + ' · ' + row.path])) }),
        h(ReadFailure, { t, query: spaces }),
        box('dsp-pair', h(Select, { name: prefix + 'model', title: t('route'), value: values.route, disabled,
          set: route => update({ route, effort: '' }), placeholder: config ? t('host') : t('inherited'),
          rows: missing(values.route, choices) }),
        h(Select, { name: prefix + 'effort', title: t('effort'), value: values.effort,
          disabled: disabled || !values.route || (!sel?.efforts?.length && !values.effort),
          set: effort => update({ effort }), placeholder: t('host'),
          rows: missing(values.effort, (sel?.efforts || []).map(text => [text, text])) })),
        h(ReadFailure, { t, query: models }))
    }
    const targetFields = values => {
      const [provider, model] = values.route ? JSON.parse(values.route) : ['', '']
      return { cwd: values.cwd || undefined, provider: provider || undefined, model: model || undefined, reasoningEffort: values.effort || undefined }
    }
    function Defaults({ t, snap, save, disabled }) {
      const [draft, set] = useState(null)
      const config = snap.value || {}
      const values = draft || {
        cwd: config.defaultCwd || '', max: String(config.maxQueuePerTask ?? 8),
        route: modelId({ provider: config.defaultProvider, model: config.defaultModel }),
        effort: config.defaultEffort || '', revision: snap.revision,
      }
      const valid = /^\d+$/.test(values.max) && +values.max >= 1 && +values.max <= 100
      async function submit(event) {
        event.preventDefault()
        if (disabled || !valid || !draft) return
        const fields = targetFields(values)
        if (await save({ defaultCwd: fields.cwd || '', defaultProvider: fields.provider || '', defaultModel: fields.model || '',
          defaultEffort: fields.reasoningEffort || '', maxQueuePerTask: +values.max }, values.revision)) set(null)
      }
      return h('form', { onSubmit: submit, className: 'dsp-block dsp-stack' },
        box('dsp-line', icon('route', 18), title(t('defaults'))), desc(t('defaultHint')),
        h(Routing, { t, config: true, values, update: obj => set({ ...values, ...obj }), disabled }),
        box('dsp-line dsp-wrap', field(t('queueLimit'), h('input', { type: 'number', min: 1, max: 100, step: 1, disabled,
          value: values.max, 'aria-invalid': !valid, onChange: evt => set({ ...values, max: evt.target.value }), ...attr('limit') })),
        h('span', { className: 'dsp-fill' }),
        draft && btn(t('discard'), () => set(null), { disabled, className: 'dsp-ghost' }),
        btn(t('applyDefaults'), undefined, { type: 'submit', ...attr('save-defaults'), disabled: disabled || !draft || !valid })),
        !valid && alert(t('invalid')))
    }

    function Settings({ t, form, watch, read, compact = false }) {
      const snap = useSyncExternalStore(watch, read)
      const status = useRead('status', {}, { interval: 6000 })
      const [saving, setSaving] = useState(false)
      const [notice, setNotice] = useState('')
      const [draft, setPort] = useState(null)
      const [probe, setProbe] = useState(null)
      const writeLock = useRef(false)
      const data = status.data
      const config = snap.value || {}
      const disabled = !snap.writable || snap.status !== 'ready' || saving
      const save = async (changes, revision = snap.revision) => {
        if (disabled || writeLock.current) return false
        writeLock.current = true
        setSaving(true)
        setNotice('')
        setProbe(null)
        try {
          const ops = Object.entries(changes).map(([k, value]) => ({ op: 'set', path: [k], value }))
          const ok = await form.mutate(ops, revision)
          setNotice(ok ? 'saved' : 'changed')
          return ok
        } catch {
          setNotice('changed')
          return false
        } finally {
          writeLock.current = false
          setSaving(false)
          status.refresh()
        }
      }
      const probeBridge = async () => {
        if (probe?.result === 'ping') return
        const url = data?.baseURL
        setProbe({ result: 'ping', url })
        try {
          const result = await request('status', { probe: true }, AbortSignal.timeout(10000))
          setProbe({ result: result.probe === 'ok' ? 'passed' : 'failedProbe', url })
        } catch { setProbe({ result: 'failedProbe', url }) }
        status.refresh()
      }
      const toggle = (id, k, text, checked, hint, blocked = false) => box('dsp-line',
        box('dsp-fill', title(text), desc(hint)),
        h('button', { type: 'button', role: 'switch', 'aria-checked': !!checked, 'aria-label': text, ...attr(id),
          className: 'dsp-toggle', disabled: disabled || blocked, onClick: () => save({ [k]: !checked }) }, h('i')))
      const port = draft?.value ?? String(config.port ?? 0)
      const valid = /^\d+$/.test(port) && +port >= 0 && +port <= 65535
      const listening = !status.error && data?.listening
      const external = config.bridgeEnabled === true
      const showHealth = listening && data.baseURL === probe?.url
      return h('section', { className: 'dsp dsp-settings', ...attr(compact ? 'bundle' : 'settings') },
        h('style', null, css),
        !compact && box('dsp-line', h('div', { className: 'dsp-mark' }, icon('bridge', 21)),
          h('h2', null, t('nav')), h('span', { className: 'dsp-sub' }, data?.version && 'v' + data.version)),
        snap.status === 'loading' ? desc(t('loading')) : !snap.writable && desc(t('readonly')),
        !compact && box('dsp-block', toggle('enabled', 'enabled', t('internal'), config.enabled !== false, t('inApp'))),
        box('dsp-block dsp-stack',
          box('dsp-line', title(t('external')), badge(t, status.error ? 'error' : statusCode(data), 'status'),
            h('span', { className: 'dsp-fill' }), btn(null, status.refresh, { className: 'dsp-ghost', title: t('refresh'), 'aria-label': t('refresh') }, 'refresh')),
          h(ReadFailure, { t, query: status }),
          toggle('bridge', 'bridgeEnabled', t('switch'), external, t('hint'), !external && config.enabled === false),
          data?.error && alert(reason(t, { code: data.error })),
          listening && box('dsp-files',
            h(Detail, { t, label: t('address'), value: data.baseURL, name: 'address' }),
            h(Detail, { t, label: t('discovery'), value: data.discoveryFile, name: 'discovery' }),
            h(Detail, { t, label: t('token'), value: data.tokenFile, name: 'token-file' })),
          listening && desc(t('note')),
          box('dsp-line dsp-wrap', field(t('port'), h('input', { type: 'number', min: 0, max: 65535, step: 1, inputMode: 'numeric',
            disabled, value: port, 'aria-invalid': !valid, ...attr('port'),
            onChange: e => setPort({ value: e.target.value, revision: draft?.revision ?? snap.revision }) })),
          btn(t('save'), async () => { if (await save({ port: +port }, draft.revision)) setPort(null) },
            { disabled: disabled || !valid || !draft || +port === (config.port ?? 0), ...attr('save-port') }),
          h('span', { className: 'dsp-fill' }),
          listening && btn(t('probe'), probeBridge, { disabled: disabled || probe?.result === 'ping', ...attr('probe') }, 'bridge')),
          !valid ? alert(t('invalid')) : desc(t('auto')),
          showHealth && h('div', { role: 'status' }, probe.result === 'failedProbe' ? alert(t('failedProbe')) : badge(t, probe.result, 'health'))),
        snap.status === 'ready' && config.enabled !== false && h(Defaults, { t, snap, save, disabled }),
        notice === 'changed' ? alert(t(notice)) : notice && h('div', { role: 'status', className: 'dsp-sub' }, t(notice)))
    }

    function NewTask({ t, onSuccess, locked, from, defaultCwd }) {
      const [values, set] = useState({ cwd: '', route: '', effort: '', title: '', team: '', prompt: '' })
      const update = obj => set(prev => ({ ...prev, ...obj }))
      const write = useWrite(t)
      const disabled = write.busy || locked
      // Resolve the exact session independently of the user's current list filter.
      // A failed lookup cannot silently drop the new session into a different cwd.
      const origin = useRead('list', { filter: from, limit: 10 }, { active: !!from && !defaultCwd })
      const sourceId = origin.data?.sessions?.find(row => row.sessionId === from)?.workspaceId
      const waiting = !!from && !defaultCwd && !origin.data
      const canSpawn = !disabled && (!waiting || !!values.cwd) && !!values.prompt.trim()
      const control = (id, maxLength) => ({ ...attr(id), value: values[id], disabled, maxLength,
        placeholder: id === 'prompt' ? t('prompt') : t('optional'), onChange: e => update({ [id]: e.target.value }) })
      const submit = event => {
        event.preventDefault()
        if (!canSpawn) return
        void write.submit('spawn', {
          prompt: values.prompt.trim(), title: values.title.trim() || undefined, team: values.team.trim() || undefined,
          ...targetFields(values), workspaceId: !values.cwd && !defaultCwd ? sourceId : undefined,
        }, onSuccess)
      }
      return h('form', { className: 'dsp-stack', onSubmit: submit },
        box('dsp-pair', field(t('title'), h('input', control('title', 120))), field(t('team'), h('input', control('team', 80)))),
        h(Routing, { t, values, update, disabled, sourceId, defaultCwd, waiting }),
        !values.cwd && h(ReadFailure, { t, query: origin }),
        !values.cwd && !defaultCwd && !sourceId && !waiting && desc(t('homeHint')),
        field(t('prompt'), h('textarea', { ...control('prompt', 30000), required: true, rows: 5 })),
        alert(write.error),
        box('dsp-line', h('span', { className: 'dsp-fill' }),
          btn(t(write.busy ? 'sending' : 'create'), undefined, { type: 'submit', ...attr('spawn'), className: 'dsp-primary',
            disabled: !canSpawn }, 'plus')))
    }

    function Receipt({ t, item, progress }) {
      const summary = [item.mode && label(t, item.mode), time(item.at)].filter(Boolean).join(' · ')
      const linked = progress?.targetTurn && progress?.lastReply
      const steps = [!!item.delivered, Number.isSafeInteger(progress?.targetTurn), !!linked]
      const warning = ['failed', 'uncertain', 'canceled'].includes(item.state)
      return h('div', { className: 'dsp-block dsp-stack dsp-receipt' + (warning ? ' dsp-warning' : ''), ...attr('receipt'), role: 'status' },
        box('dsp-line dsp-wrap', title(t('receipt')), badge(t, item.state || 'accepted'), h('span', { className: 'dsp-sub' }, summary)),
        h(Detail, { t, value: item.messageId, label: t('code'), name: 'message-id' }),
        warning || !item.delivered ? desc(t('historyNote'))
          : box('dsp-trace', ...['delivered', 'consumed', 'responded'].map((step, index) =>
            h('span', { key: step, className: steps[index] ? 'done' : '' }, icon(steps[index] ? 'check' : 'clock', 13), t(step)))))
    }
    function SessionDetails({ t, current, open }) {
      const todos = current.todoItems || current.todos?.items
      const goal = typeof current.goal === 'string' ? current.goal : current.goal?.objective
      const items = Array.isArray(todos) ? todos.filter(x => x && typeof (x.content ?? x.text ?? x.title) === 'string') : []
      return h(React.Fragment, null,
        current.spawnedBy && box('dsp-meta', t('owner'),
          btn(short(current.spawnedBy), () => open(current.spawnedBy), { className: 'dsp-ghost', title: current.spawnedBy }, 'arrow')),
        current.externalRef && box('dsp-meta', t('deepLink'), current.externalRef),
        (goal || items.length > 0) && h('details', { className: 'dsp-fold' },
          h('summary', null, t('tasks') + (items.length ? ' · ' + items.length : '')),
          goal && desc(String(goal)), ...items.slice(0, 40).map((item, i) => h('div', { key: i, className: 'dsp-meta' },
            icon(item.status === 'completed' ? 'check' : 'clock', 13), item.content ?? item.text ?? item.title))))
    }
    function Log({ t, data, receipt }) {
      const events = data.events?.filter(row => row.text && ['user/message', 'assistant/message'].includes(row.type)) || []
      const linked = receipt && Number.isSafeInteger(data.targetTurn)
      return box('dsp-stack dsp-reply',
        box('dsp-line', icon('clock', 15), title(t(linked ? 'linkedReply' : 'lastReply')),
          linked && h('span', { className: 'dsp-sub' }, t('turn') + ' ' + data.targetTurn)),
        h('div', { className: 'dsp-body', ...attr('reply') }, data.lastReply || t('noReply')),
        data.lastReply && !linked && desc(t('replyHint')),
        linked && events.length > 0 && h('details', { className: 'dsp-fold' },
          h('summary', null, t('trace') + ' · ' + events.length),
          ...events.map(row => h('div', { key: row.seq, className: 'dsp-snippet' },
            title(t(row.type === 'user/message' ? 'sent' : 'assistant')), h('div', { className: 'dsp-body' }, row.text)))))
    }
    function Session({ t, session, id, receipt, onSuccess, open, locked, epoch }) {
      const observation = receipt?.messageId ? [session?.turn, session?.status, session?.queueDepth?.nextTurn, session?.queueDepth?.nextStep].join(':') : ''
      const progress = useRead('progress', { sessionId: id, messageId: receipt?.messageId }, { interval: 4500, observation })
      useEffect(() => { if (epoch) progress.refresh() }, [epoch, progress.refresh])
      const data = progress.data
      const current = { ...session, ...data }
      const write = useWrite(t)
      const [text, setText] = useState('')
      const [steer, setSteer] = useState(null)
      const [stop, setStop] = useState(null)
      const [ref, setRef] = useState(false)
      const [notice, setNotice] = useState('')
      const { status, turn } = current
      const queue = current.queueDepth
      const ready = data?.sessionId === id && !progress.error
      const disabled = !ready || write.busy || locked
      const running = ready && status === 'running' && Number.isSafeInteger(turn)
      const mismatch = steer !== null && (!running || steer !== turn)
      const mode = steer === null ? 'queue' : 'steer'
      const canSend = !disabled && !mismatch && !!text.trim() && stop === null
      const send = () => {
        if (!canSend) return
        setNotice('')
        void write.submit('send', { sessionId: id, mode, text: text.trim(), expectedTurn: steer ?? undefined,
          reference: ref && receipt ? receipt.messageId : undefined }, result => {
          setText(''); setSteer(null); setRef(false)
          onSuccess(result)
        })
      }
      const cancel = () => {
        if (disabled || !running || stop !== turn) return
        void write.submit('cancel', { sessionId: id, expectedTurn: stop }, () => {
          setStop(null); setSteer(null); setNotice(t('stoppedTurn')); progress.refresh()
        })
      }
      const modeButton = (code, selected) => btn(t(code), () => {
        setSteer(code === 'queue' ? null : turn); write.clear()
      }, { ...attr(code), 'aria-pressed': selected, disabled: disabled || (code === 'steer' && !running) })
      const route = [current.provider, current.model, current.reasoningEffort].filter(Boolean).join(' / ')
      const related = data?.receipt?.messageId === receipt?.messageId && data?.receipt
      return h(React.Fragment, null,
        box('dsp-stack',
          box('dsp-line dsp-wrap', title(current.title || t('noTitle')), badge(t, status || 'loading'),
            h('span', { className: 'dsp-fill' }), btn(t('open'), () => open(id), { ...attr('open'), disabled: !ready }, 'arrow')),
          h(Detail, { t, value: id, label: 'ID', name: 'id' }),
          !data && !progress.error && desc(t('loadingTarget')),
          current.cwd && box('dsp-meta', icon('folder', 14), h('span', { title: current.cwd }, current.cwd)),
          route && box('dsp-meta', icon('route', 14), h('span', null, route)),
          box('dsp-line dsp-wrap dsp-sub',
            current.team && h('span', null, current.team),
            Number.isSafeInteger(turn) && h('span', null, t('turn') + ' ' + turn),
            queue && h('span', null, t('queueCount') + ' ' + queue.nextTurn),
            queue && h('span', null, t('steerCount') + ' ' + queue.nextStep),
            running && stop === null && btn(t('stop'), () => { setStop(turn); setNotice('') }, { ...attr('stop'), className: 'dsp-ghost dsp-danger', disabled }, 'stop'))),
        h(ReadFailure, { t, query: progress }),
        stop !== null && box('dsp-block dsp-stack',
          !running || stop !== turn ? alert(t('changedTurn')) : desc(t('stopHint')),
          box('dsp-line', btn(t('cancel'), () => setStop(null), { disabled: write.busy }),
            btn(t('confirm'), cancel, { ...attr('confirm-stop'), className: 'dsp-danger', disabled: disabled || !running || stop !== turn }))),
        notice && h('div', { role: 'status' }, notice),
        h(SessionDetails, { t, current, open }),
        receipt && h(Receipt, { t, item: related ? { ...receipt, ...related } : receipt, progress: data }),
        receipt && data && h(Log, { t, data, receipt }),
        box('dsp-compose',
          h('textarea', { ...attr('text'), value: text, rows: 3, placeholder: t('text') + ' · ' + (current.title || short(id)), 'aria-label': t('text'), maxLength: 30000,
            disabled: write.busy || locked, onChange: e => setText(e.target.value),
            onKeyDown: e => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing && !e.repeat) {
                e.preventDefault(); e.stopPropagation(); send()
              }
            } }),
          receipt && h('label', { className: 'dsp-line dsp-reference' },
            h('input', { type: 'checkbox', checked: ref, disabled, onChange: e => setRef(e.target.checked) }),
            t('relation'), h('code', null, short(receipt.messageId))),
          box('dsp-line dsp-wrap', box('dsp-seg', modeButton('queue', mode === 'queue'), modeButton('steer', mode === 'steer')),
            h('span', { className: 'dsp-fill' }), btn(t(write.busy ? 'sending' : 'send'), send,
              { ...attr('send'), disabled: !canSend, title: 'Ctrl / ⌘ + Enter', className: 'dsp-primary' }, 'send'))),
        mismatch ? alert(t('changedTurn')) : desc(t(mode === 'queue' ? 'queuedHint' : 'steerHint')),
        alert(write.error),
        !receipt && data && h(Log, { t, data }))
    }
    const headerCss = `
.dsp{--ink:var(--dsw-alias-label-primary,#232a2c);--muted:var(--dsw-alias-label-secondary,#68757a);--line:var(--dsw-alias-border-l2,#e2e7eb);--hover:var(--dsw-alias-interactive-bg-hover,#f1f4f6);--bg:var(--dsw-alias-bg-layer-2,#fff);--brand:var(--dsw-alias-state-business-primary,#216baf);--good:color-mix(in srgb,var(--dsw-alias-state-success-primary,#127653) 57%,var(--ink));--bad:color-mix(in srgb,var(--dsw-alias-state-error-primary,#c23c37) 80%,var(--ink));color:var(--ink);font:inherit;font-size:13px;line-height:1.45;text-align:start;min-width:0}
.dsp *,.dsp{box-sizing:border-box}
.dsp svg{flex:none}
.dsp :is(button,input,textarea,select){font:inherit;color:inherit;letter-spacing:inherit}
.dsp button{appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:6px;cursor:pointer;background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:5px 10px;min-height:30px;transition:background .14s,color .14s;white-space:nowrap}
.dsp button:not(:disabled):hover{background:var(--hover)}
.dsp button:disabled{opacity:.5;cursor:default}
.dsp :is(button,input,textarea,select):focus-visible{outline:2px solid var(--brand);outline-offset:2px}
.dsp button.dsp-ghost{padding:4px 6px;border-color:transparent;background:transparent;min-height:26px;color:var(--muted)}
.dsp span.dsp-copy{position:relative;display:inline-flex;align-items:center;flex:none}
.dsp .dsp-copy button{min-width:26px;padding:4px}
.dsp .dsp-tooltip{pointer-events:none;position:absolute;inset-inline-end:0;inset-block-start:calc(100% + 3px);padding:4px 8px;box-shadow:0 2px 8px #0002;border-radius:6px;color:var(--bg);background:var(--ink);font-size:12px;white-space:nowrap;z-index:2}
.dsp-header{display:inline-flex;align-items:center}
`
    const css = headerCss + `
.dsp :is(h2,h3,p){margin:0}
.dsp :is(h2,h3){font-weight:600;color:var(--ink);font-size:17px}
.dsp .dsp-title{font-size:14px;font-weight:550;color:var(--ink);overflow-wrap:anywhere;min-width:0}
.dsp .dsp-sub{color:var(--muted);font-size:12px;line-height:1.55;overflow-wrap:anywhere}
.dsp .dsp-fill{flex:1;min-width:0}
.dsp .dsp-line,.dsp .dsp-meta{display:flex;align-items:center;gap:8px;min-width:0}
.dsp .dsp-meta{color:var(--muted);font-size:12px;overflow-wrap:anywhere}
.dsp .dsp-wrap{flex-wrap:wrap}
.dsp .dsp-stack{display:flex;flex-direction:column;gap:12px;min-width:0}
.dsp .dsp-mark{display:inline-grid;place-items:center;width:30px;height:30px;flex:none;background:#0e5858;color:#aaf5d8;border-radius:9px}
.dsp .dsp-badge{display:inline-flex;align-items:center;gap:5px;color:var(--muted);font-size:12px;white-space:nowrap}
.dsp .dsp-badge i{width:6px;height:6px;border-radius:50%;background:currentColor}
.dsp .dsp-badge.green{color:var(--good)}
.dsp .dsp-badge.blue{color:var(--brand)}
.dsp .dsp-badge.red,.dsp button.dsp-danger{color:var(--bad)}
.dsp .dsp-alert{display:flex;gap:8px;align-items:center;min-width:0;font-size:12px;overflow-wrap:anywhere;color:var(--bad);padding:8px 10px;border-radius:8px;background:color-mix(in srgb,currentColor 7%,transparent)}
.dsp .dsp-block{padding:16px;border-radius:12px;border:1px solid var(--line);background:var(--dsw-alias-settings-card-fill,var(--bg))}
.dsp :is(input:not([type=checkbox]),textarea,select){display:block;appearance:auto;width:100%;min-width:0;max-width:100%;min-height:32px;line-height:1.45;padding:6px 9px;background:var(--bg);border-radius:8px;border:1px solid var(--line);box-shadow:none}
.dsp input[type=number]{width:94px}
.dsp textarea{resize:vertical;min-height:70px;max-height:40vh;white-space:pre-wrap}
.dsp :is(input,textarea)::placeholder{color:var(--muted);opacity:.9}
.dsp input[type=checkbox]{margin:0;accent-color:var(--brand)}
.dsp .dsp-field{display:flex;flex-direction:column;min-width:0;gap:5px}
.dsp .dsp-field>span{font-size:12px;color:var(--muted)}
.dsp .dsp-pair{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:12px}
.dsp .dsp-files{border-block:1px solid var(--line);padding-block:6px}
.dsp .dsp-detail{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:10px;align-items:center;min-width:0;font-size:12px}
.dsp .dsp-files .dsp-detail{grid-template-columns:minmax(4.5em,18%) minmax(0,1fr) auto;padding-block:3px}
.dsp .dsp-detail>span{color:var(--muted)}
.dsp code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11.5px;word-break:normal;overflow-wrap:anywhere;user-select:text}
.dsp-settings{display:flex;flex-direction:column;gap:16px;container-type:inline-size}
.dsp-settings .dsp-block>.dsp-line:has(input[type=number]){align-items:flex-end}
.dsp-settings .dsp-toggle{display:flex;justify-content:start;align-items:center;width:35px;min-height:20px;height:20px;flex:none;border-radius:12px;background:var(--muted);padding:2px;border:0}
.dsp-settings .dsp-toggle i{height:16px;width:16px;background:#fff;border-radius:50%;box-shadow:0 1px 3px #0002;transition:transform .14s}
.dsp-settings button.dsp-toggle[aria-checked=true]{background:var(--brand)}
.dsp-settings button.dsp-toggle:not(:disabled):hover{background:var(--muted);filter:brightness(1.07)}
.dsp-settings button.dsp-toggle[aria-checked=true]:not(:disabled):hover{background:var(--brand)}
.dsp-settings .dsp-toggle[aria-checked=true] i{transform:translateX(15px)}
.dsp-app{display:flex;flex-direction:column;isolation:isolate;min-height:0;width:100%;height:100%;overflow:hidden;container:dsp-app / inline-size;padding-block-end:calc(var(--dsh-composer-height,152px) + 12px)}
.dsp-app .dsp-head{padding:12px 19px;border-bottom:1px solid var(--line);flex:none}
.dsp-app .dsp-head .dsp-mark{width:24px;height:24px;border-radius:7px}
.dsp-app .dsp-grid{display:grid;grid-template-columns:minmax(236px,32%) minmax(0,1fr);flex:1;min-height:0}
 .dsp-app .dsp-list{display:flex;flex-direction:column;gap:10px;min-height:0;min-width:0;padding:14px 10px 0;border-inline-end:1px solid var(--line)}
.dsp-app .dsp-seg{display:flex;flex:none;align-items:center;border-radius:9px;background:var(--hover);padding:3px;gap:2px}
.dsp-app .dsp-seg button{flex:1;border:0;border-radius:7px;min-height:25px;padding:3px 10px;background:transparent;font-size:12px;color:var(--muted)}
.dsp-app .dsp-seg button[aria-pressed=true]{background:var(--bg);color:var(--ink);box-shadow:0 1px 3px #0001;font-weight:550}
.dsp-app .dsp-seg button:not(:disabled):hover{color:var(--ink)}
.dsp-app .dsp-scopes{display:flex;gap:3px;align-items:center;flex:none;flex-wrap:wrap}
.dsp-app .dsp-scopes button{padding:3px 7px;min-height:22px;flex:1;background:transparent;border:0;font-size:12px;color:var(--muted)}
.dsp-app .dsp-scopes button[aria-pressed=true]{background:color-mix(in srgb,var(--brand) 8%,transparent);color:var(--brand);font-weight:550}
.dsp-app .dsp-origin{font-size:11px;color:var(--muted)}
.dsp-app .dsp-group{padding:9px 8px 4px;margin:0;font-weight:550;font-size:12px;color:var(--muted)}
.dsp-app .dsp-search{position:relative;display:block}
.dsp-app .dsp-search svg{position:absolute;left:9px;top:9px;color:var(--muted)}
.dsp-app .dsp-search input{padding-inline-start:30px;font-size:12px}
.dsp-app .dsp-scroll,.dsp-app .dsp-panel{overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;min-height:0;min-width:0}
.dsp-app .dsp-scroll{padding:2px;flex:1}
.dsp-app .dsp-scroll>p{padding:12px;text-align:center}
.dsp-app .dsp-item{display:flex;align-items:stretch;flex-direction:column;gap:5px;width:100%;border:0;padding:11px 10px;background:transparent;white-space:nowrap;line-height:1.4;text-align:start;margin-block-end:3px}
.dsp-app .dsp-item strong{font-weight:550;color:var(--ink)}
.dsp-app .dsp-item .dsp-fill{overflow:hidden;text-overflow:ellipsis}
.dsp-app .dsp-item[aria-pressed=true],.dsp-app .dsp-item[aria-pressed=true]:hover{background:color-mix(in srgb,var(--brand) 9%,transparent)}
.dsp-app .dsp-item[aria-pressed=true] strong{color:var(--brand)}
.dsp-app .dsp-panel{padding:16px clamp(14px,3cqi,36px) 22px}
.dsp-app .dsp-panel>.dsp-stack{max-width:800px;margin:auto}
.dsp-app .dsp-back button{display:none}
.dsp-app .dsp-back:has(:only-child){display:none}
.dsp-app .dsp-blank{display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100%;padding:20px 6px;gap:9px;text-align:center}
.dsp-app .dsp-blank .dsp-mark{width:48px;height:48px;border-radius:14px;margin-bottom:5px}
.dsp-app .dsp-recent{margin-top:18px;text-align:start;width:min(100%,440px);padding-top:14px;border-top:1px solid var(--line)}
.dsp-app .dsp-recent>.dsp-title{font-size:12px;display:block;padding-bottom:8px}
.dsp-app .dsp-compose{border:1px solid var(--line);border-radius:13px;background:var(--bg);padding:10px 12px;box-shadow:0 2px 5px #00000007}
.dsp-app .dsp-compose:focus-within{border-color:var(--brand)}
.dsp-app .dsp-compose textarea{padding:1px 0 8px;background:transparent;border:0;resize:vertical;outline:0;line-height:1.55}
.dsp-app .dsp-reference{font-size:12px;color:var(--muted);padding:4px 0 10px}
.dsp-app button.dsp-primary{background:#0e5858;color:#fff;border-color:transparent;font-weight:550}
.dsp-app button.dsp-primary:not(:disabled):hover{background:#116e6c}
.dsp-app .dsp-receipt{border-color:color-mix(in srgb,var(--good) 30%,var(--line));background:color-mix(in srgb,var(--good) 4%,transparent);gap:5px;padding:12px}
.dsp-app .dsp-reply{border-top:1px solid var(--line);padding-top:12px;gap:7px}
.dsp-app .dsp-fold{font-size:12px;color:var(--muted)}
.dsp-app .dsp-fold summary{cursor:pointer}
.dsp-app .dsp-fold[open] summary{margin-bottom:8px}
.dsp-app .dsp-snippet{border-left:2px solid var(--line);margin-block:8px;padding-left:10px;color:var(--ink)}
.dsp-app .dsp-snippet .dsp-title{font-size:12px}
.dsp-app .dsp-warning{background:color-mix(in srgb,var(--bad) 4%,transparent);border-color:color-mix(in srgb,var(--bad) 30%,var(--line))}
.dsp-app .dsp-trace{display:flex;align-items:center;gap:0;color:var(--muted);font-size:12px}
.dsp-app .dsp-trace span{display:flex;align-items:center;gap:4px;white-space:nowrap}
.dsp-app .dsp-trace span+span{flex:1}
.dsp-app .dsp-trace span+span:before{content:'';flex:1;height:1px;background:color-mix(in srgb,currentColor 28%,transparent);margin-inline:8px}
.dsp-app .dsp-trace .done{color:var(--good)}
.dsp-app .dsp-receipt+.dsp-reply{border-top:0;padding-top:1px}
.dsp-app .dsp-body{white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;max-height:240px;overflow:auto}
@container dsp-app (max-width:650px){
  .dsp-app .dsp-grid{grid-template-columns:minmax(0,1fr)}
  .dsp-app .dsp-grid:not(.has-detail) .dsp-panel,.dsp-app .dsp-grid.has-detail .dsp-list{display:none}
  .dsp-app .dsp-back:has(:only-child){display:flex}
  .dsp-app .dsp-back button{display:inline-flex}
  .dsp-app .dsp-list{border:0;padding-inline:14px}
  .dsp-app .dsp-head{padding:9px 13px;gap:6px}
}
@container (max-width:410px){
  .dsp-app .dsp-head .dsp-title{display:none}
  .dsp .dsp-pair{grid-template-columns:minmax(0,1fr)}
  .dsp-settings .dsp-block{padding:12px}
}
@media(prefers-reduced-motion:reduce){.dsp *{transition:none!important}}

.dsp-app .dsp-flow{flex:1;min-height:0;overflow:auto;padding:20px clamp(14px,3cqi,36px);overscroll-behavior:contain}
.dsp-app .dsp-flow>.dsp-stack{margin:auto;max-width:960px}
.dsp-app .dsp-flow+.dsp-grid{display:none}
.dsp-app .dsp-map-toggle[aria-pressed=true]{color:var(--brand);background:color-mix(in srgb,var(--brand) 9%,transparent)}
.dsp-app .dsp-stream{display:grid;grid-template-columns:minmax(152px,26%) minmax(0,1fr);align-items:center;padding-block:10px}
.dsp-app .dsp-source{padding:13px;border:1px solid color-mix(in srgb,var(--brand) 27%,var(--line));border-radius:11px;background:color-mix(in srgb,var(--brand) 4%,transparent);display:flex;flex-direction:column;gap:5px}
.dsp-app .dsp-source svg,.dsp-app .dsp-direction{color:var(--brand)}
.dsp-app .dsp-edges{display:grid;grid-template-columns:minmax(0,1fr)}
.dsp-app button.dsp-edge{--trail:color-mix(in srgb,var(--brand) 32%,var(--line));display:grid;grid-template-columns:minmax(102px,23%) minmax(0,1fr);position:relative;align-items:center;gap:0;width:100%;background:transparent;border:0;padding:5px 0 5px 25px;white-space:normal;text-align:start}
.dsp-app .dsp-edges:before{content:'';height:0;align-self:center}
.dsp-app button.dsp-edge:before{content:'';position:absolute;inset-inline-start:24px;top:0;bottom:0;width:1px;background:var(--trail)}
.dsp-app button.dsp-edge:first-child:before{top:50%}
.dsp-app button.dsp-edge:last-child:before{bottom:50%}
.dsp-app .dsp-edges{position:relative}
.dsp-app .dsp-edges:before{position:absolute;top:50%;width:25px;border-top:1px solid color-mix(in srgb,var(--brand) 32%,var(--line))}
.dsp-app .dsp-direction{position:relative;text-align:center;font-size:12px}
.dsp-app .dsp-direction i{display:block;height:1px;background:var(--trail);margin-inline-end:7px}
.dsp-app .dsp-direction i:after{content:'';width:7px;height:7px;position:absolute;inset-inline-end:7px;top:-3px;border-top:1px solid currentColor;border-inline-end:1px solid currentColor;transform:rotate(45deg)}
.dsp-app .dsp-direction span{position:absolute;inset-inline:0;bottom:6px}
.dsp-app .dsp-direction span.dsp-return{color:var(--good);bottom:auto;top:6px;font-size:11px}
.dsp-app .dsp-target{display:flex;flex-direction:column;gap:6px;padding:11px 13px;border-radius:10px;border:1px solid var(--line);background:var(--bg)}
.dsp-app .dsp-edge:not(:disabled):hover{background:transparent}
.dsp-app .dsp-edge:hover .dsp-target{background:var(--hover);border-color:var(--brand)}
.dsp-app .dsp-target .dsp-title{flex:1}
@container dsp-app (max-width:680px){
  .dsp-app .dsp-stream{grid-template-columns:minmax(0,1fr)}
  .dsp-app .dsp-edges:before{display:none}
  .dsp-app button.dsp-edge{grid-template-columns:90px minmax(0,1fr);padding-inline-start:13px}
  .dsp-app button.dsp-edge:before{inset-inline-start:12px}
  .dsp-app button.dsp-edge:first-child:before{top:0}
  .dsp-app .dsp-source,.dsp-app .dsp-target{padding:9px}
}
@container dsp-app (max-width:450px){
  .dsp-app .dsp-head .dsp-mark,.dsp-app .dsp-head .dsp-title,.dsp-app .dsp-map-toggle span{display:none}
  .dsp-app .dsp-head button{padding:5px}
}
`
    // Relationships come exclusively from successful native inbox writes. A UI
    // action has no sender session, even when invoked from a conversation tab.
    function Flow({ t, from, receipts, sessions, select, leave, footer }) {
      const [mine, setMine] = useState(false)
      const [term, setTerm] = useState('')
      const tasks = new Map(sessions.map(row => [row.sessionId, row]))
      const groups = new Map()
      const query = term.trim().toLowerCase()
      for (const row of receipts) {
        if (!row.sessionId || !row.messageId || !['next-turn', 'next-step'].includes(row.delivered)) continue
        const id = row.senderSessionId
        if (mine && row.sessionId !== from && id !== from) continue
        const destination = tasks.get(row.sessionId)
        const source = id ? tasks.get(id)?.title || t('system') : row.source === 'external' ? t('externalUI')
          : row.source === 'ui' ? t('hostUI') : null
        if (!source) continue
        const name = row.title || destination?.title || t('noTitle')
        const team = row.team || destination?.team
        if (query && ![source, name, id, row.sessionId, row.messageId, team, row.externalRef]
          .some(value => value?.toLowerCase().includes(query))) continue
        const key = id ? 'session:' + id : 'origin:' + row.source
        if (!groups.has(key)) groups.set(key, { source, id, edges: [] })
        groups.get(key).edges.push({ name, team, row })
      }
      return h('section', { className: 'dsp-flow', ...attr('graph') },
        box('dsp-stack',
          box('dsp-line dsp-wrap', h('h2', null, t('links')), h('span', { className: 'dsp-fill' }),
            box('dsp-seg', ...[false, true].map(v => btn(t(v ? 'involved' : 'all'), () => setMine(v),
              { key: String(v), ...attr(v ? 'mine' : 'everyone'), 'aria-pressed': mine === v }))),
            btn(t('back'), leave, { className: 'dsp-ghost', ...attr('leave-map') }, 'back')),
          desc(t('graphHint')),
          h('label', { className: 'dsp-search' }, icon('search', 15),
            h('input', { type: 'search', value: term, placeholder: t('graphSearch'), 'aria-label': t('graphSearch'),
              ...attr('graph-search'), onChange: e => setTerm(e.target.value) })),
          groups.size === 0 && box('dsp-block', desc(t('noEdges'))),
          ...Array.from(groups, ([key, { source, id, edges }]) =>
            h('div', { key, className: 'dsp-stream' },
              box('dsp-source', box('dsp-line', icon('bridge', 16), title(source)),
                h('span', { className: 'dsp-sub' }, [id === from && t('current'), id ? short(id) : t('channel'), t('count') + ' ' + edges.length].filter(Boolean).join(' · '))),
              box('dsp-edges', ...edges.map(({ row, name, team }) => {
                const action = row.kind === 'spawn' ? t('spawnLink') : t(row.delivered === 'next-step' ? 'steer' : 'queue')
                return h('button', { type: 'button', key: row.messageId, className: 'dsp-edge',
                  'data-dsp-edge': row.messageId, title: [source + ' → ' + name, row.sessionId, row.messageId].join('\n'),
                  onClick: () => select(row) },
                  box('dsp-direction', h('span', null, action), h('i'),
                    row.reported === true && row.senderSessionId && h('span', { className: 'dsp-return' }, '← ' + t('reported'))),
                  box('dsp-target',
                    box('dsp-line dsp-wrap', title(name), badge(t, row.state || 'accepted')),
                    box('dsp-line dsp-sub dsp-wrap', team && h('span', null, team),
                      h('code', null, short(row.sessionId)), h('span', null, time(row.at)),
                      h('span', null, t('code') + ' ' + short(row.messageId)))))
              })))),
          footer))
    }
    function ListItem({ t, row, from, active, select, receipt }) {
      const text = row.title || (receipt ? t('noTitle') + ' · ' + short(row.sessionId) : row.sessionId)
      const origin = row.senderSessionId ? short(row.senderSessionId) + ' → ' + short(row.sessionId)
        : row.source === 'external' ? t('externalUI') : row.source === 'ui' ? t('hostUI') : ''
      const cwd = row.cwd && row.cwd.split(/[\\/]/).filter(Boolean).pop()
      const meta = receipt ? [time(row.at), row.mode && label(t, row.mode)] : [row.team, cwd || row.workspaceId || t('ungrouped')]
      return h('button', { type: 'button', 'data-dsp-session': row.sessionId, 'data-dsp-receipt': receipt ? row.messageId : undefined,
        className: 'dsp-item', 'aria-pressed': active, title: [text, row.cwd, row.sessionId].filter(Boolean).join('\n'), onClick: select },
      box('dsp-line', row.spawnedBy && icon('bridge', 14), h('strong', { className: 'dsp-fill' }, text),
        badge(t, receipt ? row.state || 'accepted' : row.status)),
      box('dsp-line dsp-sub', h('span', { className: 'dsp-fill' }, meta.filter(Boolean).join(' · ')),
        row.sessionId === from && h('span', null, t('current')), h('code', null, short(row.sessionId))),
      receipt && origin && h('span', { className: 'dsp-origin' }, origin),
      !receipt && (row.queueDepth?.nextTurn + row.queueDepth?.nextStep > 0 || row.todos?.total > 0) &&
        box('dsp-line dsp-sub',
          row.queueDepth?.nextTurn + row.queueDepth?.nextStep > 0 &&
            h('span', null, t('queueTip') + ' ' + (row.queueDepth.nextTurn + row.queueDepth.nextStep)),
          row.todos?.total > 0 && h('span', null, t('tasks') + ' ' + row.todos.completed + '/' + row.todos.total)))
    }
    function Board({ t, from, open }) {
      const [selection, select] = useState(null)
      const [history, setHistory] = useState(false)
      const [mapOpen, setMap] = useState(false)
      const [depth, setDepth] = useState(30)
      const [scope, setScope] = useState('all')
      const [filter, setFilter] = useState('')
      const [count, setCount] = useState(25)
      const [epoch, bump] = useState(0)
      const status = useRead('status', {}, { interval: 6000 })
      const list = useRead('list', { limit: scope === 'running' ? 500 : Math.max(100, count), filter: filter.trim() || (scope === 'running' ? 'running' : undefined),
        ungrouped: scope === 'ungrouped' || undefined }, { interval: 9000, active: status.data?.enabled === true, debounce: filter ? 220 : 0 })
      const id = selection?.id
      const messageId = selection?.receipt?.messageId
      const sessions = list.data?.sessions || []
      const journal = useRead('history', { limit: depth }, { active: (mapOpen || history) && depth > 30 && status.data?.enabled === true })
      const names = new Map(sessions.map(session => [session.sessionId, session.title]))
      const records = new Map([...(status.data?.receipts || []), ...(journal.data?.receipts || [])].map(row => [row.messageId, row]))
      // Refreshed status wins when older pages also contain a recent row.
      for (const row of status.data?.receipts || []) records.set(row.messageId, row)
      const receipts = [...records.values()].slice(0, depth).map(row => ({ ...row, title: row.title || names.get(row.sessionId) }))
      const canPage = depth < 512 && (journal.data ? journal.data.total > receipts.length : depth === 30 && receipts.length === 30)
      const older = h(React.Fragment, null, h(ReadFailure, { t, query: journal }),
        depth > 30 && status.data?.enabled && !journal.error && !journal.data && desc(t('loading')),
        canPage && btn(t('older'), () => setDepth(n => Math.min(n + 60, 512)), { className: 'dsp-ghost', ...attr('older') }))
      const rows = history ? receipts.filter(row => !filter.trim() ||
        [row.title, row.sessionId, row.messageId, row.requestId].some(value => value?.toLowerCase().includes(filter.trim().toLowerCase()))) : scope === 'running' ? sessions.filter(row => row.status === 'running') : sessions
      const groups = new Map()
      for (const row of rows.slice(0, count)) {
        const name = !history && scope === 'overview' ? row.team || t('noneTeam') : ''
        if (!groups.has(name)) groups.set(name, [])
        groups.get(name).push(row)
      }
      const recent = receipts.slice(0, 4)
      const locked = status.data?.enabled !== true || !!status.error
      const refresh = () => { status.refresh(); list.refresh(); journal.refresh(); bump(n => n + 1) }
      const selectReceipt = row => select({ id: row.sessionId, receipt: row, row })
      const writeSucceeded = result => {
        // A slow submission must not pull the user away from a different destination.
        select(current => current === selection ? {
          id: result.sessionId, receipt: { ...result, at: result.at || Date.now() }, row: selection?.row,
        } : current)
        status.refresh(); list.refresh()
      }
      const tab = (show, text) => btn(t(text), () => { setHistory(show); setFilter(''); setCount(25); setScope('all') },
        { ...attr(text), 'aria-pressed': history === show })
      const listItem = (row, receipt) => h(ListItem, {
        key: receipt ? row.messageId : row.sessionId, t, row, from, receipt, active: receipt ? messageId === row.messageId : id === row.sessionId,
        select: () => receipt ? selectReceipt(row) : select({ id: row.sessionId, row }),
      })
      return h('section', { className: 'dsp dsp-app', 'data-conversation-composer-overlay': '', ...attr('board') },
        h('style', null, css),
        box('dsp-head dsp-line', h('span', { className: 'dsp-mark' }, icon('bridge', 18)),
          title(t('nav')), h('span', { title: t('bridgeHelp') }, badge(t, status.error ? 'error' : statusCode(status.data), 'board-status')),
          h('span', { className: 'dsp-fill' }),
          btn(null, refresh, { ...attr('refresh'), className: 'dsp-ghost', title: t('refresh'), 'aria-label': t('refresh') }, 'refresh'),
          btn(h('span', null, t('map')), () => setMap(show => !show), { ...attr('map'), className: 'dsp-ghost dsp-map-toggle',
            title: t('map'), 'aria-label': t('map'), 'aria-pressed': mapOpen }, 'bridge'),
          btn(t('new'), () => { setMap(false); if (!selection?.new) select({ new: true }) }, { ...attr('new'), disabled: locked || (!mapOpen && selection?.new), className: 'dsp-action' }, 'plus')),
        h(ReadFailure, { t, query: status }),
        mapOpen && h(Flow, { t, from, receipts, sessions, leave: () => setMap(false), footer: older,
          select: row => { selectReceipt(row); setMap(false) } }),
        box('dsp-grid' + (selection ? ' has-detail' : ''),
          box('dsp-list',
            box('dsp-seg', tab(false, 'sessions'), tab(true, 'receipts')),
            !history && box('dsp-scopes', ...['all', 'running', 'overview', 'ungrouped'].map(s =>
              btn(t(s), () => { setScope(s); setCount(25) }, { key: s, ...attr('filter-' + s), 'aria-pressed': s === scope }))),
            h('label', { className: 'dsp-search' }, icon('search', 15),
              h('input', { type: 'search', value: filter, placeholder: t(history ? 'historySearch' : 'search'), 'aria-label': t(history ? 'historySearch' : 'search'), ...attr('search'),
                onChange: e => { setFilter(e.target.value); setCount(25) } })),
            !history && h(ReadFailure, { t, query: list }),
            history && desc(t('journalHint')),
            box('dsp-scroll', ...Array.from(groups, ([name, members]) => h(React.Fragment, { key: name },
              name && h('h4', { className: 'dsp-group' }, name, ' · ', members.length),
              ...members.map(row => listItem(row, history)))),
              rows.length === 0 && desc(t(!(history ? status.data : list.data) ? 'loading' : history ? 'emptyHistory' : 'none')),
              (rows.length > count || (!history && count < 500 && list.data?.total > sessions.length)) && btn(t('more'), () => setCount(n => n + 25), { className: 'dsp-ghost' }),
              history && rows.length <= count && older,
              !history && rows.length >= 500 && desc(t('limit')))),
          box('dsp-panel', selection
            ? box('dsp-stack',
              box('dsp-line dsp-back', btn(t('back'), () => select(null), { ...attr('back'), className: 'dsp-ghost' }, 'back'),
                selection.new && title(t('new'))),
              selection.new ? h(NewTask, { t, locked, from, defaultCwd: status.data?.config?.defaultCwd, onSuccess: writeSucceeded })
                : h(Session, { key: id + ':' + (messageId || ''), t, id, receipt: selection.receipt, epoch,
                  session: sessions.find(row => row.sessionId === id) || selection.row, open, onSuccess: writeSucceeded, locked }))
            : box('dsp-blank', h('span', { className: 'dsp-mark' }, icon('bridge', 27)),
              h('h3', null, t('choose')), desc(t('chooseHint')),
              recent.length > 0 && box('dsp-recent', title(t('latest')), ...recent.map(row => listItem(row, true)))))))
    }

    function apply(ctx) {
      if (!ctx.connection.isLoopback) return
      ctx.effect(() => ctx.locale.register(NS, dictionaries), 'dispatch-bridge: translations')
      const t = ctx.locale.bind(NS)
      const form = ctx.configForms.get(key)
      const config = { form, read: () => form.getSnapshot(), watch: listener => form.subscribe(listener) }
      const register = (name, options, component) => ctx.slots.inject(name, () =>
        ctx.slots.register({ name, ...options }, component))
      const list = { id: key, locale: NS, order: 25 }
      register('conversation.view', { ...list, label: () => t('tab') }, props =>
        h(Board, { key: props.sessionId, t: props.t || t, from: props.sessionId, open: id => ctx.uiWorkspace.openSession(id) }))
      register('conversation.session.header.utilities', list, props =>
        h('span', { className: 'dsp dsp-header' }, h('style', null, headerCss),
          h(Copy, { t: props.t || t, value: props.sessionId, text: (props.t || t)('copyId'), name: 'copy-id' })))
      register('settings.section', { ...list, order: 65, label: () => t('nav') }, props =>
        h(Settings, { ...config, t: props.t || t }))
      register('settings.section.icon', { id: key }, ({ size }) => icon('bridge', size))
      register('plugins.bundle.config', { key: 'dsh-dispatch-bridge', locale: NS }, props =>
        h(Settings, { ...config, t: props.t || t, compact: true }))
    }
    return { inject: ['connection', 'locale', 'slots', 'configForms', 'uiWorkspace'], apply }
  },
})

