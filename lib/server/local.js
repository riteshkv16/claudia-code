/*
 * The local side of Claudia Code: real files, shell commands and web requests.
 * It runs in the Next.js server on this computer. Every request must come from the app's own page on localhost;
 * anything else (another website, another machine, a renamed host) is refused before it is looked at.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { globToRegExp } from '../glob';

const json = (data, status = 200) => Response.json(data, { status });
const refuse = why => json({ error: why }, 403);

/* ---------- who may call ---------- */
function guard(request) {
  const h = request.headers;
  const host = h.get('host') || '';
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)) return refuse('This API only answers on localhost.');
  const origin = h.get('origin');
  if (origin && origin !== 'http://' + host && origin !== 'https://' + host) return refuse('Requests from other sites are not accepted.');
  const site = h.get('sec-fetch-site');
  if (site && site !== 'same-origin') return refuse('Requests from other sites are not accepted.');
  // a custom header cannot be sent across origins without a preflight, and this API never answers one
  if (h.get('x-claudia') !== '1' || !/^application\/json/i.test(h.get('content-type') || '')) return refuse('Missing app header.');
  return null;
}

/* ---------- project folder ---------- */
const SKIP_DIRS = new Set(['.git', 'node_modules', '.next', 'dist', 'build', '.venv', '__pycache__', '.turbo', '.cache', 'coverage']);
const within = (root, full) => full === root || full.startsWith(root + path.sep);

async function rootOf(p) {
  if (typeof p !== 'string' || !path.isAbsolute(p)) throw new Error('The project folder must be a full path, for example /Users/you/projects/site.');
  let real;
  try { real = await fs.realpath(p); } catch (e) { throw new Error('That folder does not exist: ' + p); }
  if (!(await fs.stat(real)).isDirectory()) throw new Error('That is a file, not a folder: ' + p);
  if (real === path.parse(real).root || real === await fs.realpath(os.homedir())) throw new Error('Choose a folder for the project, not the whole disk or the home folder itself.');
  return real;
}
/** Full path of `rel` inside `root`. Refuses anything that leaves the folder, directly or through a link. */
async function inside(root, rel) {
  if (typeof rel !== 'string' || !rel.trim()) throw new Error('a file path is required');
  const full = path.resolve(root, rel);
  if (!within(root, full)) throw new Error('path is outside the project folder: ' + rel);
  for (let probe = full; ;) {
    let real = null;
    try { real = await fs.realpath(probe); } catch (e) { /* not created yet: check its parent */ }
    if (real) { if (!within(root, real)) throw new Error('path leaves the project folder through a link: ' + rel); break; }
    const up = path.dirname(probe);
    if (up === probe) break;
    probe = up;
  }
  return full;
}
async function walk(root, max = 5000) {
  const out = [];
  const go = async (dir, pre) => {
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch (e) { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (out.length >= max) return;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) await go(path.join(dir, e.name), pre + e.name + '/'); }
      else if (e.isFile() && e.name !== '.DS_Store') out.push(pre + e.name);
    }
  };
  await go(root, '');
  return out;
}
async function readText(full) {
  let buf;
  try { buf = await fs.readFile(full); } catch (e) { return null; }
  if (buf.length > 2e6) return '(file is larger than 2 MB and was not loaded)';
  if (buf.subarray(0, 8000).includes(0)) return '(binary file, not shown)';
  return buf.toString('utf8');
}
async function grep(root, { query, regex, glob }) {
  if (!query) throw new Error('query is required');
  let test;
  if (regex) { let re; try { re = new RegExp(query, 'i'); } catch (e) { throw new Error('invalid regular expression: ' + e.message); } test = l => re.test(l); }
  else { const q = String(query).toLowerCase(); test = l => l.toLowerCase().includes(q); }
  const only = glob ? globToRegExp(glob) : null;
  const hits = [];
  for (const rel of await walk(root)) {
    if (hits.length >= 200) break;
    if (only && !only.test(rel)) continue;
    const full = path.join(root, rel);
    try { if ((await fs.stat(full)).size > 1e6) continue; } catch (e) { continue; }
    const text = await readText(full);
    if (text == null || text.startsWith('(binary file')) continue;
    text.split('\n').forEach((line, i) => { if (hits.length < 200 && test(line)) hits.push(rel + ':' + (i + 1) + ': ' + line.trim().slice(0, 200)); });
  }
  return hits;
}
async function browse(dir) {
  const home = os.homedir();
  const at = path.resolve(typeof dir === 'string' && dir.trim() ? dir.trim().replace(/^~(?=$|\/)/, home) : home);
  let entries;
  try { entries = await fs.readdir(at, { withFileTypes: true }); } catch (e) { throw new Error('Cannot open ' + at + ': ' + (e.code === 'ENOENT' ? 'it does not exist' : e.code === 'ENOTDIR' ? 'it is a file' : 'no permission')); }
  const dirs = entries.filter(e => e.isDirectory() && !e.name.startsWith('.')).map(e => e.name).sort((a, b) => a.localeCompare(b));
  return { dir: at, parent: path.dirname(at) === at ? null : path.dirname(at), dirs, home, sep: path.sep };
}

