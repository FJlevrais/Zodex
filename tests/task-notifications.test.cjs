const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function notifications() {
  const source = fs.readFileSync(path.join(__dirname, '../app/webview/assets/zylo-settings.js'), 'utf8');
  const alerts = [];
  const window = {};
  vm.runInNewContext(source.slice(source.indexOf('function shouldAnnounceCompletion'), source.indexOf('function buildSkyButton')), {
    window, compactJobs:new Map(), handleLimit() {}, skyStatus: kind => alerts.push(kind)
  });
  return { alerts, task: window.zyloTask };
}

const agent = { source: { subAgent: { thread_spawn: { parent_thread_id: 'main' } } } };

test('spawn and follow-up turns stay quiet until the parent finishes', () => {
  const { alerts, task } = notifications();
  const manager = { threadStore: { threadsById: new Map([['child', agent]]) } };
  const complete = (threadId, history) => task('complete', { threadId, turn: { status: 'completed' } }, history, manager);
  complete('unknown');
  complete('child', {});
  complete('child', agent);
  complete('nested', agent);
  complete('nested', {source:{subagent:{}}});
  complete('nested', {subagentParentThreadId:'main'});
  task('complete',{threadId:'main',turn:{status:'completed'}},{},manager,true);
  assert.deepEqual(alerts, []);
  complete('main', { source: 'vscode', turns: [{ items: [{ type: 'collabAgentToolCall' }] }] });
  assert.deepEqual(alerts, ['done']);
});

test('questions, errors and ordinary chat completions still notify', () => {
  const { alerts, task } = notifications();
  task('question', { threadId: 'child' }, agent);
  task('complete', { threadId: 'child', turn: { status: 'failed' } }, agent);
  task('complete', { threadId: 'main', turn: { status: 'completed' } }, {});
  assert.deepEqual(alerts, ['question', 'error', 'done']);
});
