
// New clearance form: attach the excuse letter (PDF)
// and show the upload box only for purposes that require one.
(function () {
  var box = document.getElementById('letterBox');
  var file = document.getElementById('letter_file');

  if (!box || !file) return;

  var data = document.getElementById('letter_data');
  var nameEl = document.getElementById('letter_name');
  var info = document.getElementById('letterInfo');
  var form = document.querySelector('form[data-draft="clearance"]');

  var MAX = 2 * 1024 * 1024;

  function needed() {
    var radio = document.querySelector('input[name="purpose_id"]:checked');
    return !!(radio && radio.getAttribute('data-letter') === '1');
  }

  function sync() {
    box.hidden = !needed();
    file.required = needed();

    if (box.hidden) {
      file.value = '';
      data.value = '';
      nameEl.value = '';
      info.textContent = '';
    }
  }

  [].forEach.call(
    document.querySelectorAll('input[name="purpose_id"]'),
    function (radio) {
      radio.addEventListener('change', sync);
    }
  );

  sync();

  file.addEventListener('change', function () {
    data.value = '';
    nameEl.value = '';
    info.textContent = '';

    var f = file.files && file.files[0];
    if (!f) return;

    if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') {
      info.textContent = 'Please choose a PDF file.';
      file.value = '';
      return;
    }

    if (f.size > MAX) {
      info.textContent =
        'That file is ' + (f.size / 1048576).toFixed(1) +
        ' MB. The maximum is 2 MB.';
      file.value = '';
      return;
    }

    var reader = new FileReader();

    reader.onload = function () {
      if (typeof reader.result !== 'string') {
        info.textContent = 'Could not read that file. Try again.';
        return;
      }

      data.value = reader.result;
      nameEl.value = f.name;

      info.textContent =
        '✔ ' + f.name + ' is ready (' +
        Math.max(1, Math.round(f.size / 1024)) + ' KB).';
    };

    reader.onerror = function () {
      data.value = '';
      nameEl.value = '';
      info.textContent = 'Could not read that file. Try again.';
    };

    reader.readAsDataURL(f);
  });

  if (form) {
    form.addEventListener('submit', function (e) {
      if (needed() && !data.value) {
        e.preventDefault();
        info.textContent = 'Please attach your required excuse letter PDF.';
        file.focus();
      }
    });
  }
})();
