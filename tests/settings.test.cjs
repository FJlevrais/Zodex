// Run with node --test tests/settings.test.cjs. Exercise the bundled functions
// without starting Electron, contacting Discord, or reading a real profile.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '..', 'app', file), 'utf8');
const main = read('.vite/build/bootstrap.js');
const ui = read('webview/assets/zylo-settings.js');
function section(source, start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + 1);
  assert.ok(a >= 0 && b > a, `Missing bundle section: ${start}`);
  return source.slice(a, b);
}

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'zylo-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = vm.createContext({ fs, path, dir, cfgPath: path.join(dir, 'config.toml'),
    profPath: path.join(dir, 'settings.json'), zyloRelay: null, discord: { apply() {} },
    activeModel: 'live', activeEffort: '', API: 'http://localhost', toast() {} });
  vm.runInContext(section(main, 'var DEFAULT_PROVIDER =', 'var discord = (function') +
    section(main, 'function prettyModel(', 'function pushActivity(') +
    'function post(u, req, res, body) {' + section(main, "if (u.pathname === '/config' && req.method === 'POST')", "if (u.pathname === '/restart'") + '}' +
    section(ui, 'async function getCfg()', 'function editorText(') +
    section(ui, 'const HELP = \'/rpc', 'async function handleBigText'), env);
  env.fetch = async (url, opts) => {
    if (!opts) return { ok: true, json: async () => ({ ...env.readSettings(), provider: env.readProvider() }) };
    let status;
    env.post(new URL(url), opts, { writeHead(code) { status = code; }, end() {} }, opts.body);
    return { ok: status === 200, status };
  };
  return env;
}

test('rewriting the active provider preserves unrelated TOML and the original backup', t => {
  const e = fixture(t);
  const keep = `[projects.demo] # work\nnotes = """\n[model_providers.xingchiapi]\n\n\nkeep this\n"""\n[[hooks]]\nname = "demo"\n[model_providers.zylo_other]\nname = "Other"`;
  const original = `[model_providers.xingchiapi] # old [provider]\nname = "Old"\n${keep}\n`;
  fs.writeFileSync(e.cfgPath, original);
  e.writeConfig(e.readSettings());
  const saved = fs.readFileSync(e.cfgPath, 'utf8');
  assert.ok(saved.includes(keep));
  assert.ok(!saved.includes('"Old"'));
  e.writeConfig(e.readSettings());
  assert.equal(fs.readFileSync(e.cfgPath, 'utf8'), saved);
  assert.equal(fs.readFileSync(e.cfgPath + '.bak-zylo', 'utf8'), original);
});

test('Discord pin and auto use the live catalog without changing chat or TOML', async t => {
  const e = fixture(t);
  e.writeCatalog('xingchiapi', 'Example', ['chat', 'MyModel', 'live']);
  const originalModel = e.readSettings().model;
  await e.run(['model', 'mymodel']);
  assert.equal(e.activity(e.readSettings()).state, 'Using: MyModel');
  await e.run(['model', 'gpt-6-luna']);
  assert.equal(e.readSettings().discordModel, 'MyModel');
  await e.run(['model', 'auto']);
  assert.equal(e.activity(e.readSettings()).state, 'Using: live');
  assert.equal(e.readSettings().model, originalModel);
  assert.equal(fs.existsSync(e.cfgPath), false);
});

test('stale disabled model selection fails visibly and leaves settings untouched', async t => {
  const e = fixture(t);
  await e.save({ enabledModels: 'gpt-6-sol', model: 'gpt-6-sol' });
  const before = fs.readFileSync(e.profPath, 'utf8');
  e.setStatus = (msg, cls) => { e.message = msg; e.cls = cls; };
  vm.runInContext(section(ui, 'async function saveConfig(', '// ---------- main sidebar'), e);
  await e.saveConfig({model:'gpt-6-astra'}, true);
  assert.equal(e.cls, 'err');
  assert.match(e.message, /Autosave failed: .*disabled/);
  assert.equal(fs.readFileSync(e.profPath, 'utf8'), before);
  e.fetch = async () => { throw Error('offline'); };
  await e.saveConfig({}, true);
  assert.match(e.message, /Autosave failed: offline/);
});

test('rapid settings edits are persisted in order and apply model changes without relaunching', async () => {
  const saved = [], applied = [];
  let release, model = 'first';
  const waiting = new Promise(resolve => { release = resolve; });
  const e = vm.createContext({ cfg:{}, profile:{}, API:'http://localhost', readForm:()=>({model}),
    renderAccountChip(){}, applySafety(){}, setStatus(){}, window:{zyApplyModels:()=>applied.push(e.cfg.model)},
    fetch:async (url, options) => {
      assert.equal(url, 'http://localhost/config');
      const value = JSON.parse(options.body).model;
      if (value === 'first') await waiting;
      saved.push(value);
      return {ok:true};
    } });
  vm.runInContext(section(ui, 'let saves = Promise.resolve()', '// ---------- main sidebar'), e);
  const a = e.queueSave(true); model = 'second'; const b = e.queueSave(false);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(saved, []);
  release(); await Promise.all([a,b]);
  assert.deepEqual(saved, ['first','second']);
  assert.deepEqual(applied, saved);
});
