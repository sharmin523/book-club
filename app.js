import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const say = (id, t, err) => { $(id).className = 'msg' + (err ? ' err' : ''); $(id).textContent = t || ''; };
const show = (id, on) => $(id).classList.toggle('hide', !on);
const pad = n => String(n).padStart(2, '0');
const safeUrl = u => (typeof u === 'string' && /^https:\/\//i.test(u)) ? u : '';

const cfg = window.BOOKCLUB_CONFIG || {};
if (!cfg.supabaseUrl || !cfg.supabaseAnonKey || /YOUR-/.test(cfg.supabaseUrl + cfg.supabaseAnonKey)) {
  $('status').textContent = 'Setup needed: add your Supabase URL and anon key to config.js (see README).';
  throw new Error('missing config');
}
const sb = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true } });

// ---------- state ----------
let me = null, myClubs = [], clubId = null, mem = null, club = null, profiles = {}, cur = null, poll = null, pollBooks = [], pollDates = [], votes = [];
let revealedBooks = [], submitters = [], mine = null, view = null;
let kind = 'voice', picked = { voice: null, video: null }, myVote = null;

// ---------- formatting ----------
const fmtDate = s => { if (!s) return ''; const d = new Date(s); return isNaN(d) ? '' : d.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); };
const until = s => { const d = new Date(s) - new Date(); if (!s || isNaN(d)) return ''; if (d < 0) return 'already met'; const h = Math.round(d / 36e5); return h < 48 ? `in ${h} hour${h === 1 ? '' : 's'}` : `in ${Math.round(h / 24)} days`; };
const nameOf = id => profiles[id]?.name || 'A member';
const isNum = r => typeof r === 'number' && Number.isFinite(r);
const ratingLine = (r, c, src) => r != null && r !== '' ? `★ ${Math.round(+r * 100) / 100}${c ? ` · ${(+c).toLocaleString()} ratings` : ''}${src ? ` on ${src}` : ''}` : '';
const meter = r => `<span class="meter" aria-hidden="true"><i style="width:${isNum(r) ? Math.max(0, Math.min(5, r)) / 5 * 100 : 0}%"></i></span>`;

// ---------- auth ----------
let authMode = 'in';
$('authTabs').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  authMode = b.dataset.a;
  document.querySelectorAll('#authTabs button').forEach(x => x.setAttribute('aria-pressed', x === b));
  show('nameFld', authMode === 'up'); show('aForgot', authMode === 'in');
  $('aGo').textContent = authMode === 'up' ? 'Create account' : 'Sign in';
  $('aPass').autocomplete = authMode === 'up' ? 'new-password' : 'current-password';
  say('aMsg', '');
});
$('authForm').addEventListener('submit', async e => {
  e.preventDefault();
  const email = $('aEmail').value.trim(), password = $('aPass').value, name = $('aName').value.trim().slice(0, 60);
  if (!email || !password) return say('aMsg', 'Add your email and password.', 1);
  if (authMode === 'up' && !name) return say('aMsg', 'Add the name you go by.', 1);
  if (password.length < 6) return say('aMsg', 'Passwords need at least 6 characters.', 1);
  $('aGo').disabled = true; say('aMsg', authMode === 'up' ? 'Creating your account…' : 'Signing in…');
  try {
    if (authMode === 'up') {
      const { data, error } = await sb.auth.signUp({ email, password, options: { data: { name }, emailRedirectTo: location.origin + location.pathname } });
      if (error) throw error;
      if (!data.session) say('aMsg', 'Check your email to confirm your account, then come back and sign in.');
    } else {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
    }
  } catch (err) { say('aMsg', err.message || 'That didn\'t work. Try again.', 1); }
  $('aGo').disabled = false;
});
$('aForgot').addEventListener('click', async () => {
  const email = $('aEmail').value.trim();
  if (!email) return say('aMsg', 'Type your email above first.', 1);
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  say('aMsg', error ? error.message : 'Check your email for a link to reset your password.', !!error);
});
$('rGo').addEventListener('click', async () => {
  const p = $('rPass').value; if (p.length < 6) return say('rMsg', 'Passwords need at least 6 characters.', 1);
  const { error } = await sb.auth.updateUser({ password: p });
  if (error) return say('rMsg', error.message, 1);
  show('reset', false); load();
});
$('signOut').addEventListener('click', async () => { await sb.auth.signOut(); });

sb.auth.onAuthStateChange((ev, session) => {
  if (ev === 'PASSWORD_RECOVERY') { hideAll(); show('reset', true); return; }
  if (ev === 'SIGNED_IN' || ev === 'SIGNED_OUT' || ev === 'INITIAL_SESSION') load();
});

function hideAll() { ['auth', 'reset', 'join', 'clubs', 'pending', 'vote', 'sealed', 'form', 'results', 'hostP', 'adminP', 'foot'].forEach(i => show(i, false)); }

// ---------- clubs, invite links ----------
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { } } };
{ const q = new URLSearchParams(location.search).get('join'); if (q) { store.set('bc-join', q); history.replaceState(null, '', location.pathname); } }
let showClubs = false, joinInfo = null;
const inviteUrl = code => `${location.origin}${location.pathname}?join=${encodeURIComponent(code)}`;
$('kick').addEventListener('click', () => { if (me) { showClubs = true; load(); } });
$('myClubs').addEventListener('click', () => { showClubs = true; load(); window.scrollTo(0, 0); });
$('clubList').addEventListener('click', e => { const b = e.target.closest('[data-club]'); if (!b) return; clubId = b.dataset.club; store.set('bc-club', clubId); showClubs = false; resetClubState(); load(); });
$('newClubGo').addEventListener('click', async () => {
  const n = $('newClub').value.trim(); if (!n) return say('clubMsg', 'Give your club a name.', 1);
  $('newClubGo').disabled = true;
  const { data, error } = await sb.rpc('create_club', { p_name: n.slice(0, 80) });
  $('newClubGo').disabled = false;
  if (error) return say('clubMsg', error.message, 1);
  $('newClub').value = ''; say('clubMsg', ''); clubId = data; store.set('bc-club', data); showClubs = false; resetClubState(); load();
});
$('joinGo').addEventListener('click', async () => {
  const code = store.get('bc-join'); if (!code) return;
  $('joinGo').disabled = true;
  const { data, error } = await sb.rpc('request_join', { code });
  $('joinGo').disabled = false;
  if (error) return say('joinMsg', error.message, 1);
  store.set('bc-join', null); clubId = data; store.set('bc-club', data); resetClubState(); load();
});
$('leave').addEventListener('click', async e => {
  if (!confirmTap(e.currentTarget, 'Tap again to leave this club')) return;
  const { error } = await sb.rpc('leave_club', { c: clubId });
  if (error) return say('status', error.message, 1);
  store.set('bc-club', null); clubId = null; resetClubState(); load();
});
function resetClubState() { mine = null; formFilled = false; view = null; myVote = null; hostTouched = false; }

