import { $, api, toast } from '/bendra.js';

const next = new URLSearchParams(location.search).get('toliau');
const show = (loggedIn) => {
  $('#forma').hidden = loggedIn;
  $('#pasirinkimai').hidden = !loggedIn;
  if (!loggedIn) $('#slaptazodis').focus();
};

// Tikriname be api(), nes 401 čia yra įprastas atsakymas.
fetch('/api/busena').then((r) => show(r.ok)).catch(() => toast('Nėra ryšio su serveriu.'));

$('#forma').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/prisijungti', { password: $('#slaptazodis').value });
    if (['/vedejas', '/ekranas', '/temos'].includes(next)) location.href = next;
    else show(true);
  } catch (err) {
    toast(err.message);
    $('#slaptazodis').select();
  }
});
