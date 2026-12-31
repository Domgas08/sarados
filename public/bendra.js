// Bendros funkcijos visiems puslapiams.
export const $ = (sel) => document.querySelector(sel);

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el) el[k] = v;
    else if (v !== null && v !== undefined) el.setAttribute(k, v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

// Lietuviška daugiskaita: 1 žodis, 2 žodžiai, 10 žodžių.
export function plural(n, one, few, many) {
  const d = n % 10;
  const t = n % 100;
  if (d === 0 || (t > 10 && t < 20)) return `${n} ${many}`;
  return `${n} ${d === 1 ? one : few}`;
}
export const wordsText = (n) => plural(n, 'žodis', 'žodžiai', 'žodžių');
export const pointsText = (n) => plural(n, 'taškas', 'taškai', 'taškų');

// Kambario numeris yra adrese: /1/vedejas, /2/ekranas. Kituose puslapiuose jo nėra.
export const ROOM = /^\/(\d+)\//.exec(location.pathname)?.[1];
export const roomText = (id) => `${id} kambarys`;

let toastTimer;
export function toast(msg) {
  let el = $('#pranesimas');
  if (!el) document.body.append(el = h('div', { id: 'pranesimas', role: 'alert' }));
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 5000);
}

export async function api(url, data) {
  let res;
  try {
    res = await fetch(url, data === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    });
  } catch {
    throw new Error('Nėra ryšio su serveriu.');
  }
  const out = await res.json().catch(() => ({ error: 'Serveris neatsako.' }));
  if (res.status === 401) {
    location.href = `/?toliau=${encodeURIComponent(location.pathname + location.search)}`;
    throw new Error('Reikia prisijungti.');
  }
  if (!res.ok) throw new Error(out.error);
  return out;
}
export async function act(type, data = {}) {
  try {
    await api(`/api/veiksmas?kambarys=${ROOM}`, { type, ...data });
    return true;
  } catch (e) {
    toast(e.message);
    return false;
  }
}

// Gauna būseną tiesiogiai; jei srautas nutrūksta, pasitikrina pats.
export function connect(role, render) {
  let last = 0;
  const receive = (state) => {
    last = Date.now();
    document.body.classList.remove('nera-rysio');
    state.timer.at = performance.now();
    render(state);
  };
  const poll = () => api(`/api/busena?kambarys=${ROOM}&role=${role}`).then(receive)
    .catch(() => document.body.classList.add('nera-rysio'));
  let es;
  const open = () => {
    es?.close();
    es = new EventSource(`/api/srautas?kambarys=${ROOM}&role=${role}`);
    es.onmessage = (e) => receive(JSON.parse(e.data));
    es.addEventListener('ping', () => { last = Date.now(); });
  };
  poll();
  open();
  setInterval(() => {
    if (Date.now() - last < 15000) return;
    poll();
    if (es.readyState === EventSource.CLOSED) open();
  }, 3000);
}

export function timeLeft(state) {
  const { remaining, running, at } = state.timer;
  return running ? Math.max(0, remaining - (performance.now() - at)) : remaining;
}
export function formatTime(ms) {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

let audio;
export function beep(freq, seconds, delay = 0, volume = 0.25) {
  try {
    audio ||= new AudioContext();
    audio.resume();
    const t = audio.currentTime + delay;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = 'triangle';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + seconds);
    osc.connect(gain).connect(audio.destination);
    osc.start(t);
    osc.stop(t + seconds);
  } catch { /* garsas nebūtinas */ }
}

// Parenka didžiausią šriftą, kuriuo tekstas telpa į dėžutę neskaidant žodžių.
export function fitText(el, box, max = 400) {
  let lo = 16;
  let hi = max;
  while (hi - lo > 1) {
    const mid = (lo + hi) / 2;
    el.style.fontSize = `${mid}px`;
    if (el.scrollWidth <= box.clientWidth && el.offsetHeight <= box.clientHeight) lo = mid;
    else hi = mid;
  }
  el.style.fontSize = `${lo}px`;
}

export const COLORS = ['#ffd23f', '#7be0c3', '#ff9b85', '#9cc9ff', '#d9b3ff', '#c6e86b'];
