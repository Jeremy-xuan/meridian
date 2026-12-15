(() => {
  'use strict';

  const QUICK_TAGS = ['作业', '考试', '文书', '推荐信', '实验', '复习', '模考', '组队'];
  const PERSONAL_EXTRA_CHANNELS = ['个人事务', '标化备考', '个人申请'];
  const WEEK_CN = ['日', '一', '二', '三', '四', '五', '六'];
  const PRIO_CN = { high: '高', medium: '中', low: '低' };
  const PRIO_RANK = { high: 3, medium: 2, low: 1 };
  const PRIO_CYCLE = { high: 'medium', medium: 'low', low: 'high' };
  const CAL_HOUR_H = 52;
  const CAL_SNAP = 15;

  const SVG = {
    check: `<svg viewBox="0 0 20 20" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square"><path d="M4 10.5l4 4 8-9"/></svg>`,
    lock: `<svg viewBox="0 0 20 20" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="square"><path d="M4 9h12v8H4zM7 9V4h6v5M10 12v2"/></svg>`,
    note: `<svg viewBox="0 0 20 20" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="square"><path d="M4 3h9l3 3v11H4zM13 3v3h3M7 10h6M7 13h4"/></svg>`,
    close: `<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="square"><path d="M4 4l12 12M16 4L4 16"/></svg>`,
    closeSm: `<svg viewBox="0 0 20 20" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square"><path d="M4 4l12 12M16 4L4 16"/></svg>`,
    right: `<svg viewBox="0 0 20 20" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="square"><path d="M3 10h13M11 5l5 5-5 5"/></svg>`,
    edit: `<svg viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="square"><path d="M4 16l1-4 8-8 3 3-8 8zM11 6l3 3"/></svg>`,
    trash: `<svg viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="square"><path d="M4 6h12M8 6V3h4v3M6 6l1 11h6l1-11"/></svg>`,
  };

  const ARCHIVE_SHELVES = [
    {
      k: 'A', cn: '真题与评分细则', en: 'PAST PAPERS', ch: 'AP CALC · PHYS · CHEM', n: '约 140 份',
      desc: '按科目频道归档的 AP 历年 FRQ、官方评分细则与高分样卷。每一份都可以直接挂接在具体 DDL 上，复习时不必再翻群文件。',
      items: ['2019–2025 FRQ 合集', 'Scoring Guidelines 对照', '同学互评样卷'],
    },
    {
      k: 'B', cn: '文书样本柜', en: 'ESSAYS', ch: '美本申请', n: '约 60 篇',
      desc: '学长学姐自愿捐赠的主文书、Why Us 与 PIQ，附升学指导旁批。默认匿名，可按院校与题目检索。',
      items: ['Common App 主文书', 'Why Us · 按学校归档', 'UC PIQ 四篇组合'],
    },
    {
      k: 'C', cn: '推荐信工具箱', en: 'RECOMMENDATIONS', ch: '全体通用', n: '12 件模板',
      desc: 'Brag Sheet 模板、邀请老师的邮件范式、跟进与致谢的时间节点，一次备齐。',
      items: ['Brag Sheet 中英模板', '邀请 / 跟进 / 致谢邮件', '推荐人状态核对表'],
    },
    {
      k: 'D', cn: '课堂笔记与错题', en: 'NOTES', ch: '全部科目频道', n: '持续生长',
      desc: '每个科目频道对应一格抽屉：课堂笔记、单元思维导图、公共错题本。支持署名与修订版本。',
      items: ['单元笔记 · 版本留痕', '公共错题本', '考前一页纸'],
    },
    {
      k: 'E', cn: '标化备考', en: 'TEST PREP', ch: '标化备考', n: '约 35 套',
      desc: 'SAT / 托福词表、模考卷与口语素材，配合报名与送分 DDL 一起出现。',
      items: ['SAT 模考卷与解析', '托福口语 / 写作素材', '送分流程图'],
    },
    {
      k: 'F', cn: '申请时间线模板', en: 'TIMELINES', ch: '美本申请', n: '6 条模板',
      desc: 'ED / EA / RD / UC 各轮次的节点表。一键导入，即可在你的待办里生成一整串个人 DDL。',
      items: ['ED · EA 倒排表', 'RD 冲刺 30 天', '助学金材料清单'],
    },
  ];

  const state = {
    user: null,
    className: '冠军班',
    memberCount: 0,
    channels: [],
    myClassTasks: [],
    myPersonalTasks: [],
    allClassTasks: [],
    pendingCount: 0,

    theme: localStorage.getItem('meridian_theme') || 'day',

    // Top-level separated realms + contextual sub-lenses
    realm: 'ddl', // 'ddl' | 'archive'
    ddlLens: 'todo', // 'todo' | 'quad' | 'plaza' | 'cal' | 'admin'
    archLens: 'spines', // 'spines' | 'channels' | 'roadmap'

    // Todo Horizon filters
    showHorizon: window.innerWidth > 780, // 手机上默认收起刻线轨迹，先让待办列表露出来
    horizonScale: localStorage.getItem('meridian_horizon_scale') || 'month', // 'day' | 'week' | 'month'
    fStatus: 'todo',
    fSource: 'all',
    fPrio: 'all',
    fSubOnly: true,
    fSort: 'smart',
    fQuery: '',

    // Quadrant
    quadSubOnly: true,

    // Plaza
    plazaChannel: 'all',
    plazaShowPast: false,

    // Calendar
    calMode: 'month', // month | week | day | agenda
    calAnchor: startOfDay(new Date()),
    hasScrolledGrid: false,

    // Archive active spine
    archiveActive: 1,

    // Detail Folio
    detailRef: null,
    confirmDelete: false,

    // Composer
    compScope: 'personal',
    compTimeKind: 'ddl', // 'ddl' (cutoff line) | 'range' (time block)
    compChannel: '全体通用',
    compPrio: 'medium',
    compPrivate: false,

    // Palette
    paletteOpen: false,
    paletteIdx: 0,
    paletteItems: [],

    // DingTalk Smart Ingest
    dtCandidates: [],
    dtParserUsed: 'local-rules',
    dtAutoApprove: true,
    adminDtAutoApprove: true,
    adminDtToken: '',

    // Interactive Spotlight Onboarding Tour
    tourActive: false,
    tourIdx: 0,
  };

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  // ==================== UTILS ====================

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function pad(n, w = 2) {
    return String(n).padStart(w, '0');
  }

  function startOfDay(d) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }

  function addDays(d, n) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  }

  function startOfWeek(d) {
    const day = d.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    return addDays(startOfDay(d), diff);
  }

  function sameDay(a, b) {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  }

  function dayDiff(a, b) {
    return Math.round((startOfDay(a).getTime() - startOfDay(b).getTime()) / 86400000);
  }

  function dayKey(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function parseDue(str) {
    if (!str) return new Date(8640000000000000);
    const norm = str.length === 16 ? `${str}:00` : str;
    return new Date(norm);
  }

  function toInputDT(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function fmtMD(d) {
    return `${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
  }

  function fmtHM(d) {
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function fmtFullDue(dueStr) {
    const d = parseDue(dueStr);
    if (Number.isNaN(d.getTime())) return dueStr || '';
    return `${d.getFullYear()} · ${pad(d.getMonth() + 1)}/${pad(d.getDate())} 周${WEEK_CN[d.getDay()]} ${fmtHM(d)}`;
  }

  function displayTitle(t) {
    const s = String((t && t.title) || '').trim();
    return s || '（无标题）';
  }

  // 时间区间的人话表述：当天只写时刻，跨天补日期（次日单独注明）
  function fmtSpan(sd, dd) {
    if (!sd) return fmtHM(dd);
    if (sameDay(sd, dd)) return `${fmtHM(sd)}–${fmtHM(dd)}`;
    if (dayDiff(dd, sd) === 1) return `${fmtHM(sd)}–次日 ${fmtHM(dd)}`;
    return `${fmtMD(sd)} ${fmtHM(sd)}–${fmtMD(dd)} ${fmtHM(dd)}`;
  }

  function hoursLeft(dueStr) {
    return (parseDue(dueStr).getTime() - Date.now()) / 3600000;
  }

  function countdown(dueStr) {
    const h = hoursLeft(dueStr);
    const over = h < 0;
    const abs = Math.abs(h);
    let num;
    let unit;
    let cn;
    if (abs < 1) {
      num = Math.max(1, Math.round(abs * 60));
      unit = 'm';
      cn = `${num} 分钟`;
    } else if (abs < 48) {
      num = Math.round(abs);
      unit = 'h';
      cn = `${num} 小时`;
    } else {
      num = Math.round(abs / 24);
      unit = 'd';
      cn = `${num} 天`;
    }
    return { num, unit, cn, over, urgent: !over && h <= 24, soon: !over && h <= 72, h };
  }

  function smartScore(t) {
    const h = hoursLeft(t.due_at);
    const p = PRIO_RANK[t.effective_priority] || 2;
    let urg = 1;
    if (h < 0) urg = 12;
    else if (h <= 12) urg = 10;
    else if (h <= 24) urg = 8;
    else if (h <= 72) urg = 5;
    else if (h <= 168) urg = 2.5;
    return p * 4 + urg;
  }

  function durText(mins) {
    if (mins >= 60) {
      const hh = Math.floor(mins / 60);
      const mm = mins % 60;
      return mm ? `${hh} 小时 ${mm} 分` : `${hh} 小时`;
    }
    return `${mins} 分钟`;
  }

  function makeTicksHtml(done, total, tall = false) {
    const n = Math.min(Math.max(total || 1, 1), 24);
    const lit = total ? Math.round((done / total) * n) : 0;
    let bars = '';
    for (let i = 0; i < n; i++) bars += `<i class="${i < lit ? 'lit' : ''}"></i>`;
    return `<span class="ticks-meter ${tall ? 'tall' : ''}" aria-hidden="true">${bars}</span>`;
  }

  function scopeGlyph(t) {
    if (t.kind === 'class') return 'solid';
    return t.is_private ? 'sq' : 'solid sq';
  }

  function makeImpBarsHtml(level, clickable = false, kind = '', id = '') {
    if (clickable) {
      return `<button type="button" class="imp-bars ${level} clickable" data-action="cycle-prio" data-kind="${kind}" data-id="${id}" title="轻点切换重要度（当前：${PRIO_CN[level]}）"><i></i><i></i><i></i></button>`;
    }
    return `<span class="imp-bars ${level}" title="重要度：${PRIO_CN[level]}"><i></i><i></i><i></i></span>`;
  }

  function toast(msg, isErr = false) {
    const stack = $('#toast-stack');
    const el = document.createElement('div');
    el.className = 'toast-item';
    el.innerHTML = `<i class="dia solid ${isErr ? 'signal-ink' : ''}" style="width:6px;height:6px"></i><span>${esc(msg)}</span>`;
    stack.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.2s';
      setTimeout(() => el.remove(), 220);
    }, 3000);
  }

  async function api(url, opts = {}) {
    const cfg = {
      method: opts.method || 'GET',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    };
    if (opts.body !== undefined) cfg.body = JSON.stringify(opts.body);
    const res = await fetch(url, cfg);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`);
    return data;
  }

  function allMergedMyTasks() {
    return [...state.myClassTasks, ...state.myPersonalTasks];
  }

  function findTask(kind, id) {
    const numId = Number(id);
    if (kind === 'personal') return state.myPersonalTasks.find((t) => t.id === numId) || null;
    return state.allClassTasks.find((t) => t.id === numId) || state.myClassTasks.find((t) => t.id === numId) || null;
  }

  // ==================== THEME & CLOCKS ====================

  function applyTheme(theme) {
    state.theme = theme === 'night' ? 'night' : 'day';
    document.documentElement.setAttribute('data-theme', state.theme);
    localStorage.setItem('meridian_theme', state.theme);
    const btn = $('#pop-theme-btn');
    if (btn) btn.textContent = state.theme === 'day' ? '夜间模式' : '日间瓷白';
  }

  function renderSundial() {
    const svg = $('#auth-sundial-svg');
    if (!svg) return;
    const now = new Date();
    const cx = 210;
    const cy = 214;
    const R = 190;
    const p = (now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds()) / 86400;
    const ang = Math.PI * (1 - p);
    const hx = cx + (R - 2) * Math.cos(ang);
    const hy = cy - (R - 2) * Math.sin(ang);
    const sa = Math.PI * (1 - now.getSeconds() / 60);
    const sx = cx + 120 * Math.cos(sa);
    const sy = cy - 120 * Math.sin(sa);
    const leftMins = 1440 - (now.getHours() * 60 + now.getMinutes());

    let ticks = '';
    for (let i = 0; i <= 48; i++) {
      const a = Math.PI * (1 - i / 48);
      const len = i % 12 === 0 ? 16 : i % 2 === 0 ? 9 : 4;
      ticks += `<line x1="${(cx + R * Math.cos(a)).toFixed(1)}" y1="${(cy - R * Math.sin(a)).toFixed(1)}" x2="${(cx + (R - len) * Math.cos(a)).toFixed(1)}" y2="${(cy - (R - len) * Math.sin(a)).toFixed(1)}" stroke-width="${i % 12 === 0 ? 1.4 : 0.8}" opacity="${i % 2 === 0 ? 0.9 : 0.45}"/>`;
    }
    let labels = '';
    [0, 12, 24, 36, 48].forEach((i) => {
      const a = Math.PI * (1 - i / 48);
      labels += `<text x="${(cx + (R - 30) * Math.cos(a)).toFixed(1)}" y="${(cy - (R - 30) * Math.sin(a) + (i === 24 ? 6 : -3)).toFixed(1)}" text-anchor="middle" font-size="9" letter-spacing="1.5" fill="currentColor" stroke="none" opacity=".6" font-family="var(--font-mono)">${pad(i / 2)}</text>`;
    });

    svg.innerHTML = `
      <path d="M${cx - R} ${cy}a${R} ${R} 0 0 1 ${R * 2} 0" stroke-width="1" opacity=".55"/>
      <path d="M${cx - 120} ${cy}a120 120 0 0 1 240 0" stroke-width=".6" opacity=".3" stroke-dasharray="1 5"/>
      <path d="M6 ${cy}h408" stroke-width="1.2"/>
      ${ticks}${labels}
      <line x1="${cx}" y1="${cy}" x2="${hx.toFixed(1)}" y2="${hy.toFixed(1)}" stroke-width="1.6"/>
      <path d="M${hx.toFixed(1)} ${(hy - 6).toFixed(1)}l6 6-6 6-6-6z" fill="var(--signal)" stroke="none"/>
      <path d="M${sx.toFixed(1)} ${(sy - 3).toFixed(1)}l3 3-3 3-3-3z" fill="currentColor" stroke="none" opacity=".82"/>
      <path d="M${cx - 5} ${cy}l5-5 5 5" stroke-width="1.2"/>
    `;
    const ct = $('#auth-dial-time');
    if (ct) ct.textContent = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const sub = $('#auth-dial-left');
    if (sub) sub.innerHTML = `此刻 · 距今日终了<br/>还有 ${Math.floor(leftMins / 60)} 小时 ${leftMins % 60} 分`;
  }

  function tickClocks() {
    const now = new Date();
    const hud = $('#live-clock');
    if (hud) {
      hud.innerHTML = `${fmtMD(now)} 周${WEEK_CN[now.getDay()]} <span>${fmtHM(now)}</span><em class="signal-ink">:${pad(now.getSeconds())}</em>`;
    }
    if (!$('#auth-view').classList.contains('hidden')) renderSundial();
  }

  // ==================== DATA LOADING ====================

  async function refreshAllData() {
    const [myRes, classRes, meRes] = await Promise.all([
      api('/api/tasks/my'),
      api('/api/class-tasks'),
      api('/api/auth/me'),
    ]);
    if (meRes.user) {
      state.user = meRes.user;
      state.className = meRes.class_name || state.className;
      state.memberCount = meRes.member_count || state.memberCount;
      state.channels = meRes.channels || state.channels;
    }
    state.myClassTasks = myRes.class_tasks || [];
    state.myPersonalTasks = myRes.personal_tasks || [];
    state.allClassTasks = classRes.tasks || [];
    state.pendingCount = state.allClassTasks.filter((t) => t.approval_status === 'pending').length;

    syncIdentityUI();
    renderActiveScreen();
    if (state.detailRef) renderDetailFolio();
  }

  function syncIdentityUI() {
    if (!state.user) return;
    const u = state.user;
    const isAdmin = u.role === 'admin';
    document.title = `MERIDIAN · ${state.className} DDL 与资料工作台`;
    $('#nav-class-name').textContent = state.className;
    $('#stamp-name').textContent = u.display_name;
    $('#stamp-role').textContent = isAdmin ? '班委' : '同学';
    $('#pop-display-name').textContent = u.display_name;
    $('#pop-meta').innerHTML = `${isAdmin ? '班委管理员' : '普通同学'} · @${esc(u.username)}<br/>${esc(state.className)} · ${state.memberCount || '—'} 人`;

    $('#dock-admin-btn').classList.toggle('hidden', !isAdmin);
    if (!isAdmin && state.ddlLens === 'admin') state.ddlLens = 'todo';

    const pb = $('#dock-pending-badge');
    if (isAdmin && state.pendingCount > 0) {
      pb.textContent = state.pendingCount;
      pb.classList.remove('hidden');
    } else {
      pb.classList.add('hidden');
    }

    $('#plaza-create-lbl').textContent = isAdmin ? '发布班级公共 DDL' : '提议新的公共 DDL';
    $('#comp-class-scope-title').textContent = isAdmin ? '发布班级公共 DDL' : '提议班级公共 DDL';
    $('#comp-class-scope-sub').textContent = isAdmin ? '立即同步给全班及对应频道成员' : '提交给班委审核后同步全班';
    $('#archive-roadmap-title').textContent = `${state.className} · 三期演进规划`;

    renderChannelToggleList($('#pop-channel-toggles'));
    loadDingtalkBinding();
  }

  // ==================== 钉钉提醒（绑定钉钉账号） ====================
  // 验证码由服务器上的公共钉钉账号（站长）私信发出；这里只显示状态、收名字和验证码。

  async function loadDingtalkBinding() {
    if (!state.dingtalkEnabled) return;
    try {
      renderDingtalkBinding(await api('/api/dingtalk/binding'));
    } catch {
      /* 弹层里的状态，取不到就先不显示 */
    }
  }

  function renderDingtalkBinding(b) {
    const req = b.request;
    const status = $('#pop-dt-status');
    const row = $('#pop-dt-row');
    const input = $('#pop-dt-input');
    const action = $('#pop-dt-action');
    $('#pop-dt').classList.toggle('hidden', !b.enabled);
    row.classList.add('hidden');
    action.classList.remove('hidden');
    clearTimeout(state.dtPoll);
    if (!req || req.status !== 'lookup') state.dtPolls = 0;
    if (b.bound) {
      status.textContent = `已绑定钉钉「${b.bound.name}」。班级 DDL 会推到你的钉钉待办，截止前提醒。`;
      action.textContent = '解除绑定';
      action.dataset.mode = 'unbind';
    } else if (req && req.status === 'lookup') {
      status.textContent = req.message;
      action.classList.add('hidden');
      state.dtPolls = (state.dtPolls || 0) + 1;
      if (state.dtPolls <= 24) state.dtPoll = setTimeout(loadDingtalkBinding, 5000);  // 最多等 2 分钟
    } else if (req && req.status === 'code_sent') {
      status.textContent = req.message;
      row.classList.remove('hidden');
      input.placeholder = '6 位验证码';
      input.value = '';
      input.dataset.mode = 'code';
      action.textContent = '重新申请';
      action.dataset.mode = 'start';
    } else {
      status.textContent = req ? req.message : '绑定后，班级 DDL 会自动推到你的钉钉待办，截止前提醒。';
      action.textContent = '绑定钉钉';
      action.dataset.mode = 'start';
    }
  }

  function renderChannelToggleList(ul) {
    if (!ul || !state.user) return;
    const subs = new Set(state.user.subscribed_channels || []);
    ul.innerHTML = state.channels
      .map((c) => {
        const on = c.is_mandatory || subs.has(c.name);
        return `
          <li>
            <span class="ch-dot-sq" style="background:${esc(c.color)}"></span>
            <span class="ch-row-name ${on ? '' : 'off'}">${esc(c.name)}</span>
            ${
              c.is_mandatory
                ? `<span class="lbl">全员</span>`
                : `<button type="button" class="rect-toggle ${on ? 'on' : ''}" data-action="toggle-sub-ch" data-ch="${esc(c.name)}" role="switch" aria-checked="${on}" aria-label="订阅 ${esc(c.name)}"><span></span></button>`
            }
          </li>
        `;
      })
      .join('');
  }

  // ==================== DUAL-REALM + CONTEXTUAL BOTTOM DOCK ROUTER ====================

  function setRealm(realm) {
    state.realm = realm;
    $$('.realm-tab').forEach((b) => b.classList.toggle('active', b.dataset.realm === realm));
    $('#realm-ddl').classList.toggle('hidden', realm !== 'ddl');
    $('#realm-archive').classList.toggle('hidden', realm !== 'archive');
    // Strictly swap bottom contextual dock!
    $('#dock-ddl').classList.toggle('hidden', realm !== 'ddl');
    $('#dock-archive').classList.toggle('hidden', realm !== 'archive');
    renderActiveScreen();
  }

  function setDdlLens(lens) {
    state.ddlLens = lens;
    if (state.realm !== 'ddl') setRealm('ddl');
    ['todo', 'quad', 'plaza', 'cal', 'admin'].forEach((k) => {
      $(`#view-${k}`).classList.toggle('hidden', k !== lens);
    });
    $$('#dock-ddl .vd-btn[data-ddl-lens]').forEach((b) => {
      b.classList.toggle('active', b.dataset.ddlLens === lens);
    });
    renderActiveScreen();
  }

  function setArchLens(lens) {
    state.archLens = lens;
    if (state.realm !== 'archive') setRealm('archive');
    ['spines', 'channels', 'roadmap'].forEach((k) => {
      $(`#arch-view-${k}`).classList.toggle('hidden', k !== lens);
    });
    $$('#dock-archive .vd-btn[data-arch-lens]').forEach((b) => {
      b.classList.toggle('active', b.dataset.archLens === lens);
    });
    renderActiveScreen();
  }

  function renderActiveScreen() {
    if (!state.user) return;
    if (state.realm === 'ddl') {
      if (state.ddlLens === 'todo') renderTodoHorizonView();
      else if (state.ddlLens === 'quad') renderQuadrantView();
      else if (state.ddlLens === 'plaza') renderPlazaView();
      else if (state.ddlLens === 'cal') renderCalendarView();
      else if (state.ddlLens === 'admin') loadAndRenderAdminStudio();
    } else {
      if (state.archLens === 'spines') renderArchiveSpines();
      else if (state.archLens === 'channels') renderArchiveChannelDrawers();
    }
  }

  // ==================== DDL 01: 刻线待办 (HORIZON NEEDLES + LIST + RHYTHM) ====================

  const HORIZON_SCALES = {
    day: {
      maxHours: 24,
      urgentHours: 6,
      ticks: [
        { h: 0, pct: 0, lbl: '现在', zero: true },
        { h: 4, pct: 16.5, lbl: '4时' },
        { h: 8, pct: 33, lbl: '8时' },
        { h: 12, pct: 49.5, lbl: '12时' },
        { h: 16, pct: 66, lbl: '16时' },
        { h: 20, pct: 82.5, lbl: '20时' },
        { h: 24, pct: 98, lbl: '24时' },
      ],
      pos(h) {
        if (h <= 0) return 0.8;
        if (h >= 24) return 99;
        return 1 + (h / 24) * 97;
      },
    },
    week: {
      maxHours: 168,
      urgentHours: 24,
      ticks: [
        { h: 0, pct: 0, lbl: '现在', zero: true },
        { h: 12, pct: 14, lbl: '12时' },
        { h: 24, pct: 28, lbl: '1天' },
        { h: 48, pct: 44, lbl: '2天' },
        { h: 72, pct: 58, lbl: '3天' },
        { h: 120, pct: 78, lbl: '5天' },
        { h: 168, pct: 98, lbl: '7天' },
      ],
      pos(h) {
        if (h <= 0) return 0.8;
        if (h <= 12) return 1 + (h / 12) * 13;
        if (h <= 24) return 14 + ((h - 12) / 12) * 14;
        if (h <= 48) return 28 + ((h - 24) / 24) * 16;
        if (h <= 72) return 44 + ((h - 48) / 24) * 14;
        if (h <= 120) return 58 + ((h - 72) / 48) * 20;
        if (h <= 168) return 78 + ((h - 120) / 48) * 20;
        return 99;
      },
    },
    month: {
      maxHours: 720,
      urgentHours: 24,
      ticks: [
        { h: 0, pct: 0, lbl: '现在', zero: true },
        { h: 12, pct: 18, lbl: '12时' },
        { h: 24, pct: 34, lbl: '1天' },
        { h: 72, pct: 54, lbl: '3天' },
        { h: 168, pct: 74, lbl: '7天' },
        { h: 336, pct: 87, lbl: '14天' },
        { h: 720, pct: 98, lbl: '30天' },
      ],
      pos(h) {
        if (h <= 0) return 0.8;
        if (h <= 12) return 1 + (h / 12) * 17;
        if (h <= 24) return 18 + ((h - 12) / 12) * 16;
        if (h <= 72) return 34 + ((h - 24) / 48) * 20;
        if (h <= 168) return 54 + ((h - 72) / 96) * 20;
        if (h <= 336) return 74 + ((h - 168) / 168) * 13;
        if (h <= 720) return 87 + ((h - 336) / 384) * 11;
        return 99;
      },
    },
  };

  function getActiveHorizonScale() {
    return HORIZON_SCALES[state.horizonScale] || HORIZON_SCALES.month;
  }

  function buildHorizonMapper(scaleCfg, scaleKey, todoPool) {
    // Measure the furthest active task/interval inside this zoom window
    let maxItemH = 0;
    let hasFutureInWindow = false;
    todoPool.forEach((t) => {
      const hasRange = Boolean(t.start_at) && parseDue(t.due_at) > parseDue(t.start_at);
      const hDue = hoursLeft(t.due_at);
      if (hasRange) {
        const hStart = hoursLeft(t.start_at);
        if (hDue <= 0) return;
        if (scaleKey !== 'month' && hStart > scaleCfg.maxHours) return;
        hasFutureInWindow = true;
        maxItemH = Math.max(maxItemH, Math.min(scaleCfg.maxHours, hDue));
      } else {
        if (hDue <= 0) return;
        if (scaleKey !== 'month' && hDue > scaleCfg.maxHours) return;
        hasFutureInWindow = true;
        maxItemH = Math.max(maxItemH, Math.min(scaleCfg.maxHours, hDue));
      }
    });

    // Find next clean tick boundary after maxItemH; if >= 22% empty tail remains, compress & semi-fade it!
    const TAIL_START_PCT = 84;
    let splitTick = null;
    if (hasFutureInWindow && maxItemH > 0) {
      const candidate = scaleCfg.ticks.find((tk) => tk.h >= Math.max(maxItemH + 0.5, scaleCfg.urgentHours) && tk.h < scaleCfg.maxHours);
      if (candidate && candidate.pct <= 76) {
        splitTick = candidate;
      }
    }

    if (!splitTick) {
      return {
        hasTail: false,
        tailStartPct: 100,
        tailLabel: '',
        urgentPct: scaleCfg.pos(scaleCfg.urgentHours),
        pos: (h) => scaleCfg.pos(h),
        ticks: scaleCfg.ticks.map((tk) => ({ ...tk, faded: false })),
      };
    }

    const baseSplitPct = splitTick.pct;
    const mapPos = (h) => {
      const raw = scaleCfg.pos(h);
      if (h <= 0) return 0.8;
      if (raw <= baseSplitPct) {
        return 0.8 + ((raw - 0.8) / Math.max(1, baseSplitPct - 0.8)) * (TAIL_START_PCT - 0.8);
      }
      return TAIL_START_PCT + ((raw - baseSplitPct) / Math.max(1, 98 - baseSplitPct)) * (98 - TAIL_START_PCT);
    };

    const emptyHrs = scaleCfg.maxHours - splitTick.h;
    const tailLabel = emptyHrs >= 48 ? `后 ${Math.round(emptyHrs / 24)}d 无排期` : `后 ${emptyHrs}h 无排期`;
    const activeTicks = scaleCfg.ticks
      .filter((tk) => tk.h <= splitTick.h)
      .map((tk) => ({
        ...tk,
        pct: tk.zero ? 0 : tk.h === splitTick.h ? TAIL_START_PCT : mapPos(tk.h),
        faded: false,
      }));
    const endTick = scaleCfg.ticks[scaleCfg.ticks.length - 1];
    activeTicks.push({ ...endTick, pct: 98, faded: true });

    return {
      hasTail: true,
      tailStartPct: TAIL_START_PCT,
      tailLabel,
      urgentPct: mapPos(scaleCfg.urgentHours),
      pos: mapPos,
      ticks: activeTicks,
    };
  }

  function renderTodoHorizonView() {
    const now = new Date();
    $('#todo-eyebrow').textContent = `${now.getFullYear()} 年 ${now.getMonth() + 1} 月 ${now.getDate()} 日 · 星期${WEEK_CN[now.getDay()]}`;

    const pool = allMergedMyTasks();
    const scopedPool = pool.filter((t) => !state.fSubOnly || t.kind === 'personal' || t.is_subscribed);
    const kw = state.fQuery.trim().toLowerCase();
    // 列表、统计、读卡与侧栏用同一套筛选口径（状态 tab 只决定列表）
    const baseFiltered = scopedPool.filter((t) => {
      if (state.fSource !== 'all' && t.kind !== state.fSource) return false;
      if (state.fPrio !== 'all' && t.effective_priority !== state.fPrio) return false;
      if (kw) {
        const hay = `${t.title} ${t.channel} ${(t.tags || []).map((x) => `#${x}`).join(' ')}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
    const todoPool = baseFiltered.filter((t) => t.status === 'todo');
    const urgent48 = todoPool.filter((t) => {
      const h = hoursLeft(t.due_at);
      return h >= 0 && h <= 48;
    }).length;
    const doneCnt = baseFiltered.filter((t) => t.status === 'done').length;

    $('#stat-todo').textContent = todoPool.length;
    $('#stat-urgent').textContent = urgent48;
    $('#stat-done').textContent = doneCnt;
    $('#stat-urgent').classList.toggle('is-hot', urgent48 > 0);

    // 焦点：离现在最近的一件待办（跟当前筛选保持一致，始终回答“接下来是什么”）
    const lead = $('#horizon-lead');
    const nextTask = [...todoPool].sort((a, b) => parseDue(a.due_at) - parseDue(b.due_at))[0];
    if (nextTask) {
      const lcd = countdown(nextTask.due_at);
      const ld = parseDue(nextTask.due_at);
      const lsd = nextTask.start_at ? parseDue(nextTask.start_at) : null;
      const nextTitle = displayTitle(nextTask);
      lead.classList.toggle('is-overdue', lcd.over);
      lead.classList.remove('is-empty');
      lead.disabled = false;
      lead.dataset.action = 'open-detail';
      lead.dataset.kind = nextTask.kind;
      lead.dataset.id = nextTask.id;
      $('#lead-kicker').textContent = lcd.over ? '最近一件已逾期' : '下一件截止';
      $('#lead-num').textContent = lcd.num;
      $('#lead-unit').textContent = ({ m: '分钟', h: '小时', d: '天' })[lcd.unit] || lcd.unit;
      $('#lead-after').textContent = lcd.over ? '' : '后';
      $('#lead-title').textContent = nextTitle;
      const lDue = lsd && lsd.getTime() < ld.getTime()
        ? (sameDay(lsd, ld) ? `${fmtMD(ld)} ${fmtSpan(lsd, ld)} 截止` : `${fmtSpan(lsd, ld)} 截止`)
        : `${fmtMD(ld)} 周${WEEK_CN[ld.getDay()]} ${fmtHM(ld)} 截止`;
      $('#lead-due').textContent = lDue;
      $('#lead-scope').textContent = `${nextTask.kind === 'class' ? '班级' : '个人'} · ${nextTask.channel}`;
      lead.setAttribute('aria-label', `下一件截止：${nextTitle}，${lcd.over ? '已逾期' : '还有'} ${lcd.cn}`);
    } else {
      lead.classList.remove('is-overdue');
      lead.classList.add('is-empty');
      lead.disabled = true;
      delete lead.dataset.action;
      delete lead.dataset.kind;
      delete lead.dataset.id;
      $('#lead-kicker').textContent = '下一件';
      $('#lead-num').textContent = '—';
      $('#lead-unit').textContent = '';
      $('#lead-after').textContent = '';
      const anyTodoOutsideFilter = pool.some((t) => t.status === 'todo' && !todoPool.includes(t));
      $('#lead-title').textContent = anyTodoOutsideFilter ? '当前筛选下没有待办' : '现在没有待办';
      $('#lead-due').textContent = '';
      $('#lead-scope').textContent = '';
      lead.setAttribute('aria-label', $('#lead-title').textContent);
    }

    // Gravitational Time Horizon needle pins & zoomable scale (1D / 1W / 1M) with adaptive empty-tail fade
    const scaleCfg = getActiveHorizonScale();
    const scaleKey = HORIZON_SCALES[state.horizonScale] ? state.horizonScale : 'month';
    $$('#horizon-scale-seg .h-scale-btn').forEach((b) => {
      const on = b.dataset.hScale === scaleKey;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    $('#horizon-track-wrap').classList.toggle('hidden', !state.showHorizon);
    $('#toggle-horizon-btn').textContent = state.showHorizon ? '收起刻线 −' : '展开刻线 +';
    const bandEl = $('#view-todo .horizon-band');
    if (bandEl) bandEl.classList.toggle('is-collapsed', !state.showHorizon);

    const beyondBtn = $('#horizon-beyond-btn');
    if (state.showHorizon) {
      const wrap = $('#horizon-track-wrap');
      const trackEl = wrap.querySelector('.horizon-track');
      const axisBase = trackEl?.querySelector('.h-axis-base');
      const ticksLayer = $('#horizon-ticks-layer');
      const urgentAxis = $('#h-axis-urgent');
      const pinsLayer = $('#horizon-pins-layer');
      const rangesLayer = $('#horizon-ranges-layer');
      wrap.classList.remove('has-hover');

      const mapper = buildHorizonMapper(scaleCfg, scaleKey, todoPool);
      if (trackEl) trackEl.style.setProperty('--tail-start', `${mapper.tailStartPct}%`);
      if (axisBase) axisBase.classList.toggle('has-tail', mapper.hasTail);
      if (urgentAxis) urgentAxis.style.width = `${mapper.urgentPct.toFixed(2)}%`;

      if (ticksLayer) {
        const tailHtml = mapper.hasTail
          ? `<div class="h-axis-tail"></div><span class="h-tail-break">//</span><span class="h-tail-note">${mapper.tailLabel}</span>`
          : '';
        ticksLayer.innerHTML =
          tailHtml +
          mapper.ticks
            .map((tk) => `<div class="h-tick ${tk.zero ? 'zero' : ''} ${tk.faded ? 'faded' : ''}" style="left:${tk.pct.toFixed(2)}%"><i></i><span class="${tk.zero ? 'signal-ink' : ''}">${tk.lbl}</span></div>`)
            .join('');
      }

      const ddlItems = [];
      const activeRangeItems = [];
      const overdueRangeItems = [];
      let beyondCount = 0;

      todoPool.forEach((t) => {
        const hasRange = Boolean(t.start_at) && parseDue(t.due_at) > parseDue(t.start_at);
        const hDue = hoursLeft(t.due_at);
        if (hasRange) {
          const hStart = hoursLeft(t.start_at);
          if (hDue <= 0) {
            overdueRangeItems.push(t);
          } else if (scaleKey !== 'month' && hStart > scaleCfg.maxHours) {
            beyondCount++;
          } else {
            const x1 = Math.min(97.5, mapper.pos(hStart));
            const clippedRight = scaleKey !== 'month' && hDue > scaleCfg.maxHours;
            const x2 = clippedRight ? 99 : Math.max(x1, mapper.pos(hDue));
            activeRangeItems.push({ t, x1, x2, clippedRight });
          }
        } else {
          if (scaleKey !== 'month' && hDue > scaleCfg.maxHours) {
            beyondCount++;
          } else {
            ddlItems.push({ t, x: mapper.pos(hDue) });
          }
        }
      });

      if (beyondBtn) {
        if (beyondCount > 0) {
          beyondBtn.textContent = `+${beyondCount} 项在更远处 · 看 1 月 →`;
          beyondBtn.classList.remove('hidden');
        } else {
          beyondBtn.classList.add('hidden');
        }
      }

      ddlItems.sort((a, b) => a.x - b.x || (PRIO_RANK[b.t.effective_priority] || 2) - (PRIO_RANK[a.t.effective_priority] || 2));
      // 同一时刻 / 非常接近的截止点聚合成一个针脚（带件数角标），不再把它们推到别的时间上
      const pinClusters = [];
      ddlItems.forEach((it) => {
        const last = pinClusters[pinClusters.length - 1];
        if (last && it.x - last.x <= 1.1) last.items.push(it);
        else pinClusters.push({ x: it.x, items: [it] });
      });
      const prioOrder = { high: 0, medium: 1, low: 2 };
      pinsLayer.innerHTML = pinClusters
        .map((cluster) => {
          const items = cluster.items;
          const head = [...items].sort((a, b) => parseDue(a.t.due_at) - parseDue(b.t.due_at))[0].t;
          const top = [...items].sort((a, b) => (prioOrder[a.t.effective_priority] ?? 1) - (prioOrder[b.t.effective_priority] ?? 1))[0].t;
          const prio = top.effective_priority || 'medium';
          const isPriv = items.every(({ t }) => t.kind === 'personal' && t.is_private);
          const baseStemH = prio === 'high' ? 36 : prio === 'medium' ? 24 : 15;
          const col = prio === 'high' ? 'var(--signal)' : prio === 'low' ? 'var(--ink-3)' : 'var(--ink)';
          const rot = items.some(({ t }) => t.kind === 'class') ? 'rotate(45deg)' : 'none';
          const label = items.length > 1
            ? `${items.length} 件 DDL 截止时间接近：${items.map(({ t }) => displayTitle(t)).slice(0, 4).join('、')}${items.length > 4 ? ' 等' : ''}`
            : `DDL ${displayTitle(head)}`;
          return `
            <button type="button" class="h-pin prio-${prio}${items.length > 1 ? ' is-cluster' : ''}" style="left:${cluster.x.toFixed(2)}%;--stem-h:${baseStemH}px;--head-rot:${rot}" data-pin-kind="${head.kind}" data-pin-id="${head.id}" data-action="open-detail" data-kind="${head.kind}" data-id="${head.id}" aria-label="${esc(label)}">
              <span class="h-pin-head" style="background:${isPriv ? 'var(--sheet)' : col};border:1.5px solid ${col}"></span>
              <span class="h-pin-stem" style="background:${col}"></span>
              ${items.length > 1 ? `<span class="h-pin-count">${items.length}</span>` : ''}
            </button>
          `;
        })
        .join('');

      // Pack ongoing/upcoming interval tasks into non-overlapping horizontal swimlanes below the axis
      activeRangeItems.sort((a, b) => a.x1 - b.x1 || b.x2 - a.x2);
      const lanes = [];
      activeRangeItems.forEach((it) => {
        const visualEnd = Math.max(it.x2, it.x1 + 1.4);
        let target = lanes.find((ln) => ln.endX <= it.x1 - 0.5);
        if (!target) {
          target = { endX: visualEnd, items: [] };
          lanes.push(target);
        } else {
          target.endX = visualEnd;
        }
        target.items.push(it);
      });

      const overdueHtml = overdueRangeItems.length
        ? `
          <div class="h-overdue-strip">
            <span class="h-overdue-lbl">已过时段待勾选 (${overdueRangeItems.length})</span>
            ${overdueRangeItems
              .map((t) => {
                const prio = t.effective_priority || 'medium';
                const rCol = prio === 'high' ? 'var(--signal)' : prio === 'low' ? 'var(--ink-3)' : 'var(--ink)';
                return `
                  <button type="button" class="h-overdue-chip prio-${prio}" style="--range-col:${rCol}" data-pin-kind="${t.kind}" data-pin-id="${t.id}" data-action="open-detail" data-kind="${t.kind}" data-id="${t.id}">
                    <span>${esc(t.title)}</span>
                  </button>
                `;
              })
              .join('')}
          </div>
        `
        : '';

      const lanesHtml = lanes.length
        ? `
          <div class="h-range-lanes-wrap">
            ${lanes
              .map(
                (ln) => `
                  <div class="h-range-lane">
                    ${ln.items
                      .map(({ t, x1, x2, clippedRight }) => {
                        const prio = t.effective_priority || 'medium';
                        const isPriv = t.kind === 'personal' && t.is_private;
                        const spanPct = Math.max(0, x2 - x1);
                        const rCol = prio === 'high' ? 'var(--signal)' : prio === 'low' ? 'var(--ink-3)' : 'var(--ink)';
                        return `
                          <button type="button" class="h-range prio-${prio} ${isPriv ? 'is-priv' : ''} ${clippedRight ? 'cont-right' : ''}" style="left:${x1.toFixed(2)}%;width:max(20px, ${spanPct.toFixed(2)}%);--range-col:${rCol}" data-pin-kind="${t.kind}" data-pin-id="${t.id}" data-action="open-detail" data-kind="${t.kind}" data-id="${t.id}" aria-label="区间 ${esc(t.title)}">
                            ${spanPct >= 3.2 ? `<span class="h-range-lbl">${esc(t.title)}</span>` : ''}
                          </button>
                        `;
                      })
                      .join('')}
                  </div>
                `
              )
              .join('')}
          </div>
        `
        : '';

      if (overdueHtml || lanesHtml) {
        rangesLayer.classList.remove('hidden');
        rangesLayer.innerHTML = `${lanesHtml}${overdueHtml}`;
      } else {
        rangesLayer.classList.add('hidden');
        rangesLayer.innerHTML = '';
      }
    } else if (beyondBtn) {
      beyondBtn.classList.add('hidden');
    }

    // Sync filter controls (Custom Architectural Dropdowns)
    $$('#todo-status-tabs .seg-tab').forEach((b) => {
      const on = b.dataset.st === state.fStatus;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    const subBtn = $('#todo-sub-btn');
    subBtn.classList.toggle('active', state.fSubOnly);
    subBtn.textContent = '仅看已订阅科目';
    subBtn.setAttribute('aria-pressed', state.fSubOnly ? 'true' : 'false');

    const syncArchDD = (name, val) => {
      const dd = $(`.arch-dd[data-dd="${name}"]`);
      if (!dd) return;
      dd.classList.toggle('filtered', name !== 'sort' ? val !== 'all' : val !== 'smart');
      let lbl = '';
      dd.querySelectorAll('.arch-dd-opt').forEach((opt) => {
        const on = opt.dataset.val === val;
        opt.classList.toggle('active', on);
        if (on) lbl = opt.dataset.lbl || opt.textContent.trim();
      });
      const valEl = $(`#dd-val-${name}`);
      if (valEl) {
        valEl.textContent = lbl;
        valEl.className = 'arch-dd-v';
        if (name === 'prio' && val !== 'all') valEl.classList.add(`prio-${val}-ink`);
      }
    };
    syncArchDD('source', state.fSource);
    syncArchDD('prio', state.fPrio);
    syncArchDD('sort', state.fSort);

    // Filter list（来源、重要度、搜索、订阅已在 baseFiltered 里过滤，这里只剩状态）
    const list = baseFiltered.filter((t) => state.fStatus === 'all' || t.status === state.fStatus);

    const groups = [];
    const pushG = (cn, en, items, hot = false) => {
      if (items.length) groups.push({ cn, en, items, hot });
    };
    const byDue = (a, b) => parseDue(a.due_at).getTime() - parseDue(b.due_at).getTime();

    if (state.fSort === 'smart') {
      const s = [...list].sort((a, b) => smartScore(b) - smartScore(a) || byDue(a, b));
      pushG('建议先做', 'ON THE HORIZON', s.slice(0, 5), false);
      pushG('其余待办', 'NEXT UP', s.slice(5), false);
    } else if (state.fSort === 'prio') {
      const s = [...list].sort((a, b) => (PRIO_RANK[b.effective_priority] || 2) - (PRIO_RANK[a.effective_priority] || 2) || byDue(a, b));
      pushG('高重要', 'HIGH PRIORITY', s.filter((t) => t.effective_priority === 'high'), true);
      pushG('中重要', 'MEDIUM PRIORITY', s.filter((t) => t.effective_priority === 'medium'));
      pushG('低重要', 'LOW PRIORITY', s.filter((t) => t.effective_priority === 'low'));
    } else {
      const s = [...list].sort(byDue);
      const isOver = (t) => hoursLeft(t.due_at) < 0;
      const kd = (t) => dayDiff(parseDue(t.due_at), now);
      pushG('已逾期', 'OVERDUE', s.filter(isOver), true);
      pushG('今天截止', 'TODAY', s.filter((t) => !isOver(t) && kd(t) === 0));
      pushG('明天', 'TOMORROW', s.filter((t) => !isOver(t) && kd(t) === 1));
      pushG('七天内', 'THIS WEEK', s.filter((t) => !isOver(t) && kd(t) >= 2 && kd(t) <= 7));
      pushG('以后', 'LATER', s.filter((t) => !isOver(t) && kd(t) > 7));
    }

    const host = $('#todo-list-groups');
    if (!groups.length) {
      host.innerHTML = `
        <div class="empty-stage">
          <i class="dia lg" style="color:var(--ink-3)"></i>
          <h3>这个视野里还没有任务</h3>
          <p>换一个筛选条件，或按 N 记下一条新的截止线。</p>
        </div>
      `;
    } else {
      host.innerHTML = groups
        .map(
          (g) => `
            <div class="group-block">
              <div class="group-hdr ${g.hot ? 'hot' : ''}">
                <h3>${g.cn}</h3>
                <span class="cnt">${g.items.length} 件</span>
              </div>
              ${g.items.map(renderEditorialRow).join('')}
            </div>
          `
        )
        .join('');
    }

    renderWeeklyRhythmSidebar(now, baseFiltered);
  }

  function renderEditorialRow(t) {
    const cd = countdown(t.due_at);
    const d = parseDue(t.due_at);
    const done = t.status === 'done';
    const ignored = t.status === 'ignored';
    const off = done || ignored;
    const hot = !off && (cd.over || cd.urgent);
    const hasDesc = Boolean((t.description || '').trim());
    const hasPriv = Boolean((t.personal_note || '').trim());
    const memoPips = `${hasDesc ? `<span class="ed-memo-pip" title="含任务说明（点击右侧档案卷查看）">${SVG.note}</span>` : ''}${
      hasPriv ? `<span class="ed-memo-pip priv" title="含我的私人备注（点击右侧档案卷查看）">${SVG.lock}</span>` : ''
    }`;
    const progHtml =
      t.kind === 'class'
        ? `${makeTicksHtml(t.done_count || 0, t.active_member_count || 1)}<span class="ed-prog-txt">全班 ${t.done_count || 0}/${t.active_member_count || 1}</span>`
        : '';

    const hasRange = Boolean(t.start_at);
    const sd = hasRange ? parseDue(t.start_at) : null;
    const dueStampText = hasRange && sd
      ? (sameDay(sd, d) ? `${fmtMD(d)} ${fmtSpan(sd, d)}` : fmtSpan(sd, d))
      : `${fmtMD(d)} 周${WEEK_CN[d.getDay()]} ${fmtHM(d)}`;

    const prio = t.effective_priority || 'medium';
    const prioLabel = ({ high: '高重要', medium: '中重要', low: '低重要' })[prio] || '中重要';
    const rowTitle = displayTitle(t);
    const unitLabel = ({ m: '分钟', h: '小时', d: '天' })[cd.unit] || cd.unit;
    return `
      <div class="ed-row prio-${prio} ${done ? 'is-done' : ''} ${ignored ? 'is-ignored' : ''} ${hot ? 'is-urgent' : ''}" data-action="open-detail" data-kind="${t.kind}" data-id="${t.id}">
        <button type="button" class="arch-check ${done ? 'done' : ignored ? 'ignored' : ''}" data-action="toggle-done" data-kind="${t.kind}" data-id="${t.id}" aria-pressed="${done}" aria-label="${done ? '标为待办' : '标为已完成'}">
          ${done ? SVG.check : ''}
        </button>

        <div class="ed-cd ${off ? 'off' : hot ? 'hot' : ''}">
          <span class="ed-cd-num">${cd.over ? '−' : ''}${cd.num}</span><span class="ed-cd-unit">${unitLabel}</span>
        </div>

        <div class="ed-main">
          <div class="ed-title-line">
            <button type="button" class="ed-title-btn" data-action="open-detail" data-kind="${t.kind}" data-id="${t.id}"><span class="ed-title">${esc(rowTitle)}</span></button>
            ${memoPips}
          </div>
          <div class="ed-meta">
            <span class="${t.kind === 'class' ? 'ed-scope-cls' : 'ed-scope-per'}"><i class="dia ${scopeGlyph(t)}"></i>${t.kind === 'class' ? '班级' : '个人'}</span>
            ${hasRange ? '<span class="ed-kind-pill range">时间块</span>' : ''}
            <span>${esc(t.channel)}</span>
            ${(t.tags || []).slice(0, 3).map((x) => `<span>#${esc(x)}</span>`).join('')}
            ${t.kind === 'personal' && t.is_private ? `<span class="ed-priv-chip hatch">隐私</span>` : ''}
            <span class="ed-prio-text prio-${prio}-ink">${prioLabel}</span>
            <span class="ed-meta-due">${dueStampText} 截止</span>
          </div>
        </div>

        <div class="ed-prog">${progHtml}</div>

        ${makeImpBarsHtml(t.effective_priority, true, t.kind, t.id)}

        <div class="ed-due-stamp">${dueStampText}</div>
      </div>
    `;
  }

  function renderWeeklyRhythmSidebar(now, pool) {
    const ws = startOfWeek(now);
    $('#rhythm-week-strip').innerHTML = Array.from({ length: 7 }, (_, i) => {
      const d = addDays(ws, i);
      const dayCount = pool.filter((t) => t.status === 'todo' && sameDay(parseDue(t.due_at), d)).length;
      const isToday = sameDay(d, now);
      return `
        <button type="button" class="week-day ${isToday ? 'today' : ''}" data-jump-cal="${dayKey(d)}" aria-label="${pad(d.getMonth() + 1)} 月 ${d.getDate()} 日，${dayCount ? `${dayCount} 件待办` : '没有待办'}">
          <small>${['一', '二', '三', '四', '五', '六', '日'][i]}</small>
          <strong>${pad(d.getDate())}</strong>
          <em class="week-count">${dayCount || ''}</em>
        </button>
      `;
    }).join('');

    $('#rhythm-today-md').textContent = fmtMD(now);
    const todayItems = pool
      .filter((t) => t.status === 'todo' && (sameDay(parseDue(t.due_at), now) || (t.start_at && sameDay(parseDue(t.start_at), now))))
      .sort((a, b) => parseDue(a.start_at || a.due_at) - parseDue(b.start_at || b.due_at));

    const todayShown = todayItems.slice(0, 4);
    const todayMore = todayItems.length - todayShown.length;
    $('#rhythm-today-agenda').innerHTML = todayItems.length
      ? todayShown
          .map((t) => {
            const p = t.effective_priority || 'medium';
            const sd = t.start_at ? parseDue(t.start_at) : null;
            const dd = parseDue(t.due_at);
            const timeText = sd ? fmtSpan(sd, dd) : `DDL ${fmtHM(dd)}`;
            return `
              <button type="button" class="today-ag-item prio-${p}" data-action="open-detail" data-kind="${t.kind}" data-id="${t.id}">
                <span class="today-ag-time prio-${p}-ink">${timeText}</span>
                <span class="today-ag-title">${esc(displayTitle(t))}</span>
              </button>
            `;
          })
          .join('') +
        (todayMore > 0
          ? `<button type="button" class="today-ag-more" data-jump-cal="today">另有 ${todayMore} 项，去日历查看 →</button>`
          : '')
      : `<p class="aside-empty">今天没有时间块安排。</p>`;

    const approvedClass = state.myClassTasks.filter((t) => t.approval_status === 'approved');
    const avgPct = approvedClass.length
      ? Math.round(
          (approvedClass.reduce((acc, t) => acc + (t.done_count || 0) / Math.max(1, t.active_member_count || 1), 0) /
            approvedClass.length) *
            100
        )
      : 0;
    $('#collective-pct-num').textContent = avgPct;
    $('#collective-sub-txt').textContent = `${state.memberCount || '—'} 位同学 · ${approvedClass.length} 条公共 DDL`;
    const barFill = $('#collective-bar-fill');
    if (barFill) barFill.style.width = `${avgPct}%`;
  }

  // ==================== DDL 02: LOGARITHMIC CROSSHAIR QUADRANT ====================

  const QUAD_AX = 0.5;
  const QUAD_AY = 0.64;
  const QUAD_ZONES = { high: [0.09, 0.33], medium: [0.38, 0.6], low: [0.7, 0.93] };
  const QUAD_TICKS = [
    [0, '此刻'], [6, '6h'], [24, '24h'], [48, '48h'], [72, '72h'],
    [168, '7d'], [336, '14d'], [720, '30d'], [2160, '90d'],
  ];

  function quadXOf(h) {
    if (h <= 0) return Math.min(0.975, 0.93 + (Math.min(-h, 96) / 96) * 0.045);
    if (h <= 72) return QUAD_AX + (1 - Math.sqrt(h / 72)) * (0.9 - QUAD_AX);
    const t = Math.min(1, Math.log(h / 72) / Math.log(30));
    return QUAD_AX - 0.025 - t * (QUAD_AX - 0.065);
  }

  let quadPlacedCache = [];

  function renderQuadrantView() {
    const field = $('#quad-field');
    if (!field) return;
    const subBtn = $('#quad-sub-btn');
    subBtn.classList.toggle('active', state.quadSubOnly);
    subBtn.textContent = state.quadSubOnly ? '✓ 仅已订阅' : '全部频道';

    const w = field.clientWidth || 1100;
    const h = field.clientHeight || 540;
    const maxLabel = w < 680 ? 140 : 230;

    const items = allMergedMyTasks()
      .filter((t) => t.status === 'todo' && (!state.quadSubOnly || t.kind === 'personal' || t.is_subscribed))
      .map((t) => ({ t, x: quadXOf(hoursLeft(t.due_at)) * w, imp: t.effective_priority || 'medium' }));

    const placed = [];
    ['high', 'medium', 'low'].forEach((imp) => {
      const [z0, z1] = QUAD_ZONES[imp];
      const zh = (z1 - z0) * h;
      const rows = Math.max(1, Math.floor(zh / 32));
      const used = Array.from({ length: rows }, () => []);
      items
        .filter((it) => it.imp === imp)
        .sort((a, b) => b.x - a.x)
        .forEach((it) => {
          const lw = Math.min(maxLabel, it.t.title.length * 13 + 56);
          const flip = it.x + lw + 18 > w;
          const span = flip ? [it.x - lw - 14, it.x + 10] : [it.x - 10, it.x + lw + 14];
          let best = 0;
          let bestOv = Infinity;
          for (let k = 0; k < rows; k++) {
            const r = (it.t.id * 7 + k) % rows;
            const ov = used[r].reduce((s, [a, b]) => s + Math.max(0, Math.min(b, span[1]) - Math.max(a, span[0])), 0);
            if (ov < bestOv) {
              bestOv = ov;
              best = r;
              if (ov === 0) break;
            }
          }
          used[best].push(span);
          placed.push({ ...it, flip, lw, y: z0 * h + (best + 0.5) * (zh / rows) });
        });
    });

    quadPlacedCache = placed;
    const pct = (v) => `${(v * 100).toFixed(3)}%`;

    field.innerHTML = `
      <div class="quad-overdue-band hatch"></div>
      <span class="lbl signal-ink quad-overdue-lbl">逾期</span>

      <div class="quad-watermark" style="left:4px;top:4px">规划推进</div>
      <div class="quad-watermark" style="right:10%;top:4px;text-align:right">立即处理</div>
      <div class="quad-watermark" style="left:4px;bottom:4px">暂且搁置</div>
      <div class="quad-watermark" style="right:10%;bottom:4px;text-align:right">速战速决</div>

      <div class="quad-sep-dashed" style="top:35.5%"></div>
      <div class="quad-axis-v" style="left:${pct(QUAD_AX)}"></div>
      <div class="quad-axis-h" style="top:${pct(QUAD_AY)}"></div>
      <svg class="quad-arrow-top" style="left:${pct(QUAD_AX)}" width="9" height="8" fill="none" stroke="currentColor"><path d="M.5 7.5l4-7 4 7"/></svg>
      <svg class="quad-arrow-right" style="top:${pct(QUAD_AY)}" width="8" height="9" fill="none" stroke="currentColor"><path d="M.5.5l7 4-7 4"/></svg>
      <span class="lbl" style="position:absolute;left:calc(${pct(QUAD_AX)} + 10px);top:2px;color:var(--ink)">重要 ↑</span>
      <span class="lbl" style="position:absolute;right:8px;top:calc(${pct(QUAD_AY)} - 18px);color:var(--ink)">紧急 →</span>

      ${QUAD_TICKS.map(([hrs, lbl]) => {
        const leftPct = hrs === 72 ? pct(QUAD_AX) : pct(quadXOf(hrs || 0.0001));
        return `<div class="quad-xtick" style="left:${leftPct};top:${pct(QUAD_AY)}"><i style="height:${hrs === 0 || hrs === 72 ? 0 : 7}px"></i><span class="${hrs === 0 ? 'signal-ink' : ''}">${lbl}</span></div>`;
      }).join('')}

      ${['high', 'medium', 'low']
        .map((imp) => `<div class="quad-ytick" style="left:calc(${pct(QUAD_AX)} - 26px);top:${pct((QUAD_ZONES[imp][0] + QUAD_ZONES[imp][1]) / 2)}"><span class="prio-${imp}-ink">${PRIO_CN[imp]}</span><i></i></div>`)
        .join('')}

      <div id="quad-proj-layer"></div>

      ${placed
        .map((p) => {
          const cd = countdown(p.t.due_at);
          const pCls = `prio-${p.imp}-ink`;
          const key = `${p.t.kind}:${p.t.id}`;
          return `
            <div class="quad-point-wrap" data-qkey="${key}" data-kind="${p.t.kind}" data-id="${p.t.id}" data-imp="${p.imp}" data-y="${p.y.toFixed(1)}" style="left:${p.x.toFixed(1)}px;top:${p.y.toFixed(1)}px">
              <div class="quad-point ${p.flip ? 'flip' : ''}" style="${p.flip ? 'right:-5px' : 'left:-5px'}">
                <i class="dia lg ${scopeGlyph(p.t)} ${pCls}"></i>
                <span class="quad-pt-title ${p.imp === 'low' ? 'prio-low-ink' : ''}" style="max-width:${Math.max(80, p.lw - 52)}px">${esc(p.t.title)}</span>
                <span class="quad-pt-cd ${pCls}">${cd.over ? '−' : ''}${cd.num}${cd.unit}</span>
              </div>
            </div>
          `;
        })
        .join('')}
    `;

    bindQuadrantInteractions(field, w, h);
  }

  function bindQuadrantInteractions(field, w, h) {
    const projLayer = $('#quad-proj-layer');
    const axX = QUAD_AX * w;
    const axY = QUAD_AY * h;

    const showProj = (key) => {
      if (!projLayer) return;
      if (!key) {
        projLayer.innerHTML = '';
        return;
      }
      const p = quadPlacedCache.find((item) => `${item.t.kind}:${item.t.id}` === key);
      if (!p) return;
      projLayer.innerHTML = `
        <div class="quad-proj-v" style="left:${p.x.toFixed(1)}px;top:${Math.min(p.y, axY).toFixed(1)}px;height:${Math.abs(axY - p.y).toFixed(1)}px"></div>
        <div class="quad-proj-h" style="top:${p.y.toFixed(1)}px;left:${Math.min(p.x, axX).toFixed(1)}px;width:${Math.abs(axX - p.x).toFixed(1)}px"></div>
        <div class="quad-proj-tag" style="left:${Math.max(86, Math.min(w - 86, p.x)).toFixed(1)}px;top:${(axY + 22).toFixed(1)}px">${fmtFullDue(p.t.due_at)}</div>
      `;
    };

    field.querySelectorAll('.quad-point-wrap').forEach((wrap) => {
      const key = wrap.dataset.qkey;
      const kind = wrap.dataset.kind;
      const id = Number(wrap.dataset.id);
      const origImp = wrap.dataset.imp;
      const origY = Number(wrap.dataset.y);

      wrap.addEventListener('pointerenter', () => showProj(key));
      wrap.addEventListener('pointerleave', () => showProj(null));

      wrap.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        wrap.setPointerCapture(e.pointerId);
        const y0 = e.clientY;
        let moved = false;

        const onMove = (ev) => {
          const dy = ev.clientY - y0;
          if (Math.abs(dy) > 4) moved = true;
          if (moved) {
            wrap.classList.add('dragging');
            showProj(null);
            wrap.style.top = `${Math.max(16, Math.min(h - 16, origY + dy))}px`;
          }
        };

        const onUp = async (ev) => {
          wrap.removeEventListener('pointermove', onMove);
          wrap.removeEventListener('pointerup', onUp);
          wrap.removeEventListener('pointercancel', onUp);
          wrap.classList.remove('dragging');
          if (!moved) {
            openDetailFolio(kind, id);
            return;
          }
          const fy = (origY + (ev.clientY - y0)) / h;
          const nextImp = fy < 0.355 ? 'high' : fy < QUAD_AY ? 'medium' : 'low';
          if (nextImp !== origImp) await updateTaskPriority(kind, id, nextImp);
          else wrap.style.top = `${origY}px`;
        };

        wrap.addEventListener('pointermove', onMove);
        wrap.addEventListener('pointerup', onUp);
        wrap.addEventListener('pointercancel', onUp);
      });
    });
  }

  // ==================== DDL 03: PUBLIC PLAZA ====================

  function renderPlazaView() {
    const isAdmin = state.user.role === 'admin';
    const published = state.allClassTasks.filter((t) => t.approval_status === 'approved');
    const pending = state.allClassTasks.filter((t) => t.approval_status === 'pending');

    $('#plaza-sub-meta').textContent = `${state.className} · ${state.memberCount || '—'} 人 · 公共 DDL ${published.length} 条 · 待审核提议 ${pending.length} 条`;

    const subs = new Set(state.user.subscribed_channels || []);
    const countOf = (name) => published.filter((t) => t.channel === name).length;
    $('#plaza-channel-strip').innerHTML = `
      <button type="button" class="strip-ch-btn ${state.plazaChannel === 'all' ? 'active' : ''}" data-plaza-ch="all">全部 <small>${published.length}</small></button>
      <button type="button" class="strip-ch-btn ${state.plazaChannel === 'sub' ? 'active' : ''}" data-plaza-ch="sub"><i class="dia solid" style="width:5px;height:5px"></i>我订阅的</button>
      ${state.channels
        .map((c) => {
          const active = state.plazaChannel === c.name;
          const isSub = c.is_mandatory || subs.has(c.name);
          return `<button type="button" class="strip-ch-btn ${active ? 'active' : ''} ${!active && !isSub ? 'unsub' : ''}" data-plaza-ch="${esc(c.name)}">${esc(c.name)} <small>${countOf(c.name)}</small></button>`;
        })
        .join('')}
    `;

    const filtered = published.filter((t) => {
      if (state.plazaChannel === 'all') return true;
      if (state.plazaChannel === 'sub') return t.is_subscribed;
      return t.channel === state.plazaChannel;
    });
    const nowMs = Date.now();
    const upcoming = filtered.filter((t) => parseDue(t.due_at).getTime() >= nowMs);
    const past = filtered.filter((t) => parseDue(t.due_at).getTime() < nowMs).reverse();

    const renderBoardRow = (t) => {
      const d = parseDue(t.due_at);
      const cd = countdown(t.due_at);
      const off = t.status !== 'todo';
      const hot = !off && (cd.over || cd.urgent);
      const hasDesc = Boolean((t.description || '').trim());
      const hasPriv = Boolean((t.personal_note || '').trim());
      return `
        <div class="board-row ${cd.over && off ? 'dim' : ''}" data-action="open-detail" data-kind="class" data-id="${t.id}">
          <div class="${hot ? 'signal-ink' : ''}">
            <div class="board-date-main">${fmtMD(d)}</div>
            <div class="board-date-sub">周${WEEK_CN[d.getDay()]} ${fmtHM(d)}</div>
          </div>
          <div class="board-ch-code">${esc(t.channel)}</div>
          <div style="min-width:0">
            <div class="ed-title-line">
              ${makeImpBarsHtml(t.effective_priority, true, 'class', t.id)}
              <span class="board-row-title ${t.status === 'done' ? 'done' : t.effective_priority === 'low' ? 'prio-low-ink' : ''}">${esc(t.title)}</span>
              ${hasDesc ? `<span class="ed-memo-pip" title="含任务说明">${SVG.note}</span>` : ''}
              ${hasPriv ? `<span class="ed-memo-pip priv" title="含私人备注">${SVG.lock}</span>` : ''}
            </div>
            <div class="ed-meta">
              <span class="${hot ? 'signal-ink' : ''}">${cd.over ? `已截止 ${cd.num}${cd.unit}` : `余 ${cd.num}${cd.unit}`}</span>
              ${(t.tags || []).slice(0, 3).map((x) => `<span>#${esc(x)}</span>`).join('')}
            </div>
          </div>
          <div class="ed-prog">
            ${makeTicksHtml(t.done_count || 0, t.active_member_count || 1)}
            <span class="ed-prog-txt">全班 ${t.done_count || 0}/${t.active_member_count || 1}</span>
          </div>
          <div class="seg-mini">
            <button type="button" class="seg-mini-btn ${t.status === 'todo' ? 'active' : ''}" data-action="set-status" data-kind="class" data-id="${t.id}" data-val="todo">待办</button>
            <button type="button" class="seg-mini-btn ${t.status === 'done' ? 'active' : ''}" data-action="set-status" data-kind="class" data-id="${t.id}" data-val="done">完成</button>
            <button type="button" class="seg-mini-btn ${t.status === 'ignored' ? 'active' : ''}" data-action="set-status" data-kind="class" data-id="${t.id}" data-val="ignored">忽略</button>
          </div>
        </div>
      `;
    };

    let ttHtml = upcoming.map(renderBoardRow).join('');
    if (!upcoming.length) ttHtml = `<div class="empty-stage"><h3>该频道暂无待截止任务</h3></div>`;
    if (past.length) {
      ttHtml += `
        <button type="button" id="toggle-past-btn" class="lbl text-hover-btn" style="margin-top:20px;display:inline-flex;align-items:center;gap:6px">
          <span>${state.plazaShowPast ? '▾' : '▸'} 已过截止线 · ${past.length} 条</span>
        </button>
        ${state.plazaShowPast ? past.map(renderBoardRow).join('') : ''}
      `;
    }
    $('#plaza-timetable').innerHTML = ttHtml;

    $('#plaza-pending-lbl').textContent = `${pending.length} 待审核`;
    $('#plaza-proposals-list').innerHTML = pending.length
      ? pending
          .map((t) => {
            const d = parseDue(t.due_at);
            const mine = t.created_by === state.user.id;
            return `
              <div class="prop-item">
                <button type="button" class="prop-item-title" data-action="open-detail" data-kind="class" data-id="${t.id}">${esc(t.title)}</button>
                <div class="prop-item-meta">${esc(t.channel)} · ${fmtMD(d)} ${fmtHM(d)} · 提议人 ${esc(t.creator_name || '同学')}</div>
                <div class="prop-item-actions">
                  ${
                    isAdmin
                      ? `<button type="button" class="btn-arch solid sm" data-action="approve-proposal" data-id="${t.id}">通过并同步</button>
                         <button type="button" class="btn-arch quiet sm" data-action="delete-class" data-id="${t.id}">驳回</button>`
                      : `<span class="lbl">待班委审核</span>${
                          mine ? `<button type="button" class="lbl" style="margin-left:auto" data-action="delete-class" data-id="${t.id}">撤回</button>` : ''
                        }`
                  }
                </div>
              </div>
            `;
          })
          .join('')
      : `<p class="aside-footnote">队列为空。听到老师布置新作业可点击右上角提议。</p>`;

    renderChannelToggleList($('#plaza-channel-toggles'));
  }

  // ==================== DDL 04: FLUID 4-MODE CALENDAR ====================

  function getCalTasks() {
    return allMergedMyTasks().filter((t) => t.status !== 'ignored' && (t.kind === 'personal' || t.is_subscribed));
  }

  function renderCalendarView() {
    $$('[data-cal-mode]').forEach((b) => b.classList.toggle('active', b.dataset.calMode === state.calMode));
    const a = state.calAnchor;
    const tasks = getCalTasks();
    const host = $('#cal-canvas-host');

    if (state.calMode === 'month') {
      $('#cal-period-title').textContent = `${a.getFullYear()} 年 ${a.getMonth() + 1} 月`;
      renderCalMonth(host, a, tasks);
    } else if (state.calMode === 'week') {
      const ws = startOfWeek(a);
      const we = addDays(ws, 6);
      $('#cal-period-title').textContent = `${ws.getFullYear()} · ${fmtMD(ws)} — ${fmtMD(we)}`;
      renderCalTimeGrid(host, Array.from({ length: 7 }, (_, i) => addDays(ws, i)), tasks);
    } else if (state.calMode === 'day') {
      $('#cal-period-title').textContent = `${a.getFullYear()} · ${a.getMonth() + 1} 月 ${a.getDate()} 日 · 周${WEEK_CN[a.getDay()]}`;
      renderCalTimeGrid(host, [startOfDay(a)], tasks);
    } else {
      $('#cal-period-title').textContent = `全部日程 · 顺时清单`;
      renderCalAgenda(host, tasks);
    }
  }

  function renderCalMonth(host, anchor, tasks) {
    const m = anchor.getMonth();
    const start = startOfWeek(new Date(anchor.getFullYear(), m, 1));
    const need6Weeks = addDays(start, 35).getMonth() === m;
    const totalWeeks = need6Weeks ? 6 : 5;
    const today = new Date();

    // Partition into multi-day intervals vs same-day intervals & DDL cutoffs
    const multiDayRanges = [];
    const byDay = new Map();
    tasks.forEach((t) => {
      const dd = parseDue(t.due_at);
      const sd = t.start_at ? parseDue(t.start_at) : null;
      const isValidRange = sd && dd.getTime() > sd.getTime();
      if (isValidRange && !sameDay(sd, dd)) {
        multiDayRanges.push({ t, sDay: startOfDay(sd), eDay: startOfDay(dd), sd, dd });
      } else {
        const key = dayKey(dd);
        if (!byDay.has(key)) byDay.set(key, []);
        byDay.get(key).push({ t, isRange: Boolean(isValidRange), sd, dd });
      }
    });

    // Sort items within each day chronologically (ranges first if same start, then by time)
    byDay.forEach((arr) => {
      arr.sort((a, b) => (a.sd || a.dd).getTime() - (b.sd || b.dd).getTime());
    });

    const weeksHtml = Array.from({ length: totalWeeks }, (_, wi) => {
      const weekDays = Array.from({ length: 7 }, (_, di) => addDays(start, wi * 7 + di));
      const w0 = weekDays[0].getTime();
      const w6 = weekDays[6].getTime();

      // Collect & pack multi-day spans intersecting this week
      const weekSpans = multiDayRanges
        .filter((r) => r.eDay.getTime() >= w0 && r.sDay.getTime() <= w6)
        .map((r) => {
          const cStart = Math.max(0, dayDiff(r.sDay, weekDays[0]));
          const cEnd = Math.min(6, dayDiff(r.eDay, weekDays[0]));
          return {
            ...r,
            cStart,
            cEnd,
            contLeft: r.sDay.getTime() < w0,
            contRight: r.eDay.getTime() > w6,
          };
        })
        .sort((a, b) => a.cStart - b.cStart || b.cEnd - a.cEnd);

      const spanLanes = [];
      weekSpans.forEach((sp) => {
        let li = spanLanes.findIndex((endCol) => endCol < sp.cStart);
        if (li < 0) {
          li = spanLanes.length;
          spanLanes.push(sp.cEnd);
        } else {
          spanLanes[li] = sp.cEnd;
        }
        sp.row = li + 1;
      });

      const spansHtml = weekSpans.length
        ? `<div class="cal-m-spans">
            ${weekSpans
              .map((sp) => {
                const p = sp.t.effective_priority || 'medium';
                return `
                  <button type="button" class="cal-m-span prio-${p} ${sp.t.status === 'done' ? 'done' : ''} ${sp.contLeft ? 'cont-left' : ''} ${sp.contRight ? 'cont-right' : ''}" style="grid-column:${sp.cStart + 1} / span ${sp.cEnd - sp.cStart + 1};grid-row:${sp.row}" data-action="open-detail" data-kind="${sp.t.kind}" data-id="${sp.t.id}" title="${fmtMD(sp.sd)} ${fmtHM(sp.sd)} — ${fmtMD(sp.dd)} ${fmtHM(sp.dd)} · ${esc(sp.t.title)}">
                    <i class="dia ${scopeGlyph(sp.t)}" style="width:4.5px;height:4.5px"></i>
                    <span class="cal-m-span-title">${esc(sp.t.title)}</span>
                    <span class="cal-m-span-meta">${fmtMD(sp.sd)}–${fmtMD(sp.dd)}</span>
                  </button>
                `;
              })
              .join('')}
          </div>`
        : '';

      const bgHtml = weekDays
        .map((d) => {
          const isToday = sameDay(d, today);
          return `<div class="cal-m-bg-cell ${isToday ? 'today' : ''} ${d.getMonth() !== m ? 'outside' : ''}" data-cal-jump-day="${dayKey(d)}" title="点击进入 ${fmtMD(d)} 日视图"></div>`;
        })
        .join('');

      const headHtml = weekDays
        .map((d) => {
          const isToday = sameDay(d, today);
          return `
            <div class="cal-m-head ${d.getMonth() !== m ? 'outside' : ''}">
              <span class="num cal-m-num ${isToday ? 'signal-ink' : ''}">${d.getDate()}</span>
              ${isToday ? `<span class="lbl signal-ink">今</span>` : ''}
            </div>
          `;
        })
        .join('');

      const cellsHtml = weekDays
        .map((d) => {
          const list = byDay.get(dayKey(d)) || [];
          const maxShow = 5;
          return `
            <div class="cal-m-cell-col ${d.getMonth() !== m ? 'outside' : ''}">
              ${list
                .slice(0, maxShow)
                .map(({ t, isRange, sd, dd }) => {
                  const p = t.effective_priority || 'medium';
                  if (isRange) {
                    return `
                      <button type="button" class="cal-m-range prio-${p} ${t.status === 'done' ? 'done' : ''}" data-action="open-detail" data-kind="${t.kind}" data-id="${t.id}" title="时间区间 ${fmtHM(sd)}–${fmtHM(dd)} · ${esc(t.title)}">
                        <span class="cal-m-tm">${fmtHM(sd)}–${fmtHM(dd)}</span>
                        <span class="cal-m-txt">${esc(t.title)}</span>
                      </button>
                    `;
                  }
                  return `
                    <button type="button" class="cal-m-ddl prio-${p} ${t.status === 'done' ? 'done' : ''}" data-action="open-detail" data-kind="${t.kind}" data-id="${t.id}" title="DDL 截止 ${fmtHM(dd)} · ${esc(t.title)}">
                      <i class="dia ${scopeGlyph(t)}" style="width:4.5px;height:4.5px"></i>
                      <span class="cal-m-tm">${fmtHM(dd)}</span>
                      <span class="cal-m-txt">${esc(t.title)}</span>
                    </button>
                  `;
                })
                .join('')}
              ${list.length > maxShow ? `<button type="button" class="cal-m-more" data-cal-jump-day="${dayKey(d)}">+${list.length - maxShow} 更多 →</button>` : ''}
            </div>
          `;
        })
        .join('');

      return `
        <div class="cal-m-week">
          <div class="cal-m-week-bg">${bgHtml}</div>
          <div class="cal-m-week-head">${headHtml}</div>
          ${spansHtml}
          <div class="cal-m-week-cells">${cellsHtml}</div>
        </div>
      `;
    }).join('');

    host.innerHTML = `
      <div class="cal-month-scroll">
        <div class="cal-wk-bar">
          ${['一', '二', '三', '四', '五', '六', '日'].map((w) => `<div class="cal-wk-hd lbl">周${w}</div>`).join('')}
        </div>
        <div class="cal-month-weeks">${weeksHtml}</div>
      </div>
      <div class="tg-hint-bar"><span>色块条 = 时间区间（跨天自动横跨多格）</span><span>·</span><span>菱形刻线 = DDL 截止点</span><span>·</span><span>点击任意日期进入 24 小时日视图</span></div>
    `;
  }

  function assignLanes(blocks) {
    const ends = [];
    const res = [...blocks]
      .sort((a, b) => a.s - b.s || b.e - a.e)
      .map((b) => {
        let lane = ends.findIndex((x) => x <= b.s);
        if (lane < 0) {
          lane = ends.length;
          ends.push(b.e);
        } else ends[lane] = b.e;
        return { b, lane };
      });
    return { res, n: Math.max(1, ends.length) };
  }

  function renderCalTimeGrid(host, days, tasks) {
    const now = new Date();
    const byDayDue = new Map();
    const blocks = [];
    tasks.forEach((t) => {
      const dd = parseDue(t.due_at);
      const dk = dayKey(dd);
      if (!byDayDue.has(dk)) byDayDue.set(dk, []);
      byDayDue.get(dk).push(t);
      if (t.start_at) {
        const s = parseDue(t.start_at).getTime();
        const e = dd.getTime();
        if (e > s) blocks.push({ t, s, e });
      }
    });

    const hoursHtml = Array.from({ length: 24 }, (_, h) => `<span class="tg-hour-lbl" style="top:${h * CAL_HOUR_H - (h ? 4 : -3)}px">${pad(h)}:00</span>`).join('');
    const headColsHtml = days
      .map((d) => {
        const isToday = sameDay(d, now);
        const cnt = (byDayDue.get(dayKey(d)) || []).filter((t) => t.status === 'todo').length;
        return `
          <button type="button" class="tg-day-hdr" data-cal-jump-day="${dayKey(d)}">
            <span class="num tg-day-big ${isToday ? 'signal-ink' : ''}">${pad(d.getDate())}</span>
            <span class="lbl">周${WEEK_CN[d.getDay()]}${cnt > 0 ? ` · ${cnt} 截止` : ''}</span>
          </button>
        `;
      })
      .join('');

    const dayColsHtml = days
      .map((d, di) => {
        const d0 = d.getTime();
        const d1 = addDays(d, 1).getTime();
        const { res, n } = assignLanes(blocks.filter((b) => b.e > d0 && b.s < d1));
        const ddls = (byDayDue.get(dayKey(d)) || []).filter((t) => !t.start_at).sort((a, b) => parseDue(a.due_at) - parseDue(b.due_at));

        const nowHtml = sameDay(d, now)
          ? `<div class="tg-now-line" style="top:${(((now.getHours() * 60 + now.getMinutes()) / 60) * CAL_HOUR_H).toFixed(1)}px"><i></i></div>`
          : '';

        const blocksHtml = res
          .map(({ b, lane }) => {
            const p = b.t.effective_priority || 'medium';
            const top = ((Math.max(b.s, d0) - d0) / 3600000) * CAL_HOUR_H;
            const height = Math.max(((Math.min(b.e, d1) - Math.max(b.s, d0)) / 3600000) * CAL_HOUR_H - 1, 18);
            return `
              <div class="tg-block prio-${p} ${b.t.status === 'done' ? 'done' : ''}" data-tg-block="1" data-kind="${b.t.kind}" data-id="${b.t.id}" data-s="${b.s}" data-e="${b.e}" style="top:${top.toFixed(1)}px;height:${height.toFixed(1)}px;left:calc(${((lane / n) * 100).toFixed(2)}% + 3px);width:calc(${(100 / n).toFixed(2)}% - 8px)">
                <div class="tg-resize-top" data-edge="top"></div>
                <div class="tg-block-inner">
                  <div class="tg-block-title"><i class="dia ${scopeGlyph(b.t)}" style="width:5px;height:5px"></i><span>${esc(b.t.title)}</span></div>
                  ${height > 32 ? `<div class="tg-block-time">${fmtHM(new Date(b.s))}–${fmtHM(new Date(b.e))} · ${esc(b.t.channel)}</div>` : ''}
                </div>
                <div class="tg-resize-bot" data-edge="bottom"></div>
              </div>
            `;
          })
          .join('');

        let prevMin = -999;
        let stack = 0;
        const ddlHtml = ddls
          .map((t) => {
            const p = t.effective_priority || 'medium';
            const dd = parseDue(t.due_at);
            const mins = dd.getHours() * 60 + dd.getMinutes();
            stack = mins - prevMin < 24 ? stack + 1 : 0;
            prevMin = mins;
            const above = mins > 60;
            return `
              <div class="tg-ddl-pin prio-${p} ${t.status !== 'todo' ? 'off' : ''}" data-ddl-pin="1" data-kind="${t.kind}" data-id="${t.id}" data-due="${dd.getTime()}" style="top:${((mins / 60) * CAL_HOUR_H).toFixed(1)}px" title="${fmtHM(dd)} 截止 · ${esc(t.title)}（点击查看详情，上下拖动微调时刻）">
                <span class="tg-ddl-line"></span>
                <span class="tg-ddl-tag" style="${above ? `bottom:${stack * 20}px` : `top:${1 + stack * 20}px`}">
                  <i class="dia ${scopeGlyph(t)}" style="width:5px;height:5px"></i>
                  <span class="tg-ddl-tag-time">${fmtHM(dd)}</span>
                  <span>${esc(t.title)}</span>
                </span>
              </div>
            `;
          })
          .join('');

        return `<div class="tg-day-col" data-day-idx="${di}" data-day-ms="${d0}">${nowHtml}${blocksHtml}${ddlHtml}</div>`;
      })
      .join('');

    host.innerHTML = `
      <div class="tg-scroller" id="tg-scroller">
        <div class="tg-sticky-head"><div class="tg-gutter-pad"></div>${headColsHtml}</div>
        <div class="tg-body"><div class="tg-hours-col">${hoursHtml}</div><div class="tg-cols-area" id="tg-cols-area">${dayColsHtml}</div></div>
      </div>
      <div class="tg-hint-bar"><span>单击空白处新建 DDL 截止刻线</span><span>·</span><span>按住拖拉新建时间区间块</span><span>·</span><span>拖动时间块或 DDL 刻线可微调时间</span></div>
    `;

    const scroller = $('#tg-scroller');
    if (scroller && !state.hasScrolledGrid) {
      scroller.scrollTop = 7 * CAL_HOUR_H;
      state.hasScrolledGrid = true;
    }

    bindFluidGridDrag($('#tg-cols-area'), days);
  }

  function bindFluidGridDrag(colsArea, days) {
    if (!colsArea) return;
    const locate = (clientX, clientY) => {
      const r = colsArea.getBoundingClientRect();
      const dayIdx = Math.max(0, Math.min(days.length - 1, Math.floor(((clientX - r.left) / r.width) * days.length)));
      const min = Math.max(0, Math.min(1435, Math.round((((clientY - r.top) / CAL_HOUR_H) * 60) / CAL_SNAP) * CAL_SNAP));
      return { dayIdx, min };
    };

    colsArea.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;

      // 1. Click or vertical drag on an existing DDL cut-off line
      const ddlEl = e.target.closest('[data-ddl-pin]');
      if (ddlEl) {
        const kind = ddlEl.dataset.kind;
        const id = Number(ddlEl.dataset.id);
        const origDue = Number(ddlEl.dataset.due);
        const x0 = e.clientX;
        const y0 = e.clientY;
        let moved = false;
        let curDue = origDue;

        colsArea.setPointerCapture(e.pointerId);
        e.preventDefault();

        const onMove = (ev) => {
          if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
          moved = true;
          ddlEl.classList.add('dragging');
          const loc = locate(ev.clientX, ev.clientY);
          const colMs = Number(ddlEl.closest('.tg-day-col').dataset.dayMs);
          curDue = colMs + loc.min * 60000;
          ddlEl.style.top = `${((loc.min / 60) * CAL_HOUR_H).toFixed(1)}px`;
          const tm = ddlEl.querySelector('.tg-ddl-tag-time');
          if (tm) tm.textContent = fmtHM(new Date(curDue));
        };

        const onUp = async () => {
          colsArea.removeEventListener('pointermove', onMove);
          colsArea.removeEventListener('pointerup', onUp);
          colsArea.removeEventListener('pointercancel', onUp);
          ddlEl.classList.remove('dragging');
          if (!moved) {
            openDetailFolio(kind, id);
            return;
          }
          try {
            const ep = kind === 'class' ? `/api/class-tasks/${id}` : `/api/personal-tasks/${id}`;
            await api(ep, { method: 'PATCH', body: { start_at: null, due_at: toInputDT(new Date(curDue)) } });
            toast(`已调整 DDL 截止时刻至 ${fmtHM(new Date(curDue))}`);
            await refreshAllData();
          } catch (err) {
            toast(err.message, true);
            renderCalendarView();
          }
        };
        colsArea.addEventListener('pointermove', onMove);
        colsArea.addEventListener('pointerup', onUp);
        colsArea.addEventListener('pointercancel', onUp);
        return;
      }

      // 2. Click / move / resize an existing time interval block
      const blockEl = e.target.closest('[data-tg-block]');
      if (blockEl) {
        const kind = blockEl.dataset.kind;
        const id = Number(blockEl.dataset.id);
        const origS = Number(blockEl.dataset.s);
        const origE = Number(blockEl.dataset.e);
        const edge = e.target.dataset.edge || 'move';
        const loc0 = locate(e.clientX, e.clientY);
        const grabOffset = days[loc0.dayIdx].getTime() + loc0.min * 60000 - origS;
        const x0 = e.clientX;
        const y0 = e.clientY;
        let moved = false;
        let curS = origS;
        let curE = origE;

        colsArea.setPointerCapture(e.pointerId);
        e.preventDefault();

        const onMove = (ev) => {
          if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
          moved = true;
          blockEl.classList.add('dragging');
          const loc = locate(ev.clientX, ev.clientY);
          const T = days[loc.dayIdx].getTime() + loc.min * 60000;
          if (edge === 'move') {
            curS = T - grabOffset;
            curE = curS + (origE - origS);
          } else if (edge === 'top') curS = Math.min(T, origE - CAL_SNAP * 60000);
          else curE = Math.max(T, origS + CAL_SNAP * 60000);

          const colMs = Number(blockEl.closest('.tg-day-col').dataset.dayMs);
          blockEl.style.top = `${(((Math.max(curS, colMs) - colMs) / 3600000) * CAL_HOUR_H).toFixed(1)}px`;
          blockEl.style.height = `${Math.max(((curE - curS) / 3600000) * CAL_HOUR_H - 1, 18).toFixed(1)}px`;
          const tl = blockEl.querySelector('.tg-block-time');
          if (tl) tl.textContent = `${fmtHM(new Date(curS))}–${fmtHM(new Date(curE))}`;
        };

        const onUp = async () => {
          colsArea.removeEventListener('pointermove', onMove);
          colsArea.removeEventListener('pointerup', onUp);
          colsArea.removeEventListener('pointercancel', onUp);
          blockEl.classList.remove('dragging');
          if (!moved) {
            openDetailFolio(kind, id);
            return;
          }
          try {
            const ep = kind === 'class' ? `/api/class-tasks/${id}` : `/api/personal-tasks/${id}`;
            await api(ep, { method: 'PATCH', body: { start_at: toInputDT(new Date(curS)), due_at: toInputDT(new Date(curE)) } });
            toast(`已调整时间区间 ${fmtHM(new Date(curS))}–${fmtHM(new Date(curE))}`);
            await refreshAllData();
          } catch (err) {
            toast(err.message, true);
            renderCalendarView();
          }
        };
        colsArea.addEventListener('pointermove', onMove);
        colsArea.addEventListener('pointerup', onUp);
        colsArea.addEventListener('pointercancel', onUp);
        return;
      }

      // 3. Empty timeline: Click -> New DDL Cutoff Line; Drag >= 15m -> New Time Range Block
      const startLoc = locate(e.clientX, e.clientY);
      const dayCol = colsArea.querySelector(`.tg-day-col[data-day-idx="${startLoc.dayIdx}"]`);
      if (!dayCol) return;
      const dayMs = days[startLoc.dayIdx].getTime();
      const y0 = e.clientY;
      let curMin = startLoc.min;
      let isDragRange = false;

      const ddlGhost = document.createElement('div');
      ddlGhost.className = 'tg-drag-ddl-ghost';
      const ddlBadge = document.createElement('span');
      ddlBadge.className = 'tg-drag-ddl-badge';
      ddlGhost.appendChild(ddlBadge);

      const rangeGhost = document.createElement('div');
      rangeGhost.className = 'tg-drag-ghost hatch hidden';
      const rangeBadge = document.createElement('span');
      rangeBadge.className = 'tg-drag-badge';
      rangeGhost.appendChild(rangeBadge);

      dayCol.appendChild(ddlGhost);
      dayCol.appendChild(rangeGhost);

      const paintGhost = () => {
        const lo = Math.min(startLoc.min, curMin);
        const hi = Math.max(startLoc.min, curMin);
        if (isDragRange && hi - lo >= CAL_SNAP) {
          ddlGhost.classList.add('hidden');
          rangeGhost.classList.remove('hidden');
          rangeGhost.style.top = `${(lo / 60) * CAL_HOUR_H}px`;
          rangeGhost.style.height = `${Math.max(((hi - lo) / 60) * CAL_HOUR_H, 14)}px`;
          rangeBadge.textContent = `区间块 · ${fmtHM(new Date(dayMs + lo * 60000))} — ${fmtHM(new Date(dayMs + hi * 60000))} (${durText(hi - lo)})`;
        } else {
          rangeGhost.classList.add('hidden');
          ddlGhost.classList.remove('hidden');
          ddlGhost.style.top = `${(startLoc.min / 60) * CAL_HOUR_H}px`;
          ddlBadge.textContent = `DDL 刻线 · ${fmtHM(new Date(dayMs + startLoc.min * 60000))}（拖拉可建区间块）`;
        }
      };
      paintGhost();

      colsArea.setPointerCapture(e.pointerId);
      e.preventDefault();

      const onMove = (ev) => {
        if (Math.abs(ev.clientY - y0) >= 12) isDragRange = true;
        curMin = locate(ev.clientX, ev.clientY).min;
        paintGhost();
      };
      const onUp = () => {
        colsArea.removeEventListener('pointermove', onMove);
        colsArea.removeEventListener('pointerup', onUp);
        colsArea.removeEventListener('pointercancel', onUp);
        ddlGhost.remove();
        rangeGhost.remove();

        const lo = Math.min(startLoc.min, curMin);
        const hi = Math.max(startLoc.min, curMin);
        if (isDragRange && hi - lo >= CAL_SNAP) {
          openComposer({
            scope: 'personal',
            timeKind: 'range',
            startAt: toInputDT(new Date(dayMs + lo * 60000)),
            dueAt: toInputDT(new Date(dayMs + hi * 60000)),
          });
        } else {
          openComposer({
            scope: 'personal',
            timeKind: 'ddl',
            dueAt: toInputDT(new Date(dayMs + startLoc.min * 60000)),
          });
        }
      };
      colsArea.addEventListener('pointermove', onMove);
      colsArea.addEventListener('pointerup', onUp);
      colsArea.addEventListener('pointercancel', onUp);
    });
  }

  function renderCalAgenda(host, tasks) {
    const sorted = [...tasks].sort((a, b) => parseDue(a.due_at) - parseDue(b.due_at));
    const grouped = new Map();
    sorted.forEach((t) => {
      const k = dayKey(parseDue(t.due_at));
      if (!grouped.has(k)) grouped.set(k, []);
      grouped.get(k).push(t);
    });
    const todayKey = dayKey(new Date());
    if (!grouped.size) {
      host.innerHTML = `<div class="empty-stage"><h3>暂无日程安排</h3></div>`;
      return;
    }
    host.innerHTML = `<div class="cal-agenda-scroll">${Array.from(grouped.entries())
      .map(([k, list]) => {
        const d = parseDue(`${k}T00:00`);
        const isToday = k === todayKey;
        return `
          <section class="agenda-group">
            <div>
              <div class="num agenda-date-big ${isToday ? 'signal-ink' : ''}">${fmtMD(d)}</div>
              <div class="lbl" style="margin-top:6px">周${WEEK_CN[d.getDay()]}${isToday ? ' · 今日' : ''}</div>
            </div>
            <div>
              ${list
                .map((t) => {
                  const p = t.effective_priority || 'medium';
                  const timeStr = t.start_at ? `${fmtHM(parseDue(t.start_at))}–${fmtHM(parseDue(t.due_at))}` : fmtHM(parseDue(t.due_at));
                  return `
                    <button type="button" class="agenda-item-row" data-action="open-detail" data-kind="${t.kind}" data-id="${t.id}">
                      <span class="agenda-item-time prio-${p}-ink">${timeStr}</span>
                      <i class="dia ${scopeGlyph(t)} prio-${p}-ink"></i>
                      <span class="agenda-item-title ${p === 'low' ? 'prio-low-ink' : ''}" style="${t.status === 'done' ? 'text-decoration:line-through;color:var(--ink-3)' : ''}">${esc(t.title)}</span>
                      ${makeImpBarsHtml(p, false)}
                      <span class="lbl">${esc(t.channel)}</span>
                    </button>
                  `;
                })
                .join('')}
            </div>
          </section>
        `;
      })
      .join('')}</div>`;
  }

  // ==================== DDL 05: ADMIN CONSOLE ====================

  async function loadAndRenderAdminStudio() {
    try {
      const data = await api('/api/admin/settings');
      $('#admin-class-name').value = data.class_name || state.className;
      $('#admin-invite-code').value = data.invite_code || '';
      $('#admin-invite-code').closest('.field-block').classList.toggle('hidden', state.ssoMode);  // 社团模式没有邀请码
      $('#admin-member-count-lbl').textContent = `${(data.members || []).length} 人`;

      $('#admin-channels-list').innerHTML = (data.channels || [])
        .map(
          (c) => `
            <div class="admin-ch-row">
              <span class="ch-dot-sq" style="background:${esc(c.color)}"></span>
              <span style="flex:1">${esc(c.name)}</span>
              ${c.is_mandatory ? `<span class="lbl">默认必选</span>` : `<button type="button" class="lbl signal-ink" data-action="admin-del-ch" data-id="${c.id}">移除</button>`}
            </div>
          `
        )
        .join('');

      $('#admin-members-list').innerHTML = (data.members || [])
        .map((m) => {
          const isMe = m.id === state.user.id;
          return `
            <div class="admin-mem-row">
              <div class="admin-mem-info">
                <strong>${esc(m.display_name)}</strong>
                <div class="admin-mem-sub">@${esc(m.username)} · ${m.role === 'admin' ? '班委管理员' : '普通同学'}</div>
              </div>
              <div class="admin-mem-actions">
                <button type="button" class="btn-arch quiet sm" data-action="admin-view-member" data-id="${m.id}" data-name="${esc(m.display_name)}">查看进度</button>
                ${
                  !isMe && state.ssoMode
                    ? `<span class="lbl" style="padding:0 6px">班委由论坛群组决定</span>`
                    : !isMe
                    ? `<button type="button" class="btn-arch quiet sm" data-action="admin-toggle-role" data-id="${m.id}" data-role="${m.role === 'admin' ? 'member' : 'admin'}">${m.role === 'admin' ? '取消班委' : '设为班委'}</button>
                       <button type="button" class="btn-arch quiet sm" data-action="admin-reset-pwd" data-id="${m.id}" data-name="${esc(m.display_name)}">重置密码</button>`
                    : `<span class="lbl" style="padding:0 6px">当前账号</span>`
                }
              </div>
            </div>
          `;
        })
        .join('');

      // Load DingTalk auto-ingestion & AI parser settings
      const dt = await api('/api/admin/dingtalk-settings');
      state.adminDtToken = dt.dingtalk_token || '';
      state.adminDtAutoApprove = Boolean(dt.dingtalk_auto_approve);
      const hookUrl = `${window.location.origin}/api/integrations/dingtalk?token=${state.adminDtToken}`;
      $('#admin-dt-webhook-url').value = hookUrl;
      $('#admin-dt-secret').value = dt.dingtalk_secret || '';
      const w = dt.dingtalk_worker || {};
      const workerLine = $('#admin-dt-worker');
      workerLine.classList.toggle('hidden', !dt.dingtalk_enabled);
      workerLine.textContent = dt.dingtalk_enabled
        ? `钉钉同步：${w.at ? `上次 ${w.at.replace('T', ' ').slice(5, 16)}` : '还没运行'} · 已绑定 ${dt.dingtalk_bound_count} 人${w.error ? ` · ⚠ ${w.error}` : ''}`
        : '';
      $('#admin-ai-base').value = dt.ai_api_base || '';
      $('#admin-ai-model').value = dt.ai_model || '';
      $('#admin-ai-key').value = dt.ai_key_masked || '';
      // 社团平台已经发了 AI 令牌：地址、模型、key 都由平台管，这里只读
      ['#admin-ai-base', '#admin-ai-model', '#admin-ai-key'].forEach((sel) => { $(sel).disabled = Boolean(dt.ai_from_platform); });
      $('#admin-dt-stream-cmd').textContent = `python dingtalk_bridge.py --client-id <AppKey> --client-secret <AppSecret> --token ${state.adminDtToken} --server ${window.location.origin}`;
      const autoTog = $('#admin-dt-auto-toggle');
      autoTog.classList.toggle('on', state.adminDtAutoApprove);
      autoTog.setAttribute('aria-checked', String(state.adminDtAutoApprove));
    } catch (err) {
      toast(err.message, true);
    }
  }

  // ==================== DINGTALK SMART INGESTION MODAL ====================

  function openDingTalkModal(tab = 'parse') {
    $('#dingtalk-overlay').classList.remove('hidden');
    switchDingTalkTab(tab);
  }

  function closeDingTalkModal() {
    $('#dingtalk-overlay').classList.add('hidden');
  }

  function switchDingTalkTab(tab) {
    $$('#dt-modal-tabs [data-dt-tab]').forEach((b) => b.classList.toggle('active', b.dataset.dtTab === tab));
    $('#dt-pane-parse').classList.toggle('hidden', tab !== 'parse');
    $('#dt-pane-logs').classList.toggle('hidden', tab !== 'logs');
    if (tab === 'logs') loadAndRenderDingTalkLogs();
  }

  function renderDingTalkCandidates() {
    const wrap = $('#dt-preview-wrap');
    const list = $('#dt-preview-list');
    if (!state.dtCandidates.length) {
      wrap.classList.add('hidden');
      return;
    }
    wrap.classList.remove('hidden');
    const checkedCount = state.dtCandidates.filter((c) => c._checked).length;
    $('#dt-preview-summary').textContent = `已识别 ${state.dtCandidates.length} 条任务（已勾选 ${checkedCount} 条，可直接编辑微调）`;
    $('#dt-engine-badge').textContent = state.dtParserUsed.startsWith('ai:') ? `AI · ${state.dtParserUsed.slice(3)}` : 'LOCAL-RULES';
    $('#dt-commit-hint').textContent = state.dtAutoApprove || state.user?.role === 'admin'
      ? '收录后将直接同步至全班公共时间线（老师与同学均可）'
      : '收录后将进入公共广场待审队列';

    const chOpts = state.channels.map((c) => c.name);
    list.innerHTML = state.dtCandidates
      .map((c, idx) => {
        const isRange = c.time_kind === 'range';
        return `
          <div class="dt-cand-card prio-${c.priority} ${c._checked ? '' : 'unchecked'}" data-dt-idx="${idx}">
            <div class="dt-cand-top">
              <button type="button" class="arch-check ${c._checked ? 'done' : ''}" data-dt-toggle="${idx}" aria-label="勾选收录">${c._checked ? SVG.check : ''}</button>
              <input type="text" class="dt-cand-title" data-dt-field="title" data-dt-idx="${idx}" value="${esc(c.title)}" />
              ${c.is_duplicate ? `<span class="dt-dup-badge">疑似已收录</span>` : ''}
              <span class="mono-xs" style="color:var(--ink-3)">@${esc(c.sender || '钉钉群')}</span>
            </div>
            <div class="dt-cand-row">
              <div class="seg-mini">
                <button type="button" class="seg-mini-btn ${!isRange ? 'active' : ''}" data-dt-tk="ddl" data-dt-idx="${idx}">DDL 刻线</button>
                <button type="button" class="seg-mini-btn ${isRange ? 'active' : ''}" data-dt-tk="range" data-dt-idx="${idx}">时间区间</button>
              </div>
              ${
                isRange
                  ? `<input type="datetime-local" class="dt-cand-dt" data-dt-field="start_at" data-dt-idx="${idx}" value="${esc(c.start_at || '')}" /><span>—</span>`
                  : ''
              }
              <input type="datetime-local" class="dt-cand-dt" data-dt-field="due_at" data-dt-idx="${idx}" value="${esc(c.due_at || '')}" />
              <select class="folio-ch-sel" style="height:26px;font-size:11.5px" data-dt-field="channel" data-dt-idx="${idx}">
                ${chOpts.map((ch) => `<option value="${esc(ch)}" ${ch === c.channel ? 'selected' : ''}>${esc(ch)}</option>`).join('')}
              </select>
              <div class="seg-mini">
                <button type="button" class="seg-mini-btn prio-opt-high ${c.priority === 'high' ? 'active' : ''}" style="height:26px;padding:0 8px" data-dt-prio="high" data-dt-idx="${idx}">高</button>
                <button type="button" class="seg-mini-btn prio-opt-medium ${c.priority === 'medium' ? 'active' : ''}" style="height:26px;padding:0 8px" data-dt-prio="medium" data-dt-idx="${idx}">中</button>
                <button type="button" class="seg-mini-btn prio-opt-low ${c.priority === 'low' ? 'active' : ''}" style="height:26px;padding:0 8px" data-dt-prio="low" data-dt-idx="${idx}">低</button>
              </div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  async function loadAndRenderDingTalkLogs() {
    const host = $('#dt-logs-list');
    if (!host) return;
    host.innerHTML = `<p class="lbl" style="padding:16px 0">正在读取收录日志…</p>`;
    try {
      const res = await api('/api/integrations/logs');
      const logs = res.logs || [];
      if (!logs.length) {
        host.innerHTML = `<div class="empty-stage" style="padding:36px 10px"><h3>暂无钉钉自动收录记录</h3><p>在「智能提取」里粘贴群消息，或接上钉钉机器人后，每条自动识别记录都会留档在此。</p></div>`;
        return;
      }
      const srcCn = { webhook: '钉钉机器人', stream: 'Stream 实时', paste: '网页导入', ingest: '外部推送' };
      const stCn = { published: '已全班同步', pending: '待班委审核', duplicate: '去重跳过', ignored_chatter: '已过滤闲聊' };
      host.innerHTML = logs
        .map(
          (l) => `
            <div class="dt-log-row">
              <div class="dt-log-head">
                <span class="ed-kind-pill">${esc(srcCn[l.source_type] || l.source_type)}</span>
                <strong>${esc(l.sender_name)}</strong>
                <span class="lbl ${l.extracted_count > 0 ? 'success-ink' : ''}">${esc(stCn[l.status] || l.status)}${l.extracted_count > 0 ? ` · +${l.extracted_count} 条` : ''}</span>
                <span class="mono-xs" style="margin-left:auto;color:var(--ink-3)">${esc(l.parser_used)} · ${esc((l.created_at || '').replace('T', ' ').slice(5, 16))}</span>
              </div>
              <div class="dt-log-text">${esc(l.raw_text)}</div>
            </div>
          `
        )
        .join('');
    } catch (err) {
      host.innerHTML = `<p class="signal-ink">${esc(err.message)}</p>`;
    }
  }

  async function openMemberProgressFolio(memberId, memberName) {
    $('#member-folio-title').textContent = `${memberName} · 任务进度`;
    $('#member-folio-body').innerHTML = `<p class="lbl" style="padding:20px 0">正在读取公开与非隐私任务…</p>`;
    $('#member-overlay').classList.remove('hidden');
    $('#spatial-stage').classList.add('receded');
    try {
      const res = await api(`/api/admin/members/${memberId}/tasks`);
      const cls = res.class_tasks || [];
      const per = res.personal_tasks || [];
      const row = (t, kind) => `
        <div class="mem-task-row">
          <div style="min-width:0;flex:1">
            <div style="font-size:14.5px;font-weight:500;${t.status === 'done' ? 'text-decoration:line-through;color:var(--ink-3)' : ''}">${esc(t.title)}</div>
            <div class="ed-meta">
              <span>${kind === 'class' ? '◆ 班级' : '■ 个人'}</span>
              <span>${esc(t.channel)}</span>
              <span>${fmtFullDue(t.due_at)}</span>
            </div>
          </div>
          <span class="lbl ${t.status === 'done' ? 'success-ink' : 'signal-ink'}">${t.status === 'done' ? '已完成' : t.status === 'ignored' ? '已忽略' : '待办'}</span>
        </div>
      `;
      $('#member-folio-body').innerHTML = `
        <div class="privacy-notice-bar hatch" style="margin-top:0;margin-bottom:20px">
          <span>服务端已自动屏蔽该同学开启「隐私模式」的个人任务及全部私人备注内容。</span>
        </div>
        <div class="lbl" style="margin-bottom:8px">班级公共任务 (${cls.length})</div>
        ${cls.length ? cls.map((t) => row(t, 'class')).join('') : '<p class="aside-footnote">暂无公共任务</p>'}
        <div class="lbl" style="margin-top:26px;margin-bottom:8px">未开隐私模式的个人任务 (${per.length})</div>
        ${per.length ? per.map((t) => row(t, 'personal')).join('') : '<p class="aside-footnote">无公开可见的个人任务（其余可能已开启隐私模式）</p>'}
      `;
    } catch (err) {
      $('#member-folio-body').innerHTML = `<p class="signal-ink">${esc(err.message)}</p>`;
    }
  }

  function closeMemberFolio() {
    $('#member-overlay').classList.add('hidden');
    if (!state.detailRef) $('#spatial-stage').classList.remove('receded');
  }

  // ==================== REALM II: ARCHIVE SUB-VIEWS ====================

  function renderArchiveSpines() {
    const wrap = $('#archive-spines');
    if (!wrap) return;
    // Build DOM once so CSS flex-grow & slide-in accordion transitions run smoothly!
    if (!wrap.children.length) {
      wrap.innerHTML = ARCHIVE_SHELVES.map((s, i) => {
        const vertChars = Array.from(s.cn).map((ch) => `<span>${ch}</span>`).join('');
        return `
          <button type="button" class="spine-btn ${state.archiveActive === i ? 'open' : ''}" data-spine-idx="${i}">
            <div class="spine-inner">
              <div class="spine-rail">
                <span class="num spine-letter">${s.k}</span>
                <span class="spine-cn-vert">${vertChars}</span>
                <span class="spine-count">${s.n}</span>
              </div>
              <div class="spine-detail">
                <div class="lbl spine-en-lbl">${s.en} · ${s.ch}</div>
                <p class="spine-desc">${s.desc}</p>
                <ul class="spine-list">
                  ${s.items.map((x) => `<li><i class="dia"></i>${x}<span>规划中</span></li>`).join('')}
                </ul>
              </div>
            </div>
          </button>
        `;
      }).join('');
      return;
    }
    wrap.querySelectorAll('.spine-btn').forEach((btn, i) => {
      btn.classList.toggle('open', i === state.archiveActive);
    });
  }

  function renderArchiveChannelDrawers() {
    const grid = $('#archive-channel-drawers');
    if (!grid) return;
    const subs = new Set(state.user.subscribed_channels || []);
    grid.innerHTML = state.channels
      .map((c, idx) => {
        const isSub = c.is_mandatory || subs.has(c.name);
        const taskCount = state.allClassTasks.filter((t) => t.approval_status === 'approved' && t.channel === c.name).length;
        return `
          <div class="arch-drawer-card">
            <div class="arch-drawer-top">
              <span class="lbl">DRAWER ${pad(idx + 1)}</span>
              <span class="lbl ${isSub ? 'accent-ink' : ''}">${isSub ? '● 已订阅同步' : '○ 未订阅'}</span>
            </div>
            <div style="display:flex;align-items:center;gap:8px;margin-top:4px">
              <span class="ch-dot-sq" style="background:${esc(c.color)}"></span>
              <h3>${esc(c.name)}</h3>
            </div>
            <p>二期将自动聚合本频道下的历年真题、课程讲义、样卷与公共错题，并支持直接挂接到本频道的 ${taskCount} 条 DDL 上。</p>
            <div style="margin-top:auto;padding-top:12px;border-top:1px solid var(--line);display:flex;justify-content:space-between;align-items:center">
              <span class="mono-dim">已关联 ${taskCount} 条公共 DDL</span>
              <span class="lbl">PHASE II</span>
            </div>
          </div>
        `;
      })
      .join('');
  }

  // ==================== CLEAN LIGHT ARCHITECTURAL TASK DETAIL FOLIO ====================

  let detailReturnFocus = null;

  function openDetailFolio(kind, id) {
    if (!state.detailRef) detailReturnFocus = document.activeElement;
    state.detailRef = { kind, id: Number(id) };
    state.confirmDelete = false;
    $('#detail-overlay').classList.remove('hidden');
    $('#spatial-stage').classList.add('receded');
    renderDetailFolio();
    requestAnimationFrame(() => {
      const btn = $('#detail-folio [data-action="close-detail"]');
      if (btn && state.detailRef) btn.focus({ preventScroll: true });
    });
  }

  function closeDetailFolio() {
    state.detailRef = null;
    state.confirmDelete = false;
    $('#detail-overlay').classList.add('hidden');
    if ($('#member-overlay').classList.contains('hidden')) $('#spatial-stage').classList.remove('receded');
    const back = detailReturnFocus;
    detailReturnFocus = null;
    if (back && document.contains(back) && typeof back.focus === 'function') {
      requestAnimationFrame(() => back.focus({ preventScroll: true }));
    }
  }

  function renderDetailFolio() {
    if (!state.detailRef) return;
    const t = findTask(state.detailRef.kind, state.detailRef.id);
    if (!t) {
      closeDetailFolio();
      return;
    }

    const cd = countdown(t.due_at);
    const done = t.status === 'done';
    const isAdmin = state.user.role === 'admin';
    const isPending = t.kind === 'class' && t.approval_status === 'pending';
    const canEdit = t.kind === 'personal' || isAdmin;
    const prio = t.effective_priority || 'medium';
    const subs = new Set(state.user.subscribed_channels || []);
    const chObj = state.channels.find((c) => c.name === t.channel);
    const channelOpts =
      t.kind === 'personal'
        ? [...new Set([...state.channels.map((c) => c.name), ...PERSONAL_EXTRA_CHANNELS])]
        : state.channels.map((c) => c.name);

    $('#detail-folio').innerHTML = `
      <header class="folio-top-bar">
        <div class="folio-top-meta">
          <strong>№ ${pad(t.id, 4)}</strong>
          <span style="color:var(--line-2)">/</span>
          <span class="folio-scope-chip ${t.kind === 'personal' ? 'per' : ''}">${t.kind === 'class' ? (isPending ? '待审提议' : '班级公共') : '个人任务'}</span>
          <span class="ed-kind-pill ${t.start_at ? 'range' : 'ddl'}">${t.start_at ? '时间区间块' : 'DDL 截止刻线'}</span>
          ${t.kind === 'personal' && t.is_private ? `<span class="ed-priv-chip hatch" style="padding:2px 6px">隐私模式</span>` : ''}
        </div>
        <button type="button" class="sq-btn" data-action="close-detail" aria-label="关闭详情">${SVG.close}</button>
      </header>

      <div class="folio-body">
        <div class="folio-head-block">
          <div style="min-width:0;flex:1">
            <h1 class="folio-title ${done ? 'done' : ''}">${esc(t.title)}</h1>
            <div class="folio-cd-exact">${fmtFullDue(t.due_at)} · ${t.kind === 'class' ? `发布人 ${esc(t.creator_name || '班委')}` : '个人专属'}</div>
          </div>
          <div class="folio-cd-box">
            <div class="num folio-cd-big ${done ? 'success-ink' : cd.over || cd.urgent ? 'signal-ink' : ''}">${done ? '✓' : `${cd.over ? '−' : ''}${cd.num}${cd.unit}`}</div>
            <div class="lbl" style="margin-top:4px">${done ? '已完成' : cd.over ? '已越线' : '距截止'}</div>
          </div>
        </div>

        ${
          isPending
            ? `
          <div class="folio-priv-card" style="border-color:var(--signal);background:var(--signal-soft)">
            <span style="font-size:13px">${esc(t.creator_name || '同学')} 提议同步为全班公共 DDL，等待班委审核。</span>
            ${
              isAdmin
                ? `<div style="display:flex;gap:8px;flex-shrink:0">
                    <button type="button" class="btn-arch solid sm" data-action="approve-proposal" data-id="${t.id}">通过</button>
                    <button type="button" class="btn-arch quiet sm" data-action="delete-class" data-id="${t.id}">驳回</button>
                  </div>`
                : ''
            }
          </div>
        `
            : ''
        }

        <div class="folio-prop-grid">
          ${
            !isPending
              ? `
            <div class="folio-prop-row">
              <span class="lbl">我的状态</span>
              <div class="seg-mini full">
                <button type="button" class="seg-mini-btn ${t.status === 'todo' ? 'active' : ''}" data-action="set-status" data-kind="${t.kind}" data-id="${t.id}" data-val="todo">待办</button>
                <button type="button" class="seg-mini-btn ${t.status === 'done' ? 'active' : ''}" data-action="set-status" data-kind="${t.kind}" data-id="${t.id}" data-val="done">已完成</button>
                ${t.kind === 'class' ? `<button type="button" class="seg-mini-btn ${t.status === 'ignored' ? 'active' : ''}" data-action="set-status" data-kind="class" data-id="${t.id}" data-val="ignored">不适用于我</button>` : ''}
              </div>
            </div>

            <div class="folio-prop-row">
              <span class="lbl">重要等级</span>
              <div>
                <div class="seg-mini full">
                  ${['high', 'medium', 'low']
                    .map((lv) => `<button type="button" class="seg-mini-btn prio-opt-${lv} ${prio === lv ? 'active' : ''}" data-action="set-prio" data-kind="${t.kind}" data-id="${t.id}" data-val="${lv}">${PRIO_CN[lv]}重要</button>`)
                    .join('')}
                </div>
                ${
                  t.kind === 'class'
                    ? `<div style="margin-top:6px;display:flex;justify-content:space-between;font-size:11px;color:var(--ink-3)">
                        <span>班委默认：${PRIO_CN[t.default_priority]}（你的修改只影响自己）</span>
                        ${t.is_priority_overridden ? `<button type="button" style="color:var(--accent)" data-action="reset-prio" data-id="${t.id}">恢复默认</button>` : ''}
                      </div>`
                    : ''
                }
              </div>
            </div>
          `
              : ''
          }

          <div class="folio-prop-row">
            <span class="lbl">科目频道</span>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              ${
                canEdit
                  ? `<select id="folio-channel-sel" class="folio-ch-sel">${channelOpts.map((c) => `<option value="${esc(c)}" ${c === t.channel ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>`
                  : `<span style="font-size:13px;font-weight:500">${esc(t.channel)}</span>`
              }
              ${
                chObj && !chObj.is_mandatory
                  ? `<button type="button" class="sub-chip ${subs.has(chObj.name) ? 'active' : ''}" data-action="toggle-sub-ch" data-ch="${esc(chObj.name)}">${subs.has(chObj.name) ? '✓ 已订阅频道' : '+ 订阅频道'}</button>`
                  : ''
              }
            </div>
          </div>

          <div class="folio-prop-row">
            <span class="lbl">标签</span>
            <div class="folio-tags-wrap">
              ${(t.tags || [])
                .map((x) => `<span class="folio-tag-chip">#${esc(x)}${canEdit ? `<button type="button" data-action="rm-tag" data-kind="${t.kind}" data-id="${t.id}" data-tag="${esc(x)}">${SVG.closeSm}</button>` : ''}</span>`)
                .join('')}
              ${canEdit ? `<input type="text" id="folio-add-tag-input" class="folio-tag-input" placeholder="+ 加标签…" maxlength="16" />` : ''}
            </div>
          </div>

          ${
            t.kind === 'class' && !isPending
              ? `
            <div class="folio-prop-row">
              <span class="lbl">全班进度</span>
              <div style="display:flex;align-items:center;gap:12px">
                ${makeTicksHtml(t.done_count || 0, t.active_member_count || 1, true)}
                <span class="mono-xs" style="color:var(--ink-2)">全班 ${t.done_count || 0}/${t.active_member_count || 1}（匿名统计）</span>
              </div>
            </div>
          `
              : ''
          }
        </div>

        ${
          t.kind === 'personal'
            ? `
          <div class="folio-priv-card hatch">
            <div>
              <strong style="font-size:13px;font-weight:600;color:var(--privacy)">隐私模式（防窥隔离）</strong>
              <p style="font-size:11.5px;color:var(--ink-2);margin-top:3px">${t.is_private ? '已开启：你自己照常可见；班委在班务台查看你的进度时完全不可见。' : '未开启：班委可查看该任务标题与完成状态（依然看不到任何备注）。'}</p>
            </div>
            <button type="button" class="rect-toggle ${t.is_private ? 'on' : ''}" data-action="toggle-privacy" data-id="${t.id}" role="switch" aria-checked="${t.is_private}"><span></span></button>
          </div>
        `
            : ''
        }

        <div>
          <div class="folio-sec-head">
            <h3>任务说明 / 公共备注</h3>
            <span class="lbl">${t.kind === 'class' ? '班委维护 · 全员可见' : '任务要求与细节'}</span>
          </div>
          ${
            canEdit
              ? `<textarea id="folio-desc-input" class="folio-desc-textarea" rows="4" placeholder="写明任务要求、范围、提交方式与注意事项…">${esc(t.description || '')}</textarea>
                 <div id="folio-desc-actions" class="folio-note-actions hidden">
                   <button type="button" class="btn-arch solid sm" data-action="save-desc" data-kind="${t.kind}" data-id="${t.id}">保存说明</button>
                   <span class="lbl signal-ink">有未保存修改</span>
                 </div>`
              : `<div class="folio-desc-prose">${t.description ? esc(t.description) : '<span style="color:var(--ink-3)">班委暂未补充说明。</span>'}</div>`
          }
        </div>

        ${
          !isPending
            ? `
          <div class="folio-private-wrap hatch">
            <div class="folio-sec-head" style="border-bottom-color:color-mix(in srgb,var(--privacy) 35%,transparent);margin-bottom:8px">
              <h3 style="color:var(--privacy)">${SVG.lock} 我的私人备注</h3>
              <span class="lbl" style="color:var(--privacy)">仅本人可见 · 他人与班委均不可见</span>
            </div>
            <textarea id="folio-note-input" class="folio-note-textarea ruled" rows="4" placeholder="只写给自己的个人安排、顾虑与私密提醒…">${esc(t.personal_note || '')}</textarea>
            <div class="folio-note-actions">
              <button type="button" class="btn-arch sm" data-action="save-note" data-kind="${t.kind}" data-id="${t.id}">保存私人备注</button>
              <span id="folio-note-hint" class="lbl">离开输入框自动保存</span>
            </div>
          </div>
        `
            : ''
        }

        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;padding:12px 14px;background:var(--paper);border:1px solid var(--line)">
          <span class="mono-xs" style="color:var(--ink-2)">${t.start_at ? `时间区间块：${fmtFullDue(t.start_at)} — ${fmtHM(parseDue(t.due_at))}` : `DDL 截止刻线：${fmtFullDue(t.due_at)}`}</span>
          <div style="display:flex;align-items:center;gap:12px">
            ${
              canEdit
                ? t.start_at
                  ? `<button type="button" class="lbl signal-ink" data-action="convert-to-ddl" data-kind="${t.kind}" data-id="${t.id}">转为 DDL 刻线</button>`
                  : `<button type="button" class="lbl" style="color:var(--ink)" data-action="convert-to-range" data-kind="${t.kind}" data-id="${t.id}">改为时间区间</button>`
                : ''
            }
            <button type="button" class="lbl accent-ink" style="display:inline-flex;align-items:center;gap:5px" data-action="jump-cal-day" data-date="${dayKey(parseDue(t.due_at))}">在日视图查看 ${SVG.right}</button>
          </div>
        </div>

        ${
          canEdit
            ? `
          <div class="folio-foot-crud">
            <button type="button" class="btn-arch quiet sm" data-action="edit-task" data-kind="${t.kind}" data-id="${t.id}">${SVG.edit} 编辑标题与时间</button>
            <button type="button" class="btn-arch ${state.confirmDelete ? 'danger' : 'quiet'} sm" style="margin-left:auto" data-action="delete-task" data-kind="${t.kind}" data-id="${t.id}">${SVG.trash} ${state.confirmDelete ? '再点一次确认删除' : '删除任务'}</button>
          </div>
        `
            : ''
        }
      </div>
    `;

    const descEl = $('#folio-desc-input');
    if (descEl) {
      descEl.addEventListener('input', () => {
        $('#folio-desc-actions')?.classList.toggle('hidden', descEl.value === (t.description || ''));
      });
    }
    const noteEl = $('#folio-note-input');
    if (noteEl) {
      noteEl.addEventListener('input', () => {
        const dirty = noteEl.value !== (t.personal_note || '');
        const hint = $('#folio-note-hint');
        if (hint) {
          hint.textContent = dirty ? '有未保存修改' : '已同步';
          hint.classList.toggle('signal-ink', dirty);
        }
      });
      noteEl.addEventListener('blur', () => {
        if (noteEl.value !== (t.personal_note || '')) savePrivateNote(t.kind, t.id, noteEl.value);
      });
    }
    const chSel = $('#folio-channel-sel');
    if (chSel) {
      chSel.addEventListener('change', async () => {
        const ep = t.kind === 'class' ? `/api/class-tasks/${t.id}` : `/api/personal-tasks/${t.id}`;
        await api(ep, { method: 'PATCH', body: { channel: chSel.value } });
        toast(`已移至「${chSel.value}」频道`);
        await refreshAllData();
      });
    }
    const tagInput = $('#folio-add-tag-input');
    if (tagInput) {
      const commitTag = async () => {
        const val = tagInput.value.replace(/^#+/, '').trim();
        tagInput.value = '';
        if (!val || (t.tags || []).includes(val)) return;
        const ep = t.kind === 'class' ? `/api/class-tasks/${t.id}` : `/api/personal-tasks/${t.id}`;
        await api(ep, { method: 'PATCH', body: { tags: [...(t.tags || []), val] } });
        await refreshAllData();
      };
      tagInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ',' || e.key === ' ') {
          e.preventDefault();
          commitTag();
        }
      });
      tagInput.addEventListener('blur', commitTag);
    }
  }

  // ==================== MUTATION HELPERS ====================

  async function setTaskStatus(kind, id, status) {
    try {
      if (kind === 'class') await api(`/api/class-tasks/${id}/override`, { method: 'PUT', body: { status } });
      else await api(`/api/personal-tasks/${id}`, { method: 'PATCH', body: { status } });
      await refreshAllData();
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function updateTaskPriority(kind, id, prio) {
    try {
      if (kind === 'class') await api(`/api/class-tasks/${id}/override`, { method: 'PUT', body: { custom_priority: prio } });
      else await api(`/api/personal-tasks/${id}`, { method: 'PATCH', body: { priority: prio } });
      toast(`已将重要度设为「${PRIO_CN[prio]}」`);
      await refreshAllData();
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function savePrivateNote(kind, id, note) {
    try {
      if (kind === 'class') await api(`/api/class-tasks/${id}/override`, { method: 'PUT', body: { personal_note: note } });
      else await api(`/api/personal-tasks/${id}`, { method: 'PATCH', body: { personal_note: note } });
      const hint = $('#folio-note-hint');
      if (hint) {
        hint.textContent = `已保存 · ${fmtHM(new Date())}`;
        hint.classList.remove('signal-ink');
      }
      await refreshAllData();
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function toggleChannelSubscription(chName) {
    const subs = new Set(state.user.subscribed_channels || []);
    if (subs.has(chName)) subs.delete(chName);
    else subs.add(chName);
    try {
      const res = await api('/api/auth/me/preferences', { method: 'PATCH', body: { subscribed_channels: Array.from(subs) } });
      state.user = res.user;
      toast(subs.has(chName) ? `已订阅「${chName}」` : `已退订「${chName}」`);
      await refreshAllData();
    } catch (err) {
      toast(err.message, true);
    }
  }

  // ==================== COMPOSER & COMMAND PALETTE ====================

  function openComposer(opts = {}) {
    const isEdit = Boolean(opts.task);
    const t = opts.task;
    $('#comp-edit-id').value = isEdit ? t.id : '';
    $('#comp-edit-kind').value = isEdit ? t.kind : '';
    $('#comp-scope-wrap').classList.toggle('hidden', isEdit);

    state.compScope = isEdit ? t.kind : opts.scope || 'personal';
    state.compTimeKind =
      opts.timeKind || (isEdit ? (t.start_at ? 'range' : 'ddl') : opts.startAt ? 'range' : 'ddl');
    state.compChannel = isEdit ? t.channel : state.compScope === 'class' ? '全体通用' : '个人事务';
    state.compPrio = isEdit ? t.default_priority || t.effective_priority || 'medium' : 'medium';
    // 新建个人任务默认开启隐私模式（班委看不到），想公开再手动关掉
    state.compPrivate = isEdit && t.kind === 'personal' ? Boolean(t.is_private) : true;

    $('#comp-title').value = isEdit ? t.title : '';

    if (isEdit) {
      $('#comp-due').value = t.due_at || '';
      if (state.compTimeKind === 'range') {
        if (t.start_at) $('#comp-start').value = t.start_at;
        else {
          const endD = parseDue(t.due_at);
          $('#comp-start').value = toInputDT(new Date(endD.getTime() - 3600000));
        }
      } else {
        $('#comp-start').value = '';
      }
    } else if (state.compTimeKind === 'range') {
      if (opts.startAt && opts.dueAt) {
        $('#comp-start').value = opts.startAt;
        $('#comp-due').value = opts.dueAt;
      } else {
        const base = opts.baseDate ? new Date(opts.baseDate) : new Date();
        const s = new Date(base.getFullYear(), base.getMonth(), base.getDate(), Math.max(9, Math.min(20, new Date().getHours() + 1)), 0, 0, 0);
        const e = new Date(s.getTime() + 3600000);
        $('#comp-start').value = toInputDT(s);
        $('#comp-due').value = toInputDT(e);
      }
    } else {
      $('#comp-start').value = '';
      if (opts.dueAt) {
        $('#comp-due').value = opts.dueAt;
      } else {
        const d = opts.baseDate ? new Date(opts.baseDate) : addDays(new Date(), 1);
        d.setHours(23, 59, 0, 0);
        $('#comp-due').value = toInputDT(d);
      }
    }

    $('#comp-tags').value = isEdit ? (t.tags || []).join(', ') : '';
    $('#comp-desc').value = isEdit ? t.description || '' : '';
    $('#comp-note').value = isEdit ? t.personal_note || '' : '';

    syncComposerUI(isEdit);
    $('#composer-overlay').classList.remove('hidden');
    setTimeout(() => $('#comp-title').focus(), 50);
  }

  function syncComposerUI(isEdit = false) {
    $$('[data-comp-scope]').forEach((b) => b.classList.toggle('active', b.dataset.compScope === state.compScope));
    $$('[data-comp-timekind]').forEach((b) => b.classList.toggle('active', b.dataset.compTimekind === state.compTimeKind));
    $$('[data-comp-prio]').forEach((b) => b.classList.toggle('active', b.dataset.compPrio === state.compPrio));

    const isPersonal = state.compScope === 'personal';
    const isRange = state.compTimeKind === 'range';

    // Adaptive time fields: DDL cutoff point vs Time range block
    $('#comp-start-wrap').classList.toggle('hidden', !isRange);
    $('#comp-start').required = isRange;
    $('#comp-due-wrap').classList.toggle('span-full', !isRange);
    $('#comp-due-label').textContent = isRange ? '结束时间 *' : '截止时间（DDL 刻线时刻）*';

    const presetsHost = $('#comp-time-presets');
    if (presetsHost) {
      presetsHost.innerHTML = isRange
        ? `<span class="lbl" style="margin-right:4px">快捷时长</span>
           <button type="button" class="qtime-btn" data-dur-min="30">+30 分钟</button>
           <button type="button" class="qtime-btn" data-dur-min="60">+1 小时</button>
           <button type="button" class="qtime-btn" data-dur-min="90">+1.5 小时</button>
           <button type="button" class="qtime-btn" data-dur-min="120">+2 小时</button>`
        : `<span class="lbl" style="margin-right:4px">常用截止</span>
           <button type="button" class="qtime-btn" data-ddl-preset="today2359">今日 23:59</button>
           <button type="button" class="qtime-btn" data-ddl-preset="tmr2000">明日 20:00</button>
           <button type="button" class="qtime-btn" data-ddl-preset="tmr2359">明日 23:59</button>
           <button type="button" class="qtime-btn" data-ddl-preset="sun2200">本周日 22:00</button>`;
    }

    $('#comp-privacy-box').classList.toggle('hidden', !isPersonal);
    $('#comp-note-wrap').classList.toggle('hidden', isEdit && !isPersonal);
    const pt = $('#comp-privacy-toggle');
    pt.classList.toggle('on', state.compPrivate);
    pt.setAttribute('aria-checked', String(state.compPrivate));

    const chList = isPersonal
      ? [...new Set([...state.channels.map((c) => c.name), ...PERSONAL_EXTRA_CHANNELS])]
      : state.channels.map((c) => c.name);
    if (!chList.includes(state.compChannel)) state.compChannel = chList[0] || '全体通用';

    $('#comp-channel-chips').innerHTML = chList
      .map((name) => `<button type="button" class="chip-btn ${state.compChannel === name ? 'active' : ''}" data-comp-ch="${esc(name)}">${esc(name)}</button>`)
      .join('');
    $('#comp-quick-tags').innerHTML = QUICK_TAGS.map((tg) => `<button type="button" class="qtag-btn" data-quick-tag="${tg}">#${tg}</button>`).join('');

    $('#composer-eyebrow').textContent = isEdit
      ? isRange ? 'EDIT TIME BLOCK' : 'EDIT DEADLINE CUTOFF'
      : isRange ? 'NEW TIME BLOCK' : 'NEW DEADLINE CUTOFF';

    if (!isEdit) {
      if (isPersonal) {
        $('#composer-title').textContent = isRange ? '新建个人时间区间' : '新建个人 DDL 截止线';
      } else {
        const prefix = state.user.role === 'admin' ? '发布班级公共' : '提议班级公共';
        $('#composer-title').textContent = `${prefix}${isRange ? '时间区间' : ' DDL 截止线'}`;
      }
      $('#composer-submit-btn').textContent = isRange ? '写入时间区间块' : '写入 DDL 截止刻线';
    } else {
      $('#composer-title').textContent = isRange ? '编辑时间区间块' : '编辑 DDL 截止线';
      $('#composer-submit-btn').textContent = '保存修改';
    }
  }

  function closeComposer() {
    $('#composer-overlay').classList.add('hidden');
  }

  function openPalette() {
    state.paletteOpen = true;
    state.paletteIdx = 0;
    $('#palette-input').value = '';
    $('#palette-overlay').classList.remove('hidden');
    renderPaletteItems();
    setTimeout(() => $('#palette-input').focus(), 30);
  }

  function closePalette() {
    state.paletteOpen = false;
    $('#palette-overlay').classList.add('hidden');
  }

  function renderPaletteItems() {
    const q = ($('#palette-input').value || '').trim().toLowerCase();
    const cmds = [
      { label: 'DDL 专区 · 01 刻线待办', hint: '1', run: () => setDdlLens('todo') },
      { label: 'DDL 专区 · 02 十字象限', hint: '2', run: () => setDdlLens('quad') },
      { label: 'DDL 专区 · 03 公共广场', hint: '3', run: () => setDdlLens('plaza') },
      { label: 'DDL 专区 · 04 流式日历', hint: '4', run: () => setDdlLens('cal') },
      ...(state.user?.role === 'admin' ? [{ label: 'DDL 专区 · 05 班委中枢', hint: '5', run: () => setDdlLens('admin') }] : []),
      { label: '资料集合库 · 展厅书脊', hint: 'II', run: () => setArchLens('spines') },
      { label: '资料集合库 · 科目抽屉', hint: 'II', run: () => setArchLens('channels') },
      { label: '新建任务 / 提议公共 DDL', hint: 'N', run: () => openComposer({ scope: 'personal' }) },
      { label: '钉钉群消息智能收录', hint: 'INGEST', run: () => openDingTalkModal('parse') },
      { label: '重温新手交互式引导', hint: 'GUIDE', run: () => startOnboardingTour(true) },
      { label: `切换至${state.theme === 'day' ? '夜间模式' : '日间瓷白'}`, hint: 'THEME', run: () => applyTheme(state.theme === 'day' ? 'night' : 'day') },
    ];
    const matched = q
      ? allMergedMyTasks()
          .filter((t) => `${t.title} ${t.channel} ${(t.tags || []).map((x) => `#${x}`).join(' ')}`.toLowerCase().includes(q))
          .slice(0, 8)
          .map((t) => {
            const cd = countdown(t.due_at);
            return {
              label: t.title,
              hint: t.status === 'done' ? '已完成' : `${cd.over ? '−' : ''}${cd.num}${cd.unit}`,
              hot: t.status === 'todo' && (cd.over || cd.urgent),
              run: () => openDetailFolio(t.kind, t.id),
            };
          })
      : [];
    state.paletteItems = [...matched, ...cmds.filter((c) => !q || c.label.toLowerCase().includes(q))];
    state.paletteIdx = Math.min(state.paletteIdx, Math.max(0, state.paletteItems.length - 1));

    $('#palette-results').innerHTML = state.paletteItems.length
      ? state.paletteItems
          .map(
            (it, i) => `<li><button type="button" class="palette-item ${i === state.paletteIdx ? 'sel' : ''}" data-pal-idx="${i}">
              <i class="dia ${it.hot ? 'solid signal-ink' : ''}" style="width:5px;height:5px"></i>
              <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(it.label)}</span>
              <span class="palette-item-hint ${it.hot ? 'signal-ink' : ''}">${esc(it.hint)}</span>
            </button></li>`
          )
          .join('')
      : `<li style="padding:26px;text-align:center;color:var(--ink-3)">无匹配任务或指令</li>`;
  }

  // ==================== INTERACTIVE SPOTLIGHT ONBOARDING TOUR ====================

  const TOUR_STEPS = [
    {
      sel: '.realm-nav',
      prefer: 'below',
      title: '顶栏双域分离：DDL 专区 & 资料库',
      desc: '顶部将「I DDL 专区」与「II 资料集合库」彻底分开。切换上方大类时，底部导航栏会自动联动变成对应专区的专属子视图。',
      tip: '日常盯作业与排期留在 I DDL 专区；二期真题与文书在 II 资料集合库。',
    },
    {
      sel: '.horizon-band',
      prefer: 'below',
      title: '时间刻线：下一件与未来 30 天',
      desc: '深色带左侧是离现在最近的一件待办和倒计时；右侧刻度上的菱形（班级）/ 方形（个人）标记每件任务的截止位置，支持「1 天 / 1 周 / 1 月」缩放。',
      tip: '红色 = 高重要，倒计时也会变红；点任意标记直接打开这件任务。',
    },
    {
      sel: '.filter-strip',
      prefer: 'below',
      title: '精准筛选 & 科目订阅过滤',
      desc: '可按状态、来源、重要度或关键词瞬间过滤；开启「仅看已订阅科目」后，你没选修的 AP 科目不会来打扰你的待办列表。',
      tip: '支持直接在搜索框搜任务名、科目或 #标签。',
    },
    {
      sel: '#todo-list-groups .ed-row, #todo-list-groups',
      prefer: 'below',
      title: '极简待办行 · 点开滑出详情档案卷',
      desc: '列表默认隐藏冗长正文保持清爽。点击任意一条任务，右侧会滑出详情档案卷，可独立改完成状态、覆盖只影响自己的重要度、写私人备注。',
      tip: '个人任务还支持开启「防窥隐私模式」——自己可见，班委查进度时完全隐藏。',
    },
    {
      sel: '#dock-ddl',
      prefer: 'above',
      title: '底部视图坞：四种维度看清所有安排',
      desc: '一键切换「01 刻线待办」「02 十字象限（拖拽调优先级）」「03 公共广场（全班进度与提议）」和「04 流式日历（月/周/日）」。',
      tip: '在流式日历的日视图中：单击空白处建 DDL 刻线，按住拖拉直接建时间区间块！',
    },
    {
      sel: '#dock-new-btn',
      prefer: 'above',
      title: '一键录入 DDL 刻线或时间区间块',
      desc: '随时点「+ 录入」（或按快捷键 N）新建个人任务，或发布/提议班级公共任务；自由选择「DDL 截止刻线」或「时间区间块」两种形态。',
      tip: '快捷键提示：N 新建 · Ctrl+K 全局搜索 · 1~4 快速切视图。',
    },
    {
      sel: '#top-dingtalk-btn',
      prefer: 'below',
      title: '钉钉群消息智能收录',
      desc: '把钉钉群里老师或任何同学发的通知直接复制粘进来，系统自动过滤闲聊、识别截止时间与区间并匹配科目频道，一键同步全班。',
      tip: '班委还可在班委中枢配置 Webhook / Stream 机器人实现全自动收录。',
    },
    {
      sel: '#seal-trigger-btn',
      prefer: 'below',
      title: '个人印章菜单：订阅、夜间模式与重温引导',
      desc: '点击这里可随时增减自己选修的科目频道、切换曜石夜间模式、导出 .ICS 同步到手机日历，或随时再点「新手引导」重看一遍！',
      tip: '你已经掌握全部核心功能，现在可以开始掌控自己的时间线了。',
    },
  ];

  function tourStorageKey() {
    return `meridian_tour_done_v1_${state.user?.username || 'guest'}`;
  }

  function maybeAutoStartTour(forceNewUser = false) {
    if (!state.user) return;
    if (!forceNewUser && localStorage.getItem(tourStorageKey()) === '1') return;
    setTimeout(() => {
      if (state.user && !state.tourActive && $('#auth-view').classList.contains('hidden')) {
        startOnboardingTour(false);
      }
    }, 450);
  }

  function startOnboardingTour(manual = true) {
    if (!state.user) return;
    // Close any open overlays and ensure we start cleanly on I DDL 专区 -> 01 刻线待办
    closeDetailFolio();
    closeComposer();
    closeDingTalkModal();
    closePalette();
    $('#seal-popover')?.classList.add('hidden');
    $('#seal-scrim')?.classList.add('hidden');
    $('#seal-trigger-btn')?.classList.remove('open');

    if (state.realm !== 'ddl') setRealm('ddl');
    if (state.ddlLens !== 'todo') setDdlLens('todo');
    if (!state.showHorizon && window.innerWidth > 780) {
      state.showHorizon = true;
      renderTodoHorizonView();
    }
    window.scrollTo({ top: 0, behavior: 'instant' });

    state.tourActive = true;
    state.tourIdx = 0;
    $('#tour-layer').classList.remove('hidden');
    requestAnimationFrame(() => renderTourStep());
  }

  function endOnboardingTour(markDone = true) {
    state.tourActive = false;
    $('#tour-layer').classList.add('hidden');
    if (markDone && state.user) {
      localStorage.setItem(tourStorageKey(), '1');
    }
  }

  function renderTourStep() {
    if (!state.tourActive) return;
    const total = TOUR_STEPS.length;
    const idx = Math.max(0, Math.min(total - 1, state.tourIdx));
    state.tourIdx = idx;
    const step = TOUR_STEPS[idx];

    const target = $(step.sel) || $('#app-shell');
    if (!target) return;

    // Ensure target is visible inside viewport
    const rawR = target.getBoundingClientRect();
    if (rawR.top < 54 || rawR.bottom > window.innerHeight - 64) {
      target.scrollIntoView({ behavior: 'instant', block: 'center' });
    }

    const r = target.getBoundingClientRect();
    const pad = 6;
    const sx = Math.max(4, r.left - pad);
    const sy = Math.max(4, r.top - pad);
    const sw = Math.min(window.innerWidth - 8, r.width + pad * 2);
    const sh = Math.min(window.innerHeight - 8, r.height + pad * 2);

    const spot = $('#tour-spotlight');
    spot.style.left = `${sx.toFixed(1)}px`;
    spot.style.top = `${sy.toFixed(1)}px`;
    spot.style.width = `${sw.toFixed(1)}px`;
    spot.style.height = `${sh.toFixed(1)}px`;

    // Populate card content first so we know its exact height
    $('#tour-step-lbl').textContent = `GUIDE · ${padNum(idx + 1)} / ${padNum(total)}`;
    $('#tour-prog-ticks').innerHTML = TOUR_STEPS.map((_, i) => `<i class="${i < idx ? 'past' : i === idx ? 'cur' : ''}"></i>`).join('');
    $('#tour-title').textContent = step.title;
    $('#tour-desc').textContent = step.desc;
    const tipEl = $('#tour-tip');
    if (step.tip) {
      tipEl.textContent = step.tip;
      tipEl.classList.remove('hidden');
    } else {
      tipEl.classList.add('hidden');
    }
    $('#tour-prev-btn').classList.toggle('hidden', idx === 0);
    $('#tour-next-btn').textContent = idx === total - 1 ? '开始使用 ✓' : '下一步 →';

    const card = $('#tour-card');
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cw = card.offsetWidth || 360;
    const ch = card.offsetHeight || 220;
    const gap = 58;

    let place = step.prefer || 'below';
    if (place === 'below' && sy + sh + gap + ch > vh - 16) place = 'above';
    if (place === 'above' && sy - gap - ch < 16) place = 'below';

    const sCx = sx + sw / 2;
    let cx = Math.max(16, Math.min(vw - cw - 16, sCx - cw / 2));
    let cy = place === 'above' ? Math.max(16, sy - gap - ch) : Math.min(vh - ch - 16, sy + sh + gap);

    card.style.left = `${cx.toFixed(1)}px`;
    card.style.top = `${cy.toFixed(1)}px`;

    // Draw crisp SVG architectural pointer arrow from card edge -> spotlight cutout edge
    const arrowStartX = Math.max(cx + 26, Math.min(cx + cw - 26, sCx));
    let arrowStartY, arrowEndX, arrowEndY, dPath;
    arrowEndX = Math.max(sx + 10, Math.min(sx + sw - 10, sCx));
    if (place === 'above') {
      arrowStartY = cy + ch;
      arrowEndY = sy - 5;
      const midY = (arrowStartY + arrowEndY) / 2;
      dPath = `M ${arrowStartX.toFixed(1)} ${arrowStartY.toFixed(1)} C ${arrowStartX.toFixed(1)} ${midY.toFixed(1)}, ${arrowEndX.toFixed(1)} ${midY.toFixed(1)}, ${arrowEndX.toFixed(1)} ${arrowEndY.toFixed(1)}`;
    } else {
      arrowStartY = cy;
      arrowEndY = sy + sh + 5;
      const midY = (arrowStartY + arrowEndY) / 2;
      dPath = `M ${arrowStartX.toFixed(1)} ${arrowStartY.toFixed(1)} C ${arrowStartX.toFixed(1)} ${midY.toFixed(1)}, ${arrowEndX.toFixed(1)} ${midY.toFixed(1)}, ${arrowEndX.toFixed(1)} ${arrowEndY.toFixed(1)}`;
    }

    $('#tour-arrow-glow').setAttribute('d', dPath);
    $('#tour-arrow-path').setAttribute('d', dPath);
    const orig = $('#tour-arrow-origin');
    orig.setAttribute('x', (arrowStartX - 3).toFixed(1));
    orig.setAttribute('y', (arrowStartY - 3).toFixed(1));
  }

  function padNum(n) {
    return String(n).padStart(2, '0');
  }

  // ==================== AUTH GATE ====================

  function showAuthGate() {
    $('#app-shell').classList.add('hidden');
    $('#auth-view').classList.remove('hidden');
    $('#auth-class-title').textContent = `MERIDIAN · ${state.className}`;
    renderSundial();
    // 社团模式：只有"用社团账号登录"，没有本站密码、注册和演示账号
    $('#sso-entrance').classList.toggle('hidden', !state.ssoMode);
    const ssoLink = document.querySelector('#sso-entrance a.auth-submit-bar');
    if (ssoLink) ssoLink.setAttribute('href', '/login?next=' + encodeURIComponent(location.pathname + location.search + location.hash));
    $$('.auth-entrance-inner > .auth-mode-bar, #login-form, #register-form, .demo-ledger').forEach((el) => el.classList.toggle('hidden', state.ssoMode));
    if (state.ssoMode) return;
    // 本地开发模式：默认只显示登录表单；切到“注册”时再显示注册表单
    $('#login-form').classList.remove('hidden');
    $('#register-form').classList.add('hidden');
    $$('[data-auth-tab]').forEach((b) => b.classList.toggle('active', b.dataset.authTab === 'login'));
    $('#reg-channels-box').innerHTML = state.channels
      .map((c) => `<button type="button" class="reg-ch-btn on" data-reg-ch="${esc(c.name)}" data-mandatory="${c.is_mandatory ? '1' : '0'}">${esc(c.name)}${c.is_mandatory ? ' · 必选' : ''}</button>`)
      .join('');
  }

  function showAppShell() {
    $('#auth-view').classList.add('hidden');
    $('#app-shell').classList.remove('hidden');
  }

  // 工作台深链：/?view=cal、/?view=plaza、/?view=quad、/?new=1（管理员的 admin 也允许）
  function applyDeepLink() {
    const p = new URLSearchParams(location.search);
    const view = p.get('view');
    const allowed = ['todo', 'quad', 'plaza', 'cal'];
    if (state.user && state.user.role === 'admin') allowed.push('admin');
    let used = false;
    if (view && allowed.includes(view)) {
      setDdlLens(view);
      used = true;
    }
    if (p.get('new') === '1') {
      openComposer({ scope: 'personal' });
      used = true;
    }
    return used;
  }

  // ==================== EVENTS ====================

  function bindEvents() {
    // Auth
    $$('[data-auth-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.authTab;
        $$('[data-auth-tab]').forEach((b) => b.classList.toggle('active', b === btn));
        $('#login-form').classList.toggle('hidden', mode !== 'login');
        $('#register-form').classList.toggle('hidden', mode !== 'register');
        $('#auth-mode-lbl').textContent = mode === 'login' ? 'SIGN IN' : 'JOIN CLASS';
      });
    });
    $('#fill-admin-btn').addEventListener('click', () => {
      $('[data-auth-tab="login"]').click();
      $('#login-username').value = 'admin';
      $('#login-password').value = 'admin123';
    });
    $('#fill-student-btn').addEventListener('click', () => {
      $('[data-auth-tab="login"]').click();
      $('#login-username').value = 'student';
      $('#login-password').value = '123456';
    });
    $('#fill-invite-btn').addEventListener('click', () => {
      $('[data-auth-tab="register"]').click();
      $('#reg-invite').value = 'CHAMPION2026';
    });
    $('#reg-channels-box').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-reg-ch]');
      if (!btn || btn.dataset.mandatory === '1') return;
      btn.classList.toggle('on');
    });

    $('#login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      $('#login-error').classList.add('hidden');
      try {
        const res = await api('/api/auth/login', { method: 'POST', body: { username: $('#login-username').value.trim(), password: $('#login-password').value } });
        state.user = res.user;
        state.className = res.class_name || state.className;
        state.channels = res.channels || state.channels;
        showAppShell();
        setRealm('ddl');
        setDdlLens('todo');
        await refreshAllData();
        toast(`欢迎回来，${state.user.display_name}`);
        maybeAutoStartTour(false);
      } catch (err) {
        $('#login-error').textContent = err.message;
        $('#login-error').classList.remove('hidden');
      }
    });

    $('#register-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      $('#reg-error').classList.add('hidden');
      try {
        const res = await api('/api/auth/register', {
          method: 'POST',
          body: {
            username: $('#reg-username').value.trim(),
            display_name: $('#reg-display').value.trim(),
            password: $('#reg-password').value,
            invite_code: $('#reg-invite').value.trim(),
            subscribed_channels: $$('#reg-channels-box .reg-ch-btn.on').map((b) => b.dataset.regCh),
          },
        });
        state.user = res.user;
        state.className = res.class_name || state.className;
        state.channels = res.channels || state.channels;
        showAppShell();
        setRealm('ddl');
        setDdlLens('todo');
        await refreshAllData();
        toast(`已加入 ${state.className}`);
        maybeAutoStartTour(true);
      } catch (err) {
        $('#reg-error').textContent = err.message;
        $('#reg-error').classList.remove('hidden');
      }
    });

    // Top Realm Switcher
    $('#brand-home-btn').addEventListener('click', () => setDdlLens('todo'));
    $$('.realm-tab').forEach((btn) => btn.addEventListener('click', () => setRealm(btn.dataset.realm)));
    $('#top-search-btn').addEventListener('click', openPalette);
    $('#top-tour-btn').addEventListener('click', () => startOnboardingTour(true));
    $('#pop-tour-btn').addEventListener('click', () => startOnboardingTour(true));
    $('#pop-dt-action').addEventListener('click', async () => {
      if ($('#pop-dt-action').dataset.mode === 'unbind') {
        if (!window.confirm('解除后不再收到钉钉提醒，确定吗？')) return;
        try {
          renderDingtalkBinding(await api('/api/dingtalk/binding', { method: 'DELETE' }));
          toast('已解除钉钉绑定');
        } catch (err) {
          toast(err.message, true);
        }
        return;
      }
      const input = $('#pop-dt-input');
      $('#pop-dt-row').classList.remove('hidden');
      $('#pop-dt-action').classList.add('hidden');
      input.placeholder = '你在钉钉里显示的名字';
      input.value = '';
      input.dataset.mode = 'name';
      input.focus();
    });
    $('#pop-dt-submit').addEventListener('click', async () => {
      const input = $('#pop-dt-input');
      const value = input.value.trim();
      if (!value) return;
      try {
        if (input.dataset.mode === 'code') {
          renderDingtalkBinding(await api('/api/dingtalk/binding/verify', { method: 'POST', body: { code: value } }));
          toast('钉钉绑定成功');
        } else {
          renderDingtalkBinding(await api('/api/dingtalk/binding', { method: 'POST', body: { name: value } }));
        }
      } catch (err) {
        toast(err.message, true);
        loadDingtalkBinding();  // 验证码过期或次数用完时，界面回到"重新申请"
      }
    });
    $('#pop-dt-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') $('#pop-dt-submit').click();
    });
    $('#top-dingtalk-btn').addEventListener('click', () => openDingTalkModal('parse'));
    $('#plaza-dingtalk-btn').addEventListener('click', () => openDingTalkModal('parse'));

    // Spotlight Onboarding Tour Events
    $('#tour-skip-btn').addEventListener('click', () => endOnboardingTour(true));
    $('#tour-prev-btn').addEventListener('click', () => {
      if (state.tourIdx > 0) {
        state.tourIdx--;
        renderTourStep();
      }
    });
    $('#tour-next-btn').addEventListener('click', () => {
      if (state.tourIdx < TOUR_STEPS.length - 1) {
        state.tourIdx++;
        renderTourStep();
      } else {
        endOnboardingTour(true);
        toast('引导完成，祝你高效掌控每一个节点！');
      }
    });
    window.addEventListener('resize', () => {
      if (state.tourActive) renderTourStep();
    });

    // DingTalk Smart Ingestion Modal Events
    $('#dingtalk-backdrop').addEventListener('click', closeDingTalkModal);
    $('#dingtalk-close-btn').addEventListener('click', closeDingTalkModal);
    $$('#dt-modal-tabs [data-dt-tab]').forEach((b) => b.addEventListener('click', () => switchDingTalkTab(b.dataset.dtTab)));
    $('#dt-refresh-logs-btn').addEventListener('click', loadAndRenderDingTalkLogs);
    $('#dt-fill-sample-btn').addEventListener('click', () => {
      $('#dt-raw-input').value = [
        '王老师 14:20',
        '各位同学注意：本周日晚上22:00前务必把 AP 微积分 BC 模拟卷拍照上传，全员必交！',
        '张同学 14:21',
        '收到',
        '李同学 14:23',
        '提醒大家明天下午14:30-16:30在302教室有英语文学小组排练，记得带《哈姆雷特》剧本。',
      ].join('\n');
    });
    $('#dt-parse-btn').addEventListener('click', async () => {
      const text = ($('#dt-raw-input').value || '').trim();
      if (!text) return toast('请先粘贴钉钉群通知内容', true);
      const btn = $('#dt-parse-btn');
      btn.textContent = '正在智能解析…';
      btn.disabled = true;
      try {
        const res = await api('/api/integrations/parse', { method: 'POST', body: { text } });
        state.dtParserUsed = res.parser_used || 'local-rules';
        state.dtAutoApprove = Boolean(res.auto_approve);
        state.dtCandidates = (res.items || []).map((it) => ({ ...it, _checked: !it.is_duplicate }));
        if (!state.dtCandidates.length) {
          $('#dt-preview-wrap').classList.add('hidden');
          toast('未识别到有效 DDL 或时间区间（纯闲聊已自动过滤）', true);
        } else {
          renderDingTalkCandidates();
          toast(`成功提取 ${state.dtCandidates.length} 条任务，请核对后收录`);
        }
      } catch (err) {
        toast(err.message, true);
      } finally {
        btn.textContent = '智能识别提取 DDL / 区间';
        btn.disabled = false;
      }
    });
    $('#dt-preview-list').addEventListener('click', (e) => {
      const tog = e.target.closest('[data-dt-toggle]');
      if (tog) {
        const idx = Number(tog.dataset.dtToggle);
        if (state.dtCandidates[idx]) {
          state.dtCandidates[idx]._checked = !state.dtCandidates[idx]._checked;
          renderDingTalkCandidates();
        }
        return;
      }
      const tk = e.target.closest('[data-dt-tk]');
      if (tk) {
        const idx = Number(tk.dataset.dtIdx);
        const c = state.dtCandidates[idx];
        if (c) {
          c.time_kind = tk.dataset.dtTk;
          if (c.time_kind === 'range' && !c.start_at && c.due_at) {
            c.start_at = toInputDT(new Date(parseDue(c.due_at).getTime() - 3600000));
          } else if (c.time_kind === 'ddl') {
            c.start_at = null;
          }
          renderDingTalkCandidates();
        }
        return;
      }
      const pr = e.target.closest('[data-dt-prio]');
      if (pr) {
        const idx = Number(pr.dataset.dtIdx);
        if (state.dtCandidates[idx]) {
          state.dtCandidates[idx].priority = pr.dataset.dtPrio;
          renderDingTalkCandidates();
        }
      }
    });
    $('#dt-preview-list').addEventListener('input', (e) => {
      const el = e.target.closest('[data-dt-field]');
      if (!el) return;
      const idx = Number(el.dataset.dtIdx);
      const c = state.dtCandidates[idx];
      if (c) c[el.dataset.dtField] = el.value;
    });
    $('#dt-preview-list').addEventListener('change', (e) => {
      const el = e.target.closest('[data-dt-field]');
      if (!el) return;
      const idx = Number(el.dataset.dtIdx);
      const c = state.dtCandidates[idx];
      if (c) c[el.dataset.dtField] = el.value;
    });
    $('#dt-commit-btn').addEventListener('click', async () => {
      const selected = state.dtCandidates.filter((c) => c._checked);
      if (!selected.length) return toast('请至少勾选一条要收录的任务', true);
      try {
        const res = await api('/api/integrations/commit', {
          method: 'POST',
          body: {
            items: selected.map((c) => ({
              title: c.title,
              start_at: c.time_kind === 'range' ? c.start_at : null,
              due_at: c.due_at,
              channel: c.channel,
              priority: c.priority,
              tags: c.tags || ['钉钉收录'],
              description: c.description || '',
            })),
            raw_text: $('#dt-raw-input').value.trim(),
            parser_used: state.dtParserUsed,
            source_type: 'paste',
          },
        });
        toast(res.message || `已收录 ${res.created_count} 条`);
        state.dtCandidates = [];
        $('#dt-raw-input').value = '';
        $('#dt-preview-wrap').classList.add('hidden');
        closeDingTalkModal();
        await refreshAllData();
      } catch (err) {
        toast(err.message, true);
      }
    });

    // Admin Studio DingTalk & AI Settings Events
    $('#admin-dt-auto-toggle').addEventListener('click', () => {
      state.adminDtAutoApprove = !state.adminDtAutoApprove;
      const t = $('#admin-dt-auto-toggle');
      t.classList.toggle('on', state.adminDtAutoApprove);
      t.setAttribute('aria-checked', String(state.adminDtAutoApprove));
    });
    $('#admin-dt-copy-url').addEventListener('click', async () => {
      const val = $('#admin-dt-webhook-url').value;
      try {
        await navigator.clipboard.writeText(val);
        toast('已复制钉钉接收地址');
      } catch {
        $('#admin-dt-webhook-url').select();
        document.execCommand('copy');
        toast('已复制钉钉接收地址');
      }
    });
    $('#admin-dt-regen-token').addEventListener('click', async () => {
      await api('/api/admin/dingtalk-settings', { method: 'PATCH', body: { regenerate_token: true } });
      toast('已生成新的钉钉接入密钥');
      loadAndRenderAdminStudio();
    });
    $('#admin-dt-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      await api('/api/admin/dingtalk-settings', {
        method: 'PATCH',
        body: {
          dingtalk_auto_approve: state.adminDtAutoApprove,
          dingtalk_secret: $('#admin-dt-secret').value.trim(),
          ai_api_base: $('#admin-ai-base').value.trim(),
          ai_model: $('#admin-ai-model').value.trim(),
          ai_api_key: $('#admin-ai-key').value.trim(),
        },
      });
      toast('钉钉自动收录与 AI 配置已保存');
      loadAndRenderAdminStudio();
    });
    $('#admin-open-dt-modal').addEventListener('click', () => openDingTalkModal('logs'));

    // Contextual Bottom Docks
    $$('#dock-ddl .vd-btn[data-ddl-lens]').forEach((btn) => btn.addEventListener('click', () => setDdlLens(btn.dataset.ddlLens)));
    $('#dock-new-btn').addEventListener('click', () => openComposer({ scope: state.ddlLens === 'plaza' ? 'class' : 'personal' }));
    $$('#dock-archive .vd-btn[data-arch-lens]').forEach((btn) => btn.addEventListener('click', () => setArchLens(btn.dataset.archLens)));
    $('#dock-back-ddl-btn').addEventListener('click', () => setDdlLens('todo'));

    // User Popover
    const closeSeal = () => {
      $('#seal-popover').classList.add('hidden');
      $('#seal-scrim').classList.add('hidden');
      $('#seal-trigger-btn').classList.remove('open');
    };
    $('#seal-trigger-btn').addEventListener('click', () => {
      const open = $('#seal-popover').classList.contains('hidden');
      $('#seal-popover').classList.toggle('hidden', !open);
      $('#seal-scrim').classList.toggle('hidden', !open);
      $('#seal-trigger-btn').classList.toggle('open', open);
    });
    $('#seal-scrim').addEventListener('click', closeSeal);
    $('#pop-theme-btn').addEventListener('click', () => applyTheme(state.theme === 'day' ? 'night' : 'day'));
    $('#pop-ics-btn').addEventListener('click', () => {
      closeSeal();
      window.location.href = '/api/calendar.ics';
    });
    $('#pop-logout-btn').addEventListener('click', async () => {
      closeSeal();
      await api('/api/auth/logout', { method: 'POST' });
      state.user = null;
      closeDetailFolio();
      showAuthGate();
      toast('已安全退出当前账号');
    });

    // Todo Horizon Controls (Bidirectional Hover Lift: Upper DDL Needles & Lower Interval Swimlanes <-> Task List)
    const highlightHorizonTask = (kind, id, linkRow = false) => {
      const wrap = $('#horizon-track-wrap');
      if (!wrap) return;
      const t = findTask(kind, id);
      if (!t) return;
      $$('#horizon-track-wrap .is-active').forEach((el) => el.classList.remove('is-active'));
      $$('#todo-list-groups .ed-row.is-linked').forEach((el) => el.classList.remove('is-linked'));

      const marker = wrap.querySelector(`[data-pin-kind="${kind}"][data-pin-id="${id}"]`);
      if (marker) {
        marker.classList.add('is-active');
        wrap.classList.add('has-hover');
      }
      if (linkRow) {
        const row = $(`#todo-list-groups .ed-row[data-kind="${kind}"][data-id="${id}"]`);
        if (row) row.classList.add('is-linked');
      }

      const cd = countdown(t.due_at);
      const card = $('#horizon-hover-card');
      const hasRange = Boolean(t.start_at) && parseDue(t.due_at) > parseDue(t.start_at);
      const timeBadge = hasRange
        ? `区间 ${fmtHM(parseDue(t.start_at))}–${fmtHM(parseDue(t.due_at))}`
        : cd.over
          ? '已逾期'
          : `DDL 余 ${cd.num}${cd.unit}`;
      card.innerHTML = `<span class="mono-dim">${esc(t.channel)}</span><strong>${esc(t.title)}</strong><span class="mono-xs ${hasRange ? '' : 'signal-ink'}">${timeBadge}</span>`;
      card.classList.remove('hidden');
    };

    const clearHorizonHighlight = () => {
      const wrap = $('#horizon-track-wrap');
      if (wrap) {
        wrap.classList.remove('has-hover');
        $$('#horizon-track-wrap .is-active').forEach((el) => el.classList.remove('is-active'));
      }
      $$('#todo-list-groups .ed-row.is-linked').forEach((el) => el.classList.remove('is-linked'));
      $('#horizon-hover-card')?.classList.add('hidden');
    };

    $('#toggle-horizon-btn').addEventListener('click', () => {
      state.showHorizon = !state.showHorizon;
      renderTodoHorizonView();
    });
    $$('#horizon-scale-seg .h-scale-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.horizonScale = btn.dataset.hScale;
        localStorage.setItem('meridian_horizon_scale', state.horizonScale);
        renderTodoHorizonView();
      });
    });
    $('#horizon-beyond-btn').addEventListener('click', () => {
      state.horizonScale = 'month';
      localStorage.setItem('meridian_horizon_scale', 'month');
      renderTodoHorizonView();
    });
    $('#horizon-track-wrap').addEventListener('mouseover', (e) => {
      const marker = e.target.closest('.h-pin, .h-range, .h-overdue-chip');
      if (!marker) return;
      highlightHorizonTask(marker.dataset.pinKind, marker.dataset.pinId, true);
    });
    $('#horizon-track-wrap').addEventListener('mouseout', (e) => {
      if (!e.relatedTarget || !e.relatedTarget.closest?.('.h-pin, .h-range, .h-overdue-chip')) clearHorizonHighlight();
    });
    $('#horizon-track-wrap').addEventListener('mouseleave', clearHorizonHighlight);

    $('#todo-list-groups').addEventListener('mouseover', (e) => {
      const row = e.target.closest('.ed-row');
      if (!row) return;
      highlightHorizonTask(row.dataset.kind, row.dataset.id, false);
    });
    $('#todo-list-groups').addEventListener('mouseout', (e) => {
      if (!e.relatedTarget || !e.relatedTarget.closest?.('.ed-row')) clearHorizonHighlight();
    });
    $('#todo-list-groups').addEventListener('mouseleave', clearHorizonHighlight);

    $$('#todo-status-tabs .seg-tab').forEach((b) =>
      b.addEventListener('click', () => {
        state.fStatus = b.dataset.st;
        renderTodoHorizonView();
      })
    );
    $('#todo-sub-btn').addEventListener('click', () => {
      state.fSubOnly = !state.fSubOnly;
      renderTodoHorizonView();
    });
    $('#todo-filter-toggle')?.addEventListener('click', (e) => {
      const strip = e.currentTarget.closest('.filter-strip');
      const open = strip.classList.toggle('filters-open');
      e.currentTarget.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    $('#todo-search').addEventListener('input', (e) => {
      state.fQuery = e.target.value;
      renderTodoHorizonView();
    });
    const closeAllArchDD = () => {
      $$('.arch-dd.open').forEach((d) => {
        d.classList.remove('open');
        d.querySelector('.arch-dd-btn')?.setAttribute('aria-expanded', 'false');
        d.querySelector('.arch-dd-menu')?.classList.add('hidden');
      });
    };
    $$('.arch-dd .arch-dd-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const dd = btn.closest('.arch-dd');
        const wasOpen = dd.classList.contains('open');
        closeAllArchDD();
        if (!wasOpen) {
          dd.classList.add('open');
          btn.setAttribute('aria-expanded', 'true');
          dd.querySelector('.arch-dd-menu')?.classList.remove('hidden');
        }
      });
    });
    $$('[data-dd-opt]').forEach((opt) => {
      opt.addEventListener('click', (e) => {
        e.stopPropagation();
        const kind = opt.dataset.ddOpt;
        const val = opt.dataset.val;
        if (kind === 'source') state.fSource = val;
        else if (kind === 'prio') state.fPrio = val;
        else if (kind === 'sort') state.fSort = val;
        closeAllArchDD();
        renderTodoHorizonView();
      });
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.arch-dd')) closeAllArchDD();
    });

    // Quadrant & Plaza & Admin & Calendar & Archive Controls
    $('#quad-sub-btn').addEventListener('click', () => {
      state.quadSubOnly = !state.quadSubOnly;
      renderQuadrantView();
    });
    window.addEventListener('resize', () => {
      if (state.realm === 'ddl' && state.ddlLens === 'quad') renderQuadrantView();
    });

    $('#plaza-create-btn').addEventListener('click', () => openComposer({ scope: 'class' }));

    $('#admin-settings-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      await api('/api/admin/settings', { method: 'PATCH', body: { class_name: $('#admin-class-name').value.trim(), invite_code: $('#admin-invite-code').value.trim() } });
      toast('班级设置已保存');
      await refreshAllData();
      loadAndRenderAdminStudio();
    });
    $('#admin-add-channel-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      await api('/api/admin/channels', { method: 'POST', body: { name: $('#new-channel-name').value.trim(), color: $('#new-channel-color').value } });
      $('#new-channel-name').value = '';
      toast('科目频道已添加');
      await refreshAllData();
      loadAndRenderAdminStudio();
    });

    $$('[data-cal-mode]').forEach((b) =>
      b.addEventListener('click', () => {
        state.calMode = b.dataset.calMode;
        state.hasScrolledGrid = false;
        renderCalendarView();
      })
    );
    $('#cal-today-btn').addEventListener('click', () => {
      state.calAnchor = startOfDay(new Date());
      renderCalendarView();
    });
    $('#cal-prev-btn').addEventListener('click', () => {
      state.calAnchor = state.calMode === 'month' ? new Date(state.calAnchor.getFullYear(), state.calAnchor.getMonth() - 1, 1) : addDays(state.calAnchor, state.calMode === 'week' ? -7 : -1);
      renderCalendarView();
    });
    $('#cal-next-btn').addEventListener('click', () => {
      state.calAnchor = state.calMode === 'month' ? new Date(state.calAnchor.getFullYear(), state.calAnchor.getMonth() + 1, 1) : addDays(state.calAnchor, state.calMode === 'week' ? 7 : 1);
      renderCalendarView();
    });
    $('#cal-new-ddl-btn').addEventListener('click', () => {
      openComposer({ scope: 'personal', timeKind: 'ddl', baseDate: state.calAnchor });
    });
    $('#cal-new-range-btn').addEventListener('click', () => {
      openComposer({ scope: 'personal', timeKind: 'range', baseDate: state.calAnchor });
    });
    $('#cal-export-ics-btn').addEventListener('click', () => {
      window.location.href = '/api/calendar.ics';
    });

    $('#archive-spines').addEventListener('mouseover', (e) => {
      const b = e.target.closest('[data-spine-idx]');
      if (!b || window.innerWidth <= 1140) return;
      const idx = Number(b.dataset.spineIdx);
      if (idx !== state.archiveActive) {
        state.archiveActive = idx;
        renderArchiveSpines();
      }
    });
    $('#archive-spines').addEventListener('click', (e) => {
      const b = e.target.closest('[data-spine-idx]');
      if (!b) return;
      state.archiveActive = Number(b.dataset.spineIdx);
      renderArchiveSpines();
    });

    // Overlays & Composer
    $('#detail-backdrop').addEventListener('click', closeDetailFolio);
    $('#member-backdrop').addEventListener('click', closeMemberFolio);
    $('#member-close-btn').addEventListener('click', closeMemberFolio);
    $('#composer-backdrop').addEventListener('click', closeComposer);
    $('#composer-close-btn').addEventListener('click', closeComposer);
    $('#composer-cancel-btn').addEventListener('click', closeComposer);

    $$('[data-comp-scope]').forEach((b) =>
      b.addEventListener('click', () => {
        state.compScope = b.dataset.compScope;
        syncComposerUI(false);
      })
    );
    $$('[data-comp-timekind]').forEach((b) =>
      b.addEventListener('click', () => {
        const nextKind = b.dataset.compTimekind;
        if (nextKind === state.compTimeKind) return;
        state.compTimeKind = nextKind;
        if (nextKind === 'range') {
          const curDue = $('#comp-due').value ? parseDue($('#comp-due').value) : addDays(new Date(), 0);
          if (!$('#comp-start').value) {
            const startD = new Date(curDue.getTime() - 3600000);
            $('#comp-start').value = toInputDT(startD);
          }
        }
        syncComposerUI(Boolean($('#comp-edit-id').value));
      })
    );
    $('#comp-time-presets').addEventListener('click', (e) => {
      const durBtn = e.target.closest('[data-dur-min]');
      if (durBtn) {
        const mins = Number(durBtn.dataset.durMin);
        const startVal = $('#comp-start').value;
        const startD = startVal ? parseDue(startVal) : new Date();
        if (!startVal) $('#comp-start').value = toInputDT(startD);
        $('#comp-due').value = toInputDT(new Date(startD.getTime() + mins * 60000));
        return;
      }
      const ddlBtn = e.target.closest('[data-ddl-preset]');
      if (ddlBtn) {
        const p = ddlBtn.dataset.ddlPreset;
        const d = new Date();
        if (p === 'today2359') {
          d.setHours(23, 59, 0, 0);
        } else if (p === 'tmr2000') {
          d.setDate(d.getDate() + 1);
          d.setHours(20, 0, 0, 0);
        } else if (p === 'tmr2359') {
          d.setDate(d.getDate() + 1);
          d.setHours(23, 59, 0, 0);
        } else if (p === 'sun2200') {
          const offset = (7 - d.getDay()) % 7 || 7;
          d.setDate(d.getDate() + offset);
          d.setHours(22, 0, 0, 0);
        }
        $('#comp-due').value = toInputDT(d);
      }
    });
    $$('[data-comp-prio]').forEach((b) =>
      b.addEventListener('click', () => {
        state.compPrio = b.dataset.compPrio;
        syncComposerUI(Boolean($('#comp-edit-id').value));
      })
    );
    $('#comp-privacy-toggle').addEventListener('click', () => {
      state.compPrivate = !state.compPrivate;
      syncComposerUI(Boolean($('#comp-edit-id').value));
    });
    $('#comp-channel-chips').addEventListener('click', (e) => {
      const b = e.target.closest('[data-comp-ch]');
      if (!b) return;
      state.compChannel = b.dataset.compCh;
      syncComposerUI(Boolean($('#comp-edit-id').value));
    });
    $('#comp-quick-tags').addEventListener('click', (e) => {
      const b = e.target.closest('[data-quick-tag]');
      if (!b) return;
      const inp = $('#comp-tags');
      const parts = inp.value.split(/[,，\s]+/).map((s) => s.replace(/^#+/, '').trim()).filter(Boolean);
      if (!parts.includes(b.dataset.quickTag)) parts.push(b.dataset.quickTag);
      inp.value = parts.join(', ');
    });

    $('#composer-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const editId = $('#comp-edit-id').value;
      const editKind = $('#comp-edit-kind').value;
      const isRange = state.compTimeKind === 'range';
      const startVal = isRange ? $('#comp-start').value : null;
      const dueVal = $('#comp-due').value;
      const payload = {
        title: $('#comp-title').value.trim(),
        start_at: startVal || null,
        due_at: dueVal,
        channel: state.compChannel,
        tags: $('#comp-tags').value.trim(),
        description: $('#comp-desc').value.trim(),
      };
      if (!payload.title || !payload.due_at) return toast('请填写标题和时间', true);
      if (isRange && !payload.start_at) return toast('请选择时间区间的开始时间', true);
      if (isRange && parseDue(payload.start_at) >= parseDue(payload.due_at)) {
        return toast('时间区间的结束时间必须晚于开始时间', true);
      }
      try {
        if (editId) {
          if (editKind === 'class') {
            payload.default_priority = state.compPrio;
            await api(`/api/class-tasks/${editId}`, { method: 'PATCH', body: payload });
          } else {
            payload.priority = state.compPrio;
            payload.is_private = state.compPrivate;
            payload.personal_note = $('#comp-note').value;
            await api(`/api/personal-tasks/${editId}`, { method: 'PATCH', body: payload });
          }
          toast(isRange ? '已更新为时间区间块' : '已更新为 DDL 截止刻线');
        } else if (state.compScope === 'class') {
          payload.default_priority = state.compPrio;
          await api('/api/class-tasks', { method: 'POST', body: payload });
          toast(
            state.user.role === 'admin'
              ? isRange ? '班级公共时间区间已发布并同步全班' : '班级公共 DDL 刻线已发布并同步全班'
              : '已提交班级公共提议，等待班委审核'
          );
        } else {
          payload.priority = state.compPrio;
          payload.is_private = state.compPrivate;
          payload.personal_note = $('#comp-note').value;
          await api('/api/personal-tasks', { method: 'POST', body: payload });
          toast(
            state.compPrivate
              ? '已创建隐私个人任务（班委不可见）'
              : isRange ? '已写入个人时间区间块' : '已写入个人 DDL 截止刻线'
          );
        }
        closeComposer();
        await refreshAllData();
      } catch (err) {
        toast(err.message, true);
      }
    });

    // Palette
    $('#palette-backdrop').addEventListener('click', closePalette);
    $('#palette-input').addEventListener('input', () => {
      state.paletteIdx = 0;
      renderPaletteItems();
    });
    $('#palette-input').addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        state.paletteIdx = Math.min(state.paletteIdx + 1, Math.max(0, state.paletteItems.length - 1));
        renderPaletteItems();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        state.paletteIdx = Math.max(state.paletteIdx - 1, 0);
        renderPaletteItems();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const chosen = state.paletteItems[state.paletteIdx];
        if (chosen) {
          closePalette();
          chosen.run();
        }
      }
    });
    $('#palette-results').addEventListener('click', (e) => {
      const b = e.target.closest('[data-pal-idx]');
      if (!b) return;
      const chosen = state.paletteItems[Number(b.dataset.palIdx)];
      if (chosen) {
        closePalette();
        chosen.run();
      }
    });

    // Delegated Actions
    document.addEventListener('click', async (e) => {
      const chBtn = e.target.closest('[data-plaza-ch]');
      if (chBtn) {
        state.plazaChannel = chBtn.dataset.plazaCh;
        renderPlazaView();
        return;
      }
      if (e.target.closest('#toggle-past-btn')) {
        state.plazaShowPast = !state.plazaShowPast;
        renderPlazaView();
        return;
      }
      const jumpCal = e.target.closest('[data-jump-cal]');
      if (jumpCal) {
        const val = jumpCal.dataset.jumpCal;
        state.calAnchor = val === 'today' ? startOfDay(new Date()) : parseDue(`${val}T00:00`);
        state.calMode = 'day';
        state.hasScrolledGrid = false;
        setDdlLens('cal');
        return;
      }
      const jumpCell = e.target.closest('[data-cal-jump-day]');
      if (jumpCell && !e.target.closest('[data-action]')) {
        state.calAnchor = parseDue(`${jumpCell.dataset.calJumpDay}T00:00`);
        state.calMode = 'day';
        state.hasScrolledGrid = false;
        renderCalendarView();
        return;
      }

      const actEl = e.target.closest('[data-action]');
      if (!actEl) return;
      const act = actEl.dataset.action;

      if (act === 'open-detail') {
        e.stopPropagation();
        openDetailFolio(actEl.dataset.kind, actEl.dataset.id);
      } else if (act === 'close-detail') closeDetailFolio();
      else if (act === 'toggle-done') {
        e.stopPropagation();
        const t = findTask(actEl.dataset.kind, actEl.dataset.id);
        if (t) await setTaskStatus(t.kind, t.id, t.status === 'done' ? 'todo' : 'done');
      } else if (act === 'set-status') {
        e.stopPropagation();
        await setTaskStatus(actEl.dataset.kind, Number(actEl.dataset.id), actEl.dataset.val);
      } else if (act === 'cycle-prio') {
        e.stopPropagation();
        const t = findTask(actEl.dataset.kind, actEl.dataset.id);
        if (t) await updateTaskPriority(t.kind, t.id, PRIO_CYCLE[t.effective_priority] || 'medium');
      } else if (act === 'set-prio') {
        e.stopPropagation();
        await updateTaskPriority(actEl.dataset.kind, Number(actEl.dataset.id), actEl.dataset.val);
      } else if (act === 'reset-prio') {
        e.stopPropagation();
        await api(`/api/class-tasks/${actEl.dataset.id}/override`, { method: 'PUT', body: { custom_priority: null } });
        toast('已恢复班委默认重要度');
        await refreshAllData();
      } else if (act === 'toggle-privacy') {
        e.stopPropagation();
        const t = findTask('personal', actEl.dataset.id);
        if (!t) return;
        await api(`/api/personal-tasks/${t.id}`, { method: 'PATCH', body: { is_private: !t.is_private } });
        toast(!t.is_private ? '已开启隐私模式：班委查看进度时不可见' : '已关闭隐私模式');
        await refreshAllData();
      } else if (act === 'toggle-sub-ch') {
        e.stopPropagation();
        await toggleChannelSubscription(actEl.dataset.ch);
      } else if (act === 'save-desc') {
        const desc = $('#folio-desc-input')?.value ?? '';
        const ep = actEl.dataset.kind === 'class' ? `/api/class-tasks/${actEl.dataset.id}` : `/api/personal-tasks/${actEl.dataset.id}`;
        await api(ep, { method: 'PATCH', body: { description: desc } });
        toast('任务说明已保存');
        await refreshAllData();
      } else if (act === 'save-note') {
        await savePrivateNote(actEl.dataset.kind, Number(actEl.dataset.id), $('#folio-note-input')?.value ?? '');
        toast('私人备注已保存');
      } else if (act === 'rm-tag') {
        const t = findTask(actEl.dataset.kind, actEl.dataset.id);
        if (!t) return;
        const ep = t.kind === 'class' ? `/api/class-tasks/${t.id}` : `/api/personal-tasks/${t.id}`;
        await api(ep, { method: 'PATCH', body: { tags: (t.tags || []).filter((x) => x !== actEl.dataset.tag) } });
        await refreshAllData();
      } else if (act === 'edit-task') {
        const t = findTask(actEl.dataset.kind, actEl.dataset.id);
        if (t) openComposer({ task: t });
      } else if (act === 'delete-task') {
        if (!state.confirmDelete) {
          state.confirmDelete = true;
          renderDetailFolio();
          return;
        }
        const ep = actEl.dataset.kind === 'class' ? `/api/class-tasks/${actEl.dataset.id}` : `/api/personal-tasks/${actEl.dataset.id}`;
        await api(ep, { method: 'DELETE' });
        closeDetailFolio();
        toast('任务已删除');
        await refreshAllData();
      } else if (act === 'approve-proposal') {
        e.stopPropagation();
        await api(`/api/class-tasks/${actEl.dataset.id}`, { method: 'PATCH', body: { approval_status: 'approved' } });
        toast('提议已通过并同步全班');
        await refreshAllData();
      } else if (act === 'delete-class') {
        e.stopPropagation();
        await api(`/api/class-tasks/${actEl.dataset.id}`, { method: 'DELETE' });
        if (state.detailRef?.id === Number(actEl.dataset.id)) closeDetailFolio();
        toast('已移除该公共任务/提议');
        await refreshAllData();
      } else if (act === 'jump-cal-day') {
        closeDetailFolio();
        state.calAnchor = parseDue(`${actEl.dataset.date}T00:00`);
        state.calMode = 'day';
        state.hasScrolledGrid = false;
        setDdlLens('cal');
      } else if (act === 'convert-to-ddl') {
        const ep = actEl.dataset.kind === 'class' ? `/api/class-tasks/${actEl.dataset.id}` : `/api/personal-tasks/${actEl.dataset.id}`;
        await api(ep, { method: 'PATCH', body: { start_at: null } });
        toast('已转为纯 DDL 截止刻线');
        await refreshAllData();
      } else if (act === 'convert-to-range') {
        const t = findTask(actEl.dataset.kind, actEl.dataset.id);
        if (t) openComposer({ task: t, timeKind: 'range' });
      } else if (act === 'admin-del-ch') {
        try {
          await api(`/api/admin/channels/${actEl.dataset.id}`, { method: 'DELETE' });
          toast('频道已移除');
          await refreshAllData();
          loadAndRenderAdminStudio();
        } catch (err) {
          toast(err.message, true);
        }
      } else if (act === 'admin-view-member') {
        openMemberProgressFolio(Number(actEl.dataset.id), actEl.dataset.name);
      } else if (act === 'admin-toggle-role') {
        await api(`/api/admin/users/${actEl.dataset.id}/role`, { method: 'PATCH', body: { role: actEl.dataset.role } });
        toast('成员权限已更新');
        loadAndRenderAdminStudio();
      } else if (act === 'admin-reset-pwd') {
        const pwd = window.prompt(`为「${actEl.dataset.name}」设置新密码（至少 6 位）：`, '123456');
        if (!pwd) return;
        try {
          await api(`/api/admin/users/${actEl.dataset.id}/reset-password`, { method: 'POST', body: { new_password: pwd } });
          toast(`已重置 ${actEl.dataset.name} 的密码`);
        } catch (err) {
          toast(err.message, true);
        }
      }
    });

    // Global Shortcuts
    window.addEventListener('keydown', (e) => {
      if (!state.user) return;
      const el = e.target;
      const typing = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT');
      if (state.tourActive) {
        if (e.key === 'Escape') {
          e.preventDefault();
          endOnboardingTour(true);
        } else if (e.key === 'ArrowRight' || e.key === 'Enter') {
          e.preventDefault();
          $('#tour-next-btn').click();
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          $('#tour-prev-btn').click();
        }
        return;
      }
      if (e.key === 'Tab' && state.detailRef) {
        const folio = $('#detail-folio');
        const focusables = [...folio.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
          .filter((node) => node.getClientRects().length > 0);
        if (focusables.length) {
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          if (!folio.contains(document.activeElement)) {
            e.preventDefault();
            first.focus();
          } else if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (state.paletteOpen) closePalette();
        else openPalette();
        return;
      }
      if (e.key === 'Escape') {
        if (state.paletteOpen) closePalette();
        else if (!$('#dingtalk-overlay').classList.contains('hidden')) closeDingTalkModal();
        else if (!$('#composer-overlay').classList.contains('hidden')) closeComposer();
        else if (!$('#member-overlay').classList.contains('hidden')) closeMemberFolio();
        else if (state.detailRef) closeDetailFolio();
        else closeSeal();
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey || state.paletteOpen || !$('#composer-overlay').classList.contains('hidden') || !$('#dingtalk-overlay').classList.contains('hidden')) return;
      if (state.realm === 'ddl') {
        if (e.key === '1') setDdlLens('todo');
        else if (e.key === '2') setDdlLens('quad');
        else if (e.key === '3') setDdlLens('plaza');
        else if (e.key === '4') setDdlLens('cal');
        else if (e.key === '5' && state.user.role === 'admin') setDdlLens('admin');
        else if (e.key === 'n' || e.key === 'N') {
          e.preventDefault();
          openComposer({ scope: state.ddlLens === 'plaza' ? 'class' : 'personal' });
        }
      }
      if (e.key === '/') {
        e.preventDefault();
        openPalette();
      }
    });
  }

  // ==================== BOOT ====================

  async function boot() {
    applyTheme(state.theme);
    bindEvents();
    tickClocks();
    setInterval(tickClocks, 1000);
    // 跨午夜 / 放久了的页面：每分钟刷新一次刻线待办，让“今天 / 明天”和倒计时不 stale
    setInterval(() => {
      if (state.user && !document.hidden && state.realm === 'ddl' && state.ddlLens === 'todo') renderTodoHorizonView();
    }, 60000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && state.user && state.realm === 'ddl' && state.ddlLens === 'todo') renderTodoHorizonView();
    });
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

    try {
      const me = await api('/api/auth/me');
      state.className = me.class_name || '冠军班';
      state.memberCount = me.member_count || 0;
      state.channels = me.channels || [];
      state.ssoMode = Boolean(me.sso_mode || me.login_url);
      state.dingtalkEnabled = Boolean(me.dingtalk_enabled);
      if (me.user) {
        state.user = me.user;
        showAppShell();
        setRealm('ddl');
        setDdlLens('todo');
        await refreshAllData();
        if (!applyDeepLink()) maybeAutoStartTour(false);
      } else {
        showAuthGate();
      }
    } catch {
      showAuthGate();
      toast('初始化失败，请确认本地服务已启动', true);
    }
  }

  boot();
})();