/* ---------- commands ---------- */
const procs = globalThis.__claudiaProcs || (globalThis.__claudiaProcs = new Map());
if (!globalThis.__claudiaExitHook) {
  globalThis.__claudiaExitHook = true;
  process.once('exit', () => { for (const p of procs.values()) if (p.running) { try { process.kill(-p.child.pid, 'SIGKILL'); } catch (e) {} } });
}
const stripAnsi = s => s.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*(\u0007|\u001b\\)|\r(?!\n)/g, '');
/** The app's own server settings must not leak into the user's commands (NODE_ENV=production would make npm skip dev packages). */
function commandEnv() {
  const env = { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' };
  for (const k of Object.keys(env)) if (/^(NODE_ENV|PORT|HOSTNAME|INIT_CWD|TURBOPACK.*|__NEXT.*|NEXT_.*|npm_.*)$/.test(k)) delete env[k];
  return env;
}
function launch(root, command) {
  if (typeof command !== 'string' || !command.trim()) throw new Error('command is required');
  return spawn('/bin/bash', ['-lc', command], { cwd: root, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: commandEnv() });
}
function killTree(child) {
  try { process.kill(-child.pid, 'SIGTERM'); } catch (e) {}
  setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch (e) {} }, 2000).unref();
}
function runCommand(request, root, command, timeoutMs) {
  const limit = Math.min(600000, Math.max(1000, Number(timeoutMs) || 120000));
  return new Promise((resolve, reject) => {
    let child;
    try { child = launch(root, command); } catch (e) { reject(e); return; }
    let head = '', tail = '', dropped = 0, timedOut = false, stopped = false;
    const take = d => {
      const t = d.toString('utf8');
      if (head.length < 20000) { head += t; if (head.length > 20000) { tail = head.slice(20000); head = head.slice(0, 20000); } }
      else tail += t;
      if (tail.length > 60000) { dropped += tail.length - 40000; tail = tail.slice(-40000); }
    };
    child.stdout.on('data', take); child.stderr.on('data', take);
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, limit);
    const onAbort = () => { stopped = true; killTree(child); };
    request.signal.addEventListener('abort', onAbort);
    child.on('error', e => { clearTimeout(timer); reject(new Error('could not start the command: ' + e.message)); });
    child.on('close', code => {
      clearTimeout(timer); request.signal.removeEventListener('abort', onAbort);
      const output = stripAnsi(head + (dropped ? '\n…(' + dropped + ' characters left out)…\n' : '') + tail);
      resolve({ code, output, timedOut, stopped, seconds: Math.round(limit / 1000) });
    });
  });
}
let procCount = 0;
async function startProcess(root, command) {
  const child = launch(root, command);
  const p = { id: 'p' + (++procCount) + Date.now().toString(36).slice(-3), root, command, out: '', running: true, code: null, started: Date.now(), child };
  const take = d => { p.out = (p.out + stripAnsi(d.toString('utf8'))).slice(-200000); };
  child.stdout.on('data', take); child.stderr.on('data', take);
  child.on('error', e => { p.running = false; p.out += '\ncould not start: ' + e.message; });
  child.on('close', code => { p.running = false; p.code = code; });
  procs.set(p.id, p);
  await new Promise(r => setTimeout(r, 2000));   // give it a moment so the caller sees a start-up error or the "ready" line
  return procView(p);
}
const procView = p => ({ id: p.id, command: p.command, running: p.running, code: p.code, output: p.out.slice(-20000), seconds: Math.round((Date.now() - p.started) / 1000) });
function procFor(root, id) {
  const p = procs.get(id);
  if (!p || p.root !== root) throw new Error('no background process with id ' + id + ' in this project');
  return p;
}

