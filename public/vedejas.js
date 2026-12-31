import {
  $, h, api, act, toast, connect, timeLeft, formatTime, beep, wordsText, pointsText, ROOM, roomText,
} from '/bendra.js';

document.title = `Šarados: ${roomText(ROOM)}, vedėjas`;
$('#kambarys').textContent = roomText(ROOM);
$('#keistiZodzius').href = `/temos?kambarys=${ROOM}`;

let state = null;
let topics = [];
let formReady = false;

// ---------- Pasiruošimas ----------
const TIMES = [['0', 'Be laikmačio'], ['30', '30 s'], ['60', '1 min'], ['90', '1,5 min'], ['120', '2 min'], ['kita', 'Kita']];
const COUNTS = [['1', '1'], ['2', '2'], ['3', '3'], ['5', '5'], ['0', 'Be ribos']];
const SCOPES = [['word', 'Kiekvienam žodžiui'], ['turn', 'Visam ėjimui']];

const chips = (box, name, options, value) => $(box).replaceChildren(...options.map(([v, text]) => h('label', {},
  h('input', { type: 'radio', name, value: v, checked: v === value }), h('span', {}, text))));
const picked = (name) => $(`input[name=${name}]:checked`)?.value;

function buildForm(s) {
  const time = !s.timer ? '0' : TIMES.some(([v]) => v === String(s.seconds)) ? String(s.seconds) : 'kita';
  chips('#laikoPasirinkimai', 'laikas', TIMES, time);
  if (time === 'kita') $('#sekundes').value = s.seconds;
  chips('#zodziuPasirinkimai', 'zodziai', COUNTS, String(s.wordsPerTurn));
  chips('#apimtiesPasirinkimai', 'apimtis', SCOPES, s.timerScope);
  chips('#ratuPasirinkimai', 'ratai', COUNTS, String(s.rounds));

  const groups = Map.groupBy ? Map.groupBy(topics, (t) => t.group) : topics.reduce((m, t) => m.set(t.group, [...(m.get(t.group) || []), t]), new Map());
  $('#temos').replaceChildren(...[...groups].map(([group, list]) => h('div', { className: 'grupe' },
    h('div', { className: 'eilute' }, h('h3', {}, group)),
    h('div', { className: 'zetonai' }, list.map((t) => h('label', { title: wordsText(t.words.length) },
      h('input', { type: 'checkbox', name: 'tema', value: t.id, checked: s.topicIds.includes(t.id) }), h('span', {}, t.name)))))));
  updateForm();
}
const topicBoxes = () => [...document.querySelectorAll('input[name=tema]')];
function updateForm() {
  $('#kitasLaikas').hidden = picked('laikas') !== 'kita';
  $('#laikoApimtis').hidden = picked('laikas') === '0' || picked('zodziai') === '1';
  $('#visos').textContent = topicBoxes().every((b) => b.checked) ? 'Atžymėti visas' : 'Pažymėti visas';
}
function readForm() {
  const time = picked('laikas');
  return {
    topicIds: topicBoxes().filter((b) => b.checked).map((b) => b.value),
    timer: time !== '0',
    seconds: time === '0' ? 60 : Number(time === 'kita' ? $('#sekundes').value : time),
    timerScope: picked('apimtis'),
    wordsPerTurn: Number(picked('zodziai')),
    rounds: Number(picked('ratai')),
  };
}
const formChanged = () => { updateForm(); act('settings', { settings: readForm() }); };
$('#nustatymai').addEventListener('change', formChanged);
$('#nustatymai').addEventListener('submit', (e) => e.preventDefault());
$('#temos').addEventListener('change', formChanged);
$('#visos').addEventListener('click', () => {
  const on = !topicBoxes().every((b) => b.checked);
  topicBoxes().forEach((b) => { b.checked = on; });
  formChanged();
});
$('#pradeti').addEventListener('click', () => act('start', { settings: readForm() }));

