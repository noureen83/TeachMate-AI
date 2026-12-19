/* TeachMate AI: front-end app.
   Runs in two places with the same code:
   - Flask (default): calls the Python agents at /api/*.
   - Claude artifact build (window.TM_INLINE): asks Claude directly from the page. */
{
const IS_ART = !!window.TM_INLINE;
const R = window.TMRender, esc = R.esc;
const $ = id => document.getElementById(id);

const TOOLS = [
  {id: 'lesson_plan', name: 'Lesson plan', student: null},
  {id: 'quiz', name: 'Quiz', student: 'Practice quiz'},
  {id: 'worksheet', name: 'Worksheet', student: null},
  {id: 'explain', name: 'Explain a topic', student: 'Explain it to me'},
  {id: 'evaluate', name: 'Check an answer', student: 'Check my answer'}
];
const AGENT = {lesson_plan: 'Lesson Planner Agent', quiz: 'Quiz Generator Agent', worksheet: 'Worksheet Agent', explain: 'Teaching Assistant Agent', evaluate: 'Evaluation Agent'};
const CLASSES = ['KG', ...Array.from({length: 12}, (_, i) => `Class ${i + 1}`), 'O Level', 'A Level', 'University'];
const SUBJECTS = ['General Science', 'Science', 'Biology', 'Chemistry', 'Physics', 'Mathematics', 'English', 'Urdu', 'Islamiat', 'Pakistan Studies', 'Social Studies', 'History', 'Geography', 'Computer Science', 'Economics', 'General Knowledge'];
const LANGS = ['English', 'Urdu', 'Bilingual'], DIFFS = ['Easy', 'Medium', 'Hard'];
const QTYPES = ['MCQ', 'True/False', 'Short answer'];
const SECTIONS = ['Fill in the blanks', 'True/False', 'Short questions', 'Match the columns', 'Word problems'];
const EXAMPLES = {
  lesson_plan: {class_level: 'Class 7', subject: 'Science', topic: 'Photosynthesis'},
  quiz: {class_level: 'Class 9', subject: 'Physics', topic: "Newton's laws of motion"},
  worksheet: {class_level: 'Class 4', subject: 'Mathematics', topic: 'Fractions'},
  explain: {class_level: 'Class 6', subject: 'Geography', topic: 'Why do we have seasons?'},
  evaluate: {class_level: 'Class 7', subject: 'Science', question: 'What is photosynthesis?', rubric: 'Plants make glucose from carbon dioxide and water using sunlight and chlorophyll; oxygen is released.', total_marks: '5', student_answer: 'Photosynthesis is when plants make food using sunlight. They take oxygen in and give out oxygen too.'}
};
const ASK_EXAMPLES = ['Lesson plan and 5 MCQs on photosynthesis for class 7', 'Explain fractions simply to class 4 in Urdu', 'Worksheet on the water cycle for class 5', 'A hard 10-question quiz on the French Revolution for O Level'];

const S = {tool: 'lesson_plan', lang: 'English', diff: 'Medium', student: false, current: null, play: false, editing: false, busy: false, library: [], prompts: null, demo: null};
const store = (k, v) => { try { v === undefined ? (v = localStorage.getItem(k)) : localStorage.setItem(k, v); return v; } catch { return null; } };

/* ---------- data ---------- */
async function loadData() {
  if (IS_ART) { S.prompts = window.TM_PROMPTS; S.demo = window.TM_DEMO; return; }
  const [p, d] = await Promise.all(['/data/prompts.json', '/data/demo.json'].map(u => fetch(u).then(r => r.json())));
  S.prompts = p; S.demo = d;
}

/* ---------- AI: artifact path (asks Claude from the page) ---------- */
let samplePromise = null;
function getSample() {
  if (!IS_ART || !window.claude?.use) return Promise.resolve(null);
  samplePromise ??= Promise.race([window.claude.use('sample'), new Promise(r => setTimeout(() => r(null), 20000))]).catch(() => null);
  return samplePromise;
}
function buildPrompt(tool, fields) {
  const spec = S.prompts[tool], vals = {...S.prompts.defaults};
  for (const [k, v] of Object.entries(fields || {})) if (String(v ?? '').trim()) vals[k] = String(v).trim().slice(0, 8000);
  const filled = spec.template.replace(/\{(\w+)\}/g, (_, k) => vals[k] ?? '');
  return `${spec.system}\n\n${S.prompts.common_rules || ''}\n\n${filled}\n\nReturn only one valid JSON object, no markdown, in exactly this shape:\n${spec.schema}`;
}
function extractJSON(t) {
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('bad json');
  return JSON.parse(t.slice(a, b + 1));
}
async function sampleRun(tool, fields) {
  const s = await getSample();
  if (!s) return {result: S.demo[tool], mode: 'demo'};
  const prompt = buildPrompt(tool, fields), need = S.prompts[tool].required;
  for (let i = 0; i < 2; i++) {
    try {
      const {text} = await s(i ? prompt + '\n\nYour last reply was not valid JSON. Return valid JSON only.' : prompt, {modelTier: 'default'});
      const data = extractJSON(text);
      if (data && need in data) return {result: data, mode: 'ai'};
    } catch (e) {
      if (e?.code === 'not_granted') return {result: S.demo[tool], mode: 'demo'};
      if (e?.code === 'rate_limited') throw new Error('The AI is busy right now. Please wait a minute and try again.');
      if (i) throw new Error('The AI could not finish this one. Please try again.');
    }
  }
  throw new Error('The AI reply could not be read. Please try again.');
}

/* ---------- AI: shared entry points ---------- */
async function callTool(tool, fields) {
  if (IS_ART) return sampleRun(tool, fields);
  const r = await fetch(`/api/generate/${tool}`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({fields})});
  const j = await r.json().catch(() => ({}));
  if (r.status === 504) throw new Error('The AI took too long this time. Please press Generate again, or choose fewer questions.');
  if (!r.ok) throw new Error(j.error || 'Something went wrong. Please try again.');
  return j;
}
async function askCoordinator(text, onStep) {
  if (!IS_ART) {
    onStep(['Coordinator Agent'], 0);
    const r = await fetch('/api/ask', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({request: text})});
    const j = await r.json().catch(() => ({}));
    if (r.status === 504) throw new Error('That request took too long. Try asking for one thing at a time.');
    if (!r.ok) throw new Error(j.error || 'Something went wrong. Please try again.');
    return j;
  }
  onStep(['Coordinator Agent'], 0);
  const plan = await sampleRun('coordinator', {request: text});
  const tasks = (plan.result.tasks || []).filter(t => AGENT[t.tool]).slice(0, 3);
  const trail = ['Coordinator Agent', ...tasks.map(t => AGENT[t.tool])];
  const results = [];
  for (let i = 0; i < tasks.length; i++) {
    onStep(trail, i + 1);
    const t = tasks[i], f = {...toolDefaults(t.tool), ...t};
    const out = await sampleRun(t.tool, f);
    results.push({tool: t.tool, fields: f, result: out.result, mode: out.mode});
  }
  return {results, agents: trail, follow_up_question: results.length ? null : plan.result.follow_up_question, mode: plan.mode};
}
function toolDefaults(tool) {
  return {lesson_plan: {duration: '40', style: 'Activity-based'}, quiz: {count: '5', types: 'MCQ, True/False'},
    worksheet: {sections: 'Fill in the blanks, True/False, Short questions', per_section: '4'}, explain: {style: 'Simple words with an analogy'}, evaluate: {}}[tool] || {};
}

/* ---------- capabilities with graceful fallbacks ---------- */
async function useCap(name) {
  if (!IS_ART || !window.claude?.use) return null;
  try { return await Promise.race([window.claude.use(name), new Promise(r => setTimeout(() => r(null), 15000))]); } catch { return null; }
}
async function saveFile(filename, text, mime) {
  if (IS_ART) {
    const d = await useCap('downloads');
    if (!d) throw new Error('Downloads are not available here. Use Copy instead.');
    await d.save({filename, data: new Blob([text], {type: mime})});
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], {type: mime}));
  a.download = filename; document.body.append(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
let speaking = false, tts = null;
function setSpeakBtn(on) {
  speaking = on;
  const b = $('btnSpeak');
  b.textContent = on ? '■ Stop reading' : 'Read aloud';
  b.setAttribute('aria-pressed', on);
}
function stopSpeaking() {
  if (!speaking) return;
  try { tts ? tts.stop() : speechSynthesis.cancel(); } catch {}
  setSpeakBtn(false);
}
async function speak(text) {
  if (speaking) { stopSpeaking(); return; }
  text = text.replace(/\s+/g, ' ').trim();
  if (!text) return;
  setSpeakBtn(true);
  tts = IS_ART ? await useCap('tts') : null;
  if (tts) {
    try { for (let i = 0; i < text.length && speaking; i += 1900) await tts.speak(text.slice(i, i + 1900)); } catch {}
    setSpeakBtn(false); return;
  }
  if (!('speechSynthesis' in window)) { setSpeakBtn(false); toast('Reading aloud is not supported in this browser.'); return; }
  speechSynthesis.cancel();
  // Browsers stop long utterances early, so read sentence by sentence.
  const parts = text.match(/[^.!?۔]+[.!?۔]*/g) || [text];
  const lang = S.lang === 'Urdu' ? 'ur-PK' : 'en-US';
  const voice = speechSynthesis.getVoices().find(v => v.lang?.startsWith(lang.slice(0, 2)));
  parts.forEach((p, i) => {
    const u = new SpeechSynthesisUtterance(p.trim());
    u.lang = lang; if (voice) u.voice = voice;
    if (i === parts.length - 1) { u.onend = () => setSpeakBtn(false); }
    u.onerror = () => setSpeakBtn(false);
    speechSynthesis.speak(u);
  });
}

/* ---------- library storage ---------- */
const Lib = {
  async ctx() {
    if (!IS_ART) return null;
    this._c ??= (async () => {
      const db = await useCap('db'), user = await useCap('user');
      if (!db || !user) return null;
      const id = await user.id();
      return id ? {db, base: `data/users/${id}`} : null;
    })().catch(() => null);
    return this._c;
  },
  local() { try { return JSON.parse(localStorage.getItem('tm-library') || '[]'); } catch { return []; } },
  async list() {
    if (!IS_ART) { const r = await fetch('/api/library'); return r.ok ? r.json() : []; }
    const c = await this.ctx();
    if (!c) return this.local();
    const snap = await c.db.collection(c.base).get();
    return snap.docs.map(d => ({...d.data()})).sort((a, b) => b.created_at - a.created_at);
  },
  async save(item) {
    const rec = {tool: item.tool, fields: item.fields, result: item.result, title: R.titleOf(item.tool, item.result, item.fields),
      class_level: item.fields.class_level || '', subject: item.fields.subject || '', topic: item.fields.topic || item.fields.question || '', created_at: Date.now() / 1000};
    if (!IS_ART) {
      const r = await fetch('/api/library', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(rec)});
      if (!r.ok) throw new Error('Could not save');
      return;
    }
    rec.id = 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const c = await this.ctx();
    if (c) await c.db.doc(`${c.base}/${rec.id}`).set(rec);
    else { const l = this.local(); l.unshift(rec); store('tm-library', JSON.stringify(l.slice(0, 100))); }
  },
  async remove(id) {
    if (!IS_ART) { await fetch(`/api/library/${id}`, {method: 'DELETE'}); return; }
    const c = await this.ctx();
    if (c) await c.db.doc(`${c.base}/${id}`).delete();
    else store('tm-library', JSON.stringify(this.local().filter(x => x.id !== id)));
  }
};

/* ---------- UI helpers ---------- */
let toastTimer;
function toast(msg, action) {
  const t = $('toast');
  t.innerHTML = esc(msg) + (action ? ` <button type="button" class="tb" style="margin-left:8px;color:inherit;border-color:currentColor" id="toastAct">${esc(action.label)}</button>` : '');
  if (action) $('toastAct').onclick = () => { action.run(); t.classList.remove('show'); };
  t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), action ? 6000 : 2800);
}
function seg(el, items, get, set) {
  el.innerHTML = items.map(v => `<button type="button" aria-pressed="${v === get()}">${esc(v)}</button>`).join('');
  el.onclick = e => { const b = e.target.closest('button'); if (!b) return; set(b.textContent); [...el.children].forEach(c => c.setAttribute('aria-pressed', c === b)); };
}
function checks(el, name, items, on) {
  el.innerHTML = items.map((v, i) => `<label><input type="checkbox" id="${name}${i}" value="${esc(v)}" ${on.includes(v) ? 'checked' : ''}>${esc(v)}</label>`).join('');
}
const checked = el => [...el.querySelectorAll('input:checked')].map(i => i.value).join(', ');

function setTrail(names, running) {
  $('trail').innerHTML = names.map((n, i) => `<span class="${running === -1 || i < running ? 'done' : i === running ? 'run' : ''}">${esc(n)}${i === running ? '…' : ''}</span>`).join('<b>→</b>') + (running === -1 ? '<b>→</b><span class="done">Ready for your review</span>' : '');
}
function setModeBadge(mode) {
  const b = $('modeBadge');
  b.className = 'badge small ' + (mode === 'ai' ? 'live' : mode === 'demo' ? 'demo' : '');
  b.textContent = mode === 'ai' ? 'Made by AI' : mode === 'demo' ? 'Sample output' : '';
  b.hidden = !mode;
}

/* ---------- form ---------- */
function buildForm() {
  $('f_class_level').innerHTML = CLASSES.map(c => `<option>${c}</option>`).join('');
  $('subjects').innerHTML = SUBJECTS.map(s => `<option value="${s}">`).join('');
  seg($('langSeg'), LANGS, () => S.lang, v => S.lang = v);
  seg($('diffSeg'), DIFFS, () => S.diff, v => S.diff = v);
  checks($('typesBox'), 'qt', QTYPES, ['MCQ', 'True/False']);
  checks($('sectionsBox'), 'ws', SECTIONS, ['Fill in the blanks', 'True/False', 'Short questions']);
}
function fillForm(f) {
  for (const [k, v] of Object.entries(f)) { const el = $('f_' + k); if (el) el.value = v; }
}
function showFields() {
  document.querySelectorAll('[data-show]').forEach(el => el.hidden = !el.dataset.show.split(' ').includes(S.tool));
  $('genBtn').textContent = S.tool === 'evaluate' ? 'Check answer' : 'Generate';
}
function getFields(tool = S.tool) {
  const f = {class_level: $('f_class_level').value, subject: $('f_subject').value.trim(), language: S.lang, difficulty: S.diff};
  if (tool === 'evaluate') Object.assign(f, {question: $('f_question').value.trim(), rubric: $('f_rubric').value.trim(), student_answer: $('f_student_answer').value.trim(), total_marks: $('f_total_marks').value});
  else f.topic = $('f_topic').value.trim();
  if (tool === 'lesson_plan') Object.assign(f, {duration: $('f_duration').value, style: $('f_style').value});
  if (tool === 'quiz') Object.assign(f, {count: $('f_count').value, types: checked($('typesBox')) || 'MCQ'});
  if (tool === 'worksheet') Object.assign(f, {per_section: $('f_per_section').value, sections: checked($('sectionsBox')) || 'Short questions'});
  if (tool === 'explain') f.style = $('f_explain_style').value;
  if (tool !== 'evaluate' && $('f_notes').value.trim()) f.notes = $('f_notes').value.trim();
  return f;
}
function renderTabs() {
  const list = TOOLS.filter(t => !S.student || t.student);
  if (!list.some(t => t.id === S.tool)) S.tool = list[0].id;
  $('tabs').innerHTML = list.map(t => `<button type="button" role="tab" class="tab" style="--c:var(--c-${t.id})" data-tool="${t.id}" aria-selected="${t.id === S.tool}"><i></i>${esc(S.student ? t.student : t.name)}</button>`).join('');
  showFields();
}

/* ---------- output ---------- */
function renderOutput() {
  stopSpeaking();
  const out = $('output'), c = S.current;
  out.contentEditable = 'false'; S.editing = false; $('btnEdit').setAttribute('aria-pressed', 'false'); $('btnEdit').textContent = 'Edit';
  if (!c) { out.innerHTML = '<div class="empty">Your generated material will appear here.</div>'; return; }
  if (c.error) { out.innerHTML = `<div class="err">${esc(c.error)}</div>`; return; }
  if (c.question) { out.innerHTML = `<div class="card">${esc(c.question)}</div>`; return; }
  out.innerHTML = c.items.map((it, k) => `<section data-item="${k}">${R.html(it.tool, it.result, it.fields, {sample: it.mode === 'demo', play: S.play})}</section>`).join('<hr class="bundle-sep">');
  const single = c.items.length === 1;
  $('btnEasier').hidden = $('btnHarder').hidden = !single || c.items[0].tool === 'evaluate';
  setModeBadge(c.items.some(i => i.mode === 'ai') ? 'ai' : 'demo');
}
function loading(trail, step) {
  setTrail(trail, step); setModeBadge('');
  $('output').innerHTML = '<div class="skel" aria-label="Generating">' + '<i></i>'.repeat(9) + '</div>';
}
function setBusy(b) {
  S.busy = b;
  document.querySelectorAll('#genBtn, #askForm button, #toolbar button').forEach(x => x.disabled = b);
}

