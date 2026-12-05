// Token Radar dashboard: renders window.RADAR (written by main.ts) with no network.
// Views: Board (ranked, sortable, filterable), Set aside, Live tokens, Method.
// Deep links: #detail/<slug> opens a protocol, #filter/category/<name> filters the board.
(function () {
  'use strict';
  var D = window.RADAR;
  var main = document.getElementById('main');
  var meta = document.getElementById('meta');
  var foot = document.getElementById('foot');
  var view = 'board';
  var detailSlug = null;

  function money(n) {
    if (n === null || n === undefined) return '—';
    var abs = Math.abs(n);
    if (abs >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (abs >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + n;
  }
  function pct(n) {
    if (n === null || n === undefined) return '—';
    var s = (n > 0 ? '+' : '') + n.toFixed(1) + '%';
    return '<span class="' + (n >= 0 ? 'up' : 'down') + '">' + s + '</span>';
  }
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function ageText(days) {
    if (days === null || days === undefined) return '—';
    if (days < 30) return days + 'd';
    if (days < 365) return Math.round(days / 30) + 'mo';
    return (days / 365).toFixed(1) + 'y';
  }

  meta.textContent =
    'Snapshot ' + D.as_of + ' · ' + D.board_size + ' protocols ranked · ' + D.watchlist_size +
    ' on the watchlist · fitted model ' + D.model_version + ' (R² ' + D.fit.r_squared.toFixed(2) +
    ' on ' + D.fit.train_count + ' token-bearing protocols)';
  foot.textContent =
    'Source: ' + D.source + '. Implied values are this radar’s own claim from the snapshot’s figures — ' +
    'they are not a promise that any protocol issues a token. A protocol “records no token” when ' +
    'DefiLlama records none for it; that is not proof it has none.';

  // Fill the filter selects from the data itself.
  var cats = {}, chains = {};
  D.rows.forEach(function (r) {
    if (r.category) cats[r.category] = 1;
    r.chains.forEach(function (c) { chains[c] = 1; });
  });
  function fillSelect(id, values) {
    var sel = document.getElementById(id);
    Object.keys(values).sort().forEach(function (v) {
      var o = document.createElement('option');
      o.value = v; o.textContent = v; sel.appendChild(o);
    });
  }
  fillSelect('cat', cats);
  fillSelect('chain', chains);

  function filteredRows() {
    var q = document.getElementById('q').value.trim().toLowerCase();
    var cat = document.getElementById('cat').value;
    var chain = document.getElementById('chain').value;
    var watch = document.getElementById('watch').checked;
    var sort = document.getElementById('sort').value;
    var rows = D.rows.filter(function (r) {
      if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0) return false;
      if (cat && r.category !== cat) return false;
      if (chain && r.chains.indexOf(chain) < 0) return false;
      if (watch && !r.watchlist) return false;
      return true;
    });
    var by = {
      value: function (a, b) { return b.implied_value_usd - a.implied_value_usd; },
      tvl: function (a, b) { return b.tvl_usd - a.tvl_usd; },
      growth: function (a, b) { return (b.change_7d || 0) - (a.change_7d || 0); },
      age: function (a, b) { return (b.age_days || 0) - (a.age_days || 0); },
    }[sort];
    return rows.slice().sort(by);
  }

  function boardTable(rows) {
    var html = '<p class="count">' + rows.length + ' of ' + D.rows.length + ' ranked protocols</p>';
    html += '<table><thead><tr><th>#</th><th>Protocol</th><th>Category</th><th>Chains</th>' +
      '<th class="num">TVL</th><th class="num">7d</th><th class="num">Age</th><th class="num">Implied value</th></tr></thead><tbody>';
    rows.forEach(function (r) {
      html += '<tr data-slug="' + esc(r.slug) + '"' + (r.slug === detailSlug ? ' class="sel"' : '') + '>' +
        '<td class="rank">' + r.rank + '</td>' +
        '<td><b>' + esc(r.name) + '</b> ' + (r.watchlist ? '<span class="star" title="On the watchlist">★</span>' : '') +
        '<br><span style="color:var(--faint);font-size:12px">' + esc(r.slug) + '</span></td>' +
        '<td>' + (r.category ? '<span class="pill">' + esc(r.category) + '</span>' : '—') + '</td>' +
        '<td>' + esc(r.chains.slice(0, 3).join(', ')) + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td><td class="num">' + pct(r.change_7d) + '</td>' +
        '<td class="num">' + ageText(r.age_days) + '</td>' +
        '<td class="num"><b>' + money(r.implied_value_usd) + '</b></td></tr>';
    });
    return html + '</tbody></table>';
  }

  function detailHtml(r) {
    var m = r.model;
    var terms = [
      ['TVL (log)', m.tvl_term], ['7-day growth', m.growth_term], ['Age (log)', m.age_term],
      ['Chains (log)', m.chains_term], ['Category adjustment', m.category_adjustment],
    ];
    var max = Math.max.apply(null, terms.map(function (t) { return Math.abs(t[1]); }).concat([0.1]));
    var bars = terms.map(function (t) {
      var w = Math.round((Math.abs(t[1]) / max) * 100);
      return '<span>' + t[0] + '</span><span class="bar' + (t[1] < 0 ? ' neg' : '') + '"><i style="width:' + w + '%"></i></span>' +
        '<span class="num">' + (t[1] >= 0 ? '+' : '') + t[1].toFixed(2) + '</span>';
    }).join('');
    var steps = r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
    return '<section class="detail"><h2>#' + r.rank + ' ' + esc(r.name) + '</h2>' +
      '<p class="sub">' + esc(r.slug) + ' · ' + (r.category ? esc(r.category) : 'No category') + ' · ' + esc(r.chains.join(', ')) +
      ' · TVL ' + money(r.tvl_usd) + ' · 7d ' + (r.change_7d === null ? '—' : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(1) + '%') +
      ' · tracked since ' + (r.listed_at || 'unknown') + ' · implied value <b>' + money(r.implied_value_usd) + '</b></p>' +
      '<h3>How the model got there (log points)</h3><div class="bars">' + bars + '</div>' +
      '<p style="color:var(--dim);font-size:13px">Intercept ' + m.intercept.toFixed(2) + ' + terms above = log implied value ' +
      m.log_implied.toFixed(2) + '. Fitted on ' + D.fit.train_count + ' protocols whose token trades (R² ' +
      D.fit.r_squared.toFixed(2) + ').</p>' +
      '<h3>How to farm it</h3><ol class="steps">' + steps + '</ol>' +
      '<p class="note">This protocol records no token in the snapshot. That is DefiLlama’s record, not proof — ' +
      'farm the protocol, never a promise of a token. Never pay anyone to claim for you, and never connect a wallet to a link that is not the protocol’s own.</p></section>';
  }

  function render() {
    document.querySelectorAll('#tabs button').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-view') === view);
    });
    document.getElementById('controls').style.display = view === 'board' ? '' : 'none';
    if (view === 'board') {
      var rows = filteredRows();
      var html = boardTable(rows);
      if (detailSlug) {
        var found = null;
        D.rows.forEach(function (r) { if (r.slug === detailSlug) found = r; });
        if (found) html += detailHtml(found);
      }
      main.innerHTML = html;
      main.setAttribute('aria-busy', 'false');
    } else if (view === 'setaside') {
      var s = '<p class="count">' + D.set_aside.length + ' pre-token protocols are set aside from the board, ' +
        'with the reason for each. The watchlist rule is the floor, not the ceiling — but a centralised ' +
        'exchange, a wrapped or staked product, or a versioned pool is not a protocol awaiting a launch.</p>' +
        '<table><thead><tr><th>Protocol</th><th>Category</th><th class="num">TVL</th><th>Why it is set aside</th></tr></thead><tbody>';
      D.set_aside.forEach(function (r) {
        s += '<tr><td><b>' + esc(r.name) + '</b><br><span style="color:var(--faint);font-size:12px">' + esc(r.slug) + '</span></td>' +
          '<td>' + (r.category ? esc(r.category) : '—') + '</td><td class="num">' + money(r.tvl_usd) + '</td><td style="white-space:normal">' + esc(r.reason) + '</td></tr>';
      });
      main.innerHTML = s + '</tbody></table>';
    } else if (view === 'live') {
      var l = '<p class="count">These protocols already have a token that trades, so the board shows the market’s ' +
        'own value for them instead of a model’s. They are not ranked, and they never mix into the pre-token board.</p>' +
        '<table><thead><tr><th>Protocol</th><th>Category</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">7d</th></tr></thead><tbody>';
      D.live.forEach(function (r) {
        l += '<tr><td><b>' + esc(r.name) + '</b><br><span style="color:var(--faint);font-size:12px">' + esc(r.slug) + '</span></td>' +
          '<td>' + (r.category ? esc(r.category) : '—') + '</td><td class="num">' + money(r.tvl_usd) + '</td>' +
          '<td class="num"><b>' + money(r.mcap_usd) + '</b></td><td class="num">' + pct(r.change_7d) + '</td></tr>';
      });
      main.innerHTML = l + '</tbody></table>';
    } else {
      var c = D.fit.coefficients;
      main.innerHTML = '<div class="method"><div class="cards">' +
        '<div class="card"><b>' + D.board_size + '</b><span>protocols ranked</span></div>' +
        '<div class="card"><b>' + D.watchlist_size + '</b><span>on the watchlist — all covered</span></div>' +
        '<div class="card"><b>' + D.set_aside_size + '</b><span>set aside with reasons</span></div>' +
        '<div class="card"><b>' + money(D.rows[0].implied_value_usd) + '</b><span>top implied value — ' + esc(D.rows[0].name) + '</span></div></div>' +
        '<h2>The model, in one paragraph</h2>' +
        '<p>We fit an ordinary least-squares regression on the ' + D.fit.train_count + ' protocols in this snapshot ' +
        'whose token already trades and has a positive market cap: <code>ln(mcap) = ' + c[0].toFixed(2) + ' + ' +
        c[1].toFixed(2) + '·ln(TVL) ' + (c[2] < 0 ? '− ' : '+ ') + Math.abs(c[2]).toFixed(2) + '·growth ' +
        (c[3] < 0 ? '− ' : '+ ') + Math.abs(c[3]).toFixed(2) + '·ln(1+age) + ' + c[4].toFixed(2) + '·ln(1+chains)</code>. ' +
        'Then each category gets its mean residual, shrunk toward zero, for categories with at least three fitted protocols. ' +
        'A pre-token protocol’s implied value is the exponential of its fitted log value plus its category adjustment.</p>' +
        '<h2>Why the fit looks the way it does</h2><ul>' +
        '<li>TVL does most of the work (coefficient ' + c[1].toFixed(2) + ' on log TVL): a bigger protocol is worth more, but less than proportionally.</li>' +
        '<li>Growth is the 7-day TVL change, clamped to ±' + D.growth_clamp + ' points. One week is noisy — in this snapshot the market fell most of the week — so the clamp stops a single week’s swing from deciding a rank.</li>' +
        '<li>Age is how long DefiLlama has tracked the protocol. A longer record with no token counts slightly against the value: the market has had longer to notice it.</li>' +
        '<li>R² is ' + D.fit.r_squared.toFixed(2) + ' with a residual SD of ' + D.fit.residual_sd.toFixed(2) + ' log points. That is honest: this model ranks protocols, it does not price tokens. Treat every implied value as this radar’s claim, not a forecast.</li></ul>' +
        '<h2>What the board will not do</h2><ul>' +
        '<li>It never ranks a protocol by its name: the same fitted function scores every row.</li>' +
        '<li>It never calls a protocol tokenless as a fact: the snapshot says it records no token, and that record can be incomplete.</li>' +
        '<li>It never mixes live tokens into the ranking: protocols whose token trades are shown apart, at the market’s own value.</li></ul></div>';
    }
  }

  document.getElementById('tabs').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    view = b.getAttribute('data-view');
    if (view !== 'board') detailSlug = null;
    render();
  });
  ['q', 'cat', 'chain', 'watch', 'sort'].forEach(function (id) {
    document.getElementById(id).addEventListener('input', render);
    document.getElementById(id).addEventListener('change', render);
  });
  main.addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-slug]');
    if (!tr) return;
    detailSlug = tr.getAttribute('data-slug');
    location.hash = '#detail/' + detailSlug;
    render();
    var d = main.querySelector('.detail');
    if (d) d.scrollIntoView();
  });
  window.addEventListener('hashchange', route);
  function route() {
    var h = location.hash || '';
    var m = h.match(/^#detail\/(.+)$/);
    if (m) {
      view = 'board'; detailSlug = decodeURIComponent(m[1]); render();
      var d = main.querySelector('.detail');
      if (d) d.scrollIntoView();
      return;
    }
    var f = h.match(/^#filter\/category\/(.+)$/);
    if (f) {
      view = 'board'; detailSlug = null;
      document.getElementById('cat').value = decodeURIComponent(f[1]);
      render(); return;
    }
    detailSlug = null; render();
  }
  route();
})();
