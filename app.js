import { Chess } from 'https://cdn.jsdelivr.net/npm/chess.js@1.4.0/+esm';

const $ = id => document.getElementById(id);
const KEY = 'chessArena.v2';
const LEVELS = ['Beginner', 'Intermediate', 'Advanced', 'Expert'];
const files = 'abcdefgh';
const glyph = {
  w: { k: '♔', q: '♕', r: '♖', b: '♗', n: '♘', p: '♙' },
  b: { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟︎' }
};

/* ---------- storage ---------- */
function blank() { return { profiles: [], custom: [], overrides: {}, archived: [], passHash: null }; }
function load() {
  try { return Object.assign(blank(), JSON.parse(localStorage.getItem(KEY)) || {}); }
  catch { return blank(); }
}
let db = load();
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(db)); }
  catch { alert('Could not save — browser storage is full or blocked.'); }
}
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

const state = {
  profile: null, role: null, base: [], puzzles: [], filtered: [],
  puzzle: null, game: null, expectedIndex: 0, wrongMoves: 0,
  solved: false, selected: null, lastMove: null, startedAt: 0, recorded: false
};

/* ---------- helpers ---------- */
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function date(s) { return s ? new Date(s).toLocaleString() : '—'; }
function show(id) { ['auth-view', 'player-view', 'mentor-view'].forEach(x => $(x).classList.toggle('hidden', x !== id)); }
function message(text, kind = '') { const el = $('auth-message'); el.textContent = text; el.className = 'form-message ' + kind; }
function download(name, obj) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function sha(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'player';

/* ---------- puzzle library ---------- */
function validate(raw) {
  const p = {
    title: String(raw.title ?? '').trim().slice(0, 100),
    fen: String(raw.fen ?? '').trim(),
    solution: Array.isArray(raw.solution) ? raw.solution.map(x => String(x).trim().toLowerCase()) : [],
    difficulty: LEVELS.includes(raw.difficulty) ? raw.difficulty : 'Intermediate',
    theme: String(raw.theme ?? 'Tactics').trim().slice(0, 50) || 'Tactics',
    explanation: String(raw.explanation ?? '').trim().slice(0, 1000),
    published: raw.published !== false
  };
  if (!p.title) throw new Error('Title is required.');
  if (!p.solution.length) throw new Error('Solution needs at least one move.');
  let g;
  try { g = new Chess(p.fen); } catch { throw new Error(`"${p.title}": invalid FEN.`); }
  for (const m of p.solution) {
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(m)) throw new Error(`"${p.title}": "${m}" is not a UCI move.`);
    try { g.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] }); }
    catch { throw new Error(`"${p.title}": move ${m} is illegal in that line.`); }
  }
  return p;
}
function library({ includeHidden = false } = {}) {
  const all = [...state.base, ...db.custom].map(p => ({ ...p, ...(db.overrides[p.id] || {}) }));
  return all
    .map(p => ({ ...p, published: p.published !== false, deleted: db.archived.includes(p.id) }))
    .filter(p => includeHidden || (p.published && !p.deleted));
}
async function loadBase() {
  try {
    const r = await fetch('puzzles.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error();
    state.base = await r.json();
  } catch { state.base = []; }
}

/* ---------- stats ---------- */
function statsOf(attempts) {
  const solvedAttempts = attempts.filter(a => a.solved).length;
  return {
    attempts: attempts.length,
    solved: new Set(attempts.filter(a => a.solved).map(a => a.puzzleId)).size,
    accuracy: attempts.length ? Math.round(solvedAttempts / attempts.length * 100) : 0,
    mistakes: attempts.reduce((n, a) => n + (a.wrongMoves || 0), 0),
    last: attempts.reduce((m, a) => (a.date > m ? a.date : m), '')
  };
}
const me = () => db.profiles.find(p => p.id === state.profile);

/* ---------- profile picker ---------- */
function renderProfiles() {
  $('profile-list').innerHTML = db.profiles.length
    ? db.profiles.map(p => `<button class="profile-btn" data-profile="${esc(p.id)}"><strong>${esc(p.name)}</strong><small>${p.attempts.length} attempts</small></button>`).join('')
    : '<p class="muted-note">No profiles yet. Create yours below.</p>';
}
function toAuth() {
  state.profile = null; state.role = null;
  $('logout-button').classList.add('hidden');
  $('user-badge').textContent = 'SOLO TRAINING';
  renderProfiles(); message(''); show('auth-view');
}
$('profile-list').addEventListener('click', e => {
  const b = e.target.closest('[data-profile]'); if (b) enterPlayer(b.dataset.profile);
});
$('profile-form').addEventListener('submit', e => {
  e.preventDefault();
  const name = new FormData(e.currentTarget).get('displayName').trim();
  if (!name) return;
  if (db.profiles.some(p => p.name.toLowerCase() === name.toLowerCase())) { message('That name is already used on this device — pick it from the list.', 'bad'); return; }
  const p = { id: uid(), name, created: new Date().toISOString(), attempts: [] };
  db.profiles.push(p); save(); e.currentTarget.reset(); enterPlayer(p.id);
});
$('logout-button').addEventListener('click', async () => {
  if (state.role === 'player' && !state.recorded && (state.wrongMoves > 0 || state.expectedIndex > 0)) recordAttempt(false);
  toAuth();
});

/* ---------- mentor access ---------- */
$('mentor-open').addEventListener('click', () => {
  if (!db.passHash) {
    modal(`<h2>Set mentor passcode</h2><form id="pass-form" class="modal-form"><label>New passcode (min 6 characters)<input name="p1" type="password" required minlength="6" autocomplete="off"></label><label>Repeat passcode<input name="p2" type="password" required minlength="6" autocomplete="off"></label><p class="muted-note">Stored as a hash in this browser only. Do not reuse a real password.</p><button class="btn primary full">Save &amp; enter</button><p id="modal-error" class="form-message"></p></form>`);
    $('pass-form').addEventListener('submit', async e => {
      e.preventDefault(); const f = new FormData(e.currentTarget);
      if (f.get('p1') !== f.get('p2')) { $('modal-error').textContent = 'Passcodes do not match.'; return; }
      db.passHash = await sha(f.get('p1')); save(); closeModal(); enterMentor();
    });
  } else {
    modal(`<h2>Mentor mode</h2><form id="pass-form" class="modal-form"><label>Passcode<input name="p1" type="password" required autocomplete="off"></label><button class="btn primary full">Enter</button><p id="modal-error" class="form-message"></p></form>`);
    $('pass-form').addEventListener('submit', async e => {
      e.preventDefault();
      if (await sha(new FormData(e.currentTarget).get('p1')) !== db.passHash) { $('modal-error').textContent = 'Wrong passcode.'; return; }
      closeModal(); enterMentor();
    });
  }
});
$('change-passcode').addEventListener('click', () => {
  modal(`<h2>Change passcode</h2><form id="pass-form" class="modal-form"><label>Current passcode<input name="old" type="password" required autocomplete="off"></label><label>New passcode (min 6)<input name="p1" type="password" required minlength="6" autocomplete="off"></label><button class="btn primary full">Update</button><p id="modal-error" class="form-message"></p></form>`);
  $('pass-form').addEventListener('submit', async e => {
    e.preventDefault(); const f = new FormData(e.currentTarget);
    if (await sha(f.get('old')) !== db.passHash) { $('modal-error').textContent = 'Current passcode is wrong.'; return; }
    db.passHash = await sha(f.get('p1')); save(); closeModal(); alert('Passcode updated.');
  });
});

/* ---------- player ---------- */
function enterPlayer(id) {
  state.profile = id; state.role = 'player';
  $('logout-button').classList.remove('hidden');
  $('user-badge').textContent = `PLAYER · ${me().name}`;
  show('player-view'); loadPlayer();
}
function feedback(text, kind = '') { const el = $('feedback'); el.textContent = text; el.className = 'feedback ' + kind; }
const uci = m => m.from + m.to + (m.promotion || '');

function renderBoard() {
  if (!state.game) return;
  const board = $('chessboard'); board.innerHTML = '';
  const position = state.game.board();
  const legal = state.selected ? state.game.moves({ square: state.selected, verbose: true }) : [];
  const targets = new Map(legal.map(m => [m.to, m]));
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const square = files[c] + (8 - r), piece = position[r][c], button = document.createElement('button');
    button.type = 'button';
    button.className = `square ${(r + c) % 2 === 0 ? 'light' : 'dark'}`;
    if (state.selected === square) button.classList.add('selected');
    if (state.lastMove && (state.lastMove.from === square || state.lastMove.to === square)) button.classList.add('last');
    if (targets.has(square)) { button.classList.add('target'); if (piece) button.classList.add('capture'); }
    button.setAttribute('aria-label', `${square}${piece ? ' ' + piece.color + ' ' + piece.type : ''}`);
    if (piece) {
      const span = document.createElement('span');
      span.className = `piece ${piece.color === 'w' ? 'white-piece' : 'black-piece'}`;
      span.textContent = glyph[piece.color][piece.type];
      button.append(span);
    }
    if (c === 0 || r === 7) {
      const coord = document.createElement('span');
      coord.className = 'coord'; coord.textContent = c === 0 ? 8 - r : files[c];
      button.append(coord);
    }
    button.addEventListener('click', () => onSquare(square));
    board.append(button);
  }
  const side = state.game.turn() === 'w' ? 'White' : 'Black';
  $('turn-label').textContent = state.game.isCheck() ? `${side} is in check` : `${side} to move`;
  $('move-count').textContent = `${state.game.history().length} plies`;
}

