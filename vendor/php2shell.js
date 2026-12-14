/**
 * /php2shell checkers.
 *
 * 1. Package checker (runs entirely in the browser): parses pasted `rpm -qa`,
 *    `dpkg -l`, `apk info -v` or `php -v` output and judges every PHP runtime
 *    against the shared rule table (inc/php2shell-data.json, embedded in the page
 *    as #gps-p2s-data). Vendor rules come first because distributions backport
 *    the fix without changing the upstream version string.
 * 2. URL check: calls /wp-json/getpagespeed/v1/php2shell-check and explains
 *    the advertised version. It never claims a site is safe.
 *
 * Campaign-aware: makeEngine(data) closes over one data set, and the page data's
 * optional "campaign" object (tool, name, changelog_grep, guide_label, sample)
 * names the campaign in analytics and copy; defaults reproduce /php2shell. An
 * optional second data set in #gps-p2s-data-also adds an "also" verdict card
 * (judged by its own engine) after the main one when packages are found.
 *
 * Vanilla JS, no dependencies. window.gpsPhp2Shell is exposed for tests.
 */
(function () {
  'use strict';

  var dataEl = document.getElementById('gps-p2s-data');
  var DATA = {};
  try { DATA = JSON.parse(dataEl ? dataEl.textContent : '{}'); } catch (e) { DATA = {}; }
  var CAMPAIGN_DEFAULTS = {
    tool: 'php2shell',
    name: 'PHP2Shell',
    changelog_grep: '2026-10961[89]',
    guide_label: 'CentOS 7 PHP2Shell guide',
    sample: 'php74-php-common-7.4.33-15.el7.remi.x86_64\nphp74-php-fpm-7.4.33-15.el7.remi.x86_64\nphp74-php-pecl-redis5-5.3.7-1.el7.remi.x86_64'
  };

  function campaignOf(data, key) {
    var c = data && data.campaign;
    return c && c[key] ? c[key] : CAMPAIGN_DEFAULTS[key];
  }

  // Every string the checker shows goes through t(): DATA.i18n (a page's catalogue,
  // js.* keys, e.g. inc/i18n/phpaftershell.en.php) in the page's language, else
  // the English below, which /php2shell (no catalogue) renders as it always did.
  // Placeholders are {{ name }}, the syntax of the catalogue; commands and
  // versions are values, so a translation cannot touch them.
  // PhpAfterShellPageTest keeps this map equal to the English catalogue.
  var EN = {
    'js.headline.vulnerable': 'Vulnerable: patch this server now',
    'js.headline.unknown': 'Cannot confirm the fix',
    'js.headline.patched': 'Patched against {{ name }}',
    'js.headline.none': 'No PHP packages found',
    'js.badge.vulnerable': 'Vulnerable',
    'js.badge.unknown': 'Unconfirmed',
    'js.badge.patched': 'Patched',
    'js.finding.vendor': '{{ vendor }}.',
    'js.finding.fixed_in': 'First fixed build: {{ build }}.',
    'js.finding.fix_label': 'Fix',
    'js.note.predates': 'PHP {{ version }} predates the fix.',
    'js.note.fixed_upstream': 'PHP {{ version }} carries the upstream fix (first fixed: {{ fixed }}).',
    'js.note.ancient': 'PHP {{ version }} is older than every branch the advisories assessed and has had no security fixes for years. Treat it as compromised-ready and replace it.',
    'js.note.unreadable': 'Could not read a PHP version from this line.',
    'js.note.phpv_eol': 'PHP {{ branch }} got no upstream fix, so this build is vulnerable unless your vendor backported it, and {{ phpv }} cannot show that. Paste your package list ({{ rpm }} or {{ dpkg }}) for a definite answer.',
    'js.note.phpv_vulnerable': 'Upstream PHP {{ version }} is vulnerable (fixed in {{ fixed }}), but distributions backport the fix without changing this number. Paste your package list ({{ rpm }} or {{ dpkg }}) for a definite answer.',
    'js.note.eol': 'PHP {{ branch }} got no upstream release with the fix.',
    'js.note.upstream_predates': 'Upstream {{ version }} predates the fix ({{ fixed }}).',
    'js.note.no_rule': 'This package comes from a vendor we have no rule for yet, so only its changelog can say whether the fix was backported: {{ rpm }} (or {{ apt }}).',
    'js.note.banner': 'Judged from the build release in the {{ phpv }} banner ({{ build }}).',
    'js.note.banner_shapes': 'The banner cannot tell the php package from a software collection, so the stricter threshold applies.',
    'js.note.gps_built': 'This binary was built by GetPageSpeed: run {{ command }} to see its release.',
    'js.result.none': 'Paste the output of one of the commands above. The checker reads rpm, dpkg, apk and php -v output.',
    'js.result.after_patched': 'Restart every PHP process after patching (php-fpm, httpd, lsphp), or old workers keep running vulnerable code.',
    'js.result.after': 'After upgrading, restart every PHP process (php-fpm, httpd, lsphp) and run the check again.',
    'js.url.vulnerable_eol': 'The site advertises PHP {{ version }}. Branch {{ branch }} got no upstream fix, so it is exposed unless the host installed a vendor backport (GetPageSpeed for CentOS 7, Debian LTS, Ubuntu Pro, cPanel, CloudLinux and others).',
    'js.url.vulnerable': 'The site advertises PHP {{ version }}, which predates the upstream fix ({{ fixed }}). It is vulnerable unless the distribution backported the fix without changing the version number.',
    'js.url.fixed': 'The site advertises PHP {{ version }}, which carries the upstream fix. Headers can come from a CDN or one backend only, so still check every server with the package checker.',
    'js.url.unknown_version': 'The site advertises PHP {{ version }}, a version the advisories do not cover. Treat it as unpatched.',
    'js.url.hidden': 'The site runs PHP but hides its version. That is good hygiene, not protection: check the server itself with the package checker.',
    'js.url.no_signal': 'Nothing in the response identifies PHP. The site may not use it, or a proxy may strip the headers. Check the server itself to be sure.',
    'js.url.title.vulnerable_version': 'Exposed version looks vulnerable',
    'js.url.title.fixed_version': 'Exposed version is fixed upstream',
    'js.url.title.unknown_version': 'Unrecognised PHP version',
    'js.url.title.hidden': 'PHP version hidden',
    'js.url.title.no_signal': 'No PHP signature found',
    'js.url.title.other': 'Result',
    'js.url.evidence': 'Evidence: ',
    'js.url.checking': 'Checking…',
    'js.fail.title.unreachable': 'We could not reach that address',
    'js.fail.title.invalid_url': 'That address cannot be scanned',
    'js.fail.title.rate_limited': 'Too many scans right now',
    'js.fail.title.other': 'Check did not run',
    'js.fail.packages_instead': 'Check the server itself instead. Run one command on it and paste the output: it works behind a firewall, nothing leaves your browser, and it sees distro backports that a scan cannot.',
    'js.fail.button': 'Check my packages instead',
    'js.fail.network': 'The request failed. Check your connection and try again.'
  };
  var I18N = DATA.i18n || {};

  function t(key, vars) {
    var text = typeof I18N[key] === 'string' ? I18N[key] : EN[key];
    return text.replace(/\{\{\s*(\w+)\s*\}\}/g, function (whole, name) {
      return vars && Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : whole;
    });
  }

  function gpsTrack(evt, params) {
    if (!window.gtag) { return; }
    try { gtag('event', evt, Object.assign({ tool: campaignOf(DATA, 'tool') }, params || {})); } catch (e) {}
  }

  // ---------- version comparison (rpmvercmp/dpkg hybrid, "~" sorts first) ----------
  function splitSegments(s) {
    var out = [];
    var re = /~|\^|\d+|[a-zA-Z]+/g;
    var m;
    while ((m = re.exec(s)) !== null) { out.push(m[0]); }
    return out;
  }

  function vercmp(a, b) {
    if (a === b) { return 0; }
    var x = splitSegments(a);
    var y = splitSegments(b);
    var n = Math.max(x.length, y.length);
    for (var i = 0; i < n; i++) {
      var p = x[i];
      var q = y[i];
      if (p === q) { continue; }
      if (p === '~' || q === '~') {
        if (p === '~' && q !== '~') { return -1; }
        if (q === '~' && p !== '~') { return 1; }
      }
      if (p === undefined) { return -1; }
      if (q === undefined) { return 1; }
      var pn = /^\d+$/.test(p);
      var qn = /^\d+$/.test(q);
      if (pn && qn) {
        var d = parseInt(p, 10) - parseInt(q, 10);
        if (d !== 0) { return d > 0 ? 1 : -1; }
        continue;
      }
      if (pn) { return 1; }  // numeric segments are newer than alpha ones
      if (qn) { return -1; }
      if (p < q) { return -1; }
      if (p > q) { return 1; }
    }
    return 0;
  }

  function upstreamOf(version) {
    var m = /^(\d+)\.(\d+)\.(\d+)/.exec(version || '');
    return m ? { full: m[1] + '.' + m[2] + '.' + m[3], branch: m[1] + '.' + m[2] } : null;
  }

  // ---------- parsing ----------
  var ARCH = /\.(x86_64|aarch64|noarch|i686|i386|ppc64le|s390x|src)$/;

  function debPackage(name, version, raw) {
    var full = version.replace(/^\d+:/, '');
    return { type: 'deb', name: name.replace(/:.*$/, ''), full: full, version: full, raw: raw };
  }

  function parseLine(line) {
    line = line.replace(/\s+$/, '');
    var t = line.trim();
    if (!t) { return null; }

    // php -v
    var pv = /^PHP (\d+\.\d+\.\d+)\S*\s+\((cli|cgi-fcgi|fpm-fcgi|apache2handler|litespeed|frankenphp)/i.exec(t);
    if (pv) { return { type: 'phpv', name: 'php', version: pv[1], raw: t }; }

    // dpkg -l: "ii  php8.2-fpm  8.2.35-1~deb12u1  amd64  ..."
    var dk = /^[a-z][a-z]\s+(\S+)\s+(\S+)\s+\S+/.exec(t);
    if (dk && /^php/.test(dk[1].replace(/:.*$/, ''))) {
      return debPackage(dk[1], dk[2], t);
    }

    // dpkg-query / apt list style: "php8.3-fpm/noble-updates 8.3.6-0ubuntu0.24.04.6 amd64" or "php8.3-fpm 8.3.6-0ubuntu..."
    var al = /^(php[\w.+-]*)(?:\/\S+)?\s+(\d[^\s]*)/.exec(t);
    if (al && /[~+]|ubuntu|deb\d|\bsury\b/.test(al[2])) {
      return debPackage(al[1], al[2], t);
    }

    // apk: php83-fpm-8.3.36-r0
    var ap = /^(php\d*(?:-[a-z0-9_]+)*)-(\d+\.\d+\.\d+[^-\s]*)-(r\d+)$/.exec(t);
    if (ap) { return { type: 'apk', name: ap[1], version: ap[2], release: ap[3], full: ap[2] + '-' + ap[3], raw: t }; }

    // rpm NEVRA: name-[epoch:]version-release[.arch]
    var noArch = t.split(/\s+/)[0].replace(ARCH, '');
    var rp = /^(.+?)-(?:(\d+):)?(\d[^-]*)-([^-]+)$/.exec(noArch);
    if (rp && /^(alt-|ea-|plesk-)?php/.test(rp[1])) {
      return { type: 'rpm', name: rp[1], version: rp[3], release: rp[4], full: rp[3] + '-' + rp[4], raw: t };
    }
    return null;
  }

  // Runtime packages say something about the PHP binary; pear/pecl add-ons do not.
  var RUNTIME = /(^|-)php\d*(-(fpm|cli|common|cgi|litespeed|embedded|dbg|devel))?$|^libapache2-mod-php|^php\d+\.\d+(-(fpm|cli|common|cgi|phpdbg))?$|^php\d*-(fpm|cli|common|cgi|litespeed)$/;

  function isRuntime(pkg) {
    if (pkg.type === 'phpv') { return true; }
    // Debian's version-less metapackages (php-common 2:93, php-fpm 2:8.2+93) only point at a
    // php8.x package; the real runtime sits on its own line.
    if (pkg.type === 'deb' && /^php(-[a-z]+)?$/.test(pkg.name) && !upstreamOf(pkg.version)) { return false; }
    if (/pecl|pear|-ioncube|-imagick|-redis|-memcache|-apcu|-xdebug|-igbinary|-msgpack|-mcrypt|-oci8|-sodium/.test(pkg.name)) { return false; }
    return RUNTIME.test(pkg.name);
  }

  function familyKey(pkg) {
    var m = /^((?:alt-|ea-|plesk-)?php\d*(?:\.\d+)?(?:-php)?)/.exec(pkg.name);
    return (m ? m[1] : pkg.name) + '|' + pkg.type;
  }

  // ---------- judging ----------
  function fillFix(template, pkg, branch) {
    var scl = (/^(php\d+)-php/.exec(pkg.name) || [])[1] || '';
    return String(template)
      .replace(/\{scl\}/g, scl)
      .replace(/\{nodot\}/g, (branch || '').replace('.', ''))
      .replace(/\{branch\}/g, branch || '')
      .replace(/\{pkg\}/g, pkg.name);
  }

  function genericFix(pkg) {
    if (pkg.type === 'deb') { return "sudo apt update && sudo apt install --only-upgrade $(dpkg -l 'php*' | awk '/^ii/{print $2}')"; }
    if (pkg.type === 'apk') { return 'apk update && apk upgrade'; }
    if (pkg.type === 'rpm') {
      // Panel-managed PHP updates by its own package prefix: 'php*' never matches ea-php or alt-php.
      if (/^ea-php/.test(pkg.name)) { return "yum update 'ea-php*' && /scripts/restartsrv_apache_php_fpm"; }
      if (/^alt-php/.test(pkg.name)) { return "yum update 'alt-php*'"; }
      if (/^plesk-php/.test(pkg.name)) { return 'plesk installer --select-release-current --upgrade-installed-components'; }
      if (/\.el7/.test(pkg.release || '')) { return 'yum-config-manager --enable getpagespeed-extras-php84 && yum install php84-getpagespeed-stack'; }
      return "sudo dnf upgrade 'php*'";
    }
    return '';
  }

  var RANK = { vulnerable: 3, unknown: 2, patched: 1 };

  // A banner belongs only to the preceding PHP header. Preserve the DEB
  // epoch for display, applying the same normalization as dpkg -l for rules.
  function gpsBanner(line, version) {
    var m = /^Built by GetPageSpeed LLC \(((?:\d+:)?(\d+\.\d+\.\d+)-(\d[^\s()]*))\)$/i.exec(line.trim());
    if (!m || m[2] !== version) { return null; }
    var deb = /^\d+\+gps\d+\+(?:ubuntu|deb)\d+\+stable\.\d+$/.test(m[3]);
    if (!deb && /:|\+gps/.test(m[1])) { return null; }
    return { version: version, release: m[3], full: m[1], deb: deb };
  }

  // ---------- engine: everything that reads one data set ----------
  function makeEngine(DATA) {
    var FIXED = DATA.fixed_upstream || {};
    var RULES = DATA.rules || [];

    function upstreamStatus(version) {
      var u = upstreamOf(version);
      if (!u) { return { status: 'unknown' }; }
      if (vercmp(u.full, DATA.min_affected || '5.4.0') < 0) { return { status: 'unknown', branch: u.branch, ancient: true }; }
      var fixed = FIXED[u.branch];
      if (!fixed) { return { status: 'eol', branch: u.branch }; }
      return { status: vercmp(u.full, fixed) >= 0 ? 'fixed' : 'vulnerable', branch: u.branch, fixed: fixed };
    }

    function ruleById(id) {
      for (var i = 0; i < RULES.length; i++) { if (RULES[i].id === id) { return RULES[i]; } }
      return null;
    }

    function gpsFixFor(pkg, branch) {
      var rule = /^php\d+-php/.test(pkg.name) ? ruleById('gps-el7-scl') : ruleById('gps-el7-base');
      return rule ? fillFix(rule.fix, pkg, branch) : '';
    }

    function judgeWithRule(rule, pkg) {
      if (rule.type !== pkg.type) { return null; }
      if (!new RegExp(rule.name).test(pkg.name)) { return null; }
      var subject = pkg.type === 'deb' ? pkg.full : pkg.release;
      if (rule.release && !new RegExp(rule.release).test(subject || '')) { return null; }
      if (rule.upstream && !new RegExp(rule.upstream).test(pkg.version)) { return null; }

      var u = upstreamOf(pkg.version);
      var branch = u ? u.branch : '';

      if (rule.verdict === 'vulnerable') {
        var fix = rule.fix_by_branch && rule.fix_by_branch[branch] === 'gps-el7' ? gpsFixFor(pkg, branch) : fillFix(rule.fix, pkg, branch);
        return { verdict: 'vulnerable', vendor: rule.vendor, note: rule.note || '', fix: fix };
      }
      if (rule.verdict === 'patched') {
        return { verdict: 'patched', vendor: rule.vendor, note: rule.note || '' };
      }
      // A vendor's explicit backport entry for this branch beats the generic
      // upstream mode: Surý, for example, rebases 8.2+ (upstream version is
      // authoritative) but backports the fix into EOL branches it still builds.
      var fixedMap = rule.fixed || {};
      var target = u ? (fixedMap[u.full] || fixedMap[branch]) : null;
      if (target) {
        var installed = pkg.type === 'deb' ? pkg.full : pkg.version + '-' + pkg.release;
        if (vercmp(installed, target) >= 0) {
          return { verdict: 'patched', vendor: rule.vendor, fixedIn: target, note: rule.note || '' };
        }
        return { verdict: 'vulnerable', vendor: rule.vendor, fixedIn: target, note: rule.note || '', fix: fillFix(rule.fix, pkg, branch) };
      }

      if (rule.mode === 'upstream') {
        // This vendor rebases to the fixed upstream release, so the version number is authoritative.
        var st = upstreamStatus(pkg.version);
        if (st.status === 'fixed') {
          return { verdict: 'patched', vendor: rule.vendor, fixedIn: st.fixed, note: rule.note || '' };
        }
        if (st.status === 'vulnerable') {
          return { verdict: 'vulnerable', vendor: rule.vendor, fixedIn: st.fixed, note: t('js.note.predates', { version: pkg.version }), fix: fillFix(rule.fix, pkg, branch) };
        }
        return { verdict: 'unknown', vendor: rule.vendor, note: rule.eol_note || '', fix: fillFix(rule.fix, pkg, branch) };
      }

      if (rule.mode === 'pending') {
        // This vendor backports without changing the version number and had no
        // fixed build when the rule was written. A version at the fixed upstream
        // release is still proof; anything lower cannot be told from a later backport.
        var ps = upstreamStatus(pkg.version);
        if (ps.status === 'fixed') {
          return { verdict: 'patched', vendor: rule.vendor, fixedIn: ps.fixed, note: rule.note || '' };
        }
        return { verdict: 'unknown', vendor: rule.vendor, note: rule.pending_note || '', fix: fillFix(rule.fix, pkg, branch) };
      }

      // No entry for this branch: upstream 8.2+ carries the fix regardless of vendor
      // once the version is high enough, so let later rules or the generic judge decide.
      return null;
    }

    function judge(pkg) {
      for (var i = 0; i < RULES.length; i++) {
        var r = judgeWithRule(RULES[i], pkg);
        if (r) { r.pkg = pkg; return r; }
      }
      var s = upstreamStatus(pkg.version);
      var out = { pkg: pkg, vendor: '', branch: s.branch };
      if (s.status === 'fixed') {
        out.verdict = 'patched';
        out.note = t('js.note.fixed_upstream', { version: pkg.version, fixed: s.fixed });
        return out;
      }
      if (s.status === 'unknown') {
        out.verdict = 'unknown';
        out.note = s.ancient
          ? t('js.note.ancient', { version: pkg.version })
          : t('js.note.unreadable');
        return out;
      }
      if (pkg.type === 'phpv') {
        out.verdict = 'unknown';
        out.note = s.status === 'eol'
          ? t('js.note.phpv_eol', { branch: s.branch, phpv: 'php -v', rpm: 'rpm -qa', dpkg: 'dpkg -l' })
          : t('js.note.phpv_vulnerable', { version: pkg.version, fixed: s.fixed, rpm: 'rpm -qa', dpkg: 'dpkg -l' });
        return out;
      }
      out.verdict = 'unknown';
      out.note = (s.status === 'eol'
        ? t('js.note.eol', { branch: s.branch })
        : t('js.note.upstream_predates', { version: pkg.version, fixed: s.fixed })) +
        ' ' + t('js.note.no_rule', { rpm: 'rpm -q --changelog ' + pkg.name + ' | grep -E "' + campaignOf(DATA, 'changelog_grep') + '"', apt: 'apt changelog ' + pkg.name });
      out.fix = genericFix(pkg);
      return out;
    }

    // Judge the banner NVR with the same GetPageSpeed rpm rules as rpm -qa. The
    // banner cannot tell the plain php package from a software collection
    // (php71-php), whose thresholds differ per branch, so judge both shapes and
    // keep the stricter verdict. Returns null when no GetPageSpeed rule applies.
    function judgeGpsBanner(banner, phpvPkg) {
      var u = upstreamOf(banner.version);
      if (banner.deb) {
        var deb = judge(debPackage('php' + u.branch + '-cli', banner.full, phpvPkg.raw));
        deb.pkg = { type: 'phpv', name: 'php', version: banner.version, release: banner.release, full: banner.full, raw: phpvPkg.raw };
        deb.note = (deb.note ? deb.note + ' ' : '') + t('js.note.banner', { phpv: 'php -v', build: banner.full });
        return deb;
      }
      var nodot = u ? u.branch.replace('.', '') : '';
      // EL8/EL9 builds are software collections, except 7.3/7.4 on EL8, which are base-name php-* (php-rpm el8plus_shape: base).
      var el8Base = /\.el8$/.test(banner.release) && (nodot === '73' || nodot === '74');
      var shapes = /\.el(8|9)$/.test(banner.release) && !el8Base ? ['php' + nodot + '-php'] : ['php', 'php' + nodot + '-php'];
      var best = null;
      var verdicts = {};
      for (var i = 0; i < shapes.length; i++) {
        var pkg = { type: 'rpm', name: shapes[i], version: banner.version, release: banner.release, full: banner.version + '-' + banner.release, raw: phpvPkg.raw };
        var r = judge(pkg);
        if (!r.vendor) { continue; }
        verdicts[r.verdict] = true;
        if (!best || RANK[r.verdict] > RANK[best.verdict]) { best = r; }
      }
      if (!best) { return null; }
      best.pkg = { type: 'phpv', name: 'php', version: banner.version, release: banner.release, full: banner.version + '-' + banner.release, raw: phpvPkg.raw };
      best.note = (best.note ? best.note + ' ' : '') + t('js.note.banner', { phpv: 'php -v', build: best.pkg.full }) +
        (Object.keys(verdicts).length > 1 ? ' ' + t('js.note.banner_shapes') : '');
      return best;
    }

    function check(text) {
      var lines = String(text || '').split(/\r?\n/);
      var header = null;
      var families = {};
      var order = [];
      for (var i = 0; i < lines.length; i++) {
        var pkg = parseLine(lines[i]);
        if (header && /^Built by GetPageSpeed LLC/i.test(lines[i].trim())) {
          header.gpsBuilt = true;
          header.banner = gpsBanner(lines[i], header.version);
          header = null;
        }
        if (!pkg || !isRuntime(pkg)) { continue; }
        header = pkg.type === 'phpv' ? pkg : null;
        var key = familyKey(pkg);
        if (!families[key]) { families[key] = []; order.push(key); }
        families[key].push(pkg);
      }
      var results = [];
      for (var k = 0; k < order.length; k++) {
        var group = families[order[k]];
        var worst = null;
        for (var j = 0; j < group.length; j++) {
          var r = (group[j].banner && judgeGpsBanner(group[j].banner, group[j])) || judge(group[j]);
          if (!worst || RANK[r.verdict] > RANK[worst.verdict]) { worst = r; }
        }
        if (worst.pkg.type === 'phpv' && worst.pkg.gpsBuilt && !worst.pkg.release) {
          worst.note += ' ' + t('js.note.gps_built', { command: "rpm -qa 'php*-common' / dpkg -l 'php*-common'" });
        }
        results.push(worst);
      }
      var overall = 'none';
      for (var x = 0; x < results.length; x++) {
        if (overall === 'none' || RANK[results[x].verdict] > RANK[overall]) { overall = results[x].verdict; }
      }
      return { overall: overall, results: results };
    }

    return { check: check, judge: judge, data: DATA };
  }

  var ENGINE = makeEngine(DATA);
  var check = ENGINE.check;

  var ALSO = null;
  var ALSO_DATA = {};
  (function () {
    var alsoEl = document.getElementById('gps-p2s-data-also');
    try { ALSO_DATA = JSON.parse(alsoEl ? alsoEl.textContent : '{}'); } catch (e) { ALSO_DATA = {}; }
    if (ALSO_DATA && typeof ALSO_DATA === 'object' && Array.isArray(ALSO_DATA.rules) && ALSO_DATA.rules.length) {
      ALSO = makeEngine(ALSO_DATA);
    } else {
      ALSO_DATA = {};
    }
  })();

  // ---------- rendering ----------
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) { n.className = cls; }
    if (text !== undefined && text !== null) { n.textContent = text; }
    return n;
  }

  var HEADLINES = {
    vulnerable: t('js.headline.vulnerable'),
    unknown: t('js.headline.unknown'),
    patched: t('js.headline.patched', { name: campaignOf(DATA, 'name') }),
    none: t('js.headline.none')
  };
  var LABELS = { vulnerable: t('js.badge.vulnerable'), unknown: t('js.badge.unknown'), patched: t('js.badge.patched') };

  function findingItem(r) {
    var li = el('li', 'gps-p2s-finding gps-p2s-finding-' + r.verdict);
    var head = el('p', 'gps-p2s-finding-head');
    head.appendChild(el('span', 'gps-p2s-badge gps-p2s-badge-' + r.verdict, LABELS[r.verdict]));
    head.appendChild(el('code', null, r.pkg.type === 'phpv' ? 'php -v: ' + (r.pkg.full || r.pkg.version) : r.pkg.name + ' ' + (r.pkg.full || r.pkg.version)));
    li.appendChild(head);
    var detail = [];
    if (r.vendor) { detail.push(t('js.finding.vendor', { vendor: r.vendor })); }
    if (r.fixedIn) { detail.push(t('js.finding.fixed_in', { build: r.fixedIn })); }
    if (r.note) { detail.push(r.note); }
    if (detail.length) { li.appendChild(el('p', 'gps-p2s-finding-note', detail.join(' '))); }
    if (r.fix && r.verdict !== 'patched') {
      li.appendChild(el('p', 'gps-p2s-finding-fixlabel', t('js.finding.fix_label')));
      li.appendChild(el('pre', 'gps-p2s-code', r.fix));
    }
    return li;
  }

  // Second verdict card for the optional "also" data set (another campaign's rules).
  function alsoCard(also) {
    var A = ALSO_DATA.campaign || {};
    var name = A.name || '';
    var card = el('div', 'gps-p2s-verdict gps-p2s-verdict-' + also.overall + ' gps-p2s-also');
    card.appendChild(el('p', 'gps-p2s-verdict-title',
      also.overall === 'vulnerable' ? 'Not patched against ' + name
        : also.overall === 'unknown' ? name + ': cannot confirm the fix'
        : 'Also patched against ' + name));
    if (A.also_note) { card.appendChild(el('p', null, A.also_note)); }
    if (also.overall !== 'patched') {
      var list = el('ul', 'gps-p2s-findings');
      also.results.forEach(function (r) {
        if (r.verdict !== 'patched') { list.appendChild(findingItem(r)); }
      });
      card.appendChild(list);
    }
    if (A.url) {
      var a = el('a', 'gps-p2s-btn gps-p2s-btn-ghost', 'Open the ' + name + ' checker');
      a.href = A.url;
      a.setAttribute('data-gps-cta', 'also-' + A.tool);
      a.addEventListener('click', function () { gpsTrack('cta_click', { cta_target: 'also-' + A.tool }); });
      card.appendChild(a);
    }
    return card;
  }

  function render(report, target, text) {
    // Verdict class only: what the user pasted never leaves the browser.
    gpsTrack('result_shown', { mode: 'packages', verdict: report.overall });
    target.innerHTML = '';
    var card = el('div', 'gps-p2s-verdict gps-p2s-verdict-' + report.overall);
    card.appendChild(el('p', 'gps-p2s-verdict-title', HEADLINES[report.overall]));
    if (report.overall === 'none') {
      card.appendChild(el('p', null, t('js.result.none')));
      target.appendChild(card);
      return;
    }
    var list = el('ul', 'gps-p2s-findings');
    report.results.forEach(function (r) { list.appendChild(findingItem(r)); });
    card.appendChild(list);
    var after = el('p', 'gps-p2s-verdict-after');
    after.textContent = report.overall === 'patched' ? t('js.result.after_patched') : t('js.result.after');
    card.appendChild(after);
    target.appendChild(card);
    if (ALSO) {
      var also = ALSO.check(text);
      if (also.overall !== 'none') {
        target.appendChild(alsoCard(also));
        gpsTrack('result_shown', { mode: 'packages-also', verdict: also.overall });
      }
    }
    if (window.gpsCopyCode) { window.gpsCopyCode.init(); }
  }

  // ---------- URL check ----------
  var URL_MESSAGES = {
    vulnerable_version: function (r) {
      return r.eol
        ? t('js.url.vulnerable_eol', { version: r.version, branch: r.branch })
        : t('js.url.vulnerable', { version: r.version, fixed: r.fixed_upstream });
    },
    fixed_version: function (r) {
      return t('js.url.fixed', { version: r.version });
    },
    unknown_version: function (r) {
      return t('js.url.unknown_version', { version: r.version });
    },
    hidden: function () {
      return t('js.url.hidden');
    },
    no_signal: function () {
      return t('js.url.no_signal');
    }
  };
  var URL_STATE = { vulnerable_version: 'vulnerable', fixed_version: 'patched', unknown_version: 'vulnerable', hidden: 'unknown', no_signal: 'unknown' };
  var URL_TITLES = {
    vulnerable_version: t('js.url.title.vulnerable_version'),
    fixed_version: t('js.url.title.fixed_version'),
    unknown_version: t('js.url.title.unknown_version'),
    hidden: t('js.url.title.hidden'),
    no_signal: t('js.url.title.no_signal')
  };

  function renderUrl(r, target) {
    gpsTrack('result_shown', { mode: 'url', verdict: r.verdict });
    target.innerHTML = '';
    var state = URL_STATE[r.verdict] || 'unknown';
    var card = el('div', 'gps-p2s-verdict gps-p2s-verdict-' + state);
    card.appendChild(el('p', 'gps-p2s-verdict-title', URL_TITLES[r.verdict] || t('js.url.title.other')));
    card.appendChild(el('p', null, (URL_MESSAGES[r.verdict] || URL_MESSAGES.no_signal)(r)));
    if (r.evidence) {
      var ev = el('p', 'gps-p2s-finding-note');
      ev.appendChild(document.createTextNode(t('js.url.evidence')));
      ev.appendChild(el('code', null, r.evidence));
      card.appendChild(ev);
    }
    target.appendChild(card);
  }

  // A failed scan (firewalled host, bad input, rate limit, network error) is
  // usually someone checking their own server: route them to the package
  // checker, which needs no inbound access and sees backports a scan cannot.
  var URL_FAIL_TITLES = {
    unreachable: t('js.fail.title.unreachable'),
    invalid_url: t('js.fail.title.invalid_url'),
    rate_limited: t('js.fail.title.rate_limited')
  };

  function renderUrlFailure(code, message, target, guide) {
    var verdict = URL_FAIL_TITLES[code] ? code : 'request_failed';
    gpsTrack('result_shown', { mode: 'url', verdict: verdict });
    var card = el('div', 'gps-p2s-verdict gps-p2s-verdict-unknown gps-p2s-url-fallback');
    card.appendChild(el('p', 'gps-p2s-verdict-title', URL_FAIL_TITLES[code] || t('js.fail.title.other')));
    if (message) { card.appendChild(el('p', null, message)); }
    card.appendChild(el('p', null, t('js.fail.packages_instead')));
    var row = el('div', 'gps-p2s-row');
    var btn = el('button', 'gps-p2s-btn gps-p2s-btn-primary gps-p2s-to-pkg', t('js.fail.button'));
    btn.type = 'button';
    btn.addEventListener('click', function () {
      gpsTrack('cta_click', { cta_target: 'pkg-checker-fallback' });
      var tab = document.getElementById('gps-p2s-tab-pkg');
      var input = document.getElementById('gps-p2s-pkg-input');
      if (tab) { selectTab(tab); }
      var check = document.getElementById('check');
      if (check && check.scrollIntoView) { check.scrollIntoView({ block: 'start' }); }
      if (input) { input.focus(); }
    });
    row.appendChild(btn);
    if (guide) {
      var a = el('a', 'gps-p2s-btn gps-p2s-btn-ghost', campaignOf(DATA, 'guide_label'));
      a.href = guide;
      a.setAttribute('data-gps-cta', 'centos7-guide-fallback');
      a.addEventListener('click', function () { gpsTrack('cta_click', { cta_target: 'centos7-guide-fallback' }); });
      row.appendChild(a);
    }
    card.appendChild(row);
    target.appendChild(card);
  }

  function initUi() {
    var form = document.getElementById('gps-p2s-pkg-form');
    var input = document.getElementById('gps-p2s-pkg-input');
    var out = document.getElementById('gps-p2s-pkg-result');
    if (form && input && out) {
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        gpsTrack('tool_run', { mode: 'packages' });
        render(check(input.value), out, input.value);
        out.focus();
      });
    }

    var sample = document.getElementById('gps-p2s-sample');
    if (sample && input) {
      sample.addEventListener('click', function () {
        input.value = campaignOf(DATA, 'sample');
        input.focus();
      });
    }

    var tabs = document.querySelectorAll('.gps-p2s-tab');
    Array.prototype.forEach.call(tabs, function (tab) {
      tab.addEventListener('click', function () { selectTab(tab); });
      tab.addEventListener('keydown', function (e) {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') { return; }
        var group = Array.prototype.slice.call(tab.parentNode.querySelectorAll('.gps-p2s-tab'));
        var idx = group.indexOf(tab) + (e.key === 'ArrowRight' ? 1 : -1);
        var next = group[(idx + group.length) % group.length];
        selectTab(next);
        next.focus();
      });
    });

    Array.prototype.forEach.call(document.querySelectorAll('a[data-gps-cta]'), function (a) {
      a.addEventListener('click', function () {
        gpsTrack('cta_click', { cta_target: a.getAttribute('data-gps-cta') });
      });
    });

    var urlForm = document.getElementById('gps-p2s-url-form');
    var urlInput = document.getElementById('gps-p2s-url-input');
    var urlOut = document.getElementById('gps-p2s-url-result');
    if (urlForm && urlInput && urlOut) {
      urlForm.addEventListener('submit', function (e) {
        e.preventDefault();
        gpsTrack('tool_run', { mode: 'url' });
        var btn = urlForm.querySelector('button[type="submit"]');
        var idle = btn.textContent;
        btn.disabled = true;
        btn.textContent = t('js.url.checking');
        urlOut.innerHTML = '';
        window.gpsScanJob.fetch(urlForm.getAttribute('data-endpoint') + (urlForm.getAttribute('data-endpoint').indexOf('?') === -1 ? '?' : '&') + 'url=' + encodeURIComponent(urlInput.value.trim()), { headers: { Accept: 'application/json' } })
          .then(function (r) {
            if (!r.ok) {
              renderUrlFailure(r.body && r.body.code, r.body && r.body.message, urlOut, urlForm.getAttribute('data-guide'));
              return;
            }
            renderUrl(r.body, urlOut);
          })
          .catch(function () {
            renderUrlFailure('request_failed', t('js.fail.network'), urlOut, urlForm.getAttribute('data-guide'));
          })
          .then(function () {
            btn.disabled = false;
            btn.textContent = idle;
            urlOut.focus();
          });
      });
    }
  }

  function selectTab(tab) {
    var list = tab.parentNode;
    Array.prototype.forEach.call(list.querySelectorAll('.gps-p2s-tab'), function (t) {
      var on = t === tab;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.setAttribute('tabindex', on ? '0' : '-1');
      var panel = document.getElementById(t.getAttribute('aria-controls'));
      if (panel) { panel.hidden = !on; }
    });
  }

  window.gpsPhp2Shell = { check: check, vercmp: vercmp, parseLine: parseLine, also: ALSO ? { check: ALSO.check } : null };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initUi);
  } else {
    initUi();
  }
})();
