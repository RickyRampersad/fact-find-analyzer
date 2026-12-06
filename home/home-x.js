/* factfind360.com front page, Sapphire edition (6 December 2026). Presentation only: it adds two sections and a row
 * of the branch's live figures under the headline, and never touches the sign-in form or the dashboard. Loaded only
 * on a device switched to it (?look=new). Sample names in the WhatsApp conversation are made up. */
(function () {
  'use strict';
  if (window.__hx) return; window.__hx = 1;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  function el(html) { var d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstChild; }
  var TICK = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7"/></svg>';
  var WA = '<svg viewBox="0 0 24 24"><path fill="#25D366" d="M12 2.5a9.5 9.5 0 0 0-8.2 14.3L2.5 21.5l4.8-1.25A9.5 9.5 0 1 0 12 2.5z"/><path fill="#fff" d="M9.2 7.4c-.2-.5-.5-.5-.7-.5h-.6c-.2 0-.6.1-.9.4-.3.3-1.2 1.1-1.2 2.7s1.2 3.1 1.3 3.3c.2.2 2.3 3.6 5.6 4.9 2.8 1.1 3.3.9 3.9.8.6-.1 1.9-.8 2.2-1.5.3-.8.3-1.4.2-1.5-.1-.1-.3-.2-.6-.4l-2.1-1c-.3-.1-.5-.2-.7.2-.2.3-.8 1-1 1.2-.2.2-.4.2-.7.1-.3-.2-1.3-.5-2.5-1.5-.9-.8-1.5-1.8-1.7-2.1-.2-.3 0-.5.1-.6l.5-.6c.2-.2.2-.3.3-.5.1-.2.1-.4 0-.6l-1-2.4z"/></svg>';

  function start() {
    var view = document.getElementById('loginView'), hero = $('.lp-hero'), pulse = document.getElementById('pulse');
    if (!view || !hero) return;
    hero.insertAdjacentHTML('afterbegin', '<span class="hx-orb a" aria-hidden="true"></span><span class="hx-orb b" aria-hidden="true"></span>');

    /* The branch's live figures, under the promise: copied from the figures section once it has read them. */
    var copy = $('.lp-copy', hero), stats = el('<div class="hx-stats" aria-label="The branch since launch"></div>');
    if (copy) copy.appendChild(stats);
    var grid = document.getElementById('pulseGrid');
    function fillStats() {
      var tiles = grid ? grid.querySelectorAll('.pt') : [];
      if (!tiles.length) return;
      stats.innerHTML = Array.prototype.slice.call(tiles, 0, 4).map(function (t) {
        var v = (t.querySelector('.v') || {}).textContent || '', k = (t.querySelector('.k') || {}).textContent || '';
        return '<div class="hx-stat"><b>' + v.trim() + '</b><span>' + k.trim().toLowerCase().replace(/^\w/, function (c) { return c.toUpperCase(); }).replace(/\bapi\b/i, 'API') + '</span></div>';
      }).join('');
    }
    if (grid) { fillStats(); new MutationObserver(fillStats).observe(grid, { childList: true, subtree: true }); }

    /* New: the FactFind AI Agent on WhatsApp. */
    var wa = el('<section class="hx-sec dark" aria-labelledby="hxWa"><div class="hx-in">' +
      '<div><span class="hx-kick">FactFind AI Agent <span class="hx-new">NEW · PILOT</span></span>' +
      '<h2 id="hxWa">Debrief the meeting in the car. The fact find fills itself in.</h2>' +
      '<p class="lead">Straight after the appointment, the advisor messages HELP 868 on WhatsApp, typed or as a voice note. ' +
      'The FactFind AI Agent puts every fact in the right place on the fact find, asks for what is missing, one question at a time, and catches the gaps a manager would.</p>' +
      '<ul class="hx-list">' +
      '<li><i>' + TICK + '</i><span><b>Voice notes welcome.</b> Talk it through while it is fresh; names and big figures are read back to confirm.</span></li>' +
      '<li><i>' + TICK + '</i><span><b>The advisor\'s own plan, word for word.</b> It records the recommendation; it never suggests one.</span></li>' +
      '<li><i>' + TICK + '</i><span><b>One tap to review and sign.</b> The draft opens in the fact find, the needs analysis is worked out, the advisor signs, and it goes on to the manager and the client.</span></li>' +
      '</ul><p class="hx-note">Piloting with two advisors from December 2026. The conversation shown is an example with a made-up client.</p></div>' +
      '<div class="hx-phone" aria-hidden="true"><div class="hx-screen"><div class="hx-wa-top"><i>' + WA + '</i><div><b>HELP 868</b><span>FactFind AI Agent</span></div></div>' +
      '<div class="hx-chat">' +
        '<div class="hx-b me v">&#9654; <em></em> 0:42</div>' +
        '<div class="hx-b ai">Got it. Is it <b>Jordan Mohan</b>, and $620,000 left on the mortgage?<ul><li>Teacher, $14,000 a month</li><li>Kelly, part time, $5,000</li><li>Two children, 4 and 7</li></ul></div>' +
        '<div class="hx-b me">Yes. Kelly has no cover at all.</div>' +
        '<div class="hx-b ai">Noted. If Jordan couldn\'t work, Kelly\'s $5,000 wouldn\'t carry the house, so both lives need a look. What\'s Jordan\'s date of birth?</div>' +
        '<div class="hx-b ai"><b>Your plan, read back:</b> Econolife 65 for Jordan, $620,000. Rejuvenator for Kelly, $250,000.<div class="hx-btns"><span>Review &amp; sign</span><span>Keep going</span></div></div>' +
      '</div></div></div></div></section>');

    /* New: the fact find itself, drawn. */
    var ff = el('<section class="hx-sec" aria-labelledby="hxFf" style="background:#fff"><div class="hx-in rev">' +
      '<div><span class="hx-kick">The fact find, redesigned</span>' +
      '<h2 id="hxFf">One section at a time. Every figure worked out while you talk.</h2>' +
      '<p class="lead">Guardian\'s Confidential Fact Find in full, laid out the way an advisor actually works through a meeting. Where you are, what is left, and the family\'s cover gap are always in view.</p>' +
      '<ul class="hx-list">' +
      '<li><i>' + TICK + '</i><span><b>A clear path:</b> six stages, a progress ring, and a list that ticks itself off.</span></li>' +
      '<li><i>' + TICK + '</i><span><b>The client at a glance:</b> household income, what is left over, and the insurance need, live beside the form.</span></li>' +
      '<li><i>' + TICK + '</i><span><b>Nothing missed at sign-off:</b> anything still required is listed, each a tap away, before Submit.</span></li>' +
      '</ul></div>' +
      '<div class="hx-app" aria-hidden="true"><div class="hx-app-bar">Fact find &middot; Jordan Mohan<span class="r"></span></div>' +
      '<div class="hx-app-body"><div class="hx-rail"><span class="d"><i></i>Notice</span><span class="d"><i></i>Client</span><span class="d"><i></i>Family</span><span class="c"><i></i>Insurance</span><span><i></i>Cash flow</span><span><i></i>Assets</span><span><i></i>Needs</span><span><i></i>Advice</span></div>' +
      '<div><div class="hx-hero2"><small>Stage 3 of 6 &middot; Finances</small><b>Existing Insurance Portfolio</b><div class="dots"><i class="on"></i><i class="on"></i><i class="on"></i><i></i><i></i><i></i></div></div>' +
      '<div class="hx-fields"><div>Group life at work &middot; employer</div><div class="f">Sum assured: 250,000</div><div>Premium: paid by employer</div></div>' +
      '<div class="hx-gap">Insurance need <b>TT$1.85m</b></div></div></div></div>' +
      '</div></section>');

    var after = pulse || hero;
    after.parentNode.insertBefore(wa, after.nextSibling);
    wa.parentNode.insertBefore(ff, wa.nextSibling);

    /* Play the conversation when it comes into view. */
    var chat = $('.hx-chat', wa);
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (es, o) { es.forEach(function (e) { if (e.isIntersecting) { chat.classList.add('go'); o.disconnect(); } }); }, { threshold: .35 }).observe(chat);
    } else chat.classList.add('go');
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