function onSquare(square) {
  if (state.solved) return;
  const piece = state.game.get(square);
  if (state.selected) {
    const choices = state.game.moves({ square: state.selected, verbose: true }).filter(m => m.to === square);
    if (choices.length) {
      let move = choices[0];
      if (choices.length > 1) {
        const choice = (prompt('Promote to: queen, rook, bishop or knight?', 'queen') || 'queen').toLowerCase();
        const map = { queen: 'q', rook: 'r', bishop: 'b', knight: 'n' };
        move = choices.find(m => m.promotion === (map[choice] || 'q')) || choices[0];
      }
      submitMove(move); return;
    }
  }
  state.selected = piece && piece.color === state.game.turn() ? square : null;
  renderBoard();
}

function recordAttempt(solved) {
  if (state.recorded || !state.puzzle || state.role !== 'player') return;
  state.recorded = true;
  const p = me(); if (!p) return;
  p.attempts.push({
    puzzleId: state.puzzle.id, title: state.puzzle.title, solved,
    wrongMoves: state.wrongMoves,
    durationSeconds: Math.max(0, Math.round((Date.now() - state.startedAt) / 1000)),
    date: new Date().toISOString()
  });
  save(); renderStats();
}

function submitMove(move) {
  const played = uci(move), expected = state.puzzle.solution[state.expectedIndex];
  if (played !== expected) { state.wrongMoves++; feedback('Not quite. Try another move.', 'bad'); return; }
  const made = state.game.move({ from: move.from, to: move.to, promotion: move.promotion });
  state.lastMove = { from: made.from, to: made.to }; state.selected = null; state.expectedIndex++;
  if (state.expectedIndex >= state.puzzle.solution.length) { finishPuzzle(); return; }
  const reply = state.puzzle.solution[state.expectedIndex];
  try {
    const response = state.game.move({ from: reply.slice(0, 2), to: reply.slice(2, 4), promotion: reply[4] || 'q' });
    state.lastMove = { from: response.from, to: response.to }; state.expectedIndex++;
  } catch { feedback('Puzzle data error: opponent reply is illegal. Tell your mentor.', 'bad'); renderBoard(); return; }
  if (state.expectedIndex >= state.puzzle.solution.length) finishPuzzle();
  else { feedback('Correct move. Find the next move in the combination.', 'good'); renderBoard(); }
}
function finishPuzzle() {
  state.solved = true;
  feedback(`Excellent! Puzzle solved. ${state.puzzle.explanation}`, 'good');
  $('next-button').disabled = false; renderBoard(); recordAttempt(true);
}

function loadPuzzle(p) {
  Object.assign(state, { puzzle: p, game: new Chess(p.fen), expectedIndex: 0, wrongMoves: 0, solved: false, recorded: false, selected: null, lastMove: null, startedAt: Date.now() });
  $('puzzle-title').textContent = p.title;
  $('difficulty').textContent = p.difficulty; $('detail-difficulty').textContent = p.difficulty;
  $('theme').textContent = p.theme.toUpperCase();
  $('puzzle-description').textContent = p.explanation || 'Find the strongest continuation.';
  $('source-label').textContent = p.source === 'built-in' ? 'Built-in' : p.source === 'mentor' ? 'Mentor-created' : 'Imported';
  $('next-button').disabled = true; feedback('Find the best move.'); renderBoard();
}
function loadPlayer() {
  state.puzzles = library(); state.filtered = state.puzzles;
  $('difficulty-filter').value = 'All';
  $('puzzle-count').textContent = `${state.puzzles.length} PUZZLES`;
  if (state.puzzles.length) loadPuzzle(state.puzzles[0]);
  else { $('puzzle-title').textContent = 'No published puzzles yet'; $('chessboard').innerHTML = ''; feedback('No puzzles available. Ask your mentor.'); }
  renderStats();
}
function renderStats() {
  const p = me(); if (!p) return;
  const s = statsOf(p.attempts), recent = [...p.attempts].reverse().slice(0, 15);
  $('stat-solved').textContent = s.solved; $('stat-accuracy').textContent = s.accuracy + '%';
  $('stat-attempts').textContent = s.attempts; $('accuracy-bar').style.width = s.accuracy + '%';
  $('player-history').innerHTML = recent.length
    ? `<table><thead><tr><th>Puzzle</th><th>Result</th><th>Mistakes</th><th>Date</th></tr></thead><tbody>${recent.map(a => `<tr><td>${esc(a.title)}</td><td><span class="status ${a.solved ? 'ok' : 'no'}">${a.solved ? 'Solved' : 'Unsolved'}</span></td><td>${a.wrongMoves}</td><td>${date(a.date)}</td></tr>`).join('')}</tbody></table>`
    : 'No attempts recorded yet.';
}
function nextPuzzle() {
  if (!state.recorded && (state.wrongMoves > 0 || state.expectedIndex > 0)) recordAttempt(false);
  const pool = state.filtered.length ? state.filtered : state.puzzles;
  const candidates = pool.filter(p => p.id !== state.puzzle?.id);
  const choices = candidates.length ? candidates : pool;
  if (choices.length) loadPuzzle(choices[Math.floor(Math.random() * choices.length)]);
}
$('hint-button').addEventListener('click', () => {
  if (!state.puzzle || state.solved) return;
  const next = state.puzzle.solution[state.expectedIndex];
  if (next) feedback(`Hint: consider the piece on ${next.slice(0, 2)}.`);
});
$('reset-button').addEventListener('click', () => {
  if (!state.puzzle) return;
  if ((state.wrongMoves > 0 || state.expectedIndex > 0) && !state.recorded) recordAttempt(false);
  loadPuzzle(state.puzzle);
});
$('next-button').addEventListener('click', nextPuzzle);
$('random-button').addEventListener('click', nextPuzzle);
$('refresh-stats').addEventListener('click', renderStats);
$('difficulty-filter').addEventListener('change', e => {
  const v = e.target.value;
  state.filtered = v === 'All' ? state.puzzles : state.puzzles.filter(p => p.difficulty === v);
  if (state.filtered.length) loadPuzzle(state.filtered[0]); else feedback('No puzzles at this difficulty yet.');
});
$('export-progress').addEventListener('click', () => {
  const p = me(); if (!p) return;
  download(`chess-arena-${slug(p.name)}.json`, { type: 'chess-arena-progress', version: 2, exportedAt: new Date().toISOString(), profile: p });
});