for (const [form, input] of [['#pridetiZaideja', '#vardas'], ['#pridetiZaideja2', '#vardas2']]) {
  $(form).addEventListener('submit', async (e) => {
    e.preventDefault();
    if (await act('addPlayer', { name: $(input).value })) $(input).value = '';
    $(input).focus();
  });
}

function renderLobby() {
  if (!formReady) { buildForm(state.settings); formReady = true; }
  $('#ekranoBusena').textContent = state.screens
    ? 'Žodžių ekranas prijungtas'
    : `Kitame kompiuteryje atidaryk ${location.host}/${ROOM}/ekranas`;
  $('#zaidejai').replaceChildren(...(state.players.length
    ? state.players.map((p) => h('li', {}, p.name,
      h('button', { className: 'tylus', title: `Pašalinti: ${p.name}`, onclick: () => act('removePlayer', { id: p.id }) }, 'Pašalinti')))
    : [h('li', { className: 'muted' }, 'Pridėk bent du žaidėjus.')]));
}

// ---------- Žaidimas ----------
const button = (text, className, onclick) => h('button', { className, onclick }, text);
const wordAct = (type, data = {}) => { const { wordId } = state; return () => act(type, { wordId, ...data }); };
const RESULTS = { yes: ['Atliko', 'taip'], no: ['Neatliko', 'ne'], skip: ['Praleista', ''] };

function turnSummary() {
  const turn = state.history.filter((x) => x.turn === state.lastTurn);
  if (!turn.length) return null;
  const score = turn.filter((x) => x.result === 'yes').length;
  return h('p', {}, `Praėjęs ėjimas: ${turn[0].playerName}, ${pointsText(score)} (${turn.map((x) => `${x.word} ${x.result === 'yes' ? '✓' : '✗'}`).join(', ')})`);
}

function middle() {
  const current = state.players.find((p) => p.id === state.currentId);
  if (state.phase === 'finished') {
    const ranked = [...state.players].sort((a, b) => b.score - a.score);
    const top = ranked[0]?.score;
    return [
      h('h1', { className: 'vaidina' }, 'Žaidimas baigtas'),
      h('ol', { className: 'nugaletojai' }, ranked.map((p) => h('li', { className: top > 0 && p.score === top ? 'pirmas' : '' },
        h('span', {}, `${1 + ranked.filter((x) => x.score > p.score).length}. ${p.name}`), h('span', {}, pointsText(p.score))))),
      button('Naujas žaidimas', 'pagrindinis didelis', () => act('newGame')),
    ];
  }
  if (state.phase === 'ready') {
    return [
      h('p', {}, 'Dabar vaidina'),
      h('h1', { className: 'vaidina' }, current?.name || ''),
      button('Pradėti ėjimą', 'pagrindinis didelis', () => act('startTurn')),
      state.screens ? null : h('p', {}, h('b', {}, `Žodžių ekranas neprijungtas. Kitame kompiuteryje atidaryk ${location.host}/${ROOM}/ekranas`)),
      turnSummary(),
    ].filter(Boolean);
  }
  const { settings: s } = state;
  const acting = state.phase === 'acting';
  return [
    h('h1', { className: 'vaidina' }, current?.name || ''),
    s.timer && !state.revealed ? h('div', { className: 'laikas', id: 'laikas', role: 'timer' }) : null,
    state.timeUp && !state.revealed ? h('h2', {}, 'Laikas baigėsi!') : null,
    state.revealed ? h('div', { className: 'zodis' }, state.word) : h('p', {}, `Tema: ${state.topic}`),
    h('div', { className: 'veiksmai' },
      button('Atliko +1', 'taip didelis', wordAct('judge', { ok: true })),
      button('Neatliko', 'ne didelis', wordAct('judge', { ok: false }))),
    h('div', { className: 'veiksmai' },
      state.revealed ? null : button('Rodyti žodį', '', wordAct('reveal')),
      acting ? button('Kitas žodis', '', wordAct('skip')) : null,
      acting && s.timer ? button(state.paused ? 'Tęsti' : 'Pauzė', '', () => act('pause')) : null,
      s.wordsPerTurn !== 1 ? button('Baigti ėjimą', '', wordAct('endTurn')) : null),
  ].filter(Boolean);
}

