// Turns a glob such as "src/**/*.js" into a regular expression.
// A pattern without a slash matches the file name in any folder. Used by the server and by the in-app workspace.
export function globToRegExp(glob) {
  let g = String(glob).trim().replace(/^\.?\//, '');
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') { i++; if (g[i + 1] === '/') { i++; re += '(?:.*/)?'; } else re += '.*'; }
      else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '{') { const end = g.indexOf('}', i); if (end === -1) re += '\\{'; else { re += '(?:' + g.slice(i + 1, end).split(',').map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')'; i = end; } }
    else re += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + (g.includes('/') ? '' : '(?:.*/)?') + re + '$');
}