/* ---------- mentor ---------- */
function enterMentor() {
  state.role = 'mentor';
  $('logout-button').classList.remove('hidden');
  $('user-badge').textContent = 'MENTOR';
  show('mentor-view'); loadMentor();
}
function loadMentor() {
  const puzzles = library({ includeHidden: true });
  state.puzzles = puzzles;
  const rows = db.profiles.map(p => ({ p, s: statsOf(p.attempts) }));
  const all = db.profiles.flatMap(p => p.attempts.map(a => ({ ...a, player: p.name })));
  const t = statsOf(all);
  $('mentor-stats').innerHTML = [['PLAYERS', db.profiles.length], ['PUZZLES', puzzles.filter(p => !p.deleted).length], ['ATTEMPTS', t.attempts], ['SOLVED', all.filter(a => a.solved).length], ['ACCURACY', t.accuracy + '%']]
    .map(([k, v]) => `<div class="panel mentor-stat"><span>${k}</span><strong>${v}</strong></div>`).join('');
  $('mentor-players').innerHTML = rows.length
    ? `<table><thead><tr><th>Player</th><th>Attempts</th><th>Solved</th><th>Accuracy</th><th>Last active</th><th></th></tr></thead><tbody>${rows.map(({ p, s }) => `<tr><td><strong>${esc(p.name)}</strong></td><td>${s.attempts}</td><td>${s.solved}</td><td>${s.accuracy}%</td><td>${date(s.last)}</td><td><button class="table-btn" data-player="${esc(p.id)}">View</button></td></tr>`).join('')}</tbody></table>`
    : 'No players yet. Import a progress file or let students play on this device.';
  $('mentor-puzzles').innerHTML = puzzles.length
    ? `<table><thead><tr><th>Puzzle</th><th>Level</th><th>Source</th><th>Status</th><th>Actions</th></tr></thead><tbody>${puzzles.map(p => `<tr><td><strong>${esc(p.title)}</strong><small>${esc(p.theme)}</small></td><td>${esc(p.difficulty)}</td><td>${esc(p.source || 'imported')}</td><td><span class="status ${!p.deleted && p.published ? 'ok' : 'no'}">${p.deleted ? 'Archived' : p.published ? 'Published' : 'Draft'}</span></td><td><button class="table-btn" data-edit-puzzle="${esc(p.id)}">Edit</button> ${p.deleted ? `<button class="table-btn" data-restore-puzzle="${esc(p.id)}">Restore</button>` : `<button class="table-btn danger" data-delete-puzzle="${esc(p.id)}">Archive</button>`}</td></tr>`).join('')}</tbody></table>`
    : 'No puzzles yet. Create the first one.';
  const recent = all.sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 25);
  $('mentor-activity').innerHTML = recent.length
    ? `<table><thead><tr><th>Player</th><th>Puzzle</th><th>Result</th><th>Mistakes</th><th>Date</th></tr></thead><tbody>${recent.map(a => `<tr><td>${esc(a.player)}</td><td>${esc(a.title)}</td><td><span class="status ${a.solved ? 'ok' : 'no'}">${a.solved ? 'Solved' : 'Unsolved'}</span></td><td>${a.wrongMoves}</td><td>${date(a.date)}</td></tr>`).join('')}</tbody></table>`
    : 'No puzzle attempts yet.';
}
$('refresh-mentor').addEventListener('click', loadMentor);
$('add-puzzle-open').addEventListener('click', () => openPuzzleModal());
$('import-puzzles-open').addEventListener('click', openImportModal);
$('import-progress-open').addEventListener('click', openProgressImport);
$('export-puzzles').addEventListener('click', () => {
  const out = library({ includeHidden: true }).filter(p => !p.deleted).map(({ deleted, ...p }) => p);
  download('puzzles.json', out);
});
$('export-all').addEventListener('click', () => download('chess-arena-all-data.json', { type: 'chess-arena-all', version: 2, exportedAt: new Date().toISOString(), profiles: db.profiles, puzzles: library({ includeHidden: true }) }));

