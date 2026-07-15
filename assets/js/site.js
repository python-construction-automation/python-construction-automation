(function () {
  'use strict';

  // ---------- Mobile nav toggle ----------
  var navToggle = document.querySelector('[data-nav-toggle]');
  var nav = document.getElementById('primary-nav');
  if (navToggle && nav) {
    navToggle.addEventListener('click', function () {
      var open = nav.classList.toggle('is-open');
      navToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    nav.querySelectorAll('a').forEach(function (link) {
      link.addEventListener('click', function () {
        nav.classList.remove('is-open');
        navToggle.setAttribute('aria-expanded', 'false');
      });
    });
  }

  // ---------- Copy-to-clipboard for code blocks ----------
  document.querySelectorAll('.code-block').forEach(function (block) {
    var btn = block.querySelector('.code-copy');
    var pre = block.querySelector('pre');
    if (!btn || !pre) return;
    btn.addEventListener('click', function () {
      var text = pre.innerText;
      var done = function () {
        var prev = btn.textContent;
        btn.textContent = 'Copied';
        btn.classList.add('copied');
        setTimeout(function () {
          btn.textContent = prev || 'Copy';
          btn.classList.remove('copied');
        }, 1600);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, fallback);
      } else {
        fallback();
      }
      function fallback() {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'absolute';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); done(); } catch (e) { /* ignore */ }
        document.body.removeChild(ta);
      }
    });
  });

  // ---------- Persist task-list checkbox state per page ----------
  var storageKey = 'tasks:' + location.pathname;
  var stored = {};
  try { stored = JSON.parse(localStorage.getItem(storageKey) || '{}'); } catch (e) { stored = {}; }

  document.querySelectorAll('.task-list-item-checkbox').forEach(function (cb, idx) {
    cb.disabled = false;
    cb.removeAttribute('disabled');
    if (stored[idx]) cb.checked = true;
    cb.addEventListener('change', function () {
      stored[idx] = cb.checked;
      try { localStorage.setItem(storageKey, JSON.stringify(stored)); } catch (e) { /* ignore quota */ }
    });
  });

  // ---------- Auto-promote "FAQ" / "Frequently Asked Questions" sections to accordions ----------
  document.querySelectorAll('.article h2, .article h3').forEach(function (heading) {
    var text = (heading.textContent || '').trim().toLowerCase();
    if (text !== 'faq' && text !== 'frequently asked questions') return;
    var node = heading.nextElementSibling;
    var questionTag = heading.tagName === 'H2' ? 'H3' : 'H4';
    while (node && node.tagName === questionTag) {
      var details = document.createElement('details');
      details.className = 'faq-item';
      var summary = document.createElement('summary');
      summary.textContent = node.textContent;
      details.appendChild(summary);
      var ans = node.nextElementSibling;
      var grouped = [];
      while (ans && ans.tagName !== questionTag && (heading.tagName !== 'H2' || ans.tagName !== 'H2')) {
        var nextAfter = ans.nextElementSibling;
        grouped.push(ans);
        ans = nextAfter;
      }
      grouped.forEach(function (g) { details.appendChild(g); });
      var nextHeading = ans;
      node.parentNode.replaceChild(details, node);
      node = nextHeading;
    }
  });
})();