// ---------- loading ----------
let loading = false, again = false;
async function load() {
  if (loading) { again = true; return; } loading = true;
  try { await loadInner(); } catch (e) { console.error(e); $('status').textContent = "Couldn't reach the club. Check your connection."; }
  loading = false; if (again) { again = false; load(); }
}
async function loadInner() {
  const { data: { session } } = await sb.auth.getSession();
  const code = store.get('bc-join');
  if (code && (!joinInfo || joinInfo.code !== code)) {
    const { data } = await sb.rpc('club_preview', { code });
    joinInfo = { code, club: (data || [])[0] || null };
  }
  if (!session) {
    me = null; hideAll(); header(); show('auth', true); $('status').textContent = '';
    if (code) { show('join', true); renderJoin(false); }
    return;
  }
  const uid = session.user.id;
  const [p, ms] = await Promise.all([
    sb.from('profiles').select('*').eq('id', uid).maybeSingle(),
    sb.from('memberships').select('club_id,role,status,clubs(id,name)').eq('user_id', uid),
  ]);
  me = p.data || { id: uid, name: '' };
  myClubs = (ms.data || []).filter(m => m.status !== 'removed' && m.clubs).map(m => ({ id: m.club_id, name: m.clubs.name, role: m.role, status: m.status }));
  show('auth', false); show('foot', true);
  $('whoami').textContent = `Signed in as ${me.name || session.user.email}`;

  // invite link waiting to be used
  if (code && !joinInfo.club) { store.set('bc-join', null); joinInfo = null; $('status').textContent = "That invite link isn't valid anymore. Ask the club for a new one."; }
  else if (code) {
    const mineThere = joinInfo.club && myClubs.find(c => c.id === joinInfo.club.id);
    if (mineThere) { store.set('bc-join', null); clubId = mineThere.id; store.set('bc-club', clubId); }
    else { hideAll(); show('foot', true); header(); show('join', true); renderJoin(true); $('status').textContent = ''; return; }
  }
  show('join', false);
  if (!clubId) clubId = store.get('bc-club');
  if (!myClubs.some(c => c.id === clubId)) clubId = myClubs.find(c => c.status === 'approved')?.id || myClubs[0]?.id || null;
  if (clubId) store.set('bc-club', clubId);
  mem = myClubs.find(c => c.id === clubId) || null;
  $('kick').classList.toggle('has', myClubs.length > 0);
  show('myClubs', myClubs.length > 0); show('leave', !!mem && !showClubs);

  if (!mem || showClubs) {
    show('leave', false); hideAll(); show('foot', true); show('clubs', true); club = null; cur = null; poll = null; header(); renderClubs();
    return;
  }
  show('clubs', false);
  if (mem.status !== 'approved') {
    hideAll(); show('foot', true); club = { name: mem.name }; cur = null; poll = null; header();
    show('pending', true); $('pendingH').textContent = `You asked to join ${mem.name}`;
    $('pendingText').textContent = 'A club admin needs to approve you. This page refreshes by itself.';
    $('status').textContent = ''; return;
  }
  show('pending', false);
  const [c, ps, ml, op] = await Promise.all([
    sb.from('clubs').select('*').eq('id', clubId).maybeSingle(),
    sb.from('profiles').select('*'),
    sb.from('memberships').select('*').eq('club_id', clubId),
    sb.from('polls').select('*').eq('club_id', clubId).eq('open', true).maybeSingle(),
  ]);
  club = c.data || { name: mem.name }; profiles = Object.fromEntries((ps.data || []).map(x => [x.id, x])); members = ml.data || []; poll = op.data || null;
  const [cb, rb, pb, pd, vs] = await Promise.all([
    club.current_book ? sb.from('books').select('*').eq('id', club.current_book).maybeSingle() : Promise.resolve({ data: null }),
    sb.from('books').select('*').eq('club_id', clubId).eq('revealed', true).order('created_at', { ascending: false }),
    poll ? sb.from('poll_books').select('*').eq('poll_id', poll.id).order('idx') : Promise.resolve({ data: [] }),
    poll ? sb.from('poll_dates').select('*').eq('poll_id', poll.id).order('idx') : Promise.resolve({ data: [] }),
    poll ? sb.from('votes').select('*').eq('poll_id', poll.id) : Promise.resolve({ data: [] }),
  ]);
  cur = cb.data; revealedBooks = rb.data || []; pollBooks = pb.data || []; pollDates = pd.data || []; votes = vs.data || [];
  if (cur && !cur.revealed) {
    const [sub, mr] = await Promise.all([
      sb.rpc('review_submitters', { b: cur.id }),
      sb.from('reviews').select('*').eq('book_id', cur.id).eq('user_id', me.id).maybeSingle(),
    ]);
    submitters = (sub.data || []).map(x => typeof x === 'string' ? x : x.review_submitters);
    const prevAsset = mine?.media_path; mine = mr.data || null;
    if (mine?.media_path !== prevAsset || !formFilled) fillMine();
  } else { submitters = []; mine = null; }
  $('status').textContent = '';
  if (!poll && !cur) $('status').textContent = club.host ? (club.host === me.id ? "You're the host. Start the vote for your first book below." : `Waiting for ${nameOf(club.host)} to start the vote for your first book.`) : (isAdmin() ? 'Pick a host below to get started.' : 'Waiting for an admin to pick a host.');
  header(); renderVote(); renderReading(); await renderResults(); renderHost(); renderAdmin();
}
let members = [];
const isAdmin = () => mem?.status === 'approved' && mem.role === 'admin';
setInterval(() => { if (document.visibilityState === 'visible' && me && !busy()) load(); }, 30000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && me && !busy()) load(); });
const busy = () => recorder?.state === 'recording' || [...document.querySelectorAll('input,select')].includes(document.activeElement);

