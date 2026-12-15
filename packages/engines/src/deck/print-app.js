/* The deck's printable PDF, built in the browser. Ported from print.js in KAOPUNnawit/ns-peer-tutoring at ff3df6e
   (same units, parts and class names, so print.css applies). print.js learns its page numbers from a PDF it printed
   earlier. A browser cannot do that, so this script packs the content into A4 page containers (.pg) itself and reads
   each page number off its own layout. The Tutor PDF adds its branches on PRINT.kind. Its lists go through CVS.li, so a
   sub-point renders as a nested list, as in print.js of KAOPUNnawit/cellbio-peer-tutoring at 287655a. */
(() => {
  const LET = 'ABCDEFGH';
  const S = CVS.sections.filter((s) => s.items.some((it) => it.t === 'c'));
  const THAI_Q = window.THAI_Q, THAI_CONCEPT = window.THAI_CONCEPT, THAI_EXPLAIN = window.THAI_EXPLAIN, THAI_SEC = window.THAI_SEC;
  /* The Tutor PDF shows every blank and answer in place, with the tutor layers; the deck holds none until its layers are written. */
  const TUTOR = PRINT.kind === 'tutor';
  const TUTOR_NOTES = window.TUTOR_NOTES || {}, SCRIPT = window.TUTOR_SCRIPT || { plan: [], sec: {} };
  const esc = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const root = document.querySelector('.sheet');

  /* ---------- the deck as units: a concept page, then the quiz on that concept ---------- */
  const units = [];
  S.forEach((s) => {
    let cur;
    s.items.forEach((it) => {
      if (it.t === 'c') units.push((cur = { s, c: it, qs: [], first: s.items[0] === it }));
      else if (cur) cur.qs.push(it);
      else throw new Error(it.id + ' comes before any concept');
    });
  });
  const nC = units.length, nQ = units.reduce((n, u) => n + u.qs.length, 0), nCore = units.reduce((n, u) => n + u.qs.filter((q) => q.core).length, 0);

  /* Cloze blanks become numbered empty boxes sized to their answer, and the answers go to the back. In the Tutor PDF they stay in the text. */
  const BLANKS = {};
  function blankify(h, id) {
    const open = '<span class="cz">', ans = [];
    let out = '', i = 0, k;
    while ((k = h.indexOf(open, i)) >= 0) {
      const re = /<span\b|<\/span>/g;
      let d = 1, m;
      re.lastIndex = k + open.length;
      while (d && (m = re.exec(h))) d += m[0] === '</span>' ? -1 : 1;
      if (!m) throw new Error('unclosed blank in ' + id);
      const inner = h.slice(k + open.length, m.index);
      ans.push(inner);
      const chars = inner.replace(/<[^>]+>/g, '').replace(/&[^;]+;/g, 'x').length;
      const w = Math.min(16, Math.max(2.4, 0.52 * chars + 1.3)).toFixed(1);
      out += h.slice(i, k) + (TUTOR ? `<span class="czr">${inner}</span>` : `<span class="czb" style="width:${w}em"><i>${ans.length}</i></span>`);
      i = m.index + 7;
    }
    BLANKS[id] = ans;
    return out + h.slice(i);
  }
  /* Slides that reveal answers print open, and flowcharts render as a static SVG copy without controls. */
  const forPrint = (h) =>
    String(h)
      .replace(/ loading="lazy"/g, '')
      .replace(/<details class="figans">[\s\S]*?<\/summary>([\s\S]*?)<\/details>/g, '$1')
      .replace(/<div class="flowx" data-flow="(\w+)"><\/div>/g, (_, id) => (window.FLOWS ? window.FLOWS.printHtml(id) : ''));
  units.forEach((u) => (u.body = blankify(forPrint(u.c.html), u.c.id)));
  const nB = Object.values(BLANKS).reduce((n, a) => n + a.length, 0);

  const ansLine = (it) => {
    if (it.t === 'q') {
      const A = [].concat(it.a);
      return A.map((i) => `<span class="alet">${LET[i]}</span>`).join(' ') + ` <span class="atxt">${A.map((i) => it.o[i]).join(' / ')}</span>`;
    }
    if (it.t === 'tf') return `<span class="alet">${it.a ? 'T' : 'F'}</span> <span class="atxt">${it.a ? 'True' : 'False'}</span>`;
    return '<span class="atxt">Model answer</span>';
  };
  /* What explains an answer: a model answer, the Thai bullets (else the English explanation), and the recall note. */
  const explain = (it) => {
    const tb = THAI_Q[it.id];
    return `${it.t === 'open' && it.ans ? `<p class="model">${it.ans}</p>` : ''}${tb && tb.length ? thaiList('', tb) : it.ex ? `<p>${it.ex}</p>` : ''}${it.flag ? `<div class="flag"><b>Recall note:</b> ${it.flag}</div>` : ''}`;
  };
  const sayLine = (sid, id) => SCRIPT.sec[sid]?.say?.[id] ?? '';
  const sayBox = (text, label = 'พูดในวิดีโอ · SAY') => (text ? `<div class="tsay"><div class="tp-head">${label}</div><p>${text}</p></div>` : '');
  const qBlock = (it, sid) => {
    const key = (right) => (TUTOR && right ? ' class="isans"' : '');
    const body = it.t === 'q'
      ? `<ol class="popt">${it.o.map((o, i) => `<li${key([].concat(it.a).includes(i))}><span class="L">${LET[i]}</span><span>${o}</span></li>`).join('')}</ol>`
      : it.t === 'tf'
        ? `<div class="ptf"><span${key(it.a === true)}><span class="L">T</span>True</span><span${key(it.a === false)}><span class="L">F</span>False</span></div>`
        : TUTOR ? '' : '<div class="plines"><i></i><i></i><i></i><i></i></div>';
    const revealed = TUTOR ? `<div class="tqa"><div class="tqans">${ansLine(it)}</div>${explain(it)}${sayBox(sayLine(sid, it.id))}</div>` : '';
    return `<div class="pq"><div class="pqh"><b>${it.id}</b>${it.src ? `<span class="src">${it.src}</span>` : ''}${it.core ? '<span class="chip core">core</span>' : ''}${it.t === 'tf' ? '<span class="src">True / False</span>' : ''}</div><div class="pstem">${it.q}</div>${body}${revealed}</div>`;
  };

  /* ---------- the parts, each built from the page numbers known so far (pn) ---------- */
  const coverTop = () => {
    const qrs = DECK.links.map((l) => `<a class="qrlink" href="${l.href}"><small class="qrcap">${l.caption}</small><img src="data:image/svg+xml,${encodeURIComponent(l.svg)}" alt="QR code"><span>${l.label}</span></a>`).join('');
    const counts = [[nC, 'concepts'], [nQ, 'questions'], ...(TUTOR ? [[nCore, 'core']] : [])].map(([n, what]) => `<div><b>${n}</b><span>${what}</span></div>`).join('');
    const kind = TUTOR ? `<span class="chip core">${PRINT.label} · all answers revealed</span>` : `<span class="chip">${PRINT.label}</span>`;
    return `<section class="cover"><div class="eyebrow"><span class="chip kind">${DECK.brand}</span><span class="chip">${DECK.course}</span>${kind}</div><h1>${DECK.title}${TUTOR ? ' · Tutor' : ''}</h1><div class="coverline"><div class="counts">${counts}</div>${qrs ? `<div class="qrs">${qrs}</div>` : ''}</div></section>`;
  };
  /* The Tutor PDF's recording plan: one row per planned video, with the core questions of its sections. */
  const plan = {
    open: (more) => `<h3 class="minih">Recording plan${more ? ' · continued' : ''}</h3><table class="tplan"><thead><tr><th>Video</th><th>Sections</th><th>Core</th><th>Covers</th><th>Length</th></tr></thead><tbody>`,
    close: '</tbody></table>',
    items: SCRIPT.plan.map(([label, ids, covers, length]) => {
      const secs = ids.map((id) => S.find((s) => s.id === id)).filter(Boolean);
      const core = secs.reduce((n, s) => n + s.items.filter((it) => it.t !== 'c' && it.core).length, 0);
      return `<tr><td>${label}</td><td>${secs.map((s) => `<b>${s.id}</b> ${s.short}`).join(', ')}</td><td>${core}</td><td>${covers}</td><td>${length}</td></tr>`;
    }),
  };
  const contents = (pn) => {
    const heads = TUTOR ? ['Section', 'Starts', 'Concepts · Qs (core)', 'Thai explanations'] : ['Section', 'Starts', 'Concepts · questions', 'Quiz answers', 'Blank answers', 'Thai concept explanations'];
    return {
      open: (more) => `<h3 class="minih">Contents${more ? ' · continued' : ''}</h3><table class="toc"><thead><tr>${heads.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>`,
      close: `</tbody></table><p class="legend"><span class="chip core">core</span> done in the video${TUTOR ? ' · all blanks, answers, SAY lines and tutor notes revealed in place' : ''}</p>`,
      items: S.map((s) => {
        const cn = s.items.filter((it) => it.t === 'c').length, qn = s.items.length - cn, core = s.items.filter((it) => it.t !== 'c' && it.core).length;
        const cells = TUTOR
          ? [`p. ${pn('s-' + s.id)}`, `${cn} · ${qn} (${core} core)`, `p. ${pn('x-' + s.id)}`]
          : [`p. ${pn('s-' + s.id)}`, `${cn} · ${qn}`, `p. ${pn('a-' + s.id)}`, `p. ${pn('b-' + s.id)}`, `p. ${pn('x-' + s.id)}`];
        return `<tr><td><span class="tid">${s.id}</span>${s.title}</td>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`;
      }),
    };
  };
  /* The Tutor PDF opens each section with a page of its own: the Thai big picture, the opening SAY line, exam traps and the 80% summary. */
  const sectionPage = (s) => {
    const sc = SCRIPT.sec[s.id] || {}, ts = THAI_SEC[s.id] || {};
    const part = [sc.part, sc.time].filter(Boolean).join(' · ');
    const traps = thaiList('', ts.traps);
    const summary = sc.u?.length ? `<div class="tu80"><div class="tp-head">Understand it: the 80%</div><ol>${sc.u.map((x) => CVS.li(x)).join('')}</ol></div>` : '';
    return `<section class="tsecpage" data-mark="s-${s.id}"><div><div class="eyebrow"><span class="chip kind">${s.kind}</span><span class="id">Section ${s.id}</span>${part ? `<span class="chip core">${part}</span>` : ''}</div><h2>${s.title}</h2><p class="lede">${ts.big || s.blurb}</p>${sayBox(sc.open, 'เปิด Section · SAY')}${traps ? `<div class="ttraps"><div class="tp-head">จุดหลอกข้อสอบที่พบบ่อย (Exam Traps)</div>${traps}</div>` : ''}${summary}</div></section>`;
  };
  const tutorNotes = (id) => {
    const n = TUTOR_NOTES[id];
    return n && (n.b.length || n.d)
      ? `<div class="tnotes"><div class="tn-head">โน้ตผู้สอน · นอกเหนือจากสไลด์</div>${thaiList('', n.b)}${n.d ? `<pre class="tdiag">${n.d.map(esc).join('\n')}</pre>` : ''}</div>`
      : '';
  };
  const conceptPage = (u, pn) => {
    const { s, c } = u, n = BLANKS[c.id].length;
    const points = TUTOR ? thaiList('', THAI_CONCEPT[c.id]) : '';
    const top = TUTOR ? `${points ? `<div class="tpoints"><div class="tp-head">สรุปประเด็นสำคัญ (Key Points)</div>${points}</div>` : ''}${sayBox(sayLine(s.id, c.id))}` : '';
    const foot = `${TUTOR ? 'All blanks revealed · ' : n ? `${n} blanks · answers p. ${pn('b-' + s.id)} · ` : ''}Thai explanation of this concept: p. ${pn('x-' + s.id)}`;
    return `<section class="cpage" data-id="${c.id}" data-mark="k-${c.id}${u.first && !TUTOR ? ' s-' + s.id : ''}"><div class="cfit concept">${u.first && !TUTOR ? `<div class="secband"><span class="chip kind">${s.kind}</span><span class="id">Section ${s.id}</span><b>${s.title}</b><span class="muted">${s.blurb}</span></div>` : ''}<div class="eyebrow"><span class="id">${c.id}</span><span class="chip kind">Concept</span>${c.src ? `<span class="chip">${c.src}</span>` : ''}<span class="sp"></span><span>${s.title}</span></div><h2>${c.title}</h2>${top}<div class="cbody">${u.body}</div>${TUTOR ? tutorNotes(c.id) : ''}<p class="cfoot">${foot}</p></div></section>`;
  };
  const quiz = (u, pn) => ({
    open: (more) => `<section class="quiz" data-for="${u.c.id}"${more ? '' : ` data-mark="z-${u.c.id}"`}><header class="quizh"><span class="id">Quiz · ${u.c.id} ·</span><b>${u.c.title}</b><span class="sp"></span><span class="muted">${u.qs.length} ${u.qs.length === 1 ? 'question' : 'questions'} · ${TUTOR ? 'answers revealed' : `answers p. ${pn('a-' + u.s.id)}`}${more ? ' · continued' : ''}</span></header><div class="qcols">`,
    close: '</div></section>',
    items: u.qs.map((q) => qBlock(q, u.s.id)),
  });
  /* A section of the back matter: a header over two columns of items. */
  const MARK = { aksec: 'a', bksec: 'b', xsec: 'x' };
  const backSection = (cls, s, label, cols, items, note) => ({
    open: (more) => `<section class="${cls}"${more ? '' : ` data-mark="${MARK[cls]}-${s.id}"`}><header class="akhead"><span class="id">${label} · Section ${s.id}</span><b>${s.title}</b>${note ? `<span class="muted">${note}</span>` : ''}${more ? '<span class="muted">continued</span>' : ''}</header><div class="${cols}">`,
    close: '</div></section>',
    items,
  });
  const thaiList = (cls, lines) => (lines && lines.length ? `<ul${cls ? ` class="${cls}"` : ''}>${lines.map((x) => CVS.li(x)).join('')}</ul>` : '');
  const answerKey = (pn) => S.map((s) => {
    let lead = '';
    const items = [];
    s.items.forEach((it) => {
      if (it.t === 'c') {
        lead = units.find((u) => u.c === it).qs.length ? `<div class="akc"><b>${it.id}</b>${it.title} <span class="muted">· quiz p. ${pn('z-' + it.id)}</span></div>` : '';
        return;
      }
      items.push(`${lead}<div class="ak"><div class="akq"><b>${it.id}</b>${ansLine(it)}</div>${explain(it)}</div>`);
      lead = '';
    });
    return backSection('aksec', s, 'Answer key', 'acols', items, `section starts p. ${pn('s-' + s.id)}`);
  });
  const blanks = (pn) => S.map((s) => backSection('bksec', s, 'Concept blanks', 'bkcols', s.items.filter((it) => it.t === 'c' && BLANKS[it.id].length).map((it) =>
    `<div class="bk"><div class="bkh"><b>${it.id}</b>${it.title} <span class="muted">· p. ${pn('k-' + it.id)}</span></div><p class="bkl">${BLANKS[it.id].map((a, i) => `<span class="bka"><i>${i + 1}</i>${a}</span>`).join(' ')}</p></div>`)));
  const thai = (pn) => S.map((s) => backSection('xsec', s, 'Thai explanations', 'xcols', s.items.filter((it) => it.t === 'c').map((it) =>
    `<div class="xc"><div class="xch"><b>${it.id}</b>${it.title} <span class="muted">· p. ${pn('k-' + it.id)}</span></div>${thaiList('xkp', THAI_CONCEPT[it.id])}${thaiList('xtx', THAI_EXPLAIN[it.id])}</div>`)));
  const partTitle = (chip, h1, lede) => `<section class="part"><div class="eyebrow"><span class="chip kind">${chip}</span></div><h1>${h1}</h1><p class="lede">${lede}</p></section>`;

  /* ---------- paginator: packs the parts into explicit A4 pages and counts them ---------- */
  let pages = [];
  const cur = () => pages[pages.length - 1];
  const newPage = () => {
    const el = document.createElement('div');
    el.className = 'pg';
    root.append(el);
    pages.push(el);
  };
  const fits = (pg) => pg.scrollHeight <= pg.clientHeight;
  /* Adds html to a page and gives back the function that takes it off again. */
  const put = (pg, html) => {
    const n = pg.childNodes.length;
    pg.insertAdjacentHTML('beforeend', html);
    return () => [...pg.childNodes].slice(n).forEach((x) => x.remove());
  };

  /* Shrinks el to the fraction m of its size, laid out at 1/m of the width as CSS zoom lays it out. A transform does it,
     not zoom: WebKit (Safari and the Knowsis App's window) never draws text below 9 px, so below a zoom of about 0.8 the
     text stopped shrinking and the page overflowed. The negative margin gives back the height the scaled box no longer fills. */
  function scale(el, m) {
    Object.assign(el.style, { transformOrigin: '0 0', transform: m < 1 ? `scale(${m})` : '', width: m < 1 ? `${100 / m}%` : '', marginBottom: '' });
    if (m < 1) el.style.marginBottom = `${(m - 1) * el.offsetHeight}px`;
  }

  /* A table wider than its column is scaled down; the grids it sits in stack first so it keeps room (print.js unclip). */
  function unclip(sec) {
    const wraps = [...sec.querySelectorAll('.tblwrap')];
    const wide = (w) => w.scrollWidth > w.clientWidth + 1;
    wraps.forEach((w) => {
      let g = w;
      while (wide(w) && (g = g.parentElement.closest('.two, .cols2, .cols3, .figpair')) && sec.contains(g)) g.classList.add('tstack');
    });
    wraps.filter(wide).forEach((w) => scale(w, Math.floor((w.clientWidth / w.scrollWidth) * 1000) / 1000));
    const clipped = wraps.filter(wide).length;
    if (clipped) sec.setAttribute('data-tclip', clipped);
  }
  /* A concept page is never split: its card shrinks (binary search) until the page holds it. */
  function fit(sec) {
    const pg = sec.parentElement, inner = sec.firstElementChild;
    scale(inner, 1);
    unclip(sec);
    if (fits(pg)) return 1;
    /* The negative margin of the scaled card must not collapse through the page's section. */
    sec.style.display = 'flow-root';
    let lo = 0.35, hi = 1;
    for (let i = 0; i < 12; i++) {
      const m = (lo + hi) / 2;
      scale(inner, m);
      if (fits(pg)) lo = m;
      else hi = m;
    }
    scale(inner, lo);
    sec.setAttribute('data-zoom', lo.toFixed(3));
    return lo;
  }

  /* Pours a flow (a header over a list of items) onto the current page and the pages after it. A page takes as many
     items as fit, and its header comes along onto the next page, marked continued. A header is never left on a page
     without its first item. With `whole`, a flow that does not fit in the room left starts the next page instead. */
  function flow(f, whole) {
    let rest = f.items, more = false;
    for (;;) {
      const pg = cur(), fresh = !pg.firstChild;
      const html = (k) => f.open(more) + rest.slice(0, k).join('') + f.close;
      const fitsK = (k) => {
        const undo = put(pg, html(k));
        const ok = fits(pg);
        undo();
        return ok;
      };
      let k = 0;
      if (whole && !fresh) k = fitsK(rest.length) ? rest.length : 0;
      else if (fitsK(1)) {
        let lo = 1, hi = rest.length;
        while (lo < hi) {
          const m = (lo + hi + 1) >> 1;
          if (fitsK(m)) lo = m;
          else hi = m - 1;
        }
        k = lo;
      }
      if (!k && !fresh) {
        newPage();
        continue;
      }
      put(pg, html(k || 1));
      rest = rest.slice(k || 1);
      more = true;
      if (!rest.length) return;
      newPage();
    }
  }

  /* A page of its own for html, shrunk until it fits; gives the zoom it needed. */
  const alone = (html) => {
    newPage();
    put(cur(), html);
    return fit(cur().lastElementChild);
  };

  function layout(pn) {
    root.textContent = '';
    pages = [];
    newPage();
    put(cur(), coverTop());
    if (TUTOR && plan.items.length) flow(plan);
    flow(contents(pn));
    units.forEach((u) => {
      if (TUTOR && u.first) alone(sectionPage(u.s));
      const zoom = alone(conceptPage(u, pn));
      if (u.qs.length) {
        if (zoom < 1) newPage();
        flow(quiz(u, pn), true);
      }
    });
    const back = [
      ['Answer key', 'เฉลยและคำอธิบาย', `Answers and Thai explanations for all ${nQ} questions, grouped by the concept quiz they belong to.`, answerKey],
      ['Concept blanks', 'เฉลยช่องว่างใน concept', `The ${nB} numbered blanks on the concept pages, concept by concept.`, blanks],
      ['Concepts in Thai', 'อธิบาย concept เป็นภาษาไทย', `The key points and Thai explanation of each of the ${nC} concept pages, in the same order.`, thai],
    ];
    /* The Tutor PDF shows its blanks and answers in place, so only the Thai part goes to the back. */
    (TUTOR ? back.slice(2) : back).forEach(([chip, h1, lede, sections]) => {
      newPage();
      put(cur(), partTitle(chip, h1, lede));
      sections(pn).forEach((f) => flow(f));
    });
  }

  /* Where each marked part landed: concept k-<id>, quiz z-<id>, section start s-<sec>, answer key a-, blanks b-, Thai x-. */
  const marks = () => {
    const out = {};
    root.querySelectorAll('[data-mark]').forEach((el) => {
      const n = pages.indexOf(el.closest('.pg')) + 1;
      el.dataset.mark.split(' ').forEach((k) => (out[k] ??= n));
    });
    return out;
  };
  const loaded = () =>
    document.fonts.ready.then(() => Promise.all([...document.images].filter((i) => !i.complete).map((i) => new Promise((done) => (i.onload = i.onerror = done)))));

  /* Lay out, read the page numbers, print them into the references, and repeat until the numbers stop moving. */
  async function run() {
    let known = {}, settled = false;
    for (let pass = 0; pass < 3 && !settled; pass++) {
      layout((k) => String(known[k] ?? '00'));
      await loaded();
      const next = marks();
      settled = JSON.stringify(next) === JSON.stringify(known);
      known = next;
    }
    /* Measured last, with the fonts and images in: a page whose content still does not fit is marked. */
    pages.forEach((pg) => pg.toggleAttribute('data-overflow', !fits(pg)));
    document.documentElement.toggleAttribute('data-unsettled', !settled);
    document.documentElement.setAttribute('data-fitted', '1');
  }
  run();
})();
