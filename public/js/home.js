// Front page motion: rotating headline word, scroll reveal, and the clearance demo. No libraries, safe to fail.
(function () {
  document.documentElement.classList.add('lp-js');
  var still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;


  // scroll reveal (cards just show if the browser has no IntersectionObserver or the user prefers less motion)
  var items = [].slice.call(document.querySelectorAll('.lp-reveal'));
  if (!('IntersectionObserver' in window) || still) { items.forEach(function (e) { e.classList.add('in'); }); }
  else {
    var io = new IntersectionObserver(function (es) { es.forEach(function (x) { if (x.isIntersecting) { x.target.classList.add('in'); io.unobserve(x.target); } }); }, { threshold: .12 });
    items.forEach(function (e, i) { e.style.transitionDelay = (i % 3) * 90 + 'ms'; io.observe(e); });
  }


  var rows = [].slice.call(document.querySelectorAll('#lpList li')), demo = document.querySelector('.lp-demo');
  var bar = document.getElementById('lpBar'), state = document.getElementById('lpState');
  if (still) { rows.forEach(function (r) { r.classList.add('ok'); }); if (bar) bar.style.width = '100%'; if (demo) demo.classList.add('done'); if (state) state.textContent = 'Completed'; return; }


  // rotating word in the headline
  var sw = document.querySelector('.lp-swap');
  if (sw) {
    var words = sw.getAttribute('data-words').split('|'), wi = 0;
    setInterval(function () { sw.classList.add('out'); setTimeout(function () { wi = (wi + 1) % words.length; sw.textContent = words[wi]; sw.classList.remove('out'); }, 350); }, 2800);
  }


  // demo: offices clear one by one, then the QR certificate appears, then it starts over
  if (!rows.length) return;
  var n = 0;
  function reset() { rows.forEach(function (r) { r.classList.remove('ok'); }); demo.classList.remove('done'); state.textContent = 'In progress'; bar.style.width = '0'; n = 0; }
  function step() {
    if (n < rows.length) { rows[n].classList.add('ok'); n++; bar.style.width = Math.round(n / rows.length * 100) + '%'; setTimeout(step, 1100); }
    else { demo.classList.add('done'); state.textContent = 'Completed'; setTimeout(function () { reset(); setTimeout(step, 900); }, 3200); }
  }
  setTimeout(step, 1000);
})();