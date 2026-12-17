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
check(by.c?.status === 'success' && /first 2,048 of 9,000 characters/.test(String(by.c.result)), 'a trimmed result says it is a preview')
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
const fails = out.filter(l => l.startsWith('FAIL')).length
console.log(out.join('\n'))
console.log('TOOL_CALLS_TEST_DONE')
console.log('result: ' + (fails ? 'FAIL' : 'PASS'))
process.exit(fails ? 1 : 0)
