// Tests session-bulk's tool-call pairing (pairToolCalls) without loading the plugin or the embedded card.
// Run: node test_tool_calls.mjs [path/to/plugin.js]   Ends with TOOL_CALLS_TEST_DONE and result: PASS or FAIL.
import { readFileSync } from 'node:fs'

const file = process.argv[2] ?? new URL('./plugin.js', import.meta.url)
const src = readFileSync(file, 'utf8')
const a = src.indexOf('const TOOL_PAGE = 120')
const b = src.indexOf('function ToolCallsPanel(')
if (a < 0 || b < a) { console.log('FAIL pairing code not found\nTOOL_CALLS_TEST_DONE\nresult: FAIL'); process.exit(1) }
const { pairToolCalls } = await import('data:text/javascript,' + encodeURIComponent(src.slice(a, b) + '\nexport { pairToolCalls }'))

const out = []
const check = (ok, name) => out.push((ok ? 'ok   ' : 'FAIL ') + name)
const calls = pairToolCalls([
  { id: 1, role: 'assistant', timestamp: 10, tool_calls: JSON.stringify([
    { id: 'a', function: { name: 'terminal', arguments: '{"command":"false\\nmore"}' } },
    { id: 'b', function: { name: 'read_file', arguments: '{"path":"x.md"}' } },
    { id: 'c', function: { name: 'web_search', arguments: { query: 'hermes' } } }]) },
  { id: 2, role: 'tool', timestamp: 11, tool_call_id: 'a', content: '{"output":"","exit_code":1,"error":null}' },
  { id: 3, role: 'tool', timestamp: 12.5, tool_call_id: 'c', content: 'x'.repeat(2048), content_truncated: true, content_chars: 9000 },
  { id: 4, role: 'tool', timestamp: 13, tool_call_id: 'orphan', tool_name: 'browser', content: '{"error":"timeout"}' },
], 10_000_000)
const by = Object.fromEntries(calls.map(c => [c.id, c]))
check(calls.length === 4, `four calls (got ${calls.length})`)
check(by.a?.status === 'error' && by.a.error === 'Exit code 1' && by.a.duration === 1000, 'non-zero exit is a failure with a 1 s duration')
check(by.a?.summary === 'false', 'summary is the first line of the command')
check(by.b?.status === 'error' && /No result/.test(by.b.error ?? ''), 'an old call with no result is a failure, not running')
check(by.c?.status === 'unknown' && /preview.*9.000 characters/.test(String(by.c.result)), 'a plain preview has unknown status and a preview label')
check(by.c?.summary === 'hermes', 'object arguments give a summary')
check(by.orphan?.status === 'error' && by.orphan.error === 'timeout' && by.orphan.name === 'browser', 'a result without its call still shows, named, with its error')
const live = pairToolCalls([{ id: 1, role: 'assistant', timestamp: 100, tool_calls: [{ id: 'z', function: { name: 'web', arguments: {} } }] }], 105_000)
check(live[0]?.status === 'running', 'a fresh last call with no result is running')
check(pairToolCalls(undefined).length === 0, 'no messages gives no calls')
const callRow = { id: 7, role: 'assistant', timestamp: 1, tool_calls: [{ id: 'd', function: { name: 'terminal', arguments: '{}' } }] }
const resRow = { id: 8, role: 'tool', timestamp: 2, tool_call_id: 'd', content: '{"output":"' + 'y'.repeat(2000), content_truncated: true }
const dup = pairToolCalls([callRow, resRow, { ...callRow }, { ...resRow }], 0)
check(dup.length === 1, `a row served twice counts once (got ${dup.length})`)
const cut = pairToolCalls([callRow, { ...resRow, content: '{"exit_code": 2, "output": "' + 'z'.repeat(2000) }], 0)
check(cut[0]?.status === 'error' && cut[0].error === 'Exit code 2', 'a trimmed failing result is still a failure')
const preview = content => pairToolCalls([callRow, { ...resRow, content }], 0)[0]
const long = 'x'.repeat(3000)
const prefix = value => JSON.stringify(value).slice(0, 2048)
check(preview('{"output":"shortened","success":false}').status === 'error', 'valid JSON preview retains success false')
check(preview({ success: false }).status === 'error', 'already decoded preview retains failure')
check(preview(prefix({ success: false, output: long })).status === 'error', 'partial JSON retains top-level failure')
check(preview(prefix({ success: true, output: { error: 'example' }, padding: long })).status === 'success', 'nested error is not a failure')
check(preview(prefix({ output: [{ exit_code: 2 }], padding: long })).status === 'unknown', 'nested exit code is not a status')
check(preview(prefix({ output: '",} fake', exit_code: 0, padding: long })).status === 'success', 'escaped quotes and braces do not hide later fields')
check(preview(prefix({ output: long, success: false })).status === 'unknown', 'missing status is not success')
check(preview('{"exit_code":0').status === 'unknown', 'an unfinished number is ambiguous')
check(preview('{"success":true,"error":"timeout"}').status === 'error', 'explicit error takes priority')
check(preview('example: "error": "example"').status === 'unknown', 'plain text cannot report structured errors')
check(preview('{"success":false').status === 'error', 'cut after false preserves failure')
check(preview('{"exit_code":0,"error":"long failure').status === 'error', 'partial top-level error overrides zero exit')
check(preview(prefix({ exit_code: 0, error: { message: long } })).status === 'error', 'partial structured error overrides zero exit')
check(preview(prefix({ exit_code: 0, error: '\n' + long })).status === 'error', 'escaped newline does not hide a partial error')
check(preview(prefix({ exit_code: 0, error: ' '.repeat(3000) })).status === 'unknown', 'unfinished blank error is ambiguous')
check(preview(prefix({ success: true, output: { error: { message: long } } })).status === 'success', 'unfinished nested object cannot report failure')
check(preview('{"error":"oops\nmore').status === 'unknown', 'malformed preview cannot break the panel')
check(preview('{"success":true,"exit_code":2').status === 'unknown', 'unfinished exit code cannot confirm success')
check(preview('{"exit_code":0,"success":fal').status === 'unknown', 'cut boolean cannot confirm success')
check(preview('{"success":false,"exit_code":0').status === 'error', 'prior failure survives an incomplete status')
// Exercise the row and panel with an isolated SDK and bridge.
const pageCode = src.slice(a, src.indexOf('export default', b))
const walk = x => Array.isArray(x) ? x.flatMap(walk) : x && typeof x === 'object' ? [x, ...walk(x.children)] : []
async function panelRequest(state) {
  let slots = [], i = 0, first = true, request
  const useState = initial => {
    const n = i++
    if (first) slots[n] = typeof initial === 'function' ? initial() : initial
    return [slots[n], v => { slots[n] = typeof v === 'function' ? v(slots[n]) : v }]
  }
  const jsx = (type, props) => ({ type, ...props })
  const host = { state, request: async () => ({ sessions: [{ id: 'example' }] }) }
  const api = async req => { request = req; return { messages: [] } }
  const env = { host, window: { hermesDesktop: { api } }, useState, useEffect: f => first && f(),
    useCallback: f => f, useMemo: f => f(), jsx, jsxs: jsx, fmtDate: () => '', btn: '' }
  const { Page, ToolCallsPanel } = Function(...Object.keys(env), pageCode + ';return {Page, ToolCallsPanel}')(...Object.values(env))
  const render = (fn, props) => { i = 0; return walk(fn(props)) }
  render(Page)
  await Promise.resolve()
  first = false
  host.state = { gatewayProfile: { get: () => 'other' } }
  render(Page).find(x => x.children === 'Tool calls').onClick()
  const props = render(Page).find(x => x.type === ToolCallsPanel)
  first = true
  slots = []
  render(ToolCallsPanel, props)
  return request
}
const scoped = await panelRequest({ gatewayProfile: { get: () => 'demo 1' }, connectionId: { get: () => 'local' } })
check(scoped?.method === 'GET' && scoped.profile === 'demo 1' && scoped.connectionId === 'local' &&
  new URLSearchParams(scoped.path.split('?')[1]).get('profile') === 'demo 1', 'messages use the listing gateway and profile even after focus changes')
const legacy = await panelRequest()
check(legacy?.method === 'GET' && !legacy.path.includes('profile=') && !legacy.profile, 'older SDK keeps its original messages request')
const fails = out.filter(l => l.startsWith('FAIL')).length
console.log(out.join('\n'))
console.log('TOOL_CALLS_TEST_DONE')
console.log('result: ' + (fails ? 'FAIL' : 'PASS'))
process.exit(fails ? 1 : 0)
