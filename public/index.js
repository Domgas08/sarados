import {
  $, h, api, toast, plural, roomText,
} from '/bendra.js';

const next = new URLSearchParams(location.search).get('toliau');
const PHASES = { lobby: 'Laukia žaidimo pradžios', finished: 'Žaidimas baigtas' };

const card = (href, title, text) => h('a', { href }, h('h3', {}, title), h('span', {}, text));
const roomNode = (r) => h('section', { className: 'kambarys' },
  h('div', { className: 'eilute tarp' },
    h('h2', {}, roomText(r.id)),
    h('span', {}, [PHASES[r.phase] || 'Vyksta žaidimas', r.players && plural(r.players, 'žaidėjas', 'žaidėjai', 'žaidėjų')].filter(Boolean).join(', '))),
  card(`/${r.id}/vedejas`, 'Vedėjo ekranas', 'Nustatymai, laikmatis ir taškai. Šį ekraną gali matyti visi.'),
  card(`/${r.id}/ekranas`, 'Žodžių ekranas', 'Rodo žodį. Jį turi matyti tik vaidinantis žaidėjas.'));

async function check() {
  try {
    // Tikriname be api(), nes 401 čia yra įprastas atsakymas.
    const res = await fetch('/api/kambariai');
    if (res.ok) $('#kambariai').replaceChildren(...(await res.json()).map(roomNode));
    $('#forma').hidden = res.ok;
    $('#pasirinkimai').hidden = !res.ok;
    if (!res.ok) $('#slaptazodis').focus();
  } catch { toast('Nėra ryšio su serveriu.'); }
}
// Įvyksta ir atidarius puslapį, ir grįžus į jį naršyklės mygtuku „Atgal“.
addEventListener('pageshow', check);

$('#forma').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/prisijungti', { password: $('#slaptazodis').value });
    if (/^\/(\d+\/(vedejas|ekranas)|temos(\?kambarys=\d+)?)$/.test(next)) location.href = next;
    else check();
  } catch (err) {
    toast(err.message);
    $('#slaptazodis').select();
  }
});