function progress() {
  const { settings: s } = state;
  const p = state.players.find((x) => x.id === state.currentId);
  if (!p) return '';
  const parts = [`Ėjimas ${p.turns + 1}${s.rounds ? ` iš ${s.rounds}` : ''}`];
  if (state.phase !== 'ready' && s.wordsPerTurn !== 1) parts.push(`žodis ${state.wordsDone + 1}${s.wordsPerTurn ? ` iš ${s.wordsPerTurn}` : ''}`);
  if (state.reshuffled) parts.push('visi žodžiai jau buvo, todėl jie kartojasi');
  return parts.join(', ');
}

function renderGame() {
  $('#eiga').textContent = [roomText(ROOM), progress()].filter(Boolean).join('. ');
  $('#baigti').hidden = state.phase === 'finished';
  $('#pridetiZaideja2').hidden = state.phase === 'finished';
  $('#vidurys').replaceChildren(...middle());

  const ranked = [...state.players].sort((a, b) => b.score - a.score);
  $('#taskai').replaceChildren(...ranked.map((p) => h('li', { className: p.id === state.currentId ? 'dabar' : '' },
    h('span', {}, p.name),
    state.phase !== 'ready' ? h('i') : h('div', { className: 'eilute' },
      p.id === state.currentId ? null
        : h('button', { title: `Dabar vaidins ${p.name}`, onclick: () => act('pickPlayer', { id: p.id }) }, 'Vaidins'),
      h('button', {
        className: 'tylus', title: `Pašalinti: ${p.name}`, 'aria-label': `Pašalinti: ${p.name}`,
        onclick: () => { if (confirm(`Pašalinti žaidėją „${p.name}“ iš žaidimo?`)) act('removePlayer', { id: p.id }); },
      }, '✕')),
    h('b', {}, String(p.score)))));

  $('#istorijosAntraste').textContent = `Žodžių istorija (${state.history.length})`;
  $('#istorija').replaceChildren(...(state.history.length ? [...state.history].reverse().map((x) => {
    const [text, cls] = RESULTS[x.result];
    return h('li', {}, h('span', {}, h('b', {}, x.word), h('small', {}, `${x.playerName}, ${x.topic}`)),
      h('button', { className: cls, title: 'Paspausk, jei reikia pataisyti', onclick: () => act('fix', { id: x.id }) }, text));
  }) : [h('li', { className: 'muted' }, 'Čia atsiras suvaidinti žodžiai.')]));
  tick();
}

let lastSecond = null;
function tick() {
  const el = $('#laikas');
  if (!el || !state) { lastSecond = null; return; }
  const ms = timeLeft(state);
  const sec = Math.ceil(ms / 1000);
  el.textContent = formatTime(ms);
  el.classList.toggle('baigiasi', sec <= 10);
  if (state.timer.running && sec !== lastSecond && sec > 0 && sec <= 5) beep(700, 0.12);
  lastSecond = sec;
}
setInterval(tick, 100);

$('#baigti').addEventListener('click', () => {
  if (confirm('Baigti žaidimą ir rodyti rezultatus?')) act('finish');
});

let previous = null;
function render(next) {
  if (previous && next.timeUp && !previous.timeUp) {
    beep(440, 0.5, 0, 0.5);
    beep(330, 0.9, 0.35, 0.5);
  }
  if (previous && next.wordId >= previous.wordId && next.history.length > previous.history.length
    && next.history.at(-1).result === 'yes') { beep(660, 0.15); beep(990, 0.3, 0.12); }
  state = previous = next;
  const lobby = state.phase === 'lobby';
  $('#ruosimas').hidden = !lobby;
  $('#zaidimas').hidden = lobby;
  if (lobby) renderLobby(); else renderGame();
}

try {
  topics = await api('/api/temos');
  connect('vedejas', render);
} catch (e) {
  toast(e.message);
}
