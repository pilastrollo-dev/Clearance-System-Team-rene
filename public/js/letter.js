// New clearance form: attach the excuse letter (PDF) and show the box only for purposes that need one.
(function () {
  var box = document.getElementById('letterBox'), file = document.getElementById('letter_file');
  if (!box || !file) return;
  var data = document.getElementById('letter_data'), nameEl = document.getElementById('letter_name'), info = document.getElementById('letterInfo');
  var MAX = 2 * 1024 * 1024;
  function needed() { var r = document.querySelector('input[name="purpose_id"]:checked'); return !!(r && r.getAttribute('data-letter') === '1'); }
  function sync() { box.hidden = !needed(); if (box.hidden) { file.value = ''; data.value = ''; nameEl.value = ''; info.textContent = ''; } }
  [].forEach.call(document.querySelectorAll('input[name="purpose_id"]'), function (r) { r.addEventListener('change', sync); });
  sync();
  file.addEventListener('change', function () {
    data.value = ''; nameEl.value = ''; info.textContent = '';
    var f = file.files && file.files[0];
    if (!f) return;
    if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') { info.textContent = 'Please choose a PDF file.'; file.value = ''; return; }
    if (f.size > MAX) { info.textContent = 'That file is ' + (f.size / 1048576).toFixed(1) + ' MB. The maximum is 2 MB.'; file.value = ''; return; }
    var rd = new FileReader();
    rd.onload = function () { data.value = String(rd.result); nameEl.value = f.name; info.textContent = '✔ ' + f.name + ' is ready (' + Math.max(1, Math.round(f.size / 1024)) + ' KB).'; };
    rd.onerror = function () { info.textContent = 'Could not read that file. Try again.'; };
    rd.readAsDataURL(f);
  });
})();