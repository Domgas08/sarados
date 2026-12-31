import { $, h, api, toast, wordsText, roomText } from '/bendra.js';

const room = new URLSearchParams(location.search).get('kambarys');
if (/^\d+$/.test(room)) {
  $('#grizti').href = `/${room}/vedejas`;
  $('#grizti').textContent = `Grįžti į žaidimą (${roomText(room)})`;
}

let topics = [];
let current = null; // null – nauja tema
let dirty = false;

const lines = () => $('#zodziai').value.split('\n').map((x) => x.trim()).filter(Boolean);
const count = () => { $('#kiek').textContent = `Sąraše: ${wordsText(lines().length)}`; };

function list() {
  const nodes = [];
  let group = null;
  for (const t of topics) {
    if (t.group !== group) nodes.push(h('h3', {}, group = t.group));
    const btn = h('button', { type: 'button', onclick: () => open(t) }, h('span', {}, t.name), h('span', {}, String(t.words.length)));
    btn.setAttribute('aria-current', String(t.id === current?.id));
    nodes.push(btn);
  }
  $('#sarasas').replaceChildren(...nodes);
}
function open(topic) {
  if (dirty && !confirm('Pakeitimai neišsaugoti. Tikrai atidaryti kitą temą?')) return;
  current = topic;
  dirty = false;
  $('#pavadinimas').value = topic?.name || '';
  $('#zodziai').value = (topic?.words || []).join('\n');
  $('#trinti').hidden = !topic;
  count();
  list();
}

$('#nauja').addEventListener('click', () => { open(null); $('#pavadinimas').focus(); });
$('#forma').addEventListener('input', () => { dirty = true; count(); });
$('#forma').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const saved = await api('/api/temos', { id: current?.id, name: $('#pavadinimas').value, words: lines() });
    dirty = false;
    topics = await api('/api/temos');
    open(topics.find((t) => t.id === saved.id));
    toast(`Išsaugota: ${saved.name}, ${wordsText(saved.words.length)}`);
  } catch (err) { toast(err.message); }
});
$('#trinti').addEventListener('click', async () => {
  if (!confirm(`Ištrinti temą „${current.name}“ su visais žodžiais? Atkurti nepavyks.`)) return;
  try {
    await api('/api/temos/trinti', { id: current.id });
    dirty = false;
    topics = await api('/api/temos');
    open(topics[0] || null);
  } catch (err) { toast(err.message); }
});
addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });

try {
  topics = await api('/api/temos');
  open(topics[0] || null);
} catch (e) { toast(e.message); }