async function runTool(tool, fields) {
  if (S.busy) return;
  const msg = $('formMsg');
  if (tool === 'evaluate' ? !fields.student_answer : !fields.topic) {
    msg.textContent = tool === 'evaluate' ? 'Please paste the student’s answer first.' : 'Please enter a topic first.';
    (tool === 'evaluate' ? $('f_student_answer') : $('f_topic')).focus(); return;
  }
  msg.textContent = '';
  setBusy(true);
  const trail = ['Coordinator Agent', AGENT[tool]];
  loading(trail, 1);
  try {
    const r = await callTool(tool, fields);
    S.current = {source: 'tool', items: [{tool, fields, result: r.result, mode: r.mode}], trail};
    S.play = S.student && tool === 'quiz';
    setTrail(trail, -1);
    renderOutput();
  } catch (e) {
    S.current = {error: e.message}; setTrail(trail, -2); renderOutput();
  } finally { setBusy(false); }
}
async function runAsk(text) {
  if (S.busy || !text) return;
  setBusy(true);
  $('studio').scrollIntoView({behavior: 'smooth', block: 'start'});
  loading(['Coordinator Agent'], 0);
  try {
    const r = await askCoordinator(text, (t, i) => loading(t, i));
    if (!r.results?.length) { S.current = {question: r.follow_up_question || 'Tell me the class, subject and topic you need.'}; setTrail(['Coordinator Agent'], -1); renderOutput(); return; }
    S.current = {source: 'ask', askText: text, items: r.results.map(x => ({tool: x.tool, fields: x.fields, result: x.result, mode: x.mode})), trail: r.agents};
    S.play = false;
    setTrail(r.agents, -1);
    renderOutput();
  } catch (e) {
    S.current = {error: e.message}; renderOutput();
  } finally { setBusy(false); }
}
const outText = () => S.editing || S.current?.edited ? $('output').innerText : S.current.items.map(i => R.text(i.tool, i.result, i.fields)).join('\n\n------------------------------\n\n');
function wordDoc() {
  const clone = $('output').cloneNode(true);
  clone.querySelectorAll('form, .quizbar, .sample').forEach(n => n.remove());
  clone.querySelectorAll('details').forEach(d => d.setAttribute('open', ''));
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>TeachMate AI</title><style>body{font-family:Calibri,Arial,sans-serif;font-size:12pt;color:#10223a}h3{font-size:20pt}h4{font-size:14pt;margin:14pt 0 4pt;color:#0b5c8c}.meta span{margin-right:8pt;color:#555}.opt{display:block;margin:2pt 0}.right{font-weight:bold}.min{font-weight:bold}.ws-line{border-bottom:1px solid #999;height:18pt}.ws-head span{display:inline-block;width:32%;border-bottom:1px solid #000}.rtl{direction:rtl;text-align:right}</style></head><body>${clone.innerHTML}</body></html>`;
}

/* ---------- library UI ---------- */
async function refreshLibrary() {
  try { S.library = await Lib.list(); } catch { S.library = []; }
  drawLibrary();
}
function drawLibrary() {
  const q = $('libSearch').value.toLowerCase(), t = $('libFilter').value;
  const rows = S.library.filter(x => (!t || x.tool === t) && (!q || [x.title, x.subject, x.topic, x.class_level].join(' ').toLowerCase().includes(q)));
  $('libNote').textContent = S.library.length ? `${S.library.length} saved` : '';
  $('libList').innerHTML = rows.length ? rows.map(x => `<div class="li" style="--c:var(--c-${esc(x.tool)})"><p>${esc(R.NAMES[x.tool] || x.tool)}</p><h3>${esc(x.title)}</h3>
      <p>${esc([x.class_level, x.subject].filter(Boolean).join(' · '))}</p><p>${esc(new Date((x.created_at || 0) * 1000).toLocaleDateString())}</p>
      <div class="row"><button type="button" class="tb accent" data-open="${esc(x.id)}">Open</button><button type="button" class="tb" data-del="${esc(x.id)}">Delete</button></div></div>`).join('')
    : `<div class="empty">${S.library.length ? 'Nothing matches your search.' : 'Nothing saved yet. Generate something in the studio and press “Save to library”.'}</div>`;
}

/* ---------- static sections ---------- */
function drawStatic() {
  $('askChips').innerHTML = ASK_EXAMPLES.map(a => `<button type="button" class="chip">${esc(a)}</button>`).join('');
  $('steps').innerHTML = [['Open TeachMate AI', 'On a phone, tablet or laptop.'], ['Choose a tool', 'Lesson plan, quiz, worksheet, explanation or answer check.'], ['Enter class, subject and topic', 'Pick language and difficulty too.'], ['AI agents get to work', 'The coordinator routes your request to a specialist.'], ['Material is generated', 'Formatted, with answer keys where needed.'], ['Review and use', 'Edit, save, print, download or read aloud.']]
    .map(([b, s]) => `<li><b>${b}</b><span>${s}</span></li>`).join('');
  $('whoGrid').innerHTML = [['Primary teachers', 'Easy explanations and colourful worksheets'], ['Secondary teachers', 'Lesson plans and quizzes with answer keys'], ['College teachers', 'Topic explanations and assessments'], ['Private tutors', 'Material for every student in minutes'], ['New teachers', 'Step-by-step help preparing each class'], ['Students', 'Explain it simply, practise, check my answer']]
    .map(([b, s]) => `<div><b>${b}</b>${s}</div>`).join('');
  $('fan').innerHTML = TOOLS.map(t => `<div class="node" style="--c:var(--c-${t.id})">${AGENT[t.id].replace(' Agent', '')}<small>${{lesson_plan: 'structured lesson plans', quiz: 'MCQs and answer keys', worksheet: 'printable worksheets', explain: 'simple explanations', evaluate: 'marks and feedback'}[t.id]}</small></div>`).join('');
  $('statusBars').innerHTML = [
    ['Lesson Plan Generator', 100, 'Tested', 'Generates full plans with timed activities.'],
    ['Quiz Generator', 100, 'Tested', 'Teacher view and interactive student practice.'],
    ['Worksheet Creator', 100, 'Tested', 'Printable, with a separate answer key.'],
    ['Teaching Assistant', 100, 'Tested', 'Explanations with follow-up questions.'],
    ['Answer Evaluation', 100, 'Tested', 'Marks, feedback and a model answer.'],
    ['Real AI integration', 85, 'Connected', 'Live when an API key is set; sample outputs otherwise.'],
    ['Multi-agent workflow', 60, 'In progress', 'Coordinator routing works; agent self-review and memory are planned.']
  ].map(([n, p, s, d]) => `<div class="srow"><b>${n}</b><div class="track"><div class="fill ${p < 100 ? 'go' : ''}" style="width:${p}%"></div></div><em>${s}</em><small>${d}</small></div>`).join('');
  $('roadmap').innerHTML = ['Teacher accounts and sign-in', 'Voice questions in Urdu and English', 'Student progress insights, with teacher review', 'Batch marking of a whole class', 'Curriculum-aligned templates (national and provincial boards)', 'Agents that check each other’s work before you see it'].map(x => `<li>${x}</li>`).join('');
  $('libFilter').innerHTML = '<option value="">All tools</option>' + TOOLS.map(t => `<option value="${t.id}">${t.name}</option>`).join('');
}
function setStudent(on) {
  S.student = on; document.body.classList.toggle('student', on); store('tm-mode', on ? 'student' : 'teacher');
  $('modeTeacher').classList.toggle('on', !on); $('modeStudent').classList.toggle('on', on);
  $('modeTeacher').setAttribute('aria-pressed', !on); $('modeStudent').setAttribute('aria-pressed', on);
  $('heroTitle').textContent = on ? 'Learn anything, one simple step at a time' : 'Prepare tomorrow’s class in two minutes';
  $('heroLede').textContent = on ? 'Ask for an easy explanation, practise with a quiz, or check your own answer and see how to improve. In English or Urdu.' : 'Lesson plans, quizzes, worksheets, simple explanations and answer checking for any class, subject and topic, in English or Urdu. You stay in control: review, edit and use.';
  $('askInput').placeholder = on ? 'e.g. Explain photosynthesis simply for class 7' : 'e.g. Lesson plan and 5 MCQs on photosynthesis for class 7';
  $('studioTitle').textContent = on ? 'Study corner' : 'Teaching studio';
  renderTabs();
}

/* ---------- events ---------- */
function bind() {
  $('tabs').onclick = e => { const b = e.target.closest('[data-tool]'); if (!b) return; S.tool = b.dataset.tool; renderTabs(); };
  $('toolForm').onsubmit = e => { e.preventDefault(); runTool(S.tool, getFields()); };
  $('exampleBtn').onclick = () => { fillForm(EXAMPLES[S.tool]); runTool(S.tool, getFields()); };
  $('askForm').onsubmit = e => { e.preventDefault(); runAsk($('askInput').value.trim()); };
  $('askChips').onclick = e => { const b = e.target.closest('.chip'); if (!b) return; $('askInput').value = b.textContent; runAsk(b.textContent); };
  $('modeTeacher').onclick = () => setStudent(false);
  $('modeStudent').onclick = () => setStudent(true);

  const one = () => S.current?.items?.length === 1 ? S.current.items[0] : null;
  $('btnRegen').onclick = () => { if (S.current?.source === 'ask') runAsk(S.current.askText); else if (one()) runTool(one().tool, one().fields); };
  $('btnEasier').onclick = () => { const it = one(); if (it) runTool(it.tool, {...it.fields, difficulty: 'Easy', style: it.tool === 'explain' ? 'Explain like I am 10' : it.fields.style}); };
  $('btnHarder').onclick = () => { const it = one(); if (it) runTool(it.tool, {...it.fields, difficulty: 'Hard'}); };
  $('btnEdit').onclick = () => {
    if (!S.current?.items) return;
    S.editing = !S.editing; const out = $('output');
    out.contentEditable = S.editing ? 'true' : 'false';
    $('btnEdit').setAttribute('aria-pressed', S.editing); $('btnEdit').textContent = S.editing ? 'Done editing' : 'Edit';
    if (S.editing) { S.current.edited = true; out.focus(); toast('Click anywhere in the result to edit it.'); }
  };
  $('btnCopy').onclick = async () => {
    if (!S.current?.items) return;
    try { await navigator.clipboard.writeText(outText()); toast('Copied. Paste it anywhere.'); }
    catch { const ta = document.createElement('textarea'); ta.value = outText(); document.body.append(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); toast(ok ? 'Copied.' : 'Copy was blocked by the browser.'); }
  };
  $('btnWord').onclick = async () => {
    if (!S.current?.items) return;
    const name = (R.titleOf(S.current.items[0].tool, S.current.items[0].result, S.current.items[0].fields) || 'teachmate').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 60) || 'teachmate';
    try { await saveFile(name + '.doc', wordDoc(), 'application/msword'); toast('Word file ready.'); } catch (e) { toast(e?.message && !/abort|declin|cancel/i.test(e.message) ? e.message : 'Download cancelled.'); }
  };
  $('btnPrint').onclick = () => window.print();
  if (IS_ART) $('btnPrint').hidden = true;
  $('btnSpeak').onclick = () => { if (S.current?.items) speak(S.editing || S.current.edited ? $('output').innerText : S.current.items.map(i => R.speech(i.tool, i.result, i.fields)).join(' ')); };
  $('btnSave').onclick = async () => {
    if (!S.current?.items) return;
    try { for (const it of S.current.items) await Lib.save(it); toast(S.current.items.length > 1 ? 'Saved all to your library.' : 'Saved to your library.'); refreshLibrary(); }
    catch { toast('Could not save right now. Please try again.'); }
  };

  $('output').addEventListener('click', e => {
    const v = e.target.closest('[data-qview]');
    if (v) { S.play = v.dataset.qview === 'play'; S.score = {}; renderOutput(); return; }
    const o = e.target.closest('.play .opt');
    if (!o || S.editing) return;
    const sec = o.closest('[data-item]'), it = S.current.items[+sec.dataset.item], q = it.result.questions[+o.dataset.q];
    const group = sec.querySelectorAll(`.opt[data-q="${o.dataset.q}"]`);
    if ([...group].some(b => b.classList.contains('right') || b.classList.contains('wrong'))) return;
    const ok = o.textContent.replace(/^[A-D]\.\s*/, '') === String(q.answer);
    o.classList.add(ok ? 'right' : 'wrong');
    if (!ok) group.forEach(b => { if (b.textContent.replace(/^[A-D]\.\s*/, '') === String(q.answer)) b.classList.add('right'); });
    sec.querySelector(`#fb${o.dataset.q}`).innerHTML = `${ok ? '<b>Correct!</b>' : '<b style="color:var(--bad)">Not quite.</b>'} ${esc(q.explanation || '')}`;
    S.score = S.score || {}; S.score[o.dataset.q] = ok;
    const right = Object.values(S.score).filter(Boolean).length, n = it.result.questions.length;
    const sc = sec.querySelector('#quizScore');
    if (sc) sc.textContent = Object.keys(S.score).length === n ? `Final score: ${right} / ${n}${right === n ? ', excellent!' : ''}` : `Score: ${right} / ${n}`;
  });
  $('output').addEventListener('submit', async e => {
    const f = e.target.closest('[data-followup]'); if (!f) return;
    e.preventDefault();
    const q = f.querySelector('input').value.trim(); if (!q) return;
    const k = +f.closest('[data-item]').dataset.item, it = S.current.items[k];
    if (S.busy) return;
    setBusy(true); const trail = ['Coordinator Agent', AGENT.explain]; setTrail(trail, 1);
    f.querySelector('button').textContent = 'Thinking…';
    try {
      const r = await callTool('explain', {...it.fields, followup: q});
      S.current.items[k] = {...it, fields: {...it.fields, followup: q}, result: r.result, mode: r.mode};
      setTrail(trail, -1); renderOutput();
    } catch (err) { toast(err.message); f.querySelector('button').textContent = 'Ask'; }
    finally { setBusy(false); }
  });

  $('notesFile').onchange = async e => {
    const file = e.target.files[0]; if (!file) return;
    if (file.size > 200000) { toast('Please use a smaller text file (under 200 KB).'); return; }
    $('f_notes').value = (await file.text()).slice(0, 8000); $('f_notes').dispatchEvent(new Event('input', {bubbles: true}));
    toast('Notes loaded. The AI will follow them.');
  };
  $('libSearch').oninput = drawLibrary;
  $('libFilter').onchange = drawLibrary;
  $('libList').onclick = async e => {
    const open = e.target.closest('[data-open]'), del = e.target.closest('[data-del]');
    if (open) {
      const x = S.library.find(i => String(i.id) === open.dataset.open); if (!x) return;
      S.current = {source: 'library', items: [{tool: x.tool, fields: x.fields || {}, result: x.result, mode: 'saved'}], trail: ['Library']};
      S.play = false; setTrail(['Opened from your library'], -1); renderOutput(); setModeBadge('');
      $('studio').scrollIntoView({behavior: 'smooth'});
    }
    if (del) {
      const x = S.library.find(i => String(i.id) === del.dataset.del); if (!x) return;
      await Lib.remove(x.id).catch(() => {});
      await refreshLibrary();
      toast('Deleted from your library.', {label: 'Undo', run: async () => { await Lib.save({tool: x.tool, fields: x.fields || {}, result: x.result}); refreshLibrary(); }});
    }
  };
  addEventListener('claude:export', e => e.detail?.setRows?.('#libList', S.library.map(x => ({Tool: R.NAMES[x.tool] || x.tool, Title: x.title, Class: x.class_level, Subject: x.subject}))));
}