function renderJoin(signedIn) {
  const c = joinInfo?.club;
  if (!c) { $('joinName').textContent = 'Invite link not found'; $('joinSub').textContent = 'This link may have been reset. Ask the club for a new one.'; show('joinGo', false); return; }
  $('joinName').textContent = `Join ${c.name}`;
  $('joinSub').textContent = signedIn ? `${c.members} ${c.members === 1 ? 'member' : 'members'}. A club admin will approve your request.` : 'Sign in or create an account below, then ask to join. A club admin will approve you.';
  show('joinGo', signedIn);
}
function renderClubs() {
  $('clubList').innerHTML = myClubs.map(c => `<button type="button" data-club="${esc(c.id)}" aria-current="${c.id === clubId}"><span>${esc(c.name)}</span><small>${c.status === 'pending' ? 'waiting for approval' : c.role === 'admin' ? 'admin' : 'member'}</small></button>`).join('');
}

// ---------- header ----------
function header() {
  const m = $('meet'); m.innerHTML = '';
  const pill = (t, v) => { const s = document.createElement('span'); s.className = 'pill'; s.textContent = t + (v ? ' ' + v : ''); m.append(s); };
  const cov = $('cover'), stk = cov.parentElement;
  const inClub = mem?.status === 'approved' && club && !showClubs;
  const b = inClub ? cur : null;
  $('kick').textContent = club?.name && !showClubs ? club.name : (me ? 'Book club' : 'Welcome');
  if (b) {
    $('bTitle').textContent = b.title; $('bAuthor').textContent = (b.revealed ? 'Takes revealed · ' : 'Now reading · ') + (b.author ? 'by ' + b.author : ''); $('bDesc').textContent = b.description || '';
    if (b.meeting_at) { pill('Meets', fmtDate(b.meeting_at)); if (!b.revealed) pill(until(b.meeting_at)); }
    if (b.rating != null) pill('★ ' + Math.round(b.rating * 100) / 100);
    if (b.host) pill('Hosted by', nameOf(b.host));
    if (safeUrl(b.link)) { const a = document.createElement('a'); a.className = 'pill'; a.href = b.link; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Goodreads ↗'; m.append(a); }
  } else {
    $('bTitle').textContent = inClub && poll ? 'What should we read next?' : inClub ? club.name : 'Book club';
    $('bAuthor').textContent = me ? '' : 'Vote on the next book, then drop a sealed take before you meet.'; $('bDesc').textContent = '';
  }
  if (inClub && poll) pill('Voting is open');
  if (inClub && club.host && club.host !== b?.host) pill(b ? 'Next host' : 'Host', nameOf(club.host));
  const url = safeUrl(b?.cover_url);
  cov.classList.toggle('hide', !url); $('stk').classList.toggle('hide', !!url); stk.classList.toggle('cov', !!url);
  if (url && cov.src !== url) cov.src = url;
}

// ---------- voting ----------
function tally() {
  const b = pollBooks.map(() => 0), d = pollDates.map(() => 0);
  for (const v of votes) { if (b[v.book_idx] !== undefined) b[v.book_idx]++; (v.date_idxs || []).forEach(i => { if (d[i] !== undefined) d[i]++; }); }
  return { b, d };
}
const best = a => a.reduce((bi, v, i) => v > a[bi] ? i : bi, 0);
const isHost = () => mem?.status === 'approved' && (mem.role === 'admin' || club?.host === me.id);
function renderVote() {
  show('vote', !!poll && mem?.status === 'approved'); if (!poll) return;
  const mv = votes.find(v => v.user_id === me.id), { b, d } = tally(), nv = votes.length, seeCounts = !!mv || isHost();
  if (myVote?.id !== poll.id) myVote = { id: poll.id, book: mv ? mv.book_idx : -1, dates: new Set(mv?.date_idxs || []) };
  const cnt = (n) => seeCounts ? `<span class="n">${n}</span><span class="bar"><i style="width:${nv ? n / nv * 100 : 0}%"></i></span>` : '<span></span>';
  $('vBooks').innerHTML = pollBooks.map((x, i) => {
    const img = safeUrl(x.cover_url);
    return `<label class="opt${img ? '' : ' nocov'}"><input type="radio" name="vb" value="${i}" ${myVote.book === i ? 'checked' : ''}>${img ? `<img src="${esc(img)}" alt="">` : ''}<span><b>${esc(x.title)}</b>${x.author ? `<small>${esc(x.author)}</small>` : ''}${x.rating != null ? `<small class="gr">${esc(ratingLine(x.rating, x.ratings_count, x.rating_source))}</small>` : ''}${x.description ? `<small class="ds">${esc(x.description)}</small>` : ''}${safeUrl(x.link) ? `<a href="${esc(x.link)}" target="_blank" rel="noopener">Goodreads ↗</a>` : ''}</span>${cnt(b[i])}</label>`;
  }).join('');
  $('vDates').innerHTML = pollDates.map((x, i) => `<label class="opt nocov"><input type="checkbox" value="${i}" ${myVote.dates.has(i) ? 'checked' : ''}><span><b>${esc(fmtDate(x.at))}</b></span>${cnt(d[i])}</label>`).join('');
  $('vSend').textContent = mv ? 'Update my vote' : 'Save my vote';
}
$('vBooks').addEventListener('change', e => { myVote.book = +e.target.value; });
$('vDates').addEventListener('change', e => { const i = +e.target.value; e.target.checked ? myVote.dates.add(i) : myVote.dates.delete(i); });
$('vSend').addEventListener('click', async () => {
  if (!poll) return;
  if (myVote.book < 0) return say('vMsg', 'Pick a book.', 1);
  if (!myVote.dates.size) return say('vMsg', 'Check at least one date you can make.', 1);
  $('vSend').disabled = true;
  const { error } = await sb.from('votes').upsert({ poll_id: poll.id, user_id: me.id, book_idx: myVote.book, date_idxs: [...myVote.dates].sort(), updated_at: new Date().toISOString() });
  say('vMsg', error ? "Couldn't save your vote. Voting may have just closed." : 'Vote saved.', !!error);
  $('vSend').disabled = false; load();
});

// ---------- reading + review ----------
function renderReading() {
  const on = !!cur && !cur.revealed && mem?.status === 'approved';
  show('sealed', on); show('form', on); if (!on) return;
  const n = submitters.length;
  $('sealedText').textContent = n ? `${n} ${n === 1 ? 'take is' : 'takes are'} sealed until after the meeting.` : "No takes yet. Everyone's ratings stay sealed until after the meeting.";
  $('who').innerHTML = submitters.map(i => `<span>${esc(nameOf(i))}</span>`).join('');
  $('formH').textContent = mine ? 'Your take is in' : 'Your take';
  $('formSub').textContent = mine ? 'You can replace it until the host reveals everyone\'s takes. Only you can hear it for now.' : 'Rate the book and explain why in a voice note or short video. Nobody sees it until the host reveals everyone\'s takes after the meeting.';
  $('send').textContent = mine ? 'Replace my take' : 'Submit my take';
}
const parseR = () => { if ($('rDnf').checked) return 'dnf'; const s = $('rNum').value.trim().replace(',', '.'); if (!s) return null; const n = Number(s); return Number.isFinite(n) && n >= 0 && n <= 5 ? n : NaN; };
const paint = () => { const r = parseR(); $('rFill').style.width = (isNum(r) ? r / 5 * 100 : 0) + '%'; $('rNum').disabled = $('rDnf').checked; };
$('rNum').addEventListener('input', paint); $('rDnf').addEventListener('change', paint);
const setKind = k => { kind = k; document.querySelectorAll('#kTabs button').forEach(b => b.setAttribute('aria-pressed', b.dataset.k === k)); document.querySelectorAll('[data-p]').forEach(p => p.classList.toggle('hide', p.dataset.p !== k)); };
$('kTabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setKind(b.dataset.k); });

const mediaEl = (k, src) => { const el = document.createElement(k === 'voice' ? 'audio' : 'video'); el.controls = true; el.playsInline = true; el.preload = 'metadata'; el.src = src; return el; };
function preview(k, blob, label) {
  const box = $(k === 'voice' ? 'vPrev' : 'xPrev'); box.textContent = ''; if (!blob) return;
  box.append(mediaEl(k, URL.createObjectURL(blob)));
  const n = document.createElement('div'); n.className = 'msg'; n.textContent = label || (blob.size / 1048576).toFixed(1) + ' MB'; box.append(n);
}
let formFilled = false;
async function fillMine() {
  formFilled = true;
  $('rDnf').checked = !!mine?.dnf; $('rNum').value = mine && !mine.dnf && mine.rating != null ? String(+mine.rating) : ''; paint();
  picked = { voice: null, video: null }; $('vFile').value = ''; $('xFile').value = '';
  for (const k of ['voice', 'video']) $(k === 'voice' ? 'vPrev' : 'xPrev').textContent = '';
  setKind(mine?.kind || 'voice');
  if (mine?.media_path) {
    const { data } = await sb.storage.from('takes').createSignedUrl(mine.media_path, 3600);
    if (data?.signedUrl) { const box = $(mine.kind === 'voice' ? 'vPrev' : 'xPrev'); box.textContent = ''; box.append(mediaEl(mine.kind, data.signedUrl)); }
  }
}
const MAX = 50 * 1048576;
for (const [id, k] of [['vFile', 'voice'], ['xFile', 'video']]) $(id).addEventListener('change', e => {
  const f = e.target.files[0]; say('sendMsg', '');
  if (f && f.size > MAX) { say('sendMsg', 'That file is over 50 MB. Try a shorter recording.', 1); e.target.value = ''; return; }
  if (f) { picked[k] = f; preview(k, f, f.name); }
});

// in-app voice recording
let recorder = null, chunks = [], recStart = 0, recTimer = null;
$('recBtn').addEventListener('click', async () => {
  if (recorder?.state === 'recording') { recorder.stop(); return; }
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return say('sendMsg', "This browser can't record here. Upload a voice memo instead.", 1);
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg'].find(t => MediaRecorder.isTypeSupported(t)) || '';
    recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined); chunks = [];
    recorder.ondataavailable = e => e.data.size && chunks.push(e.data);
    recorder.onstop = () => {
      stream.getTracks().forEach(t => t.stop()); clearInterval(recTimer);
      $('recBtn').classList.remove('on'); $('recLbl').textContent = 'Record again';
      const mt = (recorder.mimeType || type || 'audio/webm').split(';')[0];
      const blob = new Blob(chunks, { type: mt });
      const ext = mt.includes('mp4') ? 'm4a' : mt.includes('ogg') ? 'ogg' : 'webm';
      picked.voice = new File([blob], `voice.${ext}`, { type: mt });
      preview('voice', picked.voice, `Recorded ${$('recTime').textContent}`);
    };
    recorder.start(); recStart = Date.now();
    $('recBtn').classList.add('on'); $('recLbl').textContent = 'Stop';
    recTimer = setInterval(() => { const s = Math.floor((Date.now() - recStart) / 1000); $('recTime').textContent = `${Math.floor(s / 60)}:${pad(s % 60)}`; if (s >= 600) recorder.stop(); }, 250);
  } catch { say('sendMsg', "Couldn't use the microphone. Allow it in your settings, or upload a voice memo.", 1); }
});

$('send').addEventListener('click', async () => {
  if (!cur || cur.revealed) return;
  const r = parseR();
  if (r === null) return say('sendMsg', 'Enter a rating from 0 to 5, or mark it Did not finish.', 1);
  if (Number.isNaN(r)) return say('sendMsg', 'Ratings go from 0 to 5, like 3 or 4.25.', 1);
  const f = picked[kind], keep = !f && mine?.kind === kind && mine.media_path;
  if (!f && !keep) return say('sendMsg', `Add your ${kind === 'voice' ? 'voice note' : 'video'} first.`, 1);
  $('send').disabled = true;
  try {
    let path = keep ? mine.media_path : null;
    if (f) {
      say('sendMsg', 'Uploading…');
      const ext = (f.name.split('.').pop() || (kind === 'voice' ? 'webm' : 'mp4')).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5) || 'bin';
      path = `${cur.id}/${me.id}/${Date.now()}.${ext}`;
      const ct = f.type || (kind === 'voice' ? 'audio/mp4' : 'video/mp4');
      const { error } = await sb.storage.from('takes').upload(path, f, { contentType: ct, upsert: false });
      if (error) throw new Error(/size|large/i.test(error.message) ? 'That file is too large. Try a shorter recording.' : "The upload didn't go through. Try again.");
    }
    say('sendMsg', 'Saving…');
    const old = mine?.media_path;
    const { error } = await sb.from('reviews').upsert({ book_id: cur.id, user_id: me.id, rating: r === 'dnf' ? null : r, dnf: r === 'dnf', kind, media_path: path, updated_at: new Date().toISOString() });
    if (error) throw new Error("Couldn't save your take. Reviews may have just been revealed.");
    if (old && old !== path) await sb.storage.from('takes').remove([old]);
    say('sendMsg', 'Saved. See you at book club!');
    mine = null; formFilled = false; await load();
  } catch (err) { say('sendMsg', err.message, 1); }
  $('send').disabled = false;
});

// ---------- results ----------
async function renderResults() {
  if (!revealedBooks.length || mem?.status !== 'approved') { show('results', false); return; }
  if (!view || !revealedBooks.some(b => b.id === view)) view = revealedBooks[0].id;
  show('results', true);
  $('past').innerHTML = revealedBooks.length > 1 ? revealedBooks.map(b => `<button type="button" data-b="${esc(b.id)}" aria-pressed="${b.id === view}">${esc(b.title)}</button>`).join('') : '';
  const b = revealedBooks.find(x => x.id === view);
  $('resH').textContent = `The verdict on ${b.title}`;
  const { data: rs0 } = await sb.from('reviews').select('*').eq('book_id', view);
  const rs = rs0 || [];
  if (!rs.length) { $('avg').innerHTML = '<span class="sub">No takes were posted for this book.</span>'; $('dist').innerHTML = ''; $('revs').innerHTML = ''; return; }
  const nums = rs.filter(r => !r.dnf && r.rating != null).map(r => ({ ...r, rating: +r.rating })), dnf = rs.length - nums.length;
  const a = nums.length ? nums.reduce((s, r) => s + r.rating, 0) / nums.length : null;
  $('avg').innerHTML = `<b>${a === null ? 'DNF' : Math.round(a * 100) / 100}</b><span>${a === null ? '' : `average from ${nums.length} ${nums.length === 1 ? 'rating' : 'ratings'}`}${dnf ? `${a === null ? '' : ' · '}${dnf} did not finish` : ''}</span>`;
  const bk = [['4–5', r => r >= 4], ['3–4', r => r >= 3 && r < 4], ['2–3', r => r >= 2 && r < 3], ['1–2', r => r >= 1 && r < 2], ['0–1', r => r < 1]];
  $('dist').innerHTML = [...bk.map(([l, f]) => [l, nums.filter(r => f(r.rating)).length]), ['DNF', dnf]].map(([l, c]) => `<div><span>${l}</span><em><i style="width:${c / rs.length * 100}%"></i></em><span>${c}</span></div>`).join('');
  const { data: urls } = await sb.storage.from('takes').createSignedUrls(rs.map(r => r.media_path), 3600);
  const urlOf = Object.fromEntries((urls || []).map(u => [u.path, u.signedUrl]));
  const sorted = [...nums.sort((x, y) => y.rating - x.rating), ...rs.filter(r => r.dnf || r.rating == null)];
  $('revs').innerHTML = sorted.map(r => {
    const u = urlOf[r.media_path];
    const media = u ? (r.kind === 'voice' ? `<audio controls preload="metadata" src="${esc(u)}"></audio>` : `<video controls playsinline preload="metadata" src="${esc(u)}"></video>`) : '<p class="sub">Recording unavailable.</p>';
    const score = r.dnf ? '<span class="st">Did not finish</span>' : `<span class="st" aria-label="${esc(r.rating)} out of 5">${esc(r.rating)} ${meter(r.rating)}</span>`;
    return `<article class="r"><header><h3>${esc(nameOf(r.user_id))}</h3>${score}</header>${media}</article>`;
  }).join('');
}
$('past').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { view = b.dataset.b; renderResults(); } });

