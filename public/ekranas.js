import {
  $, h, act, connect, timeLeft, formatTime, fitText, wordsText, COLORS, ROOM, roomText,
} from '/bendra.js';

document.title = `Šarados: ${roomText(ROOM)}, žodžiai`;
let state = null;
const fit = () => fitText($('#tekstas'), $('#deze'));

function render(next) {
  state = next;
  const name = state.players.find((p) => p.id === state.currentId)?.name || '';
  const playing = state.phase === 'acting' || state.phase === 'judge';
  document.body.style.background = playing ? COLORS[state.color % COLORS.length] : COLORS[0];

  $('#kas').textContent = roomText(ROOM) + (playing ? `. Vaidina: ${name}` : '');
  $('#tekstas').textContent = {
    lobby: 'Laukiame žaidimo pradžios',
    ready: `Pasiruošk, ${name}!`,
    finished: 'Žaidimas baigtas',
  }[state.phase] || state.word;

  const { wordsPerTurn } = state.settings;
  $('#apie').textContent = playing
    ? [state.topic, state.timeUp ? 'laikas baigėsi!' : state.paused ? 'pauzė' : '',
      wordsPerTurn !== 1 ? `žodis ${state.wordsDone + 1}${wordsPerTurn ? ` iš ${wordsPerTurn}` : ''}` : ''].filter(Boolean).join(', ')
    : state.phase === 'ready' ? 'Ekraną turi matyti tik vaidinantis žaidėjas.'
      : state.history.length ? `Parodyta: ${wordsText(state.history.length)}` : '';

  const { wordId } = state;
  $('#mygtukai').replaceChildren(...[
    state.phase === 'ready' && h('button', { className: 'pagrindinis didelis', onclick: () => act('startTurn') }, 'Pradėti'),
    state.phase === 'acting' && h('button', { className: 'didelis', onclick: () => act('skip', { wordId }) }, 'Kitas žodis'),
  ].filter(Boolean));
  tick();
  fit();
}

function tick() {
  if (!state) return;
  const show = state.settings.timer && (state.phase === 'acting' || state.phase === 'judge');
  const ms = timeLeft(state);
  $('#ekLaikas').textContent = show ? formatTime(ms) : '';
  $('#ekLaikas').classList.toggle('baigiasi', ms <= 10000);
  $('#juosta').style.transform = `scaleX(${show ? Math.min(1, ms / (state.settings.seconds * 1000)) : 0})`;
}
setInterval(tick, 100);
addEventListener('resize', fit);

// Neleidžiame ekranui užmigti (veikia per https).
const keepAwake = () => { if (!document.hidden) navigator.wakeLock?.request('screen').catch(() => {}); };
document.addEventListener('visibilitychange', keepAwake);
keepAwake();

connect('ekranas', render);