/* ---------- AI status badge ---------- */
async function checkAI() {
  const b = $('aiBadge');
  let live = false;
  if (IS_ART) live = !!(await getSample());
  else { try { live = (await (await fetch('/health')).json()).ai === 'live'; } catch {} }
  b.className = 'badge ' + (live ? 'live' : 'demo');
  b.textContent = live ? 'AI connected' : 'Demo mode';
}

/* ---------- start ---------- */
async function start() {
  drawStatic(); buildForm(); bind();
  setStudent(store('tm-mode') === 'student');
  fillForm({...EXAMPLES.lesson_plan});
  if (S.student) fillForm({topic: 'Photosynthesis', class_level: 'Class 7', subject: 'Science'});
  try { await loadData(); } catch { $('output').innerHTML = '<div class="err">Could not load the app data. Please refresh.</div>'; return; }
  const f = {...EXAMPLES.lesson_plan, language: 'English', difficulty: 'Medium', duration: '40', style: 'Activity-based'};
  S.current = {source: 'tool', items: [{tool: 'lesson_plan', fields: f, result: S.demo.lesson_plan, mode: 'demo'}]};
  setTrail(['Coordinator Agent', AGENT.lesson_plan], -1);
  renderOutput();
  checkAI();
  refreshLibrary();
}
start();
}