// ---------- calendars ----------
const times = []; for (let h = 8; h <= 22; h++) for (const mm of [0, 30]) { if (h === 22 && mm) break; times.push(`${pad(h)}:${pad(mm)}`); }
const tLabel = t => new Date(`2000-01-01T${t}`).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const tOpts = sel => times.map(t => `<option value="${t}" ${t === sel ? 'selected' : ''}>${tLabel(t)}</option>`).join('');
const dayLabel = k => new Date(k + 'T12:00').toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
const localISO = (day, time) => new Date(`${day}T${time}`).toISOString();
function makeCal(el, { multi, max, get, set }) {
  let m = new Date(); m.setDate(1);
  const draw = () => {
    const y = m.getFullYear(), mo = m.getMonth(), first = new Date(y, mo, 1).getDay(), n = new Date(y, mo + 1, 0).getDate(), t = new Date(); t.setHours(0, 0, 0, 0);
    const tk = `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`, sel = new Set(get());
    let h = `<div class="calh"><button type="button" data-nav="-1" aria-label="Previous month">‹</button><b>${m.toLocaleString([], { month: 'long', year: 'numeric' })}</b><button type="button" data-nav="1" aria-label="Next month">›</button></div><div class="calg">` + ['S', 'M', 'T', 'W', 'T', 'F', 'S'].map(d => `<span>${d}</span>`).join('') + '<span></span>'.repeat(first);
    for (let d = 1; d <= n; d++) { const k = `${y}-${pad(mo + 1)}-${pad(d)}`; h += `<button type="button" data-d="${k}" class="${k === tk ? 'today' : ''}" ${new Date(y, mo, d) < t ? 'disabled' : ''} aria-pressed="${sel.has(k)}" aria-label="${dayLabel(k)}">${d}</button>`; }
    el.innerHTML = h + '</div>';
  };
  el.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.nav) { m.setMonth(m.getMonth() + +b.dataset.nav); draw(); return; }
    const k = b.dataset.d; let s = get();
    if (multi) s = s.includes(k) ? s.filter(x => x !== k) : s.length >= max ? s : [...s, k].sort(); else s = [k];
    set(s); draw();
  });
  draw();
  return { draw, goto: k => { if (k) m = new Date(+k.slice(0, 4), +k.slice(5, 7) - 1, 1); draw(); } };
}
let pollDays = [];
const renderChips = () => { $('pChips').innerHTML = pollDays.map((x, i) => `<div class="chip"><b>${esc(dayLabel(x.day))}</b><select data-ti="${i}" aria-label="Time for ${esc(dayLabel(x.day))}">${tOpts(x.time)}</select><button type="button" data-rmd="${i}" aria-label="Remove date">×</button></div>`).join(''); };
const pCal = makeCal($('pCal'), { multi: true, max: 4, get: () => pollDays.map(x => x.day), set: s => { pollDays = s.map(d => pollDays.find(x => x.day === d) || { day: d, time: '19:00' }); renderChips(); } });
$('pChips').addEventListener('change', e => { const i = e.target.dataset.ti; if (i !== undefined) pollDays[i].time = e.target.value; });
$('pChips').addEventListener('click', e => { const i = e.target.dataset.rmd; if (i !== undefined) { pollDays.splice(+i, 1); renderChips(); pCal.draw(); } });
let hostDay = '', hostTouched = false;
$('hTime').innerHTML = tOpts('19:00');
const hCal = makeCal($('hCal'), { multi: false, get: () => hostDay ? [hostDay] : [], set: s => { hostDay = s[0]; hostTouched = true; } });
$('hTime').addEventListener('change', () => { hostTouched = true; });

// ---------- book lookup (Open Library + Google Books) ----------
const pMeta = [{}, {}, {}, {}];
$('pBooks').innerHTML = [0, 1, 2, 3].map(i => `<section class="prow"><b>Book ${i + 1}${i < 2 ? '' : ' (optional)'}</b>
<span class="gl"><input type="search" id="pq${i}" placeholder="Goodreads link or title" aria-label="Goodreads link or title for book ${i + 1}" autocomplete="off"><button type="button" class="btnB" data-find="${i}">Find</button></span>
<div class="hits" id="ph${i}"></div>
<span class="g2"><label>Title<input type="text" id="pt${i}" autocomplete="off"></label><label>Author<input type="text" id="pa${i}" autocomplete="off"></label></span>
<div class="gd" id="pi${i}"></div></section>`).join('');
const grRe = /^https:\/\/(?:www\.|m\.)?goodreads\.com\/(?:en\/)?book\/show\/\d+(?:[.-]([\w.%-]+))?/i;
const clean = h => { const t = new DOMParser().parseFromString(String(h || ''), 'text/html').body.textContent.replace(/\s+/g, ' ').trim(); return t.length > 420 ? t.slice(0, t.lastIndexOf(' ', 410)) + '…' : t; };
const httpsify = u => u ? String(u).replace(/^http:/, 'https:') : '';
const lookups = {};
async function search(q) {
  const g = grRe.exec(q); let term = q.trim();
  if (g) term = g[1] ? decodeURIComponent(g[1]).replace(/[._-]+/g, ' ') : '';
  if (!term || /^https?:/i.test(term)) throw new Error('Paste a Goodreads book link or type a title.');
  const [gb, ol] = await Promise.allSettled([
    fetch('https://www.googleapis.com/books/v1/volumes?maxResults=5&printType=books&q=' + encodeURIComponent(term)).then(r => r.json()),
    fetch('https://openlibrary.org/search.json?limit=5&fields=key,title,author_name,ratings_average,ratings_count,cover_i&q=' + encodeURIComponent(term)).then(r => r.json()),
  ]);
  const olDocs = ol.status === 'fulfilled' ? ol.value.docs || [] : [];
  const out = [];
  if (gb.status === 'fulfilled') for (const it of gb.value.items || []) {
    const v = it.volumeInfo || {};
    out.push({ title: v.title + (v.subtitle ? ': ' + v.subtitle : ''), author: (v.authors || []).join(', '), description: clean(v.description), rating: v.averageRating ?? null, ratings_count: v.ratingsCount ?? null, rating_source: v.averageRating != null ? 'Google Books' : null, cover_url: httpsify(v.imageLinks?.thumbnail) });
  }
  // Fill missing ratings and covers from Open Library, or use it alone.
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const o of out) {
    const hit = olDocs.find(d => norm(d.title) && norm(o.title).startsWith(norm(d.title)));
    if (hit && o.rating == null && hit.ratings_average) { o.rating = Math.round(hit.ratings_average * 100) / 100; o.ratings_count = hit.ratings_count || null; o.rating_source = 'Open Library'; }
    if (hit && !o.cover_url && hit.cover_i) o.cover_url = `https://covers.openlibrary.org/b/id/${hit.cover_i}-M.jpg`;
  }
  if (!out.length) for (const d of olDocs) out.push({ title: d.title, author: (d.author_name || []).join(', '), description: '', rating: d.ratings_average ? Math.round(d.ratings_average * 100) / 100 : null, ratings_count: d.ratings_count || null, rating_source: d.ratings_average ? 'Open Library' : null, cover_url: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg` : '', olKey: d.key });
  return out.slice(0, 5);
}
function renderGd(i) {
  const m = pMeta[i], g = $('pi' + i); g.textContent = '';
  if (!m.title) return;
  if (safeUrl(m.cover_url)) { const im = document.createElement('img'); im.src = m.cover_url; im.alt = ''; g.append(im); }
  const d = document.createElement('div');
  const l = ratingLine(m.rating, m.ratings_count, m.rating_source); if (l) { const s = document.createElement('strong'); s.textContent = l; d.append(s); }
  if (m.description) { const p = document.createElement('p'); p.textContent = m.description; d.append(p); }
  g.append(d);
}
$('pBooks').addEventListener('click', async e => {
  const fi = e.target.closest('[data-find]')?.dataset.find, pick = e.target.closest('[data-pick]');
  if (fi !== undefined) {
    const q = $('pq' + fi).value, box = $('ph' + fi), btn = e.target.closest('button');
    btn.disabled = true; box.innerHTML = '<span>Searching…</span>';
    try {
      const res = await search(q); lookups[fi] = { res, link: grRe.test(q.trim()) ? q.trim().slice(0, 400) : null };
      box.innerHTML = res.length ? res.map((r, j) => `<button type="button" data-pick="${fi}:${j}">${safeUrl(r.cover_url) ? `<img src="${esc(r.cover_url)}" alt="">` : ''}<span><b>${esc(r.title)}</b><br><small>${esc(r.author)}</small></span></button>`).join('') : '<span>No matches. Try the title and author, or type them in below.</span>';
    } catch (err) { box.textContent = err.message || "Couldn't search right now. Type the title and author below."; }
    btn.disabled = false;
  } else if (pick) {
    const [i, j] = pick.dataset.pick.split(':').map(Number), r = lookups[i].res[j];
    if (r.olKey && !r.description) { try { const w = await fetch(`https://openlibrary.org${r.olKey}.json`).then(x => x.json()); r.description = clean(typeof w.description === 'string' ? w.description : w.description?.value); } catch { } }
    pMeta[i] = { ...r, link: lookups[i].link };
    $('pt' + i).value = r.title.slice(0, 200); $('pa' + i).value = (r.author || '').slice(0, 200);
    $('ph' + i).innerHTML = ''; renderGd(i);
  }
});

