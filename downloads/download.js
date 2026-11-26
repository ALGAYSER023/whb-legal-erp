/* تنزيل أداة التراخيص عبر Blob — يولّد الملف في الذاكرة ثم ينزّله باسمه،
   دون فتحه داخل إطار الصفحة. */
(function () {
  'use strict';
  var link = document.getElementById('license-download');
  var status = document.getElementById('license-status');
  if (!link || !status) return;

  function setStatus(text, kind) {
    status.textContent = text;
    status.className = 'status' + (kind ? ' ' + kind : '');
  }

  link.addEventListener('click', async function (event) {
    event.preventDefault();
    var label = link.textContent;
    link.setAttribute('aria-busy', 'true');
    link.style.pointerEvents = 'none';
    setStatus('جارٍ تجهيز الملف…');

    try {
      var res = await fetch('/download/license-generator.html', { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      var blob = await res.blob();
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'license-generator.html';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 15000);
      setStatus('✓ نُزّلت الأداة — احتفظ بها في مكان آمن.', 'ok');
    } catch (e) {
      setStatus('تعذر التنزيل — أعد المحاولة.', 'err');
      console.error(e);
    } finally {
      link.removeAttribute('aria-busy');
      link.style.pointerEvents = '';
      setTimeout(function () { setStatus(''); }, 6000);
    }
  });
})();
