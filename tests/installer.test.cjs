const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// Stored ZIP fixtures need no external archiver, Python, network or real app.
function zip(entries) {
  const local = [], central = [];
  let offset = 0;
  for (const [name, text, extraLength = 0] of entries) {
    const filename = Buffer.from('fixture/' + name), data = Buffer.from(text);
    let crc = 0xffffffff;
    for (const byte of data) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    crc = (crc ^ 0xffffffff) >>> 0;
    const header = Buffer.alloc(30), record = Buffer.alloc(46);
    header.writeUInt32LE(0x04034b50); header.writeUInt16LE(20, 4);
    header.writeUInt32LE(crc, 14); header.writeUInt32LE(data.length, 18);
    header.writeUInt32LE(data.length + extraLength, 22); header.writeUInt16LE(filename.length, 26);
    record.writeUInt32LE(0x02014b50); record.writeUInt16LE(20, 4); record.writeUInt16LE(20, 6);
    record.writeUInt32LE(crc, 16); record.writeUInt32LE(data.length, 20);
    record.writeUInt32LE(data.length + extraLength, 24); record.writeUInt16LE(filename.length, 28);
    record.writeUInt32LE(offset, 42);
    local.push(header, filename, data); central.push(record, filename);
    offset += header.length + filename.length + data.length;
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}

const harness = `
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using ZodexSetup;
class InstallerHarness {
    static Process Start(string exe) {
        Process p = Process.Start(new ProcessStartInfo(exe, "hold") {
            UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true
        });
        if (p.StandardOutput.ReadLine() != "READY") throw new Exception("Synthetic child failed to start");
        return p;
    }
    static int Main(string[] args) {
        if (args[0] != "direct") SetupEngine.InitializePathHandling();
        if (args[0] == "hold") { Console.WriteLine("READY"); Console.In.ReadLine(); return 0; }
        string mode = args[0], target = args[2];
        Process child = null;
        FileStream locked = null;
        try {
            if (mode == "launch-check") {
                ProcessStartInfo psi = SetupEngine.ApplicationStartInfo(target);
                psi.Arguments = "hold"; psi.CreateNoWindow = true;
                psi.RedirectStandardInput = true; psi.RedirectStandardOutput = true;
                child = Process.Start(psi);
                if (child.StandardOutput.ReadLine() != "READY") throw new Exception("Installed application failed to start");
                return 0;
            }
            if (mode == "active") child = Start(Path.Combine(target, "Codex.exe"));
            if (mode == "active-extended") child = Start(@"\\\\?\\" + Path.Combine(target, "Codex.exe"));
            if (mode == "active-zodex") child = Start(Path.Combine(target, "Zodex.exe"));
            if (mode == "active-helper") child = Start(Path.Combine(target, "resources", "openai-cli", "bin", "codex.exe"));
            if (mode == "outside") child = Start(Path.Combine(Path.GetDirectoryName(target), "outside", "Codex.exe"));
            if (mode == "locked-target") locked = new FileStream(Path.Combine(target, "resources", "app.asar"), FileMode.Open, FileAccess.Read, FileShare.Read);
            Action<string> log = delegate(string message) {
                Console.WriteLine(message);
                if (!message.StartsWith("Publishing")) return;
                if (mode == "late-active") child = Start(Path.Combine(target, "Codex.exe"));
                if (mode == "locked-stage") {
                    string[] work = Directory.GetDirectories(Path.GetDirectoryName(target), ".zodex-setup-*");
                    if (work.Length != 1) throw new Exception("Expected one isolated staging directory");
                    locked = new FileStream(Path.Combine(work[0], "new", "resources", "app.asar"), FileMode.Open, FileAccess.Read, FileShare.Read);
                }
            };
            Action<int> progress = delegate(int value) {
                string exe = Path.Combine(target, "Codex.exe");
                if (mode == "rollback-locked" && value > 70 && File.Exists(exe) && File.ReadAllText(exe) == "new-codex") {
                    locked = new FileStream(exe, FileMode.Open, FileAccess.Read, FileShare.Read);
                    throw new IOException("Synthetic failure with a blocked rollback");
                }
            };
            using (Stream payload = Assembly.GetExecutingAssembly().GetManifestResourceStream(args[1]))
                SetupEngine.InstallFiles(target, payload, log, progress);
            return 0;
        } catch (Exception error) { Console.Error.WriteLine(error.Message); return 1; }
        finally {
            if (locked != null) locked.Dispose();
            if (child != null) {
                Console.Error.WriteLine(child.HasExited ? "child exited unexpectedly" : "child remained running");
                // Ask only our tiny synthetic child to exit normally; never kill it.
                if (!child.HasExited) child.StandardInput.WriteLine();
                child.WaitForExit(10000); child.Dispose();
            }
        }
    }
}`;

test('native installer stages, rejects active targets and rolls back file publication', { skip:process.platform !== 'win32' }, async t => {
  const csc = path.join(process.env.WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  if (!fs.existsSync(csc)) return t.skip('.NET Framework C# compiler unavailable');
  const base = path.join(os.tmpdir(), 'opencode');
  fs.mkdirSync(base, {recursive:true});
  const root = fs.mkdtempSync(path.join(base, 'zodex-installer-test-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const entries = [
    ['newdir/added.txt', 'new-file'], ['Codex.exe', 'new-codex'], ['resources/app.asar', 'new-app'],
    ['resources/openai-cli/bin/codex.exe', 'new-cli'], ['resources/jailbreaks/ojb/GPT6LUNASOFT.txt', 'new-bundled-text'],
    ['empty/', '']
  ];
  // Nested dependency paths fit in the ZIP but exceed MAX_PATH after setup
  // adds its same-volume staging and backup directories (even at the default location).
  const longName = 'resources/' + ('dependency-'.repeat(5) + '/').repeat(4) + 'module.js';
  const longEntries = [...entries, [longName, 'new-long-path-file']];
  const fixtures = {
    good:zip(entries), corrupt:Buffer.from('not a ZIP'), missing:zip([entries[1]]),
    extraction:zip([entries[1], ['../../outside.txt', 'must-not-write']]),
    truncated:zip([entries[1], ['resources/app.asar', 'short', 20]]),
    duplicate:zip([...entries, ['CODEX.exe', 'duplicate']]),
    long:zip(longEntries),
    'long-first':zip([[longName, 'new-long-path-file'], ...entries]),
    'long-traversal':zip([entries[1], ['resources/' + 'nested/'.repeat(45) + '../'.repeat(48) + 'outside.txt', 'must-not-write']]),
    'trailing-space':zip([...entries, ['resources/profile /note.txt', 'must-not-write']]),
    'reserved-device':zip([...entries, ['resources/NUL.txt', 'must-not-write']]),
    canonical:zip([...entries, ['resources/./extra.txt', 'dot'], ['nested/../root.txt', 'parent'],
      ['resources./normalized.txt', 'trailing-dot'], ['empty/./nested/', '']])
  };
  const source = path.join(root, 'Harness.cs'), exe = path.join(root, 'Harness.exe');
  fs.writeFileSync(source, harness);
  const resources = Object.entries(fixtures).map(([name, bytes]) => {
    const file = path.join(root, name + '.zip'); fs.writeFileSync(file, bytes);
    return '/resource:' + file + ',' + (name === 'good' ? 'Zodex.app.zip' : name);
  });
  const build = spawnSync(csc, ['/nologo', '/target:exe', '/platform:anycpu', '/out:' + exe,
    '/r:System.dll', '/r:System.Core.dll', '/r:System.Windows.Forms.dll', '/r:System.IO.Compression.dll',
    ...resources, path.join(__dirname, '../installer/ZodexSetupEngine.cs'), source], {encoding:'utf8'});
  assert.equal(build.status, 0, build.stdout + build.stderr);
  const write = (dir, name, value) => {
    const full = path.join(dir, name); fs.mkdirSync(path.dirname(full), {recursive:true}); fs.writeFileSync(full, value);
  };
  function fixture(name) {
    const dir = path.join(root, name), target = path.join(dir, 'installed');
    for (const [file] of entries.filter(([file]) => !['newdir/added.txt', 'empty/'].includes(file))) write(target, file, 'old-' + file);
    write(target, 'resources/user-notes.txt', 'unknown user file');
    return {dir, target};
  }
  function snapshot(dir) {
    const result = {};
    if (fs.existsSync(dir)) for (const entry of fs.readdirSync(dir, {withFileTypes:true})) {
      const full = path.join(dir, entry.name);
      result[entry.name] = entry.isSymbolicLink() ? 'link' : entry.isDirectory() ? snapshot(full) : fs.readFileSync(full).toString('base64');
    }
    return result;
  }
  function run(mode, name, target) {
    const result = spawnSync(exe, [mode, name === 'good' ? 'Zodex.app.zip' : name, target], {encoding:'utf8'});
    assert.ifError(result.error);
    return result;
  }
  const work = dir => fs.readdirSync(dir).filter(name => name.startsWith('.zodex-setup-'));

  for (const name of ['corrupt', 'missing', 'extraction', 'truncated', 'duplicate', 'long-traversal', 'trailing-space', 'reserved-device']) await t.test(name + ' payload preserves every old file', () => {
    const {dir, target} = fixture(name), before = snapshot(target);
    const result = run('normal', name, target);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /previous files preserved\/restored/);
    assert.deepEqual(snapshot(target), before); assert.deepEqual(work(dir), [], result.stdout);
    assert.equal(fs.existsSync(path.join(dir, 'outside.txt')), false);
  });
  for (const mode of ['active', 'active-extended', 'active-zodex', 'active-helper', 'late-active']) await t.test(mode + ' is refused without terminating the process', () => {
    const {dir, target} = fixture(mode);
    fs.copyFileSync(exe, path.join(target, mode === 'active-helper' ? 'resources/openai-cli/bin/codex.exe' : mode === 'active-zodex' ? 'Zodex.exe' : 'Codex.exe'));
    const before = snapshot(target), result = run(mode, 'good', target);
    assert.equal(result.status, 1, result.stderr); assert.match(result.stderr, /running from this installation/);
    assert.match(result.stderr, /child remained running/); assert.deepEqual(snapshot(target), before); assert.deepEqual(work(dir), []);
  });
  for (const mode of ['locked-target', 'locked-stage']) await t.test(mode + ' failure restores replaced files and removes only newly published files', () => {
    const {dir, target} = fixture(mode), before = snapshot(target), result = run(mode, 'good', target);
    assert.equal(result.status, 1, result.stderr); assert.match(result.stderr, /previous files preserved\/restored/);
    assert.deepEqual(snapshot(target), before);
    // The intentionally locked staged file (or an antivirus scan) can prevent
    // temporary cleanup; successful rollback must leave no saved old files there.
    for (const name of work(dir)) {
      assert.match(result.stdout, /temporary setup files remain at/);
      const previous = path.join(dir, name, 'previous');
      const files = fs.existsSync(previous) ? fs.readdirSync(previous, {recursive:true}).filter(file => fs.statSync(path.join(previous, file)).isFile()) : [];
      assert.deepEqual(files, []);
    }
  });
  await t.test('a target junction is refused without changing files on either side', () => {
    const {dir, target} = fixture('junction'), external = path.join(dir, 'external');
    fs.renameSync(path.join(target, 'resources'), external);
    const link = path.join(target, 'resources'); fs.symlinkSync(external, link, 'junction');
    const before = snapshot(target), outside = snapshot(external), result = run('normal', 'good', target);
    assert.equal(result.status, 1, result.stderr); assert.match(result.stderr, /symbolic link or junction/);
    assert.deepEqual(snapshot(target), before); assert.deepEqual(snapshot(external), outside); assert.deepEqual(work(dir), []);
    fs.unlinkSync(link);
  });
  await t.test('junctions inside long paths cannot redirect writes outside the installation', () => {
    const {dir, target} = fixture('long-junction'), external = path.join(dir, 'external');
    write(external, 'untouched.txt', 'outside user file');
    const link = path.dirname(path.join(target, longName));
    fs.mkdirSync(path.dirname(link), {recursive:true}); fs.symlinkSync(external, link, 'junction');
    assert(link.length > 260);
    const before = snapshot(target), outside = snapshot(external), result = run('normal', 'long', target);
    assert.equal(result.status, 1, result.stderr); assert.match(result.stderr, /symbolic link or junction/);
    assert.deepEqual(snapshot(target), before); assert.deepEqual(snapshot(external), outside); assert.deepEqual(work(dir), []);
    fs.unlinkSync(link);
  });
  await t.test('device namespaces and reserved destinations are rejected before filesystem changes', () => {
    const {dir, target} = fixture('device-target'), before = snapshot(target);
    for (const unsafe of ['\\\\?\\' + target, '//?/' + target.replaceAll('\\', '/'), '\\\\.\\' + target,
      '\\??\\' + target, '\\\\?\\GLOBALROOT\\Device\\HarddiskVolume1\\Zodex', path.join(target, 'NUL')]) {
      const result = run('normal', 'good', unsafe);
      assert.equal(result.status, 1, unsafe + ': ' + result.stderr);
      assert.match(result.stderr, /device path|reserved Windows device/);
    }
    assert.deepEqual(snapshot(target), before); assert.deepEqual(work(dir), []);
  });
  await t.test('normal success updates payload paths and preserves unrelated files and processes', () => {
    const {dir, target} = fixture('success');
    write(dir, 'outside/Codex.exe', fs.readFileSync(exe));
    const result = run('outside', 'good', target);
    assert.equal(result.status, 0, result.stderr); assert.match(result.stderr, /child remained running/);
    for (const [name, text] of entries.filter(([name]) => !name.endsWith('/'))) assert.equal(fs.readFileSync(path.join(target, name), 'utf8'), text);
    assert.equal(fs.readFileSync(path.join(target, 'resources/user-notes.txt'), 'utf8'), 'unknown user file');
    assert.ok(fs.statSync(path.join(target, 'empty')).isDirectory()); assert.deepEqual(work(dir), []);
  });
  await t.test('fresh installation creates only the synthetic payload', () => {
    const dir = path.join(root, 'fresh'); fs.mkdirSync(dir);
    const target = path.join(dir, 'missing-parent', 'installed'), result = run('normal', 'good', target);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.readFileSync(path.join(target, 'Codex.exe'), 'utf8'), 'new-codex'); assert.deepEqual(work(dir), []);
    fs.copyFileSync(exe, path.join(target, 'Codex.exe'));
    const launched = run('launch-check', 'good', target);
    assert.equal(launched.status, 0, launched.stderr);
    assert.match(launched.stderr, /child remained running/);
  });
  await t.test('canonical ZIP paths are reused for publication and backups', () => {
    const {dir, target} = fixture('canonical');
    write(target, 'resources/extra.txt', 'old-dot');
    const result = run('normal', 'canonical', target);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.readFileSync(path.join(target, 'resources/extra.txt'), 'utf8'), 'dot');
    assert.equal(fs.readFileSync(path.join(target, 'root.txt'), 'utf8'), 'parent');
    assert.equal(fs.readFileSync(path.join(target, 'resources/normalized.txt'), 'utf8'), 'trailing-dot');
    assert.ok(fs.statSync(path.join(target, 'empty/nested')).isDirectory());
    assert.deepEqual(work(dir), []);
  });
  await t.test('long dependency paths extract, publish and clean staging on a fresh install', () => {
    const dir = path.join(root, 'long-fresh'); fs.mkdirSync(dir);
    const target = path.join(dir, 'installed'), result = run('direct', 'long', target);
    assert.equal(result.status, 0, result.stderr);
    for (const [name, text] of longEntries.filter(([name]) => !name.endsWith('/'))) {
      assert.equal(fs.readFileSync(path.join(target, name), 'utf8'), text);
    }
    assert.deepEqual(work(dir), [], result.stdout);
  });
  await t.test('long dependency paths update through backups without removing user files', () => {
    const {dir, target} = fixture('long-update');
    write(target, longName, 'old-long-path-file');
    const result = run('normal', 'long', target);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.readFileSync(path.join(target, longName), 'utf8'), 'new-long-path-file');
    assert.equal(fs.readFileSync(path.join(target, 'resources/user-notes.txt'), 'utf8'), 'unknown user file');
    assert.deepEqual(work(dir), [], result.stdout);
  });
  await t.test('a later locked file rolls back an already-published long dependency path', () => {
    const {dir, target} = fixture('long-rollback');
    write(target, longName, 'old-long-path-file');
    const before = snapshot(target), result = run('locked-target', 'long-first', target);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /previous files preserved\/restored/);
    assert.deepEqual(snapshot(target), before);
    assert.deepEqual(work(dir), [], result.stdout);
  });
  await t.test('the chosen installation directory may itself exceed MAX_PATH', () => {
    const dir = path.join(root, 'long-target'); fs.mkdirSync(dir);
    const target = path.join(dir, ...Array(5).fill('install-location-'.repeat(3)), 'installed');
    assert(target.length > 260);
    const result = run('normal', 'good', target);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.readFileSync(path.join(target, 'resources/app.asar'), 'utf8'), 'new-app');
    assert.deepEqual(work(dir), [], result.stdout);
    fs.copyFileSync(exe, path.join(target, 'Codex.exe'));
    const launched = run('launch-check', 'good', target);
    if (launched.status === 0) assert.match(launched.stderr, /child remained running/);
    else {
      assert.equal(launched.status, 1, launched.stderr);
      assert.match(launched.stderr, /Automatic launch is unavailable for this installation path/);
    }
  });
  await t.test('a blocked rollback keeps the old file in its reported recovery directory', () => {
    const {dir, target} = fixture('blocked-rollback'), oldExe = fs.readFileSync(path.join(target, 'Codex.exe'));
    const result = run('rollback-locked', 'good', target);
    assert.equal(result.status, 1, result.stderr); assert.match(result.stderr, /Keep recovery files at/);
    assert.equal(work(dir).length, 1);
    assert.deepEqual(fs.readFileSync(path.join(dir, work(dir)[0], 'previous', 'Codex.exe')), oldExe);
    assert.equal(fs.readFileSync(path.join(target, 'resources/user-notes.txt'), 'utf8'), 'unknown user file');
  });
});