// ---------- host ----------
async function rpc(name, args, msgId, okText) {
  const { data, error } = await sb.rpc(name, args);
  if (error) { say(msgId, error.message || "Couldn't do that. Try again.", 1); return null; }
  if (okText) say(msgId, okText); await load(); return data ?? true;
}
function renderHost() {
  show('hostP', isHost()); if (!isHost()) return;
  $('hostSub').textContent = club?.host === me.id ? "You're hosting. Run the vote, then reveal the takes after you meet." : 'As an admin you can step in for the host here.';
  show('hEnd', !!poll); show('hPoll', !poll); show('hReveal', !!cur && !cur.revealed);
  if (poll) {
    const { b, d } = tally(), bi = best(b), di = best(d);
    $('hLead').textContent = `${votes.length} ${votes.length === 1 ? 'vote' : 'votes'} so far. Leading: ${pollBooks[bi]?.title || '—'} (${b[bi] || 0}) on ${fmtDate(pollDates[di]?.at)} (${d[di] || 0} can make it).`;
  }
  if (cur && !hostTouched && cur.meeting_at) {
    const dt = new Date(cur.meeting_at); hostDay = `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
    const t = `${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
    if (!times.includes(t) && !$('hTime').querySelector(`option[value="${t}"]`)) $('hTime').insertAdjacentHTML('beforeend', `<option value="${t}">${tLabel(t)}</option>`);
    $('hTime').value = t; hCal.goto(hostDay);
  }
}
$('saveDate').addEventListener('click', async () => {
  if (!hostDay) return say('revMsg', 'Pick a date on the calendar.', 1);
  if (await rpc('set_meeting', { b: cur.id, at: localISO(hostDay, $('hTime').value) }, 'revMsg', 'Meeting time updated.')) hostTouched = false;
});
const confirmTap = (btn, text) => { if (btn.dataset.sure === '1') { delete btn.dataset.sure; btn.textContent = btn.dataset.orig; return true; } btn.dataset.orig = btn.textContent; btn.dataset.sure = '1'; btn.textContent = text; setTimeout(() => { if (btn.dataset.sure) { delete btn.dataset.sure; btn.textContent = btn.dataset.orig; } }, 5000); return false; };
$('reveal').addEventListener('click', e => { if (confirmTap(e.currentTarget, 'Tap again to reveal to everyone')) rpc('reveal_book', { b: cur.id }, 'revMsg', 'Revealed! Everyone can see the takes now.'); });
$('endVote').addEventListener('click', e => { if (confirmTap(e.currentTarget, 'Tap again to close voting')) rpc('end_poll', { p: poll.id }, 'endMsg', 'Voting closed. The winner is now the current book.'); });
$('cancelVote').addEventListener('click', e => { if (confirmTap(e.currentTarget, 'Tap again to cancel the vote')) rpc('cancel_poll', { p: poll.id }, 'endMsg', 'Vote cancelled.'); });
$('startVote').addEventListener('click', async () => {
  const books = [0, 1, 2, 3].map(i => {
    const title = $('pt' + i).value.trim(); if (!title) return null;
    const m = pMeta[i].title === title ? pMeta[i] : {};
    const q = $('pq' + i).value.trim();
    return { title, author: $('pa' + i).value.trim(), description: m.description || '', rating: m.rating ?? '', ratings_count: m.ratings_count ?? '', rating_source: m.rating_source || '', link: grRe.test(q) ? q : (m.link || ''), cover_url: safeUrl(m.cover_url) };
  }).filter(Boolean);
  if (books.length < 2) return say('pollMsg', 'Add at least 2 books.', 1);
  if (!pollDays.length) return say('pollMsg', 'Pick at least 1 date on the calendar.', 1);
  const ok = await rpc('create_poll', { c: clubId, p_books: books, p_dates: pollDays.map(x => localISO(x.day, x.time)) }, 'pollMsg', 'Voting is open!');
  if (ok) { for (const i of [0, 1, 2, 3]) { ['pq', 'pt', 'pa'].forEach(p => $(p + i).value = ''); pMeta[i] = {}; $('pi' + i).textContent = ''; $('ph' + i).textContent = ''; } pollDays = []; renderChips(); pCal.draw(); }
});

// ---------- admin ----------
function renderAdmin() {
  show('adminP', isAdmin()); if (!isAdmin()) return;
  $('inviteUrl').textContent = inviteUrl(club.invite_code);
  if (document.activeElement !== $('clubName')) $('clubName').value = club.name || '';
  const nm = id => profiles[id]?.name || 'No name';
  const pend = members.filter(m => m.status === 'pending'), ok = members.filter(m => m.status === 'approved').sort((a, b) => nm(a.user_id).localeCompare(nm(b.user_id)));
  $('reqH').textContent = pend.length ? `Requests to join (${pend.length})` : 'Requests to join';
  $('reqs').innerHTML = pend.length ? pend.map(m => `<div><b>${esc(nm(m.user_id))}</b><span class="row"><button class="btnA" data-ok="${esc(m.user_id)}">Approve</button><button class="btnC" data-no="${esc(m.user_id)}">Decline</button></span></div>`).join('') : '<p>No pending requests. Share the invite link above to add people.</p>';
  $('mems').innerHTML = ok.map(m => `<div><span>${esc(nm(m.user_id))}${m.role === 'admin' ? '<span class="tag">admin</span>' : ''}${club.host === m.user_id ? '<span class="tag">host</span>' : ''}</span><span class="row">${m.role === 'admin' ? `<button class="btnC" data-role="member" data-u="${esc(m.user_id)}">Remove admin</button>` : `<button class="btnB" data-role="admin" data-u="${esc(m.user_id)}">Make admin</button>`}${m.user_id === me.id ? '' : `<button class="btnC" data-rm="${esc(m.user_id)}">Remove</button>`}</span></div>`).join('');
  const sel = $('hostSel');
  if (document.activeElement !== sel) { const keep = sel.value || club.host || ''; sel.innerHTML = ok.map(m => `<option value="${esc(m.user_id)}">${esc(nm(m.user_id))}${club.host === m.user_id ? ' (current)' : ''}</option>`).join(''); if (ok.some(m => m.user_id === keep)) sel.value = keep; }
}
$('reqs').addEventListener('click', e => {
  const ok = e.target.dataset.ok, no = e.target.dataset.no;
  if (ok) rpc('set_membership', { c: clubId, target: ok, new_status: 'approved', new_role: 'member' }, 'admMsg', 'Approved.');
  if (no) rpc('set_membership', { c: clubId, target: no, new_status: 'removed', new_role: 'member' }, 'admMsg', 'Declined.');
});
$('mems').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.rm && confirmTap(b, 'Tap to confirm')) rpc('set_membership', { c: clubId, target: b.dataset.rm, new_status: 'removed', new_role: 'member' }, 'admMsg', 'Removed.');
  if (b.dataset.role) rpc('set_membership', { c: clubId, target: b.dataset.u, new_status: 'approved', new_role: b.dataset.role }, 'admMsg', b.dataset.role === 'admin' ? 'They\'re an admin now.' : 'Admin removed.');
});
$('setHost').addEventListener('click', () => { const u = $('hostSel').value; if (u) rpc('set_host', { c: clubId, target: u }, 'hostMsg', 'Host set.'); });
$('copyLink').addEventListener('click', async () => { try { await navigator.clipboard.writeText(inviteUrl(club.invite_code)); say('linkMsg', 'Link copied.'); } catch { say('linkMsg', 'Press and hold the link above to copy it.', 1); } });
$('shareLink').addEventListener('click', async () => {
  const url = inviteUrl(club.invite_code);
  if (navigator.share) { try { await navigator.share({ title: club.name, text: `Join ${club.name} on Book club`, url }); } catch { } }
  else { try { await navigator.clipboard.writeText(url); say('linkMsg', 'Link copied. Paste it in your group chat.'); } catch { say('linkMsg', 'Press and hold the link above to copy it.', 1); } }
});
$('resetLink').addEventListener('click', e => { if (confirmTap(e.currentTarget, 'Tap again: the old link stops working')) rpc('reset_invite', { c: clubId }, 'linkMsg', 'New link made. The old one no longer works.'); });
$('renameGo').addEventListener('click', () => { const n = $('clubName').value.trim(); if (n) rpc('rename_club', { c: clubId, p_name: n.slice(0, 80) }, 'renMsg', 'Renamed.'); });

// ---------- install prompt ----------
let deferred = null;
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const dismissed = () => { try { return localStorage.getItem('bc-install-no') === '1'; } catch { return false; } };
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; if (!dismissed()) { $('installText').textContent = 'Add Book club to your Home Screen so it opens like an app.'; show('installGo', true); show('install', true); } });
if (!standalone && !dismissed() && /iphone|ipad|ipod/i.test(navigator.userAgent)) {
  setTimeout(() => { $('installText').textContent = 'Add Book club to your Home Screen: tap Share, then "Add to Home Screen".'; show('installGo', false); show('install', true); }, 2500);
}
$('installGo').addEventListener('click', async () => { show('install', false); if (deferred) { deferred.prompt(); deferred = null; } });
$('installNo').addEventListener('click', () => { show('install', false); try { localStorage.setItem('bc-install-no', '1'); } catch { } });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