/* ---------- web ---------- */
const AGENT = 'Mozilla/5.0 (compatible; LocalCodingAgent/1.0)';
const entities = s => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', copy: '©', reg: '®', trade: '™' };
  if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); try { return String.fromCodePoint(n); } catch (x) { return m; } }
  return Object.prototype.hasOwnProperty.call(named, e.toLowerCase()) ? named[e.toLowerCase()] : m;
});
const plain = s => entities(s.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
function htmlToText(html, base) {
  const abs = u => { try { return new URL(entities(u), base).href; } catch (e) { return u; } };
  let t = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|svg|noscript|template|iframe)\b[\s\S]*?<\/\1\s*>/gi, ' ').replace(/<head\b[\s\S]*?<\/head\s*>/i, ' ');
  t = t.replace(/<a\b[^>]*?href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a\s*>/gi, (m, href, inner) => {
    const label = plain(inner.replace(/<img\b[^>]*alt\s*=\s*["']([^"']*)["'][^>]*>/gi, ' $1 '));
    if (!label) return ' ';
    return /^(javascript:|#)/i.test(href) ? label : '[' + label + '](' + abs(href) + ')';
  });
  t = t.replace(/<img\b[^>]*>/gi, m => {
    const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(m), alt = /\balt\s*=\s*["']([^"']*)["']/i.exec(m);
    return src && !src[1].startsWith('data:') ? ' ![' + (alt ? entities(alt[1]) : '') + '](' + abs(src[1]) + ') ' : ' ';
  });
  t = t.replace(/<h([1-6])\b[^>]*>/gi, (m, n) => '\n\n' + '#'.repeat(+n) + ' ').replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<(br|hr)\b[^>]*>|<\/(p|div|section|article|header|footer|main|nav|aside|h[1-6]|li|ul|ol|tr|table|blockquote|form|figure)\s*>/gi, '\n')
    .replace(/<\/(td|th)\s*>/gi, ' | ').replace(/<[^>]+>/g, ' ');
  return entities(t).split('\n').map(l => l.replace(/[ \t ]+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
async function download(url, extra) {
  let u;
  try { u = new URL(String(url)); } catch (e) { throw new Error('not a valid address: ' + url); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('only http and https addresses can be fetched');
  let res;
  try { res = await fetch(u, { redirect: 'follow', signal: AbortSignal.timeout(20000), headers: { 'User-Agent': AGENT, Accept: 'text/html,application/xhtml+xml,application/json,text/plain,*/*;q=0.8', 'Accept-Language': 'en', ...(extra || {}) } }); }
  catch (e) { throw new Error('could not reach ' + u.host + ': ' + (e.name === 'TimeoutError' ? 'no answer within 20 seconds' : (e.cause && e.cause.code) || e.message)); }
  const type = (res.headers.get('content-type') || '').toLowerCase();
  const buf = Buffer.from(await res.arrayBuffer());
  return { res, type, url: res.url || u.href, body: buf.subarray(0, 3e6).toString('utf8'), bytes: buf.length };
}
async function fetchPage(url, raw) {
  const { res, type, url: finalUrl, body, bytes } = await download(url);
  const head = 'Address: ' + finalUrl + '\nStatus: ' + res.status + (res.ok ? '' : ' (the site answered with an error)') + '\n';
  if (!/html|xml|json|text|javascript|css/.test(type) && type) return { text: head + 'Content type ' + type + ' (' + bytes + ' bytes) is not text and was not loaded.' };
  if (raw || !/html/.test(type)) return { text: head + '\n' + body.slice(0, 100000) + (body.length > 100000 ? '\n…(cut at 100,000 characters)' : '') };
  const title = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(body) || [])[1];
  const desc = (/<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i.exec(body) || [])[1];
  const text = htmlToText(body, finalUrl);
  return { text: head + (title ? 'Title: ' + plain(title) + '\n' : '') + (desc ? 'Description: ' + entities(desc) + '\n' : '') + '\n' + text.slice(0, 60000) + (text.length > 60000 ? '\n…(cut at 60,000 characters)' : '') };
}
async function searchWeb(query) {
  if (typeof query !== 'string' || !query.trim()) throw new Error('query is required');
  const { body } = await download('https://html.duckduckgo.com/html/?q=' + encodeURIComponent(query.trim()));
  const results = [];
  const re = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>([\s\S]*?)(?=<a[^>]*class="[^"]*result__a|$)/g;
  for (let m; (m = re.exec(body)) && results.length < 10;) {
    let href = entities(m[1]);
    const wrapped = /[?&]uddg=([^&]+)/.exec(href);
    if (wrapped) { try { href = decodeURIComponent(wrapped[1]); } catch (e) {} }
    if (/duckduckgo\.com\/y\.js/.test(href)) continue;   // adverts
    const snip = /class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(a|div|span)>/.exec(m[3]);
    results.push({ title: plain(m[2]), url: href.startsWith('//') ? 'https:' + href : href, snippet: snip ? plain(snip[1]) : '' });
  }
  return results;
}

/* ---------- one entry point ---------- */
export async function handle(request) {
  const no = guard(request);
  if (no) return no;
  let b;
  try { b = await request.json(); } catch (e) { return json({ error: 'the request was not valid JSON' }, 400); }
  try {
    switch (b.op) {
      case 'browse': return json(await browse(b.dir));
      case 'mkdir': {
        if (typeof b.name !== 'string' || !b.name.trim() || /[\/\\]|^\.\.?$/.test(b.name.trim())) throw new Error('Give the new folder a plain name without slashes.');
        const at = path.join((await browse(b.dir)).dir, b.name.trim());
        await fs.mkdir(at); return json({ dir: at });
      }
      case 'check': return json({ root: await rootOf(b.root) });
      case 'fetch': return json(await fetchPage(b.url, b.raw));
      case 'search': return json({ results: await searchWeb(b.query) });
    }
    const root = await rootOf(b.root);
    switch (b.op) {
      case 'list': return json({ files: await walk(root) });
      case 'read': return json({ content: await readText(await inside(root, b.path)) });
      case 'write': {
        if (typeof b.content !== 'string') throw new Error('content must be a string');
        const full = await inside(root, b.path);
        await fs.mkdir(path.dirname(full), { recursive: true }); await fs.writeFile(full, b.content, 'utf8');
        return json({ ok: true });
      }
      case 'delete': await fs.unlink(await inside(root, b.path)); return json({ ok: true });
      case 'grep': return json({ hits: await grep(root, b) });
      case 'glob': { const re = globToRegExp(b.pattern || '*'); return json({ files: (await walk(root, 20000)).filter(f => re.test(f)).slice(0, 500) }); }
      case 'run': return json(await runCommand(request, root, b.command, b.timeoutMs));
      case 'start': return json(await startProcess(root, b.command));
      case 'output': return json(procView(procFor(root, b.id)));
      case 'stop': { const p = procFor(root, b.id); if (p.running) killTree(p.child); await new Promise(r => setTimeout(r, 300)); return json(procView(p)); }
      case 'procs': return json({ procs: [...procs.values()].filter(p => p.root === root).map(procView).map(v => ({ ...v, output: v.output.slice(-300) })) });
    }
    return json({ error: 'unknown operation: ' + b.op }, 400);
  } catch (e) {
    return json({ error: String((e && e.message) || e) }, 400);
  }
}
