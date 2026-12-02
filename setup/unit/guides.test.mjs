/**
 * (3.8) The agent-facing text in layers (mcp/guides.js): the always-sent core stays small enough for every client
 * to send whole, every guide the core names exists, every tool action and argument a guide names is real, every
 * tool points at a guide, and the MCP server serves all of it — as resources and through browser_status guide —
 * with no daemon and no browser.
 */

import assert from 'node:assert/strict';
import { TOOLS, INSTRUCTIONS, wireTools, ADVANCED, BRIEFS, autoBrief, unknownArguments } from '../../mcp/tools.js';
import { GUIDES, GUIDE_TOPICS, guideIndex, toolReference, readGuide } from '../../mcp/guides.js';
import { createMcpServer } from '../../mcp/server.mjs';

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const toolByName = new Map(TOOLS.map((t) => [t.name, t]));

test('the core instructions fit the strictest client limit (2,048 characters) and name every guide topic', () => {
  assert.ok(INSTRUCTIONS.length < 2048, `INSTRUCTIONS is ${INSTRUCTIONS.length} characters`);
  for (const topic of GUIDE_TOPICS) assert.ok(INSTRUCTIONS.includes(topic), `the core names the topic "${topic}"`);
  const named = /Topics: ([^.]+)\./.exec(INSTRUCTIONS)?.[1].split(',').map((t) => t.trim()) ?? [];
  assert.deepEqual(named, GUIDE_TOPICS, 'the core lists exactly the topics that exist, in reading order');
});

