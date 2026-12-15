/* Offline deterministic SVG flowchart renderer & step-by-step case walker for Knowsis decks and static PDFs. */
(() => {
  const SAFE_ID = /^[a-z0-9][a-z0-9_]{0,40}$/;
  const KINDS = new Set(['start', 'decision', 'outcome']);
  const GRAPHEME = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
  const graphemes = (s) => (GRAPHEME ? Array.from(GRAPHEME.segment(s), (x) => x.segment) : Array.from(s));
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const MAP = Object.create(null);
  const ST = Object.create(null);
  let nextMk = 0;
  for (const f of window.DECK_FLOWS || []) if (f && typeof f.id === 'string' && SAFE_ID.test(f.id)) MAP[f.id] = f;

  /* A learner's walks stay in the browser under the deck's own key, as the cards do; the tutor deck and the PDF keep none.
     A walk is saved with a short hash of its flowchart's own data and applies only to the flowchart it was made on, so a rebuilt
     deck never shows a walk the learner did not take. A walk of that flowchart that still names a case or box the deck lost is cut back. */
  const KEY = window.DECK && !window.PRINT && !window.TUTOR_NOTES ? `${window.DECK.key}:deck:flows` : '';
  const fpOf = (flow) => {
    const s = JSON.stringify(flow);
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  };
  const keep = (id) => {
    if (!KEY) return;
    let out = {};
    try { out = JSON.parse(localStorage.getItem(KEY)); } catch {}
    if (!out || typeof out !== 'object' || Array.isArray(out)) out = {};
    out[id] = { ...ST[id], fp: fpOf(MAP[id]) };
    try { localStorage.setItem(KEY, JSON.stringify(out)); } catch {}
  };
  if (KEY) {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY)) || {};
      for (const id in MAP) {
        const s = saved[id], flow = MAP[id], c = s && s.fp === fpOf(flow) && flow.cases.find((x) => x.id === s.caseId);
        if (c) ST[id] = { caseId: c.id, step: Math.max(1, Math.min(c.path.length, s.step | 0)), sel: flow.nodes.some((n) => n.id === s.sel) ? s.sel : null };
      }
    } catch {}
  }

  function wrapLines(text, maxChars) {
    const out = [];
    let curLen = 0;
    for (const word of String(text || '').split(/\s+/).filter(Boolean)) {
      const parts = graphemes(word);
      if (!out.length || curLen + 1 + parts.length > maxChars) {
        if (parts.length > maxChars) {
          for (let i = 0; i < parts.length; i += maxChars) {
            const chunk = parts.slice(i, i + maxChars);
            out.push(chunk.join(''));
            curLen = chunk.length;
          }
        } else {
          out.push(word);
          curLen = parts.length;
        }
      } else {
        out[out.length - 1] += ' ' + word;
        curLen += 1 + parts.length;
      }
    }
    return out.length ? out : [''];
  }

  function layout(flow) {
    const PAD = 16, GAP_X = 44, GAP_Y = 62, MIN_BW = 120;
    const layer = Object.create(null);
    for (const n of flow.nodes) layer[n.id] = n.kind === 'start' ? 0 : 1;
    for (let pass = 0; pass < flow.nodes.length; pass++) {
      let moved = false;
      for (const e of flow.edges) {
        if (layer[e.from] !== undefined && layer[e.to] !== undefined && layer[e.to] <= layer[e.from]) {
          layer[e.to] = layer[e.from] + 1;
          moved = true;
        }
      }
      if (!moved) break;
    }
    const rows = [];
    for (const n of flow.nodes) (rows[layer[n.id] || 0] || (rows[layer[n.id] || 0] = [])).push(n);
    const activeRows = rows.filter(Boolean);
    const maxRowWidth = Math.max(0, ...activeRows.map((row) => row.length * MIN_BW + (row.length - 1) * GAP_X));
    const W = Math.max(760, maxRowWidth + PAD * 2);
    const boxes = Object.create(null);
    let y = 14;
    for (const row of activeRows) {
      const k = row.length;
      const bw = Math.min(260, Math.max(MIN_BW, Math.floor((W - PAD * 2 - (k - 1) * GAP_X) / k)));
      const maxChars = Math.max(12, Math.floor((bw - 24) / 7.8));
      const measured = row.map((n) => {
        const lines = wrapLines(n.label, maxChars);
        return { n, lines, h: Math.max(48, 22 + lines.length * 18) };
      });
      const rh = Math.max(...measured.map((m) => m.h));
      let x = Math.round((W - (k * bw + (k - 1) * GAP_X)) / 2);
      for (const m of measured) {
        boxes[m.n.id] = { n: m.n, x, y, w: bw, h: rh, lines: m.lines };
        x += bw + GAP_X;
      }
      y += rh + GAP_Y;
    }
    return { W, H: Math.max(120, y - GAP_Y + 18), boxes };
  }

  function renderSvg(flow, vs, interactive) {
    const { W, H, boxes } = layout(flow);
    const outGroups = Object.create(null);
    for (const e of flow.edges) if (boxes[e.from] && boxes[e.to]) (outGroups[e.from] || (outGroups[e.from] = [])).push(e);
    for (const k in outGroups) outGroups[k].sort((a, b) => boxes[a.to].x - boxes[b.to].x);
    const mk = (sfx) => `<marker id="fxa-${esc(vs.key)}${sfx}" class="fx-mk${sfx}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z"/></marker>`;
    let h = `<svg class="fx-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(flow.title)}"><defs>${mk('')}${mk('-on')}</defs>`;
    for (const e of flow.edges) {
      const a = boxes[e.from], b = boxes[e.to];
      if (!a || !b) continue;
      const sibs = outGroups[e.from], idx = sibs.indexOf(e);
      const spread = sibs.length > 1 ? ((idx / (sibs.length - 1)) - 0.5) * Math.min(90, a.w * 0.45) : 0;
      const x1 = Math.round(a.x + a.w / 2 + spread), y1 = a.y + a.h, x2 = Math.round(b.x + b.w / 2), y2 = b.y, my = Math.round((y1 + y2) / 2);
      const d = Math.abs(x1 - x2) < 2 ? `M${x1} ${y1} L${x2} ${y2}` : `M${x1} ${y1} L${x1} ${my} L${x2} ${my} L${x2} ${y2}`;
      const on = Boolean(vs.onE[e.from + '>' + e.to]);
      h += `<g class="fx-edge${on ? ' on' : ''}${vs.dim && !on ? ' dim' : ''}"><path d="${d}" marker-end="url(#fxa-${esc(vs.key)}${on ? '-on' : ''})"/>`;
      const tag = [e.label, e.cutoff].filter(Boolean).join(' · ');
      if (tag) {
        const pw = Math.min(260, Math.max(36, Math.round(tag.length * 7.2 + 14)));
        const lx = Math.max(pw / 2 + 6, Math.min(W - pw / 2 - 6, Math.abs(x1 - x2) < 2 ? x2 : Math.round(x1 * 0.2 + x2 * 0.8)));
        h += `<rect class="fx-edge-bg" x="${lx - pw / 2}" y="${my - 10}" width="${pw}" height="20" rx="10"/><text x="${lx}" y="${my + 4}" text-anchor="middle">${esc(tag)}</text>`;
      }
      h += '</g>';
    }
    for (const n of flow.nodes) {
      const b = boxes[n.id], on = Boolean(vs.on[n.id]), kind = KINDS.has(n.kind) ? n.kind : 'decision';
      const cls = `fx-node k-${kind}${on ? ' on' : ''}${vs.cur === n.id ? ' cur' : ''}${vs.done === n.id ? ' done' : ''}${vs.sel === n.id ? ' sel' : ''}${vs.dim && !on ? ' dim' : ''}`;
      const attrs = interactive ? ` data-n="${esc(n.id)}" tabindex="0" role="button" aria-label="${esc(n.label)}"` : '';
      const rx = kind === 'start' ? 22 : kind === 'decision' ? 6 : 12;
      const top = Math.round(b.y + b.h / 2 - ((b.lines.length - 1) * 18) / 2 + 5), cx = Math.round(b.x + b.w / 2);
      h += `<g class="${cls}"${attrs}><rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="${rx}"/>${b.lines.map((line, i) => `<text class="fx-t" x="${cx}" y="${top + i * 18}" text-anchor="middle">${esc(line)}</text>`).join('')}</g>`;
    }
    return h + '</svg>';
  }

  const STATIC = { on: Object.create(null), onE: Object.create(null), cur: null, done: null, sel: null, dim: false };
  const getState = (id) => ST[id] || (ST[id] = { caseId: null, step: 0, sel: null });

  function renderWidget(el) {
    const id = el.getAttribute('data-flow'), flow = id && MAP[id];
    if (!flow) return;
    const st = getState(id), active = flow.cases.find((c) => c.id === st.caseId) || null;
    const shown = active ? active.path.slice(0, st.step) : [];
    const on = Object.create(null), onE = Object.create(null), nodeById = Object.create(null);
    for (const n of flow.nodes) nodeById[n.id] = n;
    shown.forEach((nid, i) => { on[nid] = true; if (i > 0) onE[shown[i - 1] + '>' + nid] = true; });
    const finished = Boolean(active && st.step >= active.path.length);
    const cur = shown.length ? shown[shown.length - 1] : null;
    let mk = el.getAttribute('data-mk');
    if (!mk) { mk = String(++nextMk); el.setAttribute('data-mk', mk); }
    const vs = { key: `${id}-${mk}`, on, onE, cur, done: finished ? cur : null, sel: st.sel, dim: Boolean(active) };

    let h = `<div class="fx-head"><b>${esc(flow.title)}</b><span>${esc(flow.cite)}</span></div>`;
    h += `<div class="fx-cases" role="group" aria-label="Preset cases">${flow.cases.map((c) => `<button type="button" class="fx-btn${st.caseId === c.id ? ' on' : ''}" data-a="case" data-k="${esc(c.id)}">${esc(c.label)}</button>`).join('')}</div>`;
    h += `<div class="fx-scroll">${renderSvg(flow, vs, true)}</div>`;
    if (active) h += `<div class="fx-ctl"><button type="button" class="fx-btn" data-a="back"${st.step <= 1 ? ' disabled' : ''}>◀ Back</button><span class="fx-pos">Step ${st.step} of ${active.path.length}</span><button type="button" class="fx-btn go" data-a="next"${finished ? ' disabled' : ''}>Next step ▶</button><button type="button" class="fx-btn ghost" data-a="reset">Reset</button></div>`;
    h += '<div class="fx-panel">';
    if (active) {
      h += `<p class="fx-vignette">${esc(active.vignette)}${active.cite ? `<span>${esc(active.cite)}</span>` : ''}</p><ol class="fx-trail">` + shown.map((nid, i) => {
        const edge = i > 0 ? flow.edges.find((e) => e.from === shown[i - 1] && e.to === nid) : null;
        const why = edge ? [edge.label, edge.cutoff].filter(Boolean).join(' · ') : '';
        return `<li${i === shown.length - 1 ? ' class="now"' : ''}>${why ? `${esc(why)} → ` : ''}${esc(nodeById[nid] ? nodeById[nid].label : nid)}</li>`;
      }).join('') + '</ol>';
      if (finished) {
        const out = nodeById[active.expected];
        h += `<p class="fx-dx"><span>Outcome</span>${esc(out ? out.label : active.expected)}${out && out.note ? `<small>${esc(out.note)}</small>` : ''}</p>`;
      }
    }
    const inspect = nodeById[st.sel || (finished ? null : cur)];
    if (inspect && (st.sel || inspect.note)) h += `<div class="fx-explain"><h4>${esc(inspect.label)}</h4><p>${esc(inspect.note || flow.title)}</p></div>`;
    else if (!active) h += '<p class="fx-idle">Select a preset case to walk through step by step, or click any box.</p>';
    el.innerHTML = h + '</div>';
  }

  function act(el, action, key) {
    const id = el.getAttribute('data-flow'), flow = id && MAP[id];
    if (!flow) return;
    const st = getState(id);
    if (action === 'case') {
      const c = flow.cases.find((x) => x.id === key);
      if (!c) return;
      st.caseId = c.id; st.step = 1; st.sel = null;
    } else if (action === 'next') {
      const c = flow.cases.find((x) => x.id === st.caseId);
      if (c) st.step = Math.min(c.path.length, st.step + 1);
      st.sel = null;
    } else if (action === 'back') { st.step = Math.max(1, st.step - 1); st.sel = null; }
    else if (action === 'reset') { st.caseId = null; st.step = 0; st.sel = null; }
    keep(id);
    renderWidget(el);
    const btn = el.querySelector(action === 'case' ? `[data-a="case"][data-k="${st.caseId}"]` : `[data-a="${action}"]`);
    if (btn && !btn.disabled) try { btn.focus({ preventScroll: true }); } catch {}
  }

  function pick(el, nodeId) {
    if (!nodeId || !SAFE_ID.test(nodeId)) return;
    const st = getState(el.getAttribute('data-flow'));
    st.sel = st.sel === nodeId ? null : nodeId;
    keep(el.getAttribute('data-flow'));
    renderWidget(el);
    const g = el.querySelector(`.fx-node[data-n="${nodeId}"]`);
    if (g) try { g.focus({ preventScroll: true }); } catch {}
  }

  window.FLOWS = {
    mount(root) {
      for (const el of (root || document).querySelectorAll('.flowx')) {
        if (!el.getAttribute('data-on') && !el.classList.contains('fx-print')) { el.setAttribute('data-on', '1'); renderWidget(el); }
      }
    },
    printHtml(id) {
      const flow = id && MAP[id];
      return flow ? `<div class="flowx fx-print"><div class="fx-head"><b>${esc(flow.title)}</b><span>${esc(flow.cite)}</span></div><div class="fx-scroll">${renderSvg(flow, { ...STATIC, key: `${id}-p${++nextMk}` }, false)}</div></div>` : '';
    },
  };

  if (!window.PRINT && typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('click', (e) => {
      const el = e.target && e.target.closest && e.target.closest('.flowx');
      if (!el || el.classList.contains('fx-print')) return;
      const b = e.target.closest('[data-a]');
      if (b && !b.disabled) return act(el, b.getAttribute('data-a'), b.getAttribute('data-k'));
      const g = e.target.closest('.fx-node');
      if (g) pick(el, g.getAttribute('data-n'));
    });
    document.addEventListener('keydown', (e) => {
      const t = e.target, el = t && t.closest && t.closest('.flowx');
      if (!el || el.classList.contains('fx-print')) return;
      if ((e.key === 'Enter' || e.key === ' ') && t.classList && t.classList.contains('fx-node')) { e.preventDefault(); pick(el, t.getAttribute('data-n')); }
    });
    const mount = () => window.FLOWS.mount(document);
    const boot = () => { mount(); try { new MutationObserver(mount).observe(document.body, { childList: true, subtree: true }); } catch {} };
    if (document.body) boot(); else document.addEventListener('DOMContentLoaded', boot);
  }
})();