document.addEventListener('click', e => {
  const player = e.target.closest('[data-player]');
  if (player) { const p = db.profiles.find(x => x.id === player.dataset.player); if (p) openPlayerModal(p); }
  const edit = e.target.closest('[data-edit-puzzle]');
  if (edit) { const p = state.puzzles.find(x => x.id === edit.dataset.editPuzzle); if (p) openPuzzleModal(p); }
  const del = e.target.closest('[data-delete-puzzle]');
  if (del && confirm('Archive this puzzle? Attempt history is kept.')) { db.archived.push(del.dataset.deletePuzzle); save(); loadMentor(); }
  const res = e.target.closest('[data-restore-puzzle]');
  if (res) { db.archived = db.archived.filter(x => x !== res.dataset.restorePuzzle); save(); loadMentor(); }
});

function modal(content) { $('modal-content').innerHTML = content; $('modal').classList.remove('hidden'); }
function closeModal() { $('modal').classList.add('hidden'); $('modal-content').innerHTML = ''; }
$('modal-close').addEventListener('click', closeModal);
$('modal').addEventListener('click', e => { if (e.target === $('modal')) closeModal(); });

function openPuzzleModal(p = null) {
  const v = p || { title: '', fen: '', solution: [], difficulty: 'Intermediate', theme: 'Tactics', explanation: '', published: true };
  modal(`<h2>${p ? 'Edit puzzle' : 'Create puzzle'}</h2><form id="puzzle-form" class="modal-form"><label>Title<input name="title" required maxlength="100" value="${esc(v.title)}"></label><label>Starting FEN<textarea name="fen" required rows="3">${esc(v.fen)}</textarea></label><label>Solution (UCI moves, comma separated)<input name="solution" required placeholder="e2e4, e7e5" value="${esc(v.solution.join(', '))}"></label><div class="form-two"><label>Difficulty<select name="difficulty">${LEVELS.map(x => `<option ${v.difficulty === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label><label>Theme<input name="theme" value="${esc(v.theme)}" required></label></div><label>Explanation<textarea name="explanation" rows="3">${esc(v.explanation)}</textarea></label><label class="check-label"><input type="checkbox" name="published" ${v.published ? 'checked' : ''}> Published</label><button class="btn primary full">${p ? 'Save changes' : 'Create puzzle'}</button><p id="modal-error" class="form-message"></p></form>`);
  $('puzzle-form').addEventListener('submit', e => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget), d = Object.fromEntries(fd.entries());
    d.solution = d.solution.split(',').map(x => x.trim()).filter(Boolean); d.published = fd.has('published');
    try {
      const clean = validate(d);
      if (!p) db.custom.push({ id: 'm-' + uid(), ...clean, source: 'mentor' });
      else if (db.custom.some(x => x.id === p.id)) Object.assign(db.custom.find(x => x.id === p.id), clean);
      else db.overrides[p.id] = clean;
      save(); closeModal(); loadMentor();
    } catch (err) { $('modal-error').textContent = err.message; }
  });
}
function openImportModal() {
  modal(`<h2>Import puzzle data</h2><p class="muted-note">Paste one puzzle object or an array. Each needs a valid FEN and a legal UCI solution line. Max 100 per import.</p><form id="import-form" class="modal-form"><label>JSON puzzle data<textarea name="json" rows="12" required placeholder='[{"title":"Mate in one","fen":"...","solution":["g6g7"],"difficulty":"Beginner","theme":"Checkmate","explanation":"..."}]'></textarea></label><button class="btn primary full">Validate and import</button><p id="modal-error" class="form-message"></p></form>`);
  $('import-form').addEventListener('submit', e => {
    e.preventDefault();
    try {
      const raw = JSON.parse(new FormData(e.currentTarget).get('json'));
      const list = Array.isArray(raw) ? raw : [raw];
      if (!list.length || list.length > 100) throw new Error('Provide 1–100 puzzles.');
      const clean = list.map(validate);
      clean.forEach(c => db.custom.push({ id: 'i-' + uid(), ...c, source: 'imported' }));
      save(); closeModal(); loadMentor(); alert(`Imported ${clean.length} puzzle(s).`);
    } catch (err) { $('modal-error').textContent = err.message; }
  });
}
function openProgressImport() {
  modal(`<h2>Import student progress</h2><p class="muted-note">Select one or more files students exported with "Export my progress". Attempts are merged; nothing is duplicated.</p><form id="pimport-form" class="modal-form"><label>Progress files (.json)<input name="files" type="file" accept=".json,application/json" multiple required></label><button class="btn primary full">Import</button><p id="modal-error" class="form-message"></p></form>`);
  $('pimport-form').addEventListener('submit', async e => {
    e.preventDefault();
    const files = [...e.currentTarget.elements.files.files];
    let players = 0, added = 0; const bad = [];
    for (const f of files) {
      try {
        const j = JSON.parse(await f.text());
        const src = j.type === 'chess-arena-progress' ? [j.profile] : j.type === 'chess-arena-all' ? j.profiles : null;
        if (!src) throw new Error();
        for (const sp of src) {
          if (!sp || !sp.id || !Array.isArray(sp.attempts)) throw new Error();
          let tgt = db.profiles.find(p => p.id === sp.id);
          if (!tgt) { tgt = { id: sp.id, name: String(sp.name || 'Player').slice(0, 50), created: sp.created || new Date().toISOString(), attempts: [] }; db.profiles.push(tgt); players++; }
          const seen = new Set(tgt.attempts.map(a => a.puzzleId + '|' + a.date));
          for (const a of sp.attempts) {
            if (!a || !a.puzzleId || !a.date || seen.has(a.puzzleId + '|' + a.date)) continue;
            tgt.attempts.push({ puzzleId: String(a.puzzleId), title: String(a.title || a.puzzleId).slice(0, 100), solved: !!a.solved, wrongMoves: Number(a.wrongMoves) || 0, durationSeconds: Number(a.durationSeconds) || 0, date: String(a.date) });
            added++;
          }
        }
      } catch { bad.push(f.name); }
    }
    save(); loadMentor();
    $('modal-error').className = 'form-message ' + (bad.length ? 'bad' : 'good');
    $('modal-error').textContent = `Added ${added} attempt(s), ${players} new player(s).` + (bad.length ? ` Skipped: ${bad.join(', ')}` : '');
  });
}
function openPlayerModal(p) {
  const s = statsOf(p.attempts), recent = [...p.attempts].reverse();
  modal(`<h2>${esc(p.name)}</h2><div class="player-detail-stats"><div><strong>${s.attempts}</strong><small>ATTEMPTS</small></div><div><strong>${s.solved}</strong><small>SOLVED</small></div><div><strong>${s.accuracy}%</strong><small>ACCURACY</small></div><div><strong>${s.mistakes}</strong><small>WRONG MOVES</small></div></div><h3>Attempt history</h3><div class="table-wrap">${recent.length ? `<table><thead><tr><th>Puzzle</th><th>Result</th><th>Mistakes</th><th>Date</th></tr></thead><tbody>${recent.map(a => `<tr><td>${esc(a.title)}</td><td>${a.solved ? 'Solved' : 'Unsolved'}</td><td>${a.wrongMoves}</td><td>${date(a.date)}</td></tr>`).join('')}</tbody></table>` : 'No attempts yet.'}</div>`);
}

/* ---------- boot ---------- */
await loadBase();
toAuth();