test('every tool description is short, front-loaded and points at a guide', () => {
  for (const tool of TOOLS) {
    assert.ok(tool.description.length <= 700, `${tool.name}: ${tool.description.length} characters`);
    assert.match(tool.description, /Guides?: |guide:"/, `${tool.name} names its guide`);
    for (const topic of tool.description.match(/Guides?: ([a-z, ]+)\./)?.[1].split(',').map((t) => t.trim()) ?? []) {
      assert.ok(GUIDE_TOPICS.includes(topic), `${tool.name} points at the guide "${topic}", which exists`);
    }
  }
});

test('every tool action a guide names is one the tool has', () => {
  for (const [topic, guide] of Object.entries(GUIDES)) {
    for (const m of guide.text.matchAll(/(browser_\w+)\s+(action|what):"([a-z_]+)"/g)) {
      const tool = toolByName.get(m[1]);
      assert.ok(tool, `guide ${topic} names the tool ${m[1]}`);
      const values = tool.inputSchema.properties[m[2]]?.enum ?? [];
      assert.ok(values.includes(m[3]), `guide ${topic}: ${m[1]} ${m[2]}:"${m[3]}" exists`);
    }
    for (const m of guide.text.matchAll(/\bbrowser_[a-z]+\b/g)) assert.ok(toolByName.has(m[0]), `guide ${topic}: ${m[0]} is a tool`);
  }
});

test('every topic is a readable guide; the reference lists every argument of a tool', () => {
  for (const topic of GUIDE_TOPICS) {
    assert.ok(GUIDES[topic].title && GUIDES[topic].summary, `${topic} has a title and summary`);
    assert.equal(readGuide(topic), GUIDES[topic].text);
    assert.ok(GUIDES[topic].text.length < 4096, `${topic} stays one screenful (${GUIDES[topic].text.length})`);
  }
  for (const tool of TOOLS) {
    const ref = toolReference(tool.name);
    for (const key of Object.keys(tool.inputSchema.properties)) assert.ok(ref.includes(`\`${key}\``), `${tool.name} reference lists ${key}`);
    assert.equal(readGuide(`tool:${tool.name}`), ref);
  }
  assert.equal(readGuide(''), guideIndex());
  assert.match(readGuide('nope'), /^No guide named "nope"[\s\S]*# G9BrowserAgent guides/);
  assert.equal(toolReference('browser_nope'), null);
});

test('(3.11) tools/list is compact: within its token budget, every word still in the reference, hidden arguments still accepted', async () => {
  const wire = wireTools();
  const tokens = Math.round(JSON.stringify(wire).length / 4);
  const full = Math.round(JSON.stringify(TOOLS.map(({ name, description, inputSchema, annotations }) => ({ name, description, inputSchema, annotations }))).length / 4);
  console.log(`    tools/list ≈ ${tokens} tokens (the full schemas ≈ ${full}; the field report measured ≈ 14,100 on 3.10.0)`);
  assert.ok(tokens <= 6_000, `tools/list is ${tokens} tokens; the budget is 6,000 (it was 14,100)`);
  assert.deepEqual(wire.map((t) => t.name), TOOLS.map((t) => t.name));
  for (const tool of TOOLS) {
    const w = wire.find((t) => t.name === tool.name);
    const props = tool.inputSchema.properties;
    assert.ok(w.description.length <= 460, `${tool.name}: its brief is ${w.description.length} characters`);
    assert.match(w.description, /Guides?: |guide:"/, `${tool.name}: the brief names its guide`);
    for (const [key, p] of Object.entries(w.inputSchema.properties)) {
      assert.ok(key in props, `${tool.name}.${key} on the wire exists in the full schema`);
      assert.deepEqual(p.enum, props[key].enum, `${tool.name}.${key}: the same enum`);
      assert.equal(p.default, props[key].default, `${tool.name}.${key}: the same default`);
      assert.ok(!p.description || p.description.length <= 160, `${tool.name}.${key}: a short phrase (${p.description?.length})`);
    }
    for (const key of tool.inputSchema.required ?? []) assert.ok(key in w.inputSchema.properties, `${tool.name}: the required ${key} is advertised`);
    for (const key of ADVANCED[tool.name] ?? []) {
      assert.ok(key in props, `ADVANCED ${tool.name}.${key} is a real argument`);
      assert.ok(!(key in w.inputSchema.properties), `${tool.name}.${key} is not advertised`);
      assert.deepEqual(unknownArguments(tool.name, { [key]: 1 }), [], `${tool.name}.${key} is still accepted`);
      assert.ok(toolReference(tool.name).includes(`\`${key}\``), `${tool.name}.${key} is in the reference`);
    }
    if ((ADVANCED[tool.name] ?? []).length) assert.match(w.description, new RegExp(`guide:"tool:${tool.name}"`), `${tool.name}: the brief says where the rarer arguments are`);
  }
  for (const key of Object.keys(BRIEFS)) {
    const [tool, arg] = key.split('.');
    assert.ok(toolByName.has(tool), `BRIEFS ${key}: the tool exists`);
    if (arg) assert.ok(arg in toolByName.get(tool).inputSchema.properties, `BRIEFS ${key}: the argument exists`);
  }
  assert.equal(autoBrief('For action:"wait" — wait until this text appears. More detail here.'), '(wait) wait until this text appears');
  assert.equal(autoBrief('Modifier keys held during the action, e.g. ["Control"] for Ctrl+click. More.'), 'Modifier keys held during the action, e.g. ["Control"] for Ctrl+click');
  assert.equal(autoBrief('What to do.'), '');
  // What a client receives is the compact list.
  const link = { name: null, welcome: null, call: async () => ({}) };
  const listed = (await createMcpServer(link).handle({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })).result.tools;
  assert.equal(Math.round(JSON.stringify(listed).length / 4) <= 6_200, true, 'the server lists the compact definitions');
});

test('the MCP server serves the guides as resources and through browser_status guide, with no daemon', async () => {
  const link = { name: null, welcome: null, call: async () => { throw new Error('no daemon in this test'); } };
  const mcp = createMcpServer(link);
  const rpc = async (method, params = {}) => (await mcp.handle({ jsonrpc: '2.0', id: 1, method, params })).result;

  const init = await rpc('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'test' } });
  assert.equal(init.instructions, INSTRUCTIONS);
  const { resources } = await rpc('resources/list');
  const uris = resources.map((r) => r.uri);
  for (const uri of ['g9://guide', 'g9://instructions', 'g9://status', ...GUIDE_TOPICS.map((t) => `g9://guide/${t}`), ...TOOLS.map((t) => `g9://tool/${t.name}`)]) {
    assert.ok(uris.includes(uri), `resource ${uri}`);
  }
  const read = await rpc('resources/read', { uri: 'g9://guide/console' });
  assert.equal(read.contents[0].text, GUIDES.console.text);

  const called = await rpc('tools/call', { name: 'browser_status', arguments: { guide: 'sharing' } });
  assert.ok(!called.isError, 'answered without the daemon');
  assert.equal(called.content[0].text, GUIDES.sharing.text);
  const ref = await rpc('tools/call', { name: 'browser_status', arguments: { guide: 'tool:browser_tabs' } });
  assert.match(ref.content[0].text, /^# browser_tabs/);
  const plain = await rpc('tools/call', { name: 'browser_status', arguments: {} });
  assert.equal(plain.isError, true, 'a status without guide still goes to the daemon');
});

for (const { name, fn } of tests) {
  try {
    await fn();
    console.log(`  PASS ${name}`);
  } catch (err) {
    console.log(`  FAIL ${name}\n${err?.stack ?? err}`);
    process.exit(1);
  }
}
