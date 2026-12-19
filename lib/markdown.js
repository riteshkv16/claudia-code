/* Markdown to HTML for model replies. Everything is escaped first, then formatted, so model output can never inject markup. */
export const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function mdInline(src, files) {
  const codes = [];
  let s = String(src).replace(/`([^`\n]+)`/g, (m, c) => { codes.push(c); return '\u0000' + (codes.length - 1) + '\u0000'; });
  s = esc(s);
  s = s.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (m, label, url) => {
    const u = url.replace(/&amp;/g, '&');
    if (files && Object.prototype.hasOwnProperty.call(files, u)) return '<a class="flink" role="button" data-path="' + esc(u) + '">' + label + '</a>';
    if (!/^(https?:|mailto:)/i.test(u)) return label;
    return '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
  });
  s = s.replace(/\*\*(?=\S)([^*\n]*?\S)\*\*/g, '<strong>$1</strong>').replace(/(^|[^\w])__(?=\S)([^\n]*?\S)__(?!\w)/g, '$1<strong>$2</strong>');
  s = s.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<em>$2</em>').replace(/(^|[^_\w])_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>');
  s = s.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
  return s.replace(/\u0000(\d+)\u0000/g, (m, i) => {
    const c = codes[+i];
    return files && Object.prototype.hasOwnProperty.call(files, c)
      ? '<code class="flink" role="button" data-path="' + esc(c) + '">' + esc(c) + '</code>' : '<code>' + esc(c) + '</code>';
  });
}
export function md(src, files) {
  const lines = String(src == null ? '' : src).replace(/\r\n?/g, '\n').split('\n');
  const out = []; let i = 0; let para = [];
  const flush = () => { if (para.length) { out.push('<p>' + mdInline(para.join('\n'), files).replace(/\n/g, '<br>') + '</p>'); para = []; } };
  const cells = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
  while (i < lines.length) {
    const l = lines[i]; let m;
    if ((m = /^\s*(```|~~~)\s*([\w+#.-]*)\s*$/.exec(l))) {
      flush(); const body = []; i++;
      while (i < lines.length && !new RegExp('^\\s*' + m[1] + '\\s*$').test(lines[i])) body.push(lines[i++]);
      i++;
      out.push('<div class="code"><div class="code-top"><span>' + esc(m[2] || 'text') + '</span><button data-testid="code-copy" type="button">Copy</button></div><pre><code>' + esc(body.join('\n')) + '</code></pre></div>');
      continue;
    }
    if (!l.trim()) { flush(); i++; continue; }
    if ((m = /^(#{1,4})\s+(.*)$/.exec(l))) { flush(); out.push('<h' + m[1].length + '>' + mdInline(m[2], files) + '</h' + m[1].length + '>'); i++; continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { flush(); out.push('<hr>'); i++; continue; }
    if (/^\s*>/.test(l)) {
      flush(); const q = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, ''));
      out.push('<blockquote>' + md(q.join('\n'), files) + '</blockquote>'); continue;
    }
    if (/\|/.test(l) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
      flush(); const head = cells(l); i += 2; const rows = [];
      while (i < lines.length && /\|/.test(lines[i]) && lines[i].trim()) rows.push(cells(lines[i++]));
      out.push('<table><thead><tr>' + head.map(c => '<th>' + mdInline(c, files) + '</th>').join('') + '</tr></thead><tbody>' +
        rows.map(r => '<tr>' + r.map(c => '<td>' + mdInline(c, files) + '</td>').join('') + '</tr>').join('') + '</tbody></table>');
      continue;
    }
    if ((m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(l))) {
      flush(); const ordered = /\d/.test(m[2]); const base = m[1].length; const items = [];
      while (i < lines.length) {
        const mm = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]);
        if (mm && mm[1].length <= base + 1 && /\d/.test(mm[2]) === ordered) { items.push([mm[3]]); i++; }
        else if (items.length && lines[i].trim() && /^\s{2,}/.test(lines[i])) { items[items.length - 1].push(lines[i].slice(Math.min(base + 2, lines[i].search(/\S/)))); i++; }
        else break;
      }
      const tag = ordered ? 'ol' : 'ul';
      out.push('<' + tag + '>' + items.map(it => '<li>' + (it.length > 1 ? mdInline(it[0], files) + md(it.slice(1).join('\n'), files) : mdInline(it[0], files)) + '</li>').join('') + '</' + tag + '>');
      continue;
    }
    para.push(l); i++;
  }
  flush();
  return out.join('');
}
