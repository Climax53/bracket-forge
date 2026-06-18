/* ==========================================================
   BracketForge — app.js
   Vanilla JS. No frameworks, no build step.
   ==========================================================
   Modules are simple IIFEs grouped by concern:
     - State:        single source of truth for bracket data
     - Storage:      localStorage persistence + theme
     - Router:       hash-based view switching
     - Builder UI:   size, entries, bulk paste
     - Bracket:      render + winner progression
     - Export:       print, SVG download
     - Templates:    ready-made starter brackets
     - Toast:        small notifications
     - Boot:         wires it all together on DOMContentLoaded
   ========================================================== */

(function () {
  'use strict';

  /* ------------------------------------------------------
   * Safe DOM helpers
   * ------------------------------------------------------ */
  const $  = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const el = (tag, attrs, children) => {
    const node = document.createElement(tag);
    if (attrs) {
      for (const k in attrs) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'dataset') Object.assign(node.dataset, attrs[k]);
        else if (k.startsWith('on') && typeof attrs[k] === 'function') {
          node.addEventListener(k.slice(2), attrs[k]);
        } else if (k === 'text') node.textContent = attrs[k];
        else node.setAttribute(k, attrs[k]);
      }
    }
    if (children) {
      (Array.isArray(children) ? children : [children]).forEach(c => {
        if (c == null) return;
        node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
      });
    }
    return node;
  };

  // All rendered text from user input is set via textContent (never innerHTML),
  // which prevents XSS. No eval, no Function(), no unsafe DOM insertions anywhere.

  /* ------------------------------------------------------
   * State
   * ------------------------------------------------------ */
  const DEFAULT_SIZE = 16;
  const ALLOWED_SIZES = [4, 8, 16, 32, 64];
  const ALLOWED_LAYOUTS = ['single', 'two-sided', 'four-regions', 'eight-sections'];
  const LAYOUT_MIN_SIZE = { 'single': 4, 'two-sided': 4, 'four-regions': 8, 'eight-sections': 16 };

  function isLayoutValid(layout, size) {
    if (!ALLOWED_LAYOUTS.includes(layout)) return false;
    return size >= (LAYOUT_MIN_SIZE[layout] || 4);
  }

  function largestValidLayout(size) {
    // fall back to widest layout that still fits; prefer user-familiar single
    if (isLayoutValid('eight-sections', size)) return 'eight-sections';
    if (isLayoutValid('four-regions', size)) return 'four-regions';
    if (isLayoutValid('two-sided', size)) return 'two-sided';
    return 'single';
  }

  const State = {
    size: DEFAULT_SIZE,
    title: '',
    // entries: array of length = size, strings (may be '')
    entries: new Array(DEFAULT_SIZE).fill(''),
    // winners: Map keyed by "r{round}-m{match}" -> 'top' | 'bottom'
    winners: {},
    theme: 'classic-sports',
    layout: 'single',

    setSize(n) {
      if (!ALLOWED_SIZES.includes(n)) return;
      const old = this.entries;
      this.size = n;
      this.entries = new Array(n).fill('').map((_, i) => old[i] || '');
      this.winners = {}; // picks reset because structure changed
      // auto-fallback layout when size drops below layout's min
      if (!isLayoutValid(this.layout, n)) {
        this.layout = 'single';
      }
      Storage.save();
    },

    setLayout(l) {
      if (!isLayoutValid(l, this.size)) return false;
      this.layout = l;
      Storage.save();
      return true;
    },

    setEntry(i, value) {
      if (i < 0 || i >= this.size) return;
      this.entries[i] = String(value || '').slice(0, 60);
      Storage.save();
    },

    setTitle(t) {
      this.title = String(t || '').slice(0, 80);
      Storage.save();
    },

    setTheme(t) {
      this.theme = t;
      document.body.dataset.theme = t;
      Storage.save();
    },

    shuffle() {
      const list = this.entries.slice();
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
      }
      this.entries = list;
      this.winners = {};
      Storage.save();
    },

    clearEntries() {
      this.entries = new Array(this.size).fill('');
      this.winners = {};
      Storage.save();
    },

    resetWinners() {
      this.winners = {};
      Storage.save();
    },

    setWinner(round, match, pick) {
      const key = 'r' + round + '-m' + match;
      if (pick === null) delete this.winners[key];
      else this.winners[key] = pick;
      Storage.save();
    },

    getWinner(round, match) {
      return this.winners['r' + round + '-m' + match] || null;
    },

    loadFrom(obj) {
      if (!obj || typeof obj !== 'object') return;
      if (ALLOWED_SIZES.includes(obj.size)) this.size = obj.size;
      if (typeof obj.title === 'string') this.title = obj.title.slice(0, 80);
      if (Array.isArray(obj.entries)) {
        this.entries = new Array(this.size).fill('').map((_, i) => {
          const v = obj.entries[i];
          return typeof v === 'string' ? v.slice(0, 60) : '';
        });
      } else {
        this.entries = new Array(this.size).fill('');
      }
      if (obj.winners && typeof obj.winners === 'object') {
        const w = {};
        Object.keys(obj.winners).forEach(k => {
          // sanitize keys & values
          if (/^r\d+-m\d+$/.test(k)) {
            const v = obj.winners[k];
            if (v === 'top' || v === 'bottom') w[k] = v;
          }
        });
        this.winners = w;
      }
      if (typeof obj.theme === 'string') {
        // only apply if a known theme value (avoid arbitrary data-attr injection)
        const known = ['classic-sports','march-madness','dark-arena','championship-gold','retro-gym','minimal-clean','neon-competition','college-style'];
        if (known.includes(obj.theme)) this.theme = obj.theme;
      }
      if (typeof obj.layout === 'string' && isLayoutValid(obj.layout, this.size)) {
        this.layout = obj.layout;
      } else {
        this.layout = 'single';
      }
    }
  };

  /* ------------------------------------------------------
   * Storage — localStorage only, with quiet failure
   * ------------------------------------------------------ */
  const Storage = {
    KEY: 'bracketforge.v1',
    save() {
      try {
        const payload = {
          size: State.size,
          title: State.title,
          entries: State.entries,
          winners: State.winners,
          theme: State.theme,
          layout: State.layout
        };
        localStorage.setItem(this.KEY, JSON.stringify(payload));
      } catch (_) { /* private mode / quota — ignore */ }
    },
    load() {
      try {
        const raw = localStorage.getItem(this.KEY);
        if (!raw) return;
        const obj = JSON.parse(raw);
        State.loadFrom(obj);
      } catch (_) { /* corrupt data — ignore */ }
    }
  };

  /* ------------------------------------------------------
   * Router — sections toggle via hash
   * ------------------------------------------------------ */
  const Router = {
    VIEWS: ['home', 'builder', 'templates', 'about'],
    init() {
      window.addEventListener('hashchange', () => this.handle());
      $$('a[data-nav]').forEach(a => {
        a.addEventListener('click', (e) => {
          const target = a.getAttribute('data-nav');
          if (!this.VIEWS.includes(target)) return;
          e.preventDefault();
          location.hash = '#' + target;
        });
      });
      this.handle();
    },
    handle() {
      const hash = (location.hash || '').replace('#', '');
      const view = this.VIEWS.includes(hash) ? hash : 'home';
      this.VIEWS.forEach(v => {
        const section = document.getElementById(v);
        if (!section) return;
        if (v === view) section.removeAttribute('hidden');
        else section.setAttribute('hidden', '');
      });
      document.body.dataset.view = view;
      $$('a[data-nav]').forEach(a => {
        a.classList.toggle('is-active', a.getAttribute('data-nav') === view);
      });
      window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
    }
  };

  /* ------------------------------------------------------
   * Builder UI — size, entries, bulk paste
   * ------------------------------------------------------ */
  const BuilderUI = {
    init() {
      // Size buttons
      $$('.size-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          const n = parseInt(btn.dataset.size, 10);
          if (!ALLOWED_SIZES.includes(n) || n === State.size) return;
          const prevLayout = State.layout;
          State.setSize(n);
          this.syncSizeUI();
          this.syncLayoutUI();
          this.renderEntries();
          Bracket.render();
          if (prevLayout !== State.layout) {
            Toast.show('Bracket set to ' + n + '. Layout reset to Single.');
          } else {
            Toast.show('Bracket size set to ' + n);
          }
        });
      });

      // Layout buttons
      $$('.layout-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          const layout = btn.dataset.layout;
          if (!ALLOWED_LAYOUTS.includes(layout)) return;
          if (!isLayoutValid(layout, State.size)) {
            Toast.show('This layout needs at least ' + (LAYOUT_MIN_SIZE[layout] || 4) + ' slots');
            return;
          }
          if (layout === State.layout) return;
          State.setLayout(layout);
          this.syncLayoutUI();
          Bracket.render();
          Toast.show('Layout: ' + this._layoutLabel(layout));
        });
      });

      // Event title
      const titleInput = $('#event-title');
      titleInput.value = State.title || '';
      titleInput.addEventListener('input', () => {
        State.setTitle(titleInput.value);
        this.syncPreviewHeader();
      });

      // Theme
      const themeSel = $('#theme-select');
      themeSel.value = State.theme;
      themeSel.addEventListener('change', () => {
        State.setTheme(themeSel.value);
        Toast.show('Theme switched');
      });

      // Bulk paste toggle
      $('#toggle-bulk').addEventListener('click', () => {
        const panel = $('#bulk-paste');
        const nowHidden = panel.hasAttribute('hidden');
        if (nowHidden) {
          panel.removeAttribute('hidden');
          $('#bulk-textarea').focus();
        } else {
          panel.setAttribute('hidden', '');
        }
      });

      $('#bulk-apply').addEventListener('click', () => this.applyBulk());
      $('#bulk-cancel').addEventListener('click', () => {
        $('#bulk-paste').setAttribute('hidden', '');
        $('#bulk-textarea').value = '';
      });

      // Actions
      $('#btn-shuffle').addEventListener('click', () => {
        State.shuffle();
        this.renderEntries();
        Bracket.render();
        Toast.show('Entries shuffled');
      });

      $('#btn-clear').addEventListener('click', () => {
        if (!State.entries.some(e => e)) return;
        if (!confirm('Clear all entries? This cannot be undone.')) return;
        State.clearEntries();
        this.renderEntries();
        Bracket.render();
        Toast.show('Entries cleared');
      });

      $('#btn-reset-wins').addEventListener('click', () => {
        if (Object.keys(State.winners).length === 0) return;
        State.resetWinners();
        Bracket.render();
        Toast.show('Advances reset');
      });

      $('#btn-reset-all').addEventListener('click', () => {
        if (!confirm('Start over? Entries and advances will be reset.')) return;
        State.clearEntries();
        this.renderEntries();
        Bracket.render();
        Toast.show('Bracket reset');
      });

      $('#btn-print').addEventListener('click', () => {
        Exporter.print();
      });

      $('#btn-download-svg').addEventListener('click', () => {
        Exporter.downloadSVG();
      });
    },

    syncSizeUI() {
      $$('.size-btn').forEach(b => {
        const active = parseInt(b.dataset.size, 10) === State.size;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-checked', active ? 'true' : 'false');
      });
      const rounds = Math.log2(State.size) | 0;
      $('#size-hint').textContent = State.size + ' slots · ' + rounds + ' rounds · Single elimination';
      this.syncPreviewHeader();
    },

    syncLayoutUI() {
      $$('.layout-btn').forEach(b => {
        const layout = b.dataset.layout;
        const valid = isLayoutValid(layout, State.size);
        const active = layout === State.layout;
        b.classList.toggle('is-active', active);
        b.classList.toggle('is-disabled', !valid);
        b.disabled = !valid;
        b.setAttribute('aria-checked', active ? 'true' : 'false');
        b.title = valid ? this._layoutLabel(layout) : 'Needs at least ' + (LAYOUT_MIN_SIZE[layout] || 4) + ' slots';
      });
      const hint = $('#layout-hint');
      if (hint) hint.textContent = this._layoutDescription(State.layout);
      this.syncPreviewHeader();
    },

    _layoutLabel(l) {
      if (l === 'two-sided') return '2 sides';
      if (l === 'four-regions') return '4 regions';
      if (l === 'eight-sections') return '8 sections';
      return 'Single panel';
    },

    _layoutDescription(l) {
      if (l === 'two-sided')       return 'Two halves meet in the middle for the championship.';
      if (l === 'four-regions')    return 'Four regional brackets feed into the Final Four.';
      if (l === 'eight-sections')  return 'Eight sections converge in the cross-section finals.';
      return 'One continuous horizontal bracket.';
    },

    syncPreviewHeader() {
      const title = State.title || 'My Tournament';
      $('#preview-event').textContent = title;
      const rounds = Math.log2(State.size) | 0;
      const layoutLabel = this._layoutLabel(State.layout);
      $('#preview-sub').textContent = layoutLabel + ' · ' + State.size + ' slots · ' + rounds + ' rounds';
    },

    renderEntries() {
      const host = $('#entries-list');
      host.textContent = '';
      for (let i = 0; i < State.size; i++) {
        const row = el('div', { class: 'entry-row' }, [
          el('span', { class: 'entry-seed', text: String(i + 1) }),
          el('input', {
            class: 'entry-input',
            type: 'text',
            placeholder: 'Entry ' + (i + 1),
            maxlength: '60',
            value: State.entries[i] || '',
            'aria-label': 'Entry ' + (i + 1),
            oninput: (e) => {
              State.setEntry(i, e.target.value);
              Bracket.updateEntry(i, e.target.value);
            }
          })
        ]);
        host.appendChild(row);
      }
    },

    applyBulk() {
      const text = $('#bulk-textarea').value || '';
      const items = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
      if (items.length === 0) {
        Toast.show('Nothing to paste');
        return;
      }
      for (let i = 0; i < State.size; i++) {
        State.setEntry(i, items[i] || '');
      }
      this.renderEntries();
      Bracket.render();
      $('#bulk-paste').setAttribute('hidden', '');
      $('#bulk-textarea').value = '';
      Toast.show('Applied ' + Math.min(items.length, State.size) + ' entries');
    }
  };

  /* ------------------------------------------------------
   * Bracket rendering & progression
   *
   * Renders the bracket by computing every match's (x, y) coordinate up
   * front, then placing slots as absolutely-positioned HTML and drawing
   * the connector lines as a single SVG layer. This keeps lines pixel-
   * aligned with their slots regardless of size or layout (single,
   * two-sided, 4 regions, 8 sections), and matches how a real NCAA
   * bracket print sheet is composed.
   *
   * Layout model:
   *   rounds[0] = Round 1 (N/2 matches)
   *   rounds[k] = 2^(log2(N) - 1 - k) matches
   *   Last round is the championship match.
   * ------------------------------------------------------ */
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const Bracket = {
    host: null,

    ROUND_LABELS_BY_SIZE: {
      4:  ['Semifinals', 'Final'],
      8:  ['Quarterfinals', 'Semifinals', 'Final'],
      16: ['Round of 16', 'Quarterfinals', 'Semifinals', 'Final'],
      32: ['Round of 32', 'Sweet 16', 'Elite 8', 'Semifinals', 'Final'],
      64: ['Round of 64', 'Round of 32', 'Sweet 16', 'Elite 8', 'Final Four', 'Championship']
    },

    REGION_NAMES_4: ['East', 'West', 'South', 'Midwest'],
    REGION_NAMES_8: ['Section A', 'Section B', 'Section C', 'Section D',
                     'Section E', 'Section F', 'Section G', 'Section H'],

    PAD_X: 16,
    PAD_Y: 32,
    PAD_BOTTOM: 18,

    init() {
      this.host = $('#bracket');
    },

    /**
     * Compute the entries feeding each match in each round.
     * Round 0 uses State.entries directly. Subsequent rounds use winners.
     *
     * Returns: rounds[r] = [{top, bottom}] where top/bottom are
     *   { name: string, seed: number } or null for empty slot.
     */
    computeRounds() {
      const size = State.size;
      const totalRounds = Math.log2(size) | 0;
      const rounds = [];

      const r0 = [];
      for (let m = 0; m < size / 2; m++) {
        r0.push({
          top: this._entryInfo(m * 2),
          bottom: this._entryInfo(m * 2 + 1)
        });
      }
      rounds.push(r0);

      for (let r = 1; r < totalRounds; r++) {
        const prev = rounds[r - 1];
        const matches = [];
        for (let m = 0; m < prev.length / 2; m++) {
          const topMatch = prev[m * 2];
          const botMatch = prev[m * 2 + 1];
          const topPick = State.getWinner(r - 1, m * 2);
          const botPick = State.getWinner(r - 1, m * 2 + 1);
          matches.push({
            top: topPick ? topMatch[topPick] : null,
            bottom: botPick ? botMatch[botPick] : null
          });
        }
        rounds.push(matches);
      }

      return rounds;
    },

    _entryInfo(index) {
      const name = State.entries[index];
      if (!name) return null;
      return { name: name, seed: index + 1 };
    },

    /**
     * Per-size pixel dimensions. Tighter for larger brackets so a 64-team
     * board still fits a typical viewport without text overlap.
     */
    _getDims() {
      const size = State.size;
      if (size >= 64) return { slotW: 138, slotH: 22, fontSize: 11, seedFontSize:  9, colGap: 22, slotGap: 3, matchPitch:  52 };
      if (size >= 32) return { slotW: 158, slotH: 26, fontSize: 12, seedFontSize: 10, colGap: 26, slotGap: 4, matchPitch:  66 };
      if (size >= 16) return { slotW: 174, slotH: 30, fontSize: 13, seedFontSize: 10, colGap: 30, slotGap: 5, matchPitch:  78 };
      if (size >=  8) return { slotW: 188, slotH: 36, fontSize: 14, seedFontSize: 11, colGap: 36, slotGap: 6, matchPitch: 100 };
      return            { slotW: 200, slotH: 42, fontSize: 14, seedFontSize: 11, colGap: 44, slotGap: 8, matchPitch: 130 };
    },

    render() {
      if (!this.host) return;
      const size = State.size;
      const totalRounds = Math.log2(size) | 0;
      const rounds = this.computeRounds();

      // Reset host
      this.host.textContent = '';
      this.host.removeAttribute('style');
      this.host.className = 'bracket-host';
      this.host.dataset.size = String(size);
      this.host.dataset.layout = State.layout;

      const layout = State.layout;
      if (layout === 'two-sided' && isLayoutValid('two-sided', size)) {
        this._renderSplit(rounds, totalRounds, 2);
      } else if (layout === 'four-regions' && isLayoutValid('four-regions', size)) {
        this._renderSplit(rounds, totalRounds, 4);
      } else if (layout === 'eight-sections' && isLayoutValid('eight-sections', size)) {
        this._renderSplit(rounds, totalRounds, 8);
      } else {
        this._renderSingle(rounds, totalRounds);
      }

      const champPick = State.getWinner(totalRounds - 1, 0);
      let champ = null;
      if (champPick) champ = rounds[totalRounds - 1][0][champPick];
      this._renderChampion(champ);
    },

    /* ----- Single layout: rounds left → right, champion on the right ----- */
    _renderSingle(rounds, totalRounds) {
      const dims = this._getDims();
      const PAD_X = this.PAD_X;
      const PAD_Y = this.PAD_Y;
      const numR0 = rounds[0].length;

      // pos[r][m] = { x: left-edge x, yc: vertical center y of the match }
      const pos = [];
      const r0 = [];
      for (let m = 0; m < numR0; m++) {
        r0.push({ x: PAD_X, yc: PAD_Y + (m + 0.5) * dims.matchPitch });
      }
      pos.push(r0);
      for (let r = 1; r < totalRounds; r++) {
        const arr = [];
        for (let m = 0; m < rounds[r].length; m++) {
          const a = pos[r - 1][m * 2];
          const b = pos[r - 1][m * 2 + 1];
          arr.push({
            x: PAD_X + r * (dims.slotW + dims.colGap),
            yc: (a.yc + b.yc) / 2
          });
        }
        pos.push(arr);
      }

      // Champion crown column: a celebratory banner to the right of the final
      const finalPos = pos[totalRounds - 1][0];
      const crownW = Math.max(dims.slotW, 180);
      const crownH = 50;
      const champCrownX = PAD_X + totalRounds * (dims.slotW + dims.colGap);
      const champCrownY = finalPos.yc;

      const totalW = champCrownX + crownW + PAD_X;
      const lastR0 = pos[0][numR0 - 1];
      const totalH = lastR0.yc + dims.slotH + dims.slotGap / 2 + this.PAD_BOTTOM;

      this._setHostSize(totalW, totalH);

      // Connectors
      const svg = this._svgStart(totalW, totalH);
      for (let r = 0; r < totalRounds - 1; r++) {
        for (let p = 0; p < pos[r].length / 2; p++) {
          const a = pos[r][p * 2];
          const b = pos[r][p * 2 + 1];
          const c = pos[r + 1][p];
          this._drawConnector(svg,
            a.x + dims.slotW, a.yc,
            b.x + dims.slotW, b.yc,
            c.x, c.yc,
            this._pairActive(r, p));
        }
      }
      // Final → champion crown
      const finalPick = State.getWinner(totalRounds - 1, 0);
      this._addLine(svg,
        finalPos.x + dims.slotW, finalPos.yc, champCrownX, finalPos.yc,
        finalPick);
      this.host.appendChild(svg);

      // Round headers
      const labels = this.ROUND_LABELS_BY_SIZE[State.size] || [];
      for (let r = 0; r < totalRounds; r++) {
        this.host.appendChild(this._buildRoundHeader(
          labels[r] || ('Round ' + (r + 1)),
          PAD_X + r * (dims.slotW + dims.colGap),
          dims.slotW,
          r === totalRounds - 1
        ));
      }
      this.host.appendChild(this._buildRoundHeader('Champion', champCrownX, crownW, true));

      // Slots
      for (let r = 0; r < totalRounds; r++) {
        for (let p = 0; p < pos[r].length; p++) {
          this._appendMatch(rounds[r][p], r, p, pos[r][p].x, pos[r][p].yc, dims);
        }
      }

      // Champion crown
      let champEntry = null;
      if (finalPick) champEntry = rounds[totalRounds - 1][0][finalPick];
      this._appendChampionCrown(champEntry, champCrownX, champCrownY, crownW, crownH);
    },

    /* ----- Split layout: two halves + central championship -----
     * groupCount: 2 (two-sided), 4 (regions), 8 (sections)
     * Real NCAA structure has two mirrored halves; "regions" / "sections"
     * are vertical groupings of round-0 matches within each half. The
     * innermost left round is the L semifinal; it bends UP into the
     * championship's TOP slot. The R semifinal bends DOWN into the BOTTOM
     * slot. Both halves are y-aligned so the bracket reads symmetrically.
     */
    _renderSplit(rounds, totalRounds, groupCount) {
      const dims = this._getDims();
      const PAD_X = this.PAD_X;
      const PAD_Y = this.PAD_Y;
      const numR0 = rounds[0].length;
      const halfNumR0 = numR0 / 2;
      const halfGroupCount = groupCount / 2;
      const matchesPerGroup = halfNumR0 / halfGroupCount;
      const REGION_GAP = halfGroupCount > 1 ? 36 : 0;
      const REGION_LABEL_W = halfGroupCount > 1 ? 26 : 0;

      // Y of round-0 match m within a half (same for left and right)
      const r0Y = (m) => {
        const g = Math.floor(m / matchesPerGroup);
        const inIdx = m - g * matchesPerGroup;
        return PAD_Y +
          g * (matchesPerGroup * dims.matchPitch + REGION_GAP) +
          (inIdx + 0.5) * dims.matchPitch;
      };

      const leftX = (r) => PAD_X + REGION_LABEL_W + r * (dims.slotW + dims.colGap);

      // Compute left half positions (rounds 0..R-2)
      const leftPos = [];
      const r0L = [];
      for (let m = 0; m < halfNumR0; m++) r0L.push({ x: leftX(0), yc: r0Y(m) });
      leftPos.push(r0L);
      for (let r = 1; r < totalRounds - 1; r++) {
        const arr = [];
        for (let m = 0; m < rounds[r].length / 2; m++) {
          const a = leftPos[r - 1][m * 2];
          const b = leftPos[r - 1][m * 2 + 1];
          arr.push({ x: leftX(r), yc: (a.yc + b.yc) / 2 });
        }
        leftPos.push(arr);
      }

      // Center: championship + champion crown
      const leftRightEdge = leftX(totalRounds - 2) + dims.slotW;
      const champX = leftRightEdge + dims.colGap + 14;
      const champCenterY = leftPos[totalRounds - 2][0].yc;
      const champTopY = champCenterY - dims.slotH / 2 - dims.slotGap / 2;
      const champBotY = champCenterY + dims.slotH / 2 + dims.slotGap / 2;
      const crownW = Math.max(dims.slotW, 180);
      const crownH = 50;
      const crownGap = 28;
      const crownY = champCenterY + dims.slotH + dims.slotGap / 2 + crownGap + crownH / 2;

      const rightStart = champX + dims.slotW + dims.colGap + 14;
      const rightX = (r) => rightStart + (totalRounds - 2 - r) * (dims.slotW + dims.colGap);

      // Right half positions (rounds 0..R-2), mirrored
      const rightPos = [];
      const r0R = [];
      for (let m = 0; m < halfNumR0; m++) r0R.push({ x: rightX(0), yc: r0Y(m) });
      rightPos.push(r0R);
      for (let r = 1; r < totalRounds - 1; r++) {
        const arr = [];
        for (let m = 0; m < rounds[r].length / 2; m++) {
          const a = rightPos[r - 1][m * 2];
          const b = rightPos[r - 1][m * 2 + 1];
          arr.push({ x: rightX(r), yc: (a.yc + b.yc) / 2 });
        }
        rightPos.push(arr);
      }

      const totalW = rightX(0) + dims.slotW + REGION_LABEL_W + PAD_X;
      const lastR0Y = r0Y(halfNumR0 - 1) + dims.slotH + dims.slotGap / 2;
      const totalH = Math.max(lastR0Y, crownY + crownH / 2) + this.PAD_BOTTOM;

      this._setHostSize(totalW, totalH);

      // Connectors
      const svg = this._svgStart(totalW, totalH);

      // Left half internal connectors
      for (let r = 0; r < totalRounds - 2; r++) {
        for (let p = 0; p < leftPos[r].length / 2; p++) {
          const a = leftPos[r][p * 2];
          const b = leftPos[r][p * 2 + 1];
          const c = leftPos[r + 1][p];
          this._drawConnector(svg,
            a.x + dims.slotW, a.yc,
            b.x + dims.slotW, b.yc,
            c.x, c.yc,
            this._pairActive(r, p));
        }
      }
      // L semi → championship TOP slot
      const lSemi = leftPos[totalRounds - 2][0];
      const lSemiPick = State.getWinner(totalRounds - 2, 0);
      const lMid = (lSemi.x + dims.slotW + champX) / 2;
      this._addPath(svg,
        'M' + (lSemi.x + dims.slotW) + ' ' + lSemi.yc +
        ' H' + lMid + ' V' + champTopY + ' H' + champX,
        lSemiPick);

      // Right half internal connectors (mirrored: x grows leftward toward center)
      for (let r = 0; r < totalRounds - 2; r++) {
        for (let p = 0; p < rightPos[r].length / 2; p++) {
          const a = rightPos[r][p * 2];
          const b = rightPos[r][p * 2 + 1];
          const c = rightPos[r + 1][p];
          const offset = rounds[r].length / 2;
          const aPick = State.getWinner(r, offset + p * 2);
          const bPick = State.getWinner(r, offset + p * 2 + 1);
          this._drawConnector(svg,
            a.x, a.yc,
            b.x, b.yc,
            c.x + dims.slotW, c.yc,
            !!(aPick || bPick));
        }
      }
      // R semi → championship BOTTOM slot
      const rSemi = rightPos[totalRounds - 2][0];
      const rSemiOffset = rounds[totalRounds - 2].length / 2;
      const rSemiPick = State.getWinner(totalRounds - 2, rSemiOffset);
      const rMid = (rSemi.x + champX + dims.slotW) / 2;
      this._addPath(svg,
        'M' + rSemi.x + ' ' + rSemi.yc +
        ' H' + rMid + ' V' + champBotY + ' H' + (champX + dims.slotW),
        rSemiPick);

      // Championship → champion crown (vertical drop)
      const champFinalPick = State.getWinner(totalRounds - 1, 0);
      this._addPath(svg,
        'M' + (champX + dims.slotW / 2) + ' ' + (champBotY + dims.slotH / 2) +
        ' V' + (crownY - crownH / 2),
        champFinalPick);

      this.host.appendChild(svg);

      // Round headers — left half
      const labels = this.ROUND_LABELS_BY_SIZE[State.size] || [];
      for (let r = 0; r < totalRounds - 1; r++) {
        this.host.appendChild(this._buildRoundHeader(
          labels[r] || ('Round ' + (r + 1)), leftX(r), dims.slotW
        ));
      }
      // Round headers — right half (mirrored x, same labels)
      for (let r = 0; r < totalRounds - 1; r++) {
        this.host.appendChild(this._buildRoundHeader(
          labels[r] || ('Round ' + (r + 1)), rightX(r), dims.slotW
        ));
      }
      // Championship label
      this.host.appendChild(this._buildRoundHeader(
        labels[totalRounds - 1] || 'Championship', champX, dims.slotW, true
      ));

      // Region bands
      if (halfGroupCount > 1) {
        const names = groupCount === 8 ? this.REGION_NAMES_8 : this.REGION_NAMES_4;
        for (let g = 0; g < halfGroupCount; g++) {
          const yStart = PAD_Y + g * (matchesPerGroup * dims.matchPitch + REGION_GAP);
          const yEnd = yStart + matchesPerGroup * dims.matchPitch;
          // Left half region (outer-left edge)
          this.host.appendChild(this._buildRegionBand(
            names[g] || ('Region ' + (g + 1)),
            PAD_X, yStart, REGION_LABEL_W, yEnd - yStart, 'left'
          ));
          // Right half region (outer-right edge)
          this.host.appendChild(this._buildRegionBand(
            names[halfGroupCount + g] || ('Region ' + (halfGroupCount + g + 1)),
            totalW - PAD_X - REGION_LABEL_W, yStart, REGION_LABEL_W, yEnd - yStart, 'right'
          ));
        }
      }

      // Match slots — left half
      for (let r = 0; r < totalRounds - 1; r++) {
        for (let p = 0; p < leftPos[r].length; p++) {
          this._appendMatch(rounds[r][p], r, p, leftPos[r][p].x, leftPos[r][p].yc, dims);
        }
      }
      // Match slots — right half (matches indexed at offset)
      for (let r = 0; r < totalRounds - 1; r++) {
        const offset = rounds[r].length / 2;
        for (let p = 0; p < rightPos[r].length; p++) {
          this._appendMatch(rounds[r][offset + p], r, offset + p,
            rightPos[r][p].x, rightPos[r][p].yc, dims);
        }
      }

      // Championship match
      this._appendMatch(rounds[totalRounds - 1][0], totalRounds - 1, 0, champX, champCenterY, dims);

      // Champion crown
      let champEntry = null;
      if (champFinalPick) champEntry = rounds[totalRounds - 1][0][champFinalPick];
      this._appendChampionCrown(
        champEntry,
        champX + dims.slotW / 2 - crownW / 2,
        crownY,
        crownW, crownH
      );
    },

    /* ----- DOM/SVG helpers ----- */

    _setHostSize(w, h) {
      this.host.style.position = 'relative';
      this.host.style.width = w + 'px';
      this.host.style.height = h + 'px';
      this.host.style.minWidth = w + 'px';
    },

    _svgStart(w, h) {
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('class', 'bracket-svg');
      svg.setAttribute('width', String(w));
      svg.setAttribute('height', String(h));
      svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
      return svg;
    },

    _pairActive(r, p) {
      return !!(State.getWinner(r, p * 2) || State.getWinner(r, p * 2 + 1));
    },

    /**
     * Two child stubs + the vertical between them + an out-stub to the parent.
     * Works for both halves: pass the appropriate "exit" x for each child and
     * the appropriate "entry" x for the parent.
     */
    _drawConnector(svg, ax, ay, bx, by, cx, cy, active) {
      // ax/ay = first child's stub start; bx/by = second child's stub start.
      // For the LEFT half these are the right edges of the children, with the
      // parent at cx (= left edge of the next round's match). For the RIGHT
      // half they're the left edges, with cx = right edge of the next round.
      const childExitX = ax;
      const parentEntryX = cx;
      const midX = (childExitX + parentEntryX) / 2;
      const d =
        'M' + childExitX + ' ' + ay + ' H' + midX +
        ' V' + by + ' H' + bx +
        ' M' + midX + ' ' + cy + ' H' + parentEntryX;
      this._addPath(svg, d, active);
    },

    _addPath(svg, d, active) {
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', d);
      path.setAttribute('class', 'bracket-line' + (active ? ' is-active' : ''));
      svg.appendChild(path);
    },

    _addLine(svg, x1, y1, x2, y2, active) {
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', 'M' + x1 + ' ' + y1 + ' H' + x2);
      path.setAttribute('class', 'bracket-line' + (active ? ' is-active' : ''));
      svg.appendChild(path);
    },

    _buildRoundHeader(label, x, w, isFinal) {
      return el('div', {
        class: 'rh' + (isFinal ? ' rh-final' : ''),
        style: 'left:' + x + 'px;top:6px;width:' + w + 'px;',
        text: label
      });
    },

    _buildRegionBand(name, x, y, w, h, side) {
      return el('div', {
        class: 'region-band region-band-' + side,
        style: 'left:' + x + 'px;top:' + y + 'px;width:' + w + 'px;height:' + h + 'px;'
      }, [
        el('span', { class: 'region-band-name', text: name })
      ]);
    },

    _appendMatch(match, r, m, x, yc, dims) {
      if (!match) return;
      const currentPick = State.getWinner(r, m);
      const matchH = 2 * dims.slotH + dims.slotGap;
      const cls = ['match-pos'];
      if (currentPick) cls.push('is-decided', 'is-decided-' + currentPick);
      const matchEl = el('div', {
        class: cls.join(' '),
        style: 'left:' + x + 'px;top:' + (yc - matchH / 2) + 'px;' +
               'width:' + dims.slotW + 'px;height:' + matchH + 'px;',
        dataset: { round: String(r), match: String(m) }
      });
      matchEl.appendChild(this._renderSlot(match.top, r, m, 'top', currentPick, dims));
      matchEl.appendChild(this._renderSlot(match.bottom, r, m, 'bottom', currentPick, dims));
      this.host.appendChild(matchEl);
    },

    _renderSlot(entry, round, match, side, currentPick, dims) {
      const isEmpty = !entry;
      const isWinner = currentPick === side;
      const isLoser = currentPick && currentPick !== side;

      const cls = ['slot'];
      if (isEmpty) cls.push('is-empty');
      if (isWinner) cls.push('is-winner');
      if (isLoser) cls.push('is-loser');

      const slotEl = el('div', {
        class: cls.join(' '),
        role: 'button',
        tabindex: isEmpty ? '-1' : '0',
        dataset: { round: String(round), match: String(match), side: side },
        'aria-pressed': isWinner ? 'true' : 'false',
        style: 'height:' + dims.slotH + 'px;font-size:' + dims.fontSize + 'px;'
      });

      slotEl.appendChild(el('span', {
        class: 'slot-seed',
        text: entry ? String(entry.seed) : '',
        style: 'font-size:' + dims.seedFontSize + 'px;'
      }));
      slotEl.appendChild(el('span', { class: 'slot-name', text: entry ? entry.name : 'TBD' }));

      if (!isEmpty) {
        slotEl.addEventListener('click', () => this._advance(round, match, side));
        slotEl.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            this._advance(round, match, side);
          }
        });
      }
      return slotEl;
    },

    _appendChampionCrown(entry, x, yc, w, h) {
      const isSet = !!entry;
      const cls = ['champ-crown'];
      if (!isSet) cls.push('is-empty');
      const crown = el('div', {
        class: cls.join(' '),
        style: 'left:' + x + 'px;top:' + (yc - h / 2) + 'px;' +
               'width:' + w + 'px;height:' + h + 'px;'
      }, [
        el('div', { class: 'champ-crown-label', text: 'Champion' }),
        el('div', { class: 'champ-crown-name', text: isSet ? entry.name : '—' })
      ]);
      this.host.appendChild(crown);
    },

    _advance(round, match, side) {
      const existing = State.getWinner(round, match);
      if (existing === side) {
        State.setWinner(round, match, null);
        this._clearDownstream(round, match);
      } else {
        State.setWinner(round, match, side);
        this._clearDownstream(round, match);
      }
      this.render();
    },

    _clearDownstream(round, match) {
      const totalRounds = Math.log2(State.size) | 0;
      let currentMatch = match;
      for (let r = round + 1; r < totalRounds; r++) {
        currentMatch = Math.floor(currentMatch / 2);
        State.setWinner(r, currentMatch, null);
      }
    },

    updateEntry(index, value) {
      this.render();
    },

    _renderChampion(champ) {
      const nameEl = $('#champ-name');
      if (!nameEl) return;
      if (champ && champ.name) {
        nameEl.textContent = champ.name;
        nameEl.classList.add('is-set');
      } else {
        nameEl.textContent = '—';
        nameEl.classList.remove('is-set');
      }
    }
  };

  /* ------------------------------------------------------
   * Pan — click-and-drag panning on the bracket preview.
   *
   * The bracket canvas can easily exceed viewport width/height
   * (especially 64-team × 4-region). Instead of relying only on
   * the browser's scrollbars, let the user grab and drag the map.
   *
   * Design:
   *  - Mouse down: record start point + current scrollLeft/Top
   *  - Mouse move: if moved past a threshold, enter drag mode and
   *    scroll the container inversely with the pointer delta.
   *  - Mouse up: if we dragged, suppress the subsequent `click`
   *    event so slots don't advance by accident after a drag.
   *  - Global listeners on document so drag keeps tracking even
   *    when the cursor leaves the scroll area.
   * ------------------------------------------------------ */
  const Pan = {
    init(scrollEl) {
      if (!scrollEl) return;
      let isDown = false;
      let dragged = false;
      let startX = 0, startY = 0;
      let startScrollLeft = 0, startScrollTop = 0;
      const THRESHOLD = 5;

      scrollEl.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        isDown = true;
        dragged = false;
        startX = e.clientX;
        startY = e.clientY;
        startScrollLeft = scrollEl.scrollLeft;
        startScrollTop = scrollEl.scrollTop;
      });

      document.addEventListener('mousemove', (e) => {
        if (!isDown) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (!dragged && (Math.abs(dx) > THRESHOLD || Math.abs(dy) > THRESHOLD)) {
          dragged = true;
          scrollEl.classList.add('is-dragging');
        }
        if (dragged) {
          e.preventDefault();
          scrollEl.scrollLeft = startScrollLeft - dx;
          scrollEl.scrollTop = startScrollTop - dy;
        }
      });

      document.addEventListener('mouseup', () => {
        if (!isDown) return;
        if (dragged) {
          // Suppress the click that follows a drag so we don't
          // accidentally advance a slot winner when the pointer
          // lands on one at the end of a pan gesture.
          const suppress = (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
          };
          scrollEl.addEventListener('click', suppress, { once: true, capture: true });
          setTimeout(() => {
            scrollEl.removeEventListener('click', suppress, { capture: true });
          }, 50);
        }
        isDown = false;
        dragged = false;
        scrollEl.classList.remove('is-dragging');
      });
    }
  };

  /* ------------------------------------------------------
   * Export — print & SVG snapshot
   * ------------------------------------------------------ */
  const Exporter = {
    print() {
      window.print();
    },

    downloadSVG() {
      const svg = this._buildSVG();
      if (!svg) return;
      const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safeTitle = (State.title || 'bracket').replace(/[^a-z0-9_\-]+/gi, '_').toLowerCase() || 'bracket';
      a.href = url;
      a.download = safeTitle + '_' + State.size + '.svg';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      Toast.show('SVG downloaded');
    },

    _buildSVG() {
      const size = State.size;
      const totalRounds = Math.log2(size) | 0;
      const rounds = Bracket.computeRounds();

      // Measurements
      const SLOT_W = size >= 32 ? 150 : 170;
      const SLOT_H = size >= 64 ? 24 : size >= 32 ? 28 : 32;
      const COL_GAP = 40;
      const PAD = 40;
      const FONT_SIZE = size >= 32 ? 11 : 13;
      const SEED_FONT = size >= 32 ? 9 : 10;
      const TITLE_H = 64;

      // Vertical spacing: round 1 matches are evenly spaced
      const numR1 = size / 2;
      const matchBlock = SLOT_H * 2 + 6;           // two slots stacked + gap
      const gapR1 = Math.max(16, size >= 32 ? 12 : 20);
      const totalH = numR1 * matchBlock + (numR1 - 1) * gapR1 + PAD * 2 + TITLE_H;
      const totalW = (totalRounds + 1) * (SLOT_W + COL_GAP) + PAD * 2 + 80;

      // Read current theme colors from CSS variables
      const cs = getComputedStyle(document.body);
      const bg = cs.getPropertyValue('--c-bg').trim() || '#ffffff';
      const panel = cs.getPropertyValue('--c-panel').trim() || '#ffffff';
      const border = cs.getPropertyValue('--c-border').trim() || '#dddddd';
      const text = cs.getPropertyValue('--c-text').trim() || '#111111';
      const muted = cs.getPropertyValue('--c-muted').trim() || '#888888';
      const accent = cs.getPropertyValue('--c-accent').trim() || '#0057ff';
      const winBg = cs.getPropertyValue('--c-win-bg').trim() || accent;
      const winText = cs.getPropertyValue('--c-win-text').trim() || '#ffffff';
      const line = cs.getPropertyValue('--c-line').trim() || '#bbbbbb';
      const lineActive = cs.getPropertyValue('--c-line-active').trim() || accent;
      const champ = cs.getPropertyValue('--c-champ').trim() || accent;

      const out = [];
      out.push(
        '<?xml version="1.0" encoding="UTF-8"?>' +
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + totalW + ' ' + totalH + '" width="' + totalW + '" height="' + totalH + '">' +
        '<rect width="100%" height="100%" fill="' + bg + '"/>' +
        '<text x="' + PAD + '" y="' + (PAD + 8) + '" fill="' + text + '" font-family="Inter, Arial, sans-serif" font-weight="700" font-size="22">' +
          this._escape(State.title || 'My Tournament') +
        '</text>' +
        '<text x="' + PAD + '" y="' + (PAD + 32) + '" fill="' + muted + '" font-family="Inter, Arial, sans-serif" font-size="11" letter-spacing="1.4">' +
          'SINGLE ELIMINATION · ' + size + ' SLOTS · ' + totalRounds + ' ROUNDS' +
        '</text>'
      );

      // Precompute y-centers for each match per round
      const centers = [];
      for (let r = 0; r < totalRounds; r++) {
        const matches = rounds[r].length;
        const spacing = (numR1 * matchBlock + (numR1 - 1) * gapR1) / matches;
        const arr = [];
        for (let m = 0; m < matches; m++) {
          arr.push(PAD + TITLE_H + spacing * (m + 0.5));
        }
        centers.push(arr);
      }
      // Champion column center
      const champY = centers[totalRounds - 1] ? centers[totalRounds - 1][0] : (PAD + totalH / 2);

      // Lines first
      for (let r = 0; r < totalRounds - 1; r++) {
        const x1 = PAD + (r + 1) * (SLOT_W + COL_GAP);     // right edge of this round's slot
        const x2 = x1 + COL_GAP;                            // left edge of next round's slot
        const midX = x1 + COL_GAP / 2;
        for (let m = 0; m < centers[r].length; m += 2) {
          const y1 = centers[r][m];
          const y2 = centers[r][m + 1];
          const yMid = centers[r + 1][Math.floor(m / 2)];
          const topPick = State.getWinner(r, m);
          const botPick = State.getWinner(r, m + 1);

          const stroke = (topPick || botPick) ? lineActive : line;
          out.push(
            '<path d="M' + x1 + ' ' + y1 + ' H' + midX + ' V' + yMid +
            ' M' + x1 + ' ' + y2 + ' H' + midX + ' V' + yMid +
            ' M' + midX + ' ' + yMid + ' H' + x2 +
            '" stroke="' + stroke + '" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'
          );
        }
      }

      // Line from final to champion column
      if (totalRounds >= 1) {
        const x1 = PAD + totalRounds * (SLOT_W + COL_GAP);
        const x2 = x1 + COL_GAP;
        const finalPick = State.getWinner(totalRounds - 1, 0);
        const stroke = finalPick ? lineActive : line;
        out.push(
          '<path d="M' + x1 + ' ' + champY + ' H' + x2 +
          '" stroke="' + stroke + '" stroke-width="2" fill="none" stroke-linecap="round"/>'
        );
      }

      // Slots
      for (let r = 0; r < totalRounds; r++) {
        const x = PAD + r * (SLOT_W + COL_GAP);
        rounds[r].forEach((mm, m) => {
          const cy = centers[r][m];
          const pick = State.getWinner(r, m);
          // top
          out.push(this._slotSVG(x, cy - (SLOT_H / 2) - 3 - SLOT_H, SLOT_W, SLOT_H, mm.top, pick === 'top', pick === 'bottom', panel, border, text, winBg, winText, muted, FONT_SIZE, SEED_FONT));
          // bottom
          out.push(this._slotSVG(x, cy + (SLOT_H / 2) + 3, SLOT_W, SLOT_H, mm.bottom, pick === 'bottom', pick === 'top', panel, border, text, winBg, winText, muted, FONT_SIZE, SEED_FONT));
        });
      }

      // Champion column
      const champPick = State.getWinner(totalRounds - 1, 0);
      let champEntry = null;
      if (champPick) champEntry = rounds[totalRounds - 1][0][champPick];
      const champX = PAD + totalRounds * (SLOT_W + COL_GAP);
      const champBg = champEntry ? champ : panel;
      const champTxtColor = champEntry ? (winText) : muted;
      out.push(
        '<rect x="' + champX + '" y="' + (champY - SLOT_H / 2 - 4) + '" rx="6" width="' + SLOT_W + '" height="' + (SLOT_H + 8) + '" ' +
          'fill="' + champBg + '" stroke="' + (champEntry ? champBg : border) + '" stroke-width="1"/>' +
        '<text x="' + (champX + SLOT_W / 2) + '" y="' + (champY + 4) + '" fill="' + champTxtColor + '" ' +
          'text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="' + (FONT_SIZE + 1) + '" font-weight="700">' +
          this._escape(champEntry ? champEntry.name : 'Champion') +
        '</text>'
      );

      // Round labels
      for (let r = 0; r < totalRounds; r++) {
        const x = PAD + r * (SLOT_W + COL_GAP);
        out.push(
          '<text x="' + x + '" y="' + (PAD + TITLE_H - 14) + '" fill="' + muted + '" ' +
            'font-family="Inter, Arial, sans-serif" font-size="10" letter-spacing="1.4" font-weight="700">' +
            this._escape((Bracket.ROUND_LABELS_BY_SIZE[size] || [])[r] || ('ROUND ' + (r + 1))).toUpperCase() +
          '</text>'
        );
      }
      out.push(
        '<text x="' + (PAD + totalRounds * (SLOT_W + COL_GAP)) + '" y="' + (PAD + TITLE_H - 14) + '" fill="' + champ + '" ' +
          'font-family="Inter, Arial, sans-serif" font-size="10" letter-spacing="1.4" font-weight="700">CHAMPION</text>'
      );

      out.push('</svg>');
      return out.join('');
    },

    _slotSVG(x, y, w, h, entry, isWinner, isLoser, panel, border, text, winBg, winText, muted, fs, seedFs) {
      const fill = isWinner ? winBg : panel;
      const strokeCol = isWinner ? winBg : border;
      const textCol = isWinner ? winText : (entry ? text : muted);
      const opacity = isLoser ? 0.5 : 1;
      const name = entry ? entry.name : 'TBD';
      const seed = entry ? String(entry.seed) : '';
      return (
        '<g opacity="' + opacity + '">' +
          '<rect x="' + x + '" y="' + y + '" rx="4" width="' + w + '" height="' + h + '" fill="' + fill + '" stroke="' + strokeCol + '" stroke-width="1"/>' +
          (seed
            ? '<text x="' + (x + 12) + '" y="' + (y + h / 2 + 3) + '" fill="' + (isWinner ? winText : muted) + '" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="' + seedFs + '" font-weight="700">' + this._escape(seed) + '</text>'
            : '') +
          '<text x="' + (x + 22) + '" y="' + (y + h / 2 + 4) + '" fill="' + textCol + '" font-family="Inter, Arial, sans-serif" font-size="' + fs + '" font-weight="' + (isWinner ? 700 : 500) + '">' +
            this._escape(this._truncate(name, w - 30, fs)) +
          '</text>' +
        '</g>'
      );
    },

    _truncate(str, pxWidth, fs) {
      // rough char budget, since SVG doesn't measure text easily here
      const maxChars = Math.max(4, Math.floor(pxWidth / (fs * 0.58)));
      if (str.length <= maxChars) return str;
      return str.slice(0, maxChars - 1) + '…';
    },

    _escape(s) {
      return String(s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }
  };

  /* ------------------------------------------------------
   * Templates — quick-start presets
   * ------------------------------------------------------ */
  const Templates = {
    PRESETS: [
      {
        id: 'college-8',
        title: 'Campus Showdown',
        meta: 'Sports',
        size: 8,
        desc: 'Eight college-style teams ready to clash. A quick intro to the builder.',
        entries: ['North Ridge','Summit Valley','Riverstone','Cedar Falls','Ironwood','Blue Harbor','Whitewater','Lakeside']
      },
      {
        id: 'movies-16',
        title: 'Best Movies Ever',
        meta: 'Entertainment',
        size: 16,
        desc: 'A 16-slot movie showdown. Edit with your own titles once loaded.',
        entries: ['The Godfather','Pulp Fiction','Spirited Away','Inception','The Dark Knight','Parasite','Goodfellas','Interstellar','Alien','Blade Runner','Casablanca','The Matrix','Whiplash','Fight Club','Se7en','Forrest Gump']
      },
      {
        id: 'foods-16',
        title: 'Favorite Foods',
        meta: 'Hobby',
        size: 16,
        desc: 'Pizza vs. tacos? Settle hungry debates with a 16-way food tournament.',
        entries: ['Pizza','Tacos','Sushi','Burger','Ramen','Pad Thai','Burrito','Fried Chicken','Pasta','BBQ Ribs','Dumplings','Steak','Curry','Pho','Lasagna','Pancakes']
      },
      {
        id: 'cars-8',
        title: 'Greatest Cars',
        meta: 'Hobby',
        size: 8,
        desc: 'An eight-way clash of classic and modern icons.',
        entries: ['Porsche 911','Ford Mustang','Toyota Supra','Chevy Corvette','Nissan GT-R','BMW M3','Ferrari F40','Lamborghini Countach']
      },
      {
        id: 'games-16',
        title: 'Video Game Heroes',
        meta: 'Gaming',
        size: 16,
        desc: 'Legendary characters square off for ultimate bragging rights.',
        entries: ['Mario','Link','Samus','Master Chief','Kratos','Lara Croft','Cloud','Snake','Sonic','Pikachu','Geralt','Aloy','Ellie','Nathan Drake','Ryu','Doomguy']
      },
      {
        id: 'blank-4',
        title: 'Blank 4-slot',
        meta: 'Starter',
        size: 4,
        desc: 'A minimal 4-slot starter. Fast to fill, great for quick contests.',
        entries: ['','','','']
      },
      {
        id: 'blank-32',
        title: 'Blank 32-slot',
        meta: 'Starter',
        size: 32,
        desc: 'A blank 32-slot bracket — perfect for medium tournaments.',
        entries: new Array(32).fill('')
      },
      {
        id: 'blank-64',
        title: 'Blank 64-slot',
        meta: 'Starter',
        size: 64,
        desc: 'Full-field 64-slot bracket in the March Madness tradition.',
        entries: new Array(64).fill('')
      }
    ],

    init() {
      const host = $('#tpl-grid');
      host.textContent = '';
      this.PRESETS.forEach(preset => {
        const card = el('article', { class: 'tpl-card' }, [
          el('span', { class: 'tpl-meta', text: preset.meta }),
          el('h3', { text: preset.title }),
          el('p', { text: preset.desc }),
          el('div', { class: 'tpl-chips' }, [
            el('span', { class: 'tpl-chip', text: preset.size + ' slots' }),
            el('span', { class: 'tpl-chip', text: 'Single elim' })
          ]),
          el('div', { style: 'display:flex; gap:8px; margin-top:4px;' }, [
            el('button', {
              class: 'btn btn-primary btn-sm',
              type: 'button',
              onclick: () => this.useTemplate(preset)
            }, 'Use template')
          ])
        ]);
        host.appendChild(card);
      });
    },

    useTemplate(preset) {
      State.setSize(preset.size);
      State.title = preset.title;
      State.entries = new Array(preset.size).fill('').map((_, i) => preset.entries[i] || '');
      State.winners = {};
      Storage.save();

      // Sync UI
      $('#event-title').value = State.title;
      BuilderUI.syncSizeUI();
      BuilderUI.syncLayoutUI();
      BuilderUI.renderEntries();
      Bracket.render();
      location.hash = '#builder';
      Toast.show('Loaded template: ' + preset.title);
    }
  };

  /* ------------------------------------------------------
   * Toast
   * ------------------------------------------------------ */
  const Toast = {
    show(text) {
      const wrap = $('#toast-wrap');
      const t = el('div', { class: 'toast', role: 'status', text: text });
      wrap.appendChild(t);
      setTimeout(() => {
        t.classList.add('is-leaving');
        setTimeout(() => t.remove(), 240);
      }, 1800);
    }
  };

  /* ------------------------------------------------------
   * Boot
   * ------------------------------------------------------ */
  function boot() {
    // Hydrate state from storage BEFORE binding inputs
    Storage.load();

    // Apply saved theme to body
    document.body.dataset.theme = State.theme;

    // Footer year
    const y = $('#foot-year');
    if (y) y.textContent = new Date().getFullYear();

    // Init modules
    Router.init();
    Bracket.init();
    BuilderUI.init();
    BuilderUI.syncSizeUI();
    BuilderUI.syncLayoutUI();
    BuilderUI.renderEntries();
    Bracket.render();
    Templates.init();
    Pan.init($('#preview-scroll'));
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

})();
