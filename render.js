/* TeachMate AI: turns each agent's JSON into readable, printable cards.
   Every value from the AI is escaped: it is text, never markup. */
window.TMRender = (() => {
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const arr = v => Array.isArray(v) ? v : (v ? [v] : []);
  const list = (items, tag = 'ul') => arr(items).length ? `<${tag}>${arr(items).map(i => `<li>${esc(i)}</li>`).join('')}</${tag}>` : '';
  const sec = (title, body) => body ? `<h4>${esc(title)}</h4>${body}` : '';
  const p = t => t ? `<p>${esc(t)}</p>` : '';
  const NAMES = {lesson_plan:'Lesson plan', quiz:'Quiz', worksheet:'Worksheet', explain:'Explanation', evaluate:'Answer evaluation'};

  function head(title, f, sample) {
    const meta = [f.class_level, f.subject, f.language, f.difficulty].filter(Boolean).map(m => `<span>${esc(m)}</span>`).join('');
    return `${sample ? '<p class="sample">Sample output. Connect the AI to generate your own.</p>' : ''}
      <div class="dh"><div><h3 class="t">${esc(title)}</h3><div class="meta">${meta}</div></div></div>`;
  }

  const R = {
    lesson_plan(r, f) {
      const acts = arr(r.activities);
      const intro = r.introduction || {};
      const total = (+intro.minutes || 0) + acts.reduce((s, a) => s + (+a.minutes || 0), 0) || 1;
      const timeline = [intro.minutes ? {name: 'Introduction', minutes: intro.minutes, steps: []} : null, ...acts].filter(Boolean)
        .map(a => `<div class="act"><div class="min">${esc(a.minutes)} min</div><div><b>${esc(a.name)}</b>
          <div class="bar" style="width:${Math.max(6, Math.round((+a.minutes || 0) / total * 100))}%"></div>${list(a.steps, 'ol')}</div></div>`).join('');
      const d = r.differentiation || {};
      return p(r.overview) +
        (intro.hook ? `<h4>Hook</h4><div class="hook">${esc(intro.hook)}</div>` : '') +
        `<div class="two">${r.objectives ? `<div class="card"><h4>Learning objectives</h4>${list(r.objectives)}</div>` : ''}
          ${r.materials ? `<div class="card"><h4>Materials</h4>${list(r.materials)}</div>` : ''}</div>` +
        sec('Topic explanation', list(r.explanation)) +
        sec(`Lesson flow (${total} minutes)`, `<div class="tl">${timeline}</div>`) +
        sec('Questions to ask', list(r.questions, 'ol')) +
        sec('Revision', p(r.revision)) + sec('Homework', p(r.homework)) +
        ((d.support || d.challenge) ? `<div class="two" style="margin-top:14px"><div class="card"><h4>Extra support</h4>${p(d.support)}</div><div class="card"><h4>Challenge</h4>${p(d.challenge)}</div></div>` : '') +
        sec('Assessment', p(r.assessment));
    },
    quiz(r, f, o) {
      const qs = arr(r.questions);
      const play = o.play;
      return `<div class="quizbar"><div class="seg" role="group" aria-label="Quiz view">
          <button type="button" data-qview="teacher" aria-pressed="${!play}">Teacher view</button>
          <button type="button" data-qview="play" aria-pressed="${!!play}">Student practice</button></div>
          ${play ? `<span class="score" id="quizScore">Score: 0 / ${qs.length}</span>` : ''}</div>
        <div class="${play ? 'play' : ''}">` +
        qs.map((q, i) => {
          const opts = arr(q.options);
          const optHtml = opts.length ? `<div class="opts">${opts.map((op, j) => `<button type="button" class="opt${!play && op === q.answer ? ' right' : ''}" data-q="${i}" data-o="${j}" ${play ? '' : 'tabindex="-1"'}>${'ABCD'[j] ? 'ABCD'[j] + '. ' : ''}${esc(op)}</button>`).join('')}</div>` : (play ? `<details class="reveal ans"><summary>Show answer</summary><b>${esc(q.answer)}</b> ${esc(q.explanation)}</details>` : '');
          return `<div class="q"><div class="qh"><span class="qn">${i + 1}. ${esc(q.question)}</span><span class="tag">${esc(q.difficulty || '')}</span></div>${optHtml}
            ${!play ? `<div class="ans"><b>Answer: ${esc(q.answer)}</b> · ${esc(q.explanation)}</div>` : `<div class="ans" id="fb${i}"></div>`}</div>`;
        }).join('') + '</div>';
    },
    worksheet(r, f) {
      let n = 0;
      const key = [];
      const body = arr(r.sections).map(s => `<h4>${esc(s.heading)}</h4>` + arr(s.items).map(it => {
        n++; key.push(`${it.answer}`);
        const line = s.type === 'short' || s.type === 'word_problem' ? '<div class="ws-line"></div><div class="ws-line"></div>' : '';
        const right = s.type === 'true_false' ? ' ____________' : s.type === 'match' ? ` ↔ ____________` : '';
        return `<div class="ws-item">${n}. ${esc(it.prompt)}${right}${line}</div>`;
      }).join('')).join('');
      return `<div class="ws-head"><span>Name:</span><span>Class: ${esc(f.class_level || '')}</span><span>Date:</span></div>` + p(r.instructions) + body +
        `<div class="key"><h4>Answer key (for the teacher)</h4>${list(key, 'ol')}</div>`;
    },
    explain(r, f) {
      return `<div class="hook">${esc(r.simple_explanation)}</div>` +
        sec('Step by step', list(r.steps, 'ol')) +
        (r.analogy ? `<h4>Think of it like this</h4><div class="card">${esc(r.analogy)}</div>` : '') +
        `<div class="two" style="margin-top:6px"><div>${sec('Examples from daily life', list(r.examples))}</div><div>${sec('Key points', list(r.key_points))}</div></div>` +
        (arr(r.misconceptions).length ? `<h4>Common mix-ups</h4>` + arr(r.misconceptions).map(m => `<div class="mis"><div class="w"><b>Not quite</b>${esc(m.wrong)}</div><div class="r"><b>Actually</b>${esc(m.right)}</div></div>`).join('') : '') +
        (arr(r.check_questions).length ? `<h4>Check your understanding</h4>` + arr(r.check_questions).map((c, i) => `<details class="reveal card" style="margin-bottom:6px"><summary>${i + 1}. ${esc(c.q)}</summary><p style="margin-top:6px"><b>${esc(c.a)}</b></p></details>`).join('') : '') +
        sec('One-minute summary', p(r.summary)) +
        `<form class="followup" data-followup><label class="sr" for="fuInput">Ask a follow-up question</label><input id="fuInput" maxlength="500" placeholder="Ask a follow-up question, e.g. Why do leaves change colour?"><button class="btn primary" type="submit">Ask</button></form>`;
    },
    evaluate(r, f) {
      const total = +r.total || +f.total_marks || 0, marks = +r.marks || 0;
      const pct = total ? Math.round(marks / total * 100) : 0;
      return `<div class="evalhead"><div class="ring" style="--p:${pct}"><div>${esc(marks)}/${esc(total)}<small>${pct}%</small></div></div>
          <div><div class="verdict">${esc(r.verdict)}</div>${f.question ? `<p>${esc(f.question)}</p>` : ''}</div></div>` +
        `<div class="fb">${esc(r.feedback_to_student)}</div>` +
        `<div class="two" style="margin-top:6px"><div>${sec('What was done well', list(r.strengths))}</div><div>${sec('Mistakes', list(r.mistakes))}</div></div>` +
        sec('How to improve', list(r.suggestions)) + sec('Model answer', p(r.model_answer));
    }
  };

  function titleOf(tool, r, f) {
    if (tool === 'evaluate') return f.question ? `Answer check: ${String(f.question).slice(0, 70)}` : 'Answer evaluation';
    return r.title || `${NAMES[tool]}: ${f.topic || ''}`;
  }

  function html(tool, r, f = {}, o = {}) {
    const body = (R[tool] || (() => ''))(r || {}, f, o);
    const rtl = f.language === 'Urdu' ? ' rtl' : '';
    return `<div class="rendered${rtl}" style="--c:var(--c-${tool})">${head(titleOf(tool, r || {}, f), f, o.sample)}${body}</div>`;
  }

  function text(tool, r, f = {}) {
    const out = [titleOf(tool, r, f).toUpperCase(), [f.class_level, f.subject, f.language].filter(Boolean).join(' · '), ''];
    const L = (h, items, num) => { items = arr(items); if (items.length) { out.push(h); items.forEach((x, i) => out.push(`${num ? i + 1 + '.' : '•'} ${x}`)); out.push(''); } };
    const P = (h, t) => { if (t) out.push(h, t, ''); };
    if (tool === 'lesson_plan') {
      P('Overview', r.overview); P('Hook', r.introduction?.hook); L('Learning objectives', r.objectives); L('Materials', r.materials);
      L('Topic explanation', r.explanation);
      arr(r.activities).forEach(a => L(`Activity: ${a.name} (${a.minutes} min)`, a.steps, true));
      L('Questions', r.questions, true); P('Revision', r.revision); P('Homework', r.homework);
      P('Extra support', r.differentiation?.support); P('Challenge', r.differentiation?.challenge); P('Assessment', r.assessment);
    } else if (tool === 'quiz') {
      arr(r.questions).forEach((q, i) => { out.push(`${i + 1}. ${q.question}`); arr(q.options).forEach((o, j) => out.push(`   ${'ABCD'[j] || '-'}. ${o}`)); out.push(''); });
      out.push('ANSWER KEY'); arr(r.questions).forEach((q, i) => out.push(`${i + 1}. ${q.answer}: ${q.explanation || ''}`));
    } else if (tool === 'worksheet') {
      out.push('Name: ____________   Class: ________   Date: ________', ''); P('Instructions', r.instructions);
      let n = 0; const key = [];
      arr(r.sections).forEach(s => { out.push(s.heading); arr(s.items).forEach(it => { n++; key.push(`${n}. ${it.answer}`); out.push(`${n}. ${it.prompt}`); }); out.push(''); });
      out.push('ANSWER KEY', ...key);
    } else if (tool === 'explain') {
      P('Simple explanation', r.simple_explanation); L('Step by step', r.steps, true); P('Analogy', r.analogy);
      L('Examples', r.examples); L('Key points', r.key_points);
      L('Common mix-ups', arr(r.misconceptions).map(m => `Not quite: ${m.wrong} Actually: ${m.right}`));
      L('Check your understanding', arr(r.check_questions).map(c => `${c.q} (Answer: ${c.a})`), true); P('Summary', r.summary);
    } else if (tool === 'evaluate') {
      out.push(`Marks: ${r.marks} / ${r.total}   Verdict: ${r.verdict}`, ''); P('Question', f.question);
      P('Feedback to the student', r.feedback_to_student); L('Strengths', r.strengths); L('Mistakes', r.mistakes);
      L('How to improve', r.suggestions); P('Model answer', r.model_answer);
    }
    return out.join('\n').trim();
  }

  // Short version for reading aloud
  function speech(tool, r, f) {
    if (tool === 'explain') return [r.simple_explanation, r.analogy, r.summary].filter(Boolean).join(' ');
    if (tool === 'evaluate') return `${r.verdict}. ${r.marks} out of ${r.total}. ${r.feedback_to_student || ''}`;
    return text(tool, r, f);
  }

  return {html, text, speech, esc, NAMES, titleOf};
})();
