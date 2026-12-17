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

  const isStaff = (u = state.user) => u?.role === 'admin' || u?.role === 'teacher';
  const isTeacher = (u = state.user) => u?.role === 'teacher';
  const isLead = (u = state.user) => u?.role === 'lead';
  const managedChannels = (u = state.user) => new Set(isLead(u) ? u?.managed_channels || [] : []);
  const canManageChannel = (ch, u = state.user) => isStaff(u) || (isLead(u) && managedChannels(u).has(ch));
  const getItemChannels = (it) => {
    if (Array.isArray(it?.channels) && it.channels.length) return it.channels;
    return [it?.channel || '全体通用'];
  };
  const formatItemChannels = (it) => getItemChannels(it).join(' · ');
  const canManageItemChannels = (it, u = state.user) => getItemChannels(it).some((ch) => canManageChannel(ch, u));
  const ARCH_QUICK_TAGS = ['真题', '模考', '笔记', '模板', 'FRQ', '文书', '书单', '竞赛'];
  const roleLabel = (role) => ({ teacher: '老师', admin: '主班委', lead: '项目负责人', member: '同学' }[role] || '同学');
  const effectiveTaskStatus = (t) =>
    isTeacher() && t?.kind === 'class' ? ((t.todo_members || []).length > 0 || (t.done_members || []).length === 0 ? 'todo' : 'done') : t.status;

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

  const state = {
    user: null,
    className: '冠军班',
    memberCount: 0,
    channels: [],
    myClassTasks: [],
    myPersonalTasks: [],
    allClassTasks: [],
    pendingCount: 0,
    plazaSelectedProposals: new Set(), // 公共广场「提议队列」里勾选待批量审核的提议 id
    adminMembers: [],

    theme: localStorage.getItem('meridian_theme') || 'day',

    // Top-level separated realms + contextual sub-lenses
    realm: 'ddl', // 'ddl' | 'archive'
    ddlLens: 'todo', // 'todo' | 'quad' | 'plaza' | 'cal' | 'admin'
    archLens: 'spines', // 'spines' | 'channels' | 'vault'

    // Phase II Archive
    archiveItems: [],
    archiveFolders: [],
    archiveShelves: [],
    archivePendingCount: 0,
    archivePendingShelvesCount: 0,
    archiveAutoApprove: true,
    archiveMaxUploadMb: 25,
    archFilterShelfId: 'all',
    archFilterChannel: 'all',
    archFilterType: 'all',
    archFilterSubOnly: true,
    archFilterQuery: '',
    archActiveClassFolderId: null,
    archBrowseMode: localStorage.getItem('meridian_arch_browse_mode') === 'ledger' ? 'ledger' : 'spines', // 'spines' | 'ledger'
    archActivePrivFolderId: null,
    archPrivBrowseMode: localStorage.getItem('meridian_arch_priv_browse_mode') === 'ledger' ? 'ledger' : 'spines',
    archFolderScope: 'class',
    archFolderShelfId: null,
    archDetailId: null,
    archConfirmDelete: false,
    archVersionMode: false,
    archCompScope: 'class',
    archCompType: 'file',
    archCompShelfId: null,
    archCompChannels: ['全体通用'],
    archCompFolderId: '',
    archCompLinkedTasks: [],
    archUploadedFile: null,
    archUploading: false,

    // DDL Composer linked materials
    compLinkedMaterials: [],

    // Todo Horizon filters
    showHorizon: window.innerWidth > 780, // 手机上默认收起刻线轨迹，先让待办列表露出来
    horizonScale: localStorage.getItem('meridian_horizon_scale') || 'month', // 'day' | 'week' | 'month'
    fStatus: 'todo',
    fSource: 'all',
    fPrio: 'all',
    fSubOnly: true,
    fSort: 'smart',
    fQuery: '',
    teacherOpenProgress: new Set(),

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
    archiveActive: 0,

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

    // DingTalk reminder binding (popover state + todo-page nudge)
    dingtalkEnabled: false,
    dtBinding: null,

    // 上次来访后新增的、我已订阅且未完成的公共 DDL（由 created_at 与本地 last-seen 比较得出）
    newDdlTasks: [],
    // 服务端无时区时间（created_at）→ 真实 epoch 的修正量；由 /api/health 的墙钟 + HTTP Date 头推得
    serverTzOffsetMs: null,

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

  // 服务端 created_at 是无时区的服务器本地墙钟字符串（生产容器 TZ=Asia/Shanghai，如 2026-12-16T21:49:57；
  // 本地按 README 启动时则是本机时区）。Date 会把无时区字符串当成本机时区解析，不能直接用。
  // 优先用 /api/health 的服务器墙钟 + HTTP Date（UTC）推得服务端时区修正量；拿不到时按北京时间（+08:00）兜底。
  function parseServerStampMs(str) {
    if (!str) return NaN;
    const s = String(str).trim().replace(' ', 'T');
    if (/([zZ]|[+-]\d{2}:?\d{2})$/.test(s)) return Date.parse(s);
    if (Number.isFinite(state.serverTzOffsetMs)) return Date.parse(`${s}Z`) - state.serverTzOffsetMs;
    return Date.parse(`${s}+08:00`);
  }

  // 服务器本地墙钟 → 真实 epoch 的偏移。只取一次；失败则保留 null（下个数据集刷新再试）。
  async function syncServerClock() {
    try {
      const res = await fetch('/api/health', { credentials: 'same-origin', cache: 'no-store' });
      const dateHeader = res.headers.get('Date');
      const data = await res.json();
      const headerUtc = dateHeader ? Date.parse(dateHeader) : NaN;
      const wallAsUtc = data && data.time ? Date.parse(`${String(data.time).replace(' ', 'T')}Z`) : NaN;
      if (Number.isFinite(headerUtc) && Number.isFinite(wallAsUtc)) {
        state.serverTzOffsetMs = wallAsUtc - headerUtc;
      }
    } catch {
      /* 拿不到就按 +08:00 兜底 */
    }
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
    // 先补齐服务端时区修正量，让 created_at 与“上次来访”的本地 epoch 比较不受浏览器/服务器时区影响
    if (state.serverTzOffsetMs === null) await syncServerClock();
    const [myRes, classRes, meRes, archRes] = await Promise.all([
      api('/api/tasks/my'),
      api('/api/class-tasks'),
      api('/api/auth/me'),
      api('/api/archive').catch(() => ({ items: [], folders: [], shelves: [], pending_count: 0, pending_shelves_count: 0, auto_approve: true, max_upload_mb: 25 })),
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
    // 必须在任何渲染/同步徽标之前算好：首次访问只写基线，之后按 created_at 比较
    refreshDdlNewState();
    state.archiveItems = archRes.items || [];
    state.archiveFolders = archRes.folders || [];
    state.archiveShelves = archRes.shelves || [];
    state.archivePendingCount = archRes.pending_count || 0;
    state.archivePendingShelvesCount = archRes.pending_shelves_count || 0;
    state.archiveAutoApprove = archRes.auto_approve !== undefined ? Boolean(archRes.auto_approve) : true;
    state.archiveMaxUploadMb = archRes.max_upload_mb || 25;

    syncIdentityUI();
    renderActiveScreen();
    if (state.detailRef) renderDetailFolio();
    if (state.archDetailId) renderArchiveDetailFolio();
  }

  function syncIdentityUI() {
    if (!state.user) return;
    const u = state.user;
    const isAdmin = isStaff(u);
    const teacherMode = isTeacher(u);
    const leadMode = isLead(u);
    const leadChs = u.managed_channels || [];
    document.title = `MERIDIAN · ${state.className} DDL 与资料工作台`;
    $('#nav-class-name').textContent = state.className;
    $('#stamp-name').textContent = u.display_name;
    const stampRoleEl = $('#stamp-role');
    stampRoleEl.textContent = roleLabel(u.role);
    stampRoleEl.style.background = teacherMode ? 'var(--signal)' : leadMode ? 'var(--bronze, #7a6244)' : '';
    stampRoleEl.style.color = teacherMode || leadMode ? '#fff' : '';
    $('#pop-display-name').textContent = u.display_name;
    const popRoleStr =
      u.role === 'teacher'
        ? '教务老师'
        : u.role === 'admin'
          ? '主班委'
          : u.role === 'lead'
            ? `项目负责人（${leadChs.length ? leadChs.join('、') : '待分配频道'}）`
            : '普通同学';
    $('#pop-meta').innerHTML = `${popRoleStr} · @${esc(u.username)}<br/>${esc(state.className)} · ${state.memberCount || '—'} 人`;

    if ($('#dock-ddl-todo-lbl')) $('#dock-ddl-todo-lbl').textContent = teacherMode ? '教务总览' : '刻线待办';
    if ($('#dock-ddl-admin-lbl')) $('#dock-ddl-admin-lbl').textContent = teacherMode ? '班级中枢' : '班委中枢';
    if ($('#todo-main-title')) $('#todo-main-title').textContent = teacherMode ? '教务总览' : '刻线待办';

    $('#dock-admin-btn').classList.toggle('hidden', !isAdmin);
    if (!isAdmin && state.ddlLens === 'admin') state.ddlLens = 'todo';

    const pb = $('#dock-pending-badge');
    if ((isAdmin || leadMode) && state.pendingCount > 0) {
      pb.textContent = state.pendingCount;
      pb.classList.remove('hidden');
    } else {
      pb.classList.add('hidden');
    }

    // 01 刻线待办上的「新增公共 DDL」徽标：复用 .vd-badge，和 03 广场的待审核徽标互不干扰
    const ndb = $('#dock-new-ddl-badge');
    if (ndb) {
      const nNewDdl = (state.newDdlTasks || []).length;
      ndb.textContent = nNewDdl > 99 ? '99+' : String(nNewDdl);
      ndb.classList.toggle('hidden', nNewDdl === 0);
      ndb.title = nNewDdl ? `上次来访后新增 ${nNewDdl} 条公共 DDL` : '';
    }

    const apb = $('#dock-arch-pending-badge');
    const brokenAlerts = getBrokenAlertItems();
    const pendingTotal = isAdmin || leadMode ? (state.archivePendingCount || 0) + (state.archivePendingShelvesCount || 0) : 0;
    const totalArchAlerts = pendingTotal + brokenAlerts.length;
    if (apb) {
      if (totalArchAlerts > 0) {
        apb.textContent = totalArchAlerts;
        apb.classList.remove('hidden');
      } else {
        apb.classList.add('hidden');
      }
    }
    const navChip = $('#archive-pending-nav-chip');
    if (navChip) {
      if (brokenAlerts.length > 0) {
        navChip.classList.remove('hidden');
        navChip.textContent = `⚠ ${brokenAlerts.length}`;
        navChip.style.background = 'var(--signal)';
        navChip.style.color = '#fff';
      } else if ((isAdmin || leadMode) && pendingTotal > 0) {
        navChip.classList.remove('hidden');
        navChip.textContent = `待办 ${pendingTotal}`;
        navChip.style.background = 'var(--signal)';
        navChip.style.color = '#fff';
      } else {
        // 资料集合库已经上线，不再自我标“二期”；没有待处理事项就把角标藏起来
        navChip.textContent = '';
        navChip.classList.add('hidden');
        navChip.style.background = '';
        navChip.style.color = '';
      }
    }
    const newShelfLbl = $('#arch-new-shelf-lbl');
    if (newShelfLbl) newShelfLbl.textContent = isAdmin ? '+ 新建大库' : '+ 申请新建大库';

    $('#plaza-create-lbl').textContent = isAdmin || leadMode ? '发布班级公共 DDL' : '提议新的公共 DDL';
    $('#comp-class-scope-title').textContent = isAdmin || leadMode ? '发布班级公共 DDL' : '提议班级公共 DDL';
    $('#comp-class-scope-sub').textContent = isAdmin
      ? '立即同步给全班及对应频道成员'
      : leadMode
        ? `你负责的频道（${leadChs.length ? leadChs.join('、') : '未分配'}）可直发全班，其余需主班委审核`
        : '提交给主班委或负责人审核后同步全班';
    const maxMbEl = $('#arch-max-mb-lbl');
    if (maxMbEl) maxMbEl.textContent = String(state.archiveMaxUploadMb);
    const hintMbEl = $('#arch-type-file-hint');
    if (hintMbEl) hintMbEl.textContent = `≤ ${state.archiveMaxUploadMb}MB 直接传上去`;
    const subArch = $('#arch-class-scope-sub');
    if (subArch) {
      subArch.textContent =
        isAdmin || leadMode || state.archiveAutoApprove
          ? '传完直接公开给全班，主班委或项目负责人可置顶或管理'
          : '提交至审稿台，审核通过后全班可见';
    }

    renderChannelToggleList($('#pop-channel-toggles'));
    loadDingtalkBinding();
  }

  // ==================== 钉钉提醒（绑定钉钉账号） ====================
  // 验证码由服务器上的公共钉钉账号（站长）私信发出；这里只显示状态、收名字和验证码。

  async function loadDingtalkBinding() {
    if (!state.dingtalkEnabled) return null;
    try {
      const b = await api('/api/dingtalk/binding');
      renderDingtalkBinding(b);
      return b;
    } catch {
      /* 弹层里的状态，取不到就先不显示 */
      return null;
    }
  }

  function renderDingtalkBinding(b) {
    if (!b) return;
    state.dtBinding = b;
    const req = b.request;
    const status = $('#pop-dt-status');
    const row = $('#pop-dt-row');
    const input = $('#pop-dt-input');
    const action = $('#pop-dt-action');
    const steps = $('#pop-dt-steps');
    const submit = $('#pop-dt-submit');
    $('#pop-dt').classList.toggle('hidden', !b.enabled);
    row.classList.add('hidden');
    action.classList.remove('hidden');
    if (steps) steps.classList.toggle('hidden', Boolean(b.bound));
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
      if (submit) submit.textContent = '完成绑定';
      action.textContent = '重新申请';
      action.dataset.mode = 'start';
    } else {
      status.textContent = req ? req.message : '绑定后，班级 DDL 会自动推到你的钉钉待办，截止前提醒。';
      action.textContent = '绑定钉钉';
      action.dataset.mode = 'start';
      if (submit) submit.textContent = '发验证码';
    }
    renderTodoNotices();
  }

  // ---------- 站内轻提示：上次来访后新增的公共 DDL / 钉钉绑定入口 ----------

  const DDL_SEEN_PREFIX = 'meridian_ddl_last_seen_v1_';
  const DT_NUDGE_PREFIX = 'meridian_dt_nudge_dismissed_v1_';

  // 按用户隔离 key（优先 user id，其次 username），换账号登录不会串提示
  function userStorageSuffix() {
    const u = state.user || {};
    return String(u.id ?? u.username ?? 'anon');
  }

  function readDdlLastSeen() {
    try {
      const raw = localStorage.getItem(DDL_SEEN_PREFIX + userStorageSuffix());
      if (raw === null || raw === '') return null;
      const n = Number(raw);
      return Number.isFinite(n) && n > 0 ? n : null;
    } catch {
      return null;
    }
  }

  function writeDdlLastSeen(ms) {
    try {
      localStorage.setItem(DDL_SEEN_PREFIX + userStorageSuffix(), String(ms));
    } catch {
      /* localStorage 不可用（隐私模式等）时只是本次不提示，不影响使用 */
    }
  }

  // 每次数据加载完成时调用。首次访问只写基线、不提示；之后统计「上次查看之后新增」。
  // 未完成 / 已订阅 / 公共（approved）才计入；created_at 按服务端时区换算成 epoch 后与基线比较。
  function refreshDdlNewState() {
    if (!state.user) {
      state.newDdlTasks = [];
      return;
    }
    const seen = readDdlLastSeen();
    if (seen === null) {
      writeDdlLastSeen(Date.now());
      state.newDdlTasks = [];
      return;
    }
    // 本机时钟曾被调到未来时，按此刻当基线，避免任务永远算“不够新”
    const cutoff = Math.min(seen, Date.now());
    state.newDdlTasks = (state.myClassTasks || [])
      .filter((t) => t.kind === 'class' && t.approval_status === 'approved' && t.status === 'todo' && t.is_subscribed)
      .filter((t) => {
        const ts = parseServerStampMs(t.created_at);
        return Number.isFinite(ts) && ts > cutoff;
      })
      .sort((a, b) => parseServerStampMs(b.created_at) - parseServerStampMs(a.created_at));
  }

  function acknowledgeNewDdl() {
    if (!state.user) return;
    // 基线取“现在”和“本次已提示任务里最晚的 created_at”两者较大值：
    // 就算浏览器时钟比服务器慢几秒，已看过的这几条也不会在下次刷新时冒出来。
    const stamps = (state.newDdlTasks || [])
      .map((t) => parseServerStampMs(t.created_at))
      .filter((n) => Number.isFinite(n));
    writeDdlLastSeen(Math.max(Date.now(), ...stamps));
    state.newDdlTasks = [];
    const ndb = $('#dock-new-ddl-badge');
    if (ndb) ndb.classList.add('hidden');
    renderTodoNotices();
  }

  function dtNudgeDismissed() {
    try {
      return localStorage.getItem(DT_NUDGE_PREFIX + userStorageSuffix()) === '1';
    } catch {
      return false;
    }
  }

  function dismissDtNudge() {
    try {
      localStorage.setItem(DT_NUDGE_PREFIX + userStorageSuffix(), '1');
    } catch {
      /* 同 writeDdlLastSeen：存不了就只在本次隐藏 */
    }
    renderTodoNotices();
  }

  function renderTodoNotices() {
    const host = $('#todo-notices');
    if (!host) return;
    if (!state.user) {
      host.innerHTML = '';
      return;
    }
    const bars = [];
    const newTasks = state.newDdlTasks || [];
    if (newTasks.length) {
      const names = newTasks.slice(0, 3).map((t) => displayTitle(t)).join('、');
      bars.push(`
        <div class="notice-bar notice-new-ddl" role="status">
          <i class="dia solid signal-ink" aria-hidden="true"></i>
          <p class="notice-txt"><strong>上次来访后新增 ${newTasks.length} 条公共 DDL</strong>：${esc(names)}${newTasks.length > 3 ? ' 等' : ''}</p>
          <button type="button" class="notice-btn" data-action="ack-new-ddl">知道了</button>
        </div>`);
    }
    // 有新 DDL 提示时先不同时出现钉钉引导；点“知道了”/打开详情后它再出现，避免顶部太吵。
    const b = state.dtBinding;
    const dtEligible = state.dingtalkEnabled && b && b.enabled !== false && !b.bound && !dtNudgeDismissed();
    if (!newTasks.length && dtEligible) {
      bars.push(`
        <div class="notice-bar notice-dt" role="note">
          <i class="dia sq" aria-hidden="true"></i>
          <p class="notice-txt">想收到钉钉待办提醒？</p>
          <button type="button" class="notice-link" data-action="open-dt-bind">绑定钉钉 →</button>
          <button type="button" class="notice-x" data-action="dismiss-dt-nudge" aria-label="关闭钉钉提醒提示" title="关闭">×</button>
        </div>`);
    }
    host.innerHTML = bars.join('');
  }

  function openSealPopover() {
    $('#seal-popover')?.classList.remove('hidden');
    $('#seal-scrim')?.classList.remove('hidden');
    $('#seal-trigger-btn')?.classList.add('open');
  }

  function beginDingTalkNameEntry() {
    const input = $('#pop-dt-input');
    const submit = $('#pop-dt-submit');
    if (!input) return;
    $('#pop-dt-row')?.classList.remove('hidden');
    $('#pop-dt-action')?.classList.add('hidden');
    $('#pop-dt-steps')?.classList.remove('hidden');
    input.placeholder = '你在钉钉里显示的名字';
    input.value = '';
    input.dataset.mode = 'name';
    if (submit) submit.textContent = '发验证码';
    input.focus();
  }

  // 提示条上的“绑定钉钉 →”：打开个人弹层；正常进入填名字，已在等验证码/填验证码时直接续上
  function openDingTalkBindFromNotice() {
    openSealPopover();
    $('#pop-dt')?.classList.remove('hidden');
    const req = state.dtBinding && state.dtBinding.request;
    const st = req ? req.status : '';
    if (st === 'code_sent') {
      const input = $('#pop-dt-input');
      if (input) input.focus();
      return;
    }
    if (st === 'lookup') return;
    beginDingTalkNameEntry();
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
    ['spines', 'channels', 'vault'].forEach((k) => {
      $(`#arch-view-${k}`)?.classList.toggle('hidden', k !== lens);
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
      if (state.archLens === 'spines') renderArchiveGalleryView();
      else if (state.archLens === 'channels') renderArchiveChannelDrawers();
      else if (state.archLens === 'vault') renderArchiveVaultView();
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
    renderTodoNotices();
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
    const teacherMode = isTeacher();
    const todoPool = baseFiltered.filter((t) => effectiveTaskStatus(t) === 'todo');
    if (teacherMode) {
      const classFiltered = baseFiltered.filter((t) => t.kind === 'class');
      const uncompletedClass = classFiltered.filter((t) => (t.todo_members || []).length > 0 || (t.done_members || []).length === 0);
      const personalTodos = baseFiltered.filter((t) => t.kind === 'personal' && t.status === 'todo');
      $('#stat-todo').textContent = classFiltered.length;
      $('#stat-urgent').textContent = uncompletedClass.length;
      $('#stat-done').textContent = personalTodos.length;
      if ($('#stat-todo-lbl')) $('#stat-todo-lbl').textContent = '项班级任务';
      if ($('#stat-urgent-lbl')) $('#stat-urgent-lbl').textContent = '项待全班交齐';
      if ($('#stat-done-lbl')) $('#stat-done-lbl').textContent = '条个人备忘';
      $('#stat-urgent').classList.toggle('is-hot', uncompletedClass.length > 0);
    } else {
      const urgent48 = todoPool.filter((t) => {
        const h = hoursLeft(t.due_at);
        return h >= 0 && h <= 48;
      }).length;
      const doneCnt = baseFiltered.filter((t) => t.status === 'done').length;

      $('#stat-todo').textContent = todoPool.length;
      $('#stat-urgent').textContent = urgent48;
      $('#stat-done').textContent = doneCnt;
      if ($('#stat-todo-lbl')) $('#stat-todo-lbl').textContent = '件待办';
      if ($('#stat-urgent-lbl')) $('#stat-urgent-lbl').textContent = '件 48 小时内截止';
      if ($('#stat-done-lbl')) $('#stat-done-lbl').textContent = '件已完成';
      $('#stat-urgent').classList.toggle('is-hot', urgent48 > 0);
    }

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

    if (teacherMode && state.fStatus === 'ignored') state.fStatus = 'todo';

    // Sync filter controls (Custom Architectural Dropdowns)
    const statusLabelMap = teacherMode
      ? { todo: '待全交 / 备忘', all: '全部', done: '已全交 / 完成', ignored: '不适用' }
      : { todo: '待办', all: '全部', done: '已完成', ignored: '不适用' };
    $$('#todo-status-tabs .seg-tab').forEach((b) => {
      const stKey = b.dataset.st;
      if (stKey === 'ignored') b.classList.toggle('hidden', teacherMode);
      b.textContent = statusLabelMap[stKey] || b.textContent;
      const on = stKey === state.fStatus;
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
    const list = baseFiltered.filter((t) => state.fStatus === 'all' || effectiveTaskStatus(t) === state.fStatus);

    const groups = [];
    const pushG = (cn, en, items, hot = false, renderer = renderEditorialRow, extraAction = '') => {
      if (items.length || extraAction) groups.push({ cn, en, items, hot, renderer, extraAction });
    };
    const byDue = (a, b) => parseDue(a.due_at).getTime() - parseDue(b.due_at).getTime();

    if (teacherMode) {
      const sortFn =
        state.fSort === 'prio'
          ? (a, b) => (PRIO_RANK[b.effective_priority] || 2) - (PRIO_RANK[a.effective_priority] || 2) || byDue(a, b)
          : byDue;
      const classList = list.filter((t) => t.kind === 'class').sort(sortFn);
      const personalList = list.filter((t) => t.kind === 'personal').sort(sortFn);
      if (classList.length) pushG('班级公共任务与完成进度', 'CLASS PROGRESS', classList, false, renderTeacherClassRow);
      pushG(
        '老师个人备忘与日程',
        'TEACHER PERSONAL',
        personalList,
        false,
        renderEditorialRow,
        `<button type="button" class="btn-arch quiet sm" data-action="teacher-new-personal">+ 记个人备忘</button>`
      );
    } else if (state.fSort === 'smart') {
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
          <p>换一个筛选条件，或点下方「录入」记下一条新的截止线。</p>
        </div>
      `;
    } else {
      host.innerHTML = groups
        .map(
          (g) => `
            <div class="group-block">
              <div class="group-hdr ${g.hot ? 'hot' : ''}">
                <h3>${g.cn}</h3>
                <div style="display:flex;align-items:center;gap:10px">
                  <span class="cnt">${g.items.length} 件</span>
                  ${g.extraAction || ''}
                </div>
              </div>
              ${
                g.items.length
                  ? g.items.map(g.renderer || renderEditorialRow).join('')
                  : `<div class="empty-stage" style="padding:20px 12px"><p>暂无老师个人备忘，点击右上角「+ 记个人备忘」添加仅自己可见的备课或日程。</p></div>`
              }
            </div>
          `
        )
        .join('');
    }

    renderWeeklyRhythmSidebar(now, baseFiltered);
  }

  function renderTeacherClassRow(t) {
    const cd = countdown(t.due_at);
    const d = parseDue(t.due_at);
    const todoM = t.todo_members || [];
    const doneM = t.done_members || [];
    const totalN = Math.max(1, todoM.length + doneM.length || t.active_member_count || 1);
    const doneN = doneM.length || t.done_count || 0;
    const allDone = todoM.length === 0 && doneN > 0;
    const hot = !allDone && (cd.over || cd.urgent);
    const hasRange = Boolean(t.start_at);
    const sd = hasRange ? parseDue(t.start_at) : null;
    const dueStampText =
      hasRange && sd
        ? sameDay(sd, d) ? `${fmtMD(d)} ${fmtSpan(sd, d)}` : fmtSpan(sd, d)
        : `${fmtMD(d)} 周${WEEK_CN[d.getDay()]} ${fmtHM(d)}`;
    const unitLabel = ({ m: '分钟', h: '小时', d: '天' })[cd.unit] || cd.unit;
    const prio = t.default_priority || t.effective_priority || 'medium';
    const isExpanded = state.teacherOpenProgress.has(t.id);

    return `
      <div class="teacher-class-card prio-${prio} ${hot ? 'is-urgent' : ''}" data-action="open-detail" data-kind="class" data-id="${t.id}">
        <div class="teacher-class-main-row">
          <div class="teacher-prog-col">
            <span class="teacher-prog-ratio ${allDone ? 'all-done' : ''}">${doneN}/${totalN}</span>
            ${makeTicksHtml(doneN, totalN)}
          </div>

          <div class="ed-cd ${allDone ? 'off' : hot ? 'hot' : ''}" style="min-width:52px">
            <span class="ed-cd-num">${cd.over ? '−' : ''}${cd.num}</span><span class="ed-cd-unit">${unitLabel}</span>
          </div>

          <div class="ed-main" style="flex:1;min-width:200px">
            <div class="ed-title-line">
              <button type="button" class="ed-title-btn" data-action="open-detail" data-kind="class" data-id="${t.id}"><span class="ed-title">${esc(t.title)}</span></button>
              ${t.creator_role === 'teacher' ? `<span class="teacher-badge">师 · ${esc(t.creator_name || '老师')}</span>` : ''}
            </div>
            <div class="ed-meta">
              <span class="ed-scope-cls"><i class="dia solid"></i>班级公共</span>
              ${hasRange ? '<span class="ed-kind-pill range">时间块</span>' : ''}
              <span>${esc(t.channel)}</span>
              ${(t.tags || []).slice(0, 3).map((x) => `<span>#${esc(x)}</span>`).join('')}
              <span class="ed-meta-due">${dueStampText} 截止</span>
            </div>
          </div>

          <div class="teacher-class-actions">
            <button type="button" class="btn-arch ${allDone ? 'quiet' : 'solid'} sm" data-action="teacher-toggle-roster" data-id="${t.id}">
              ${allDone ? '✓ 全员已交' : `未交 ${todoM.length} 人 ${isExpanded ? '▴' : '▾'}`}
            </button>
            <button type="button" class="btn-arch quiet sm" data-action="open-detail" data-kind="class" data-id="${t.id}">详情 / 改期</button>
          </div>
        </div>

        ${
          isExpanded
            ? `<div class="teacher-roster-drawer" data-stop-card="1">
                <div class="teacher-roster-row">
                  <span class="lbl signal-ink">待完成 (${todoM.length})：</span>
                  ${
                    todoM.length
                      ? todoM.map((m) => `<span class="teacher-stu-chip todo">${esc(m.display_name)}</span>`).join('')
                      : `<span class="mono-xs" style="color:var(--ink-3)">所有订阅同学均已完成</span>`
                  }
                  ${
                    todoM.length
                      ? `<button type="button" class="btn-arch quiet sm" style="margin-left:auto" data-action="teacher-copy-remind" data-id="${t.id}">复制催交名单</button>`
                      : ''
                  }
                </div>
                <div class="teacher-roster-row">
                  <span class="lbl">已完成 (${doneM.length})：</span>
                  ${
                    doneM.length
                      ? doneM.map((m) => `<span class="teacher-stu-chip done">${esc(m.display_name)}</span>`).join('')
                      : `<span class="mono-xs" style="color:var(--ink-3)">暂无同学提交</span>`
                  }
                </div>
              </div>`
            : ''
        }
      </div>
    `;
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
            ${t.kind === 'class' && t.creator_role === 'teacher' ? `<span class="teacher-badge">师 · ${esc(t.creator_name || '老师')}</span>` : ''}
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

  // 手机端（≤780px）降级为“按四象限分组的列表”；桌面画布与拖拽逻辑保持原样。
  const QUAD_LIST_GROUPS = [
    { key: 'now', cn: '立即处理', en: 'DO FIRST', sub: '重要 · 紧急' },
    { key: 'plan', cn: '规划推进', en: 'SCHEDULE', sub: '重要 · 不紧急' },
    { key: 'quick', cn: '速战速决', en: 'DO NEXT', sub: '次要 · 紧急' },
    { key: 'later', cn: '暂且搁置', en: 'LATER', sub: '次要 · 不紧急' },
  ];

  // 和桌面画布同一套坐标口径：横轴 QUAD_AX 右侧 = 紧急（≤72h，含逾期）；下半区（low）= 次要。
  // 画布水印：左上“规划推进”、右上“立即处理”、左下“暂且搁置”、右下“速战速决”。
  function quadGroupKeyOf(t) {
    const imp = t.effective_priority || 'medium';
    const urgent = quadXOf(hoursLeft(t.due_at)) >= QUAD_AX;
    if (imp === 'low') return urgent ? 'quick' : 'later';
    return urgent ? 'now' : 'plan';
  }

  function renderQuadListRow(t) {
    const imp = t.effective_priority || 'medium';
    const d = parseDue(t.due_at);
    const validDue = !Number.isNaN(d.getTime());
    const cd = countdown(t.due_at);
    const dueTxt = validDue ? `${fmtMD(d)} 周${WEEK_CN[d.getDay()]} ${fmtHM(d)} 截止` : '未设截止时间';
    const srcTxt = `${t.kind === 'class' ? '班级' : '个人'} · ${t.channel || '未分类'}`;
    const title = displayTitle(t);
    return `
      <article class="quad-row" data-quad-row="${t.kind}:${t.id}">
        <button type="button" class="quad-row-title" data-action="open-detail" data-kind="${t.kind}" data-id="${t.id}" title="查看详情：${esc(title)}">
          <i class="dia ${t.kind === 'class' ? 'solid' : 'solid sq'} ${imp === 'low' ? 'prio-low-ink' : ''}" aria-hidden="true"></i>
          <span>${esc(title)}</span>
        </button>
        <div class="quad-row-meta">
          <span class="quad-row-due ${cd.over ? 'signal-ink' : ''}">${cd.over ? '已逾期 · ' : ''}${esc(dueTxt)}</span>
          <span class="quad-row-due">${esc(srcTxt)}</span>
        </div>
        <div class="seg-mini quad-row-seg" role="group" aria-label="${esc(title)} 的重要度">
          ${['high', 'medium', 'low']
            .map(
              (lv) => `<button type="button" class="seg-mini-btn prio-opt-${lv} ${imp === lv ? 'active' : ''}" data-action="set-prio" data-kind="${t.kind}" data-id="${t.id}" data-val="${lv}" aria-pressed="${imp === lv}" aria-label="将重要度设为${PRIO_CN[lv]}">${PRIO_CN[lv]}</button>`
            )
            .join('')}
        </div>
      </article>`;
  }

  function renderQuadrantListView(field, items) {
    const groups = QUAD_LIST_GROUPS.map((g) => ({
      ...g,
      items: items
        .filter((it) => quadGroupKeyOf(it.t) === g.key)
        .sort(
          (a, b) =>
            (PRIO_RANK[b.t.effective_priority] || 2) - (PRIO_RANK[a.t.effective_priority] || 2) ||
            parseDue(a.t.due_at) - parseDue(b.t.due_at)
        ),
    }));
    field.innerHTML = `
      <p class="quad-list-legend">紧急 = 距截止 ≤ 72 小时（含逾期）；重要 = 高 / 中重要度。点标题看详情，点三档按钮改重要度。</p>
      ${groups
        .map(
          (g) => `
        <section class="quad-group" data-quad-group="${g.key}" aria-label="${g.cn}">
          <header class="quad-group-hdr">
            <span class="quad-group-no">${g.en}</span>
            <h2>${g.cn}</h2>
            <span class="quad-group-sub">${g.sub}</span>
            <span class="quad-group-cnt">${g.items.length} 件</span>
          </header>
          ${
            g.items.length
              ? g.items.map((it) => renderQuadListRow(it.t)).join('')
              : '<p class="quad-group-empty">这个象限暂时没有待办。</p>'
          }
        </section>`
        )
        .join('')}
    `;
  }

  function renderQuadrantView() {
    const field = $('#quad-field');
    if (!field) return;
    const subBtn = $('#quad-sub-btn');
    subBtn.classList.toggle('active', state.quadSubOnly);
    subBtn.textContent = state.quadSubOnly ? '✓ 仅已订阅' : '全部频道';

    const compact = window.matchMedia('(max-width: 780px)').matches;
    const rawItems = allMergedMyTasks()
      .filter((t) => t.status === 'todo' && (!state.quadSubOnly || t.kind === 'personal' || t.is_subscribed))
      .map((t) => ({ t, imp: t.effective_priority || 'medium' }));
    quadPlacedCache = [];
    field.classList.toggle('is-quad-list', compact);
    if (compact) {
      renderQuadrantListView(field, rawItems);
      return;
    }

    const w = field.clientWidth || 1100;
    const h = field.clientHeight || 540;
    const maxLabel = w < 680 ? 140 : 230;

    const items = rawItems.map((it) => ({ ...it, x: quadXOf(hoursLeft(it.t.due_at)) * w }));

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
    const isAdmin = isStaff();
    // 普通同学只拿得到自己的待审提议；文案要说“我的”，不能让他们以为全班只有这几条
    const seesAllPending = isAdmin || managedChannels().size > 0;
    const published = state.allClassTasks.filter((t) => t.approval_status === 'approved');
    const pending = state.allClassTasks.filter((t) => t.approval_status === 'pending');

    $('#plaza-sub-meta').textContent = `${state.className} · ${state.memberCount || '—'} 人 · 公共 DDL ${published.length} 条 · ${seesAllPending ? `待审核提议 ${pending.length} 条` : `我的提议待审核 ${pending.length} 条`}`;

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
            <button type="button" class="seg-mini-btn ${t.status === 'ignored' ? 'active' : ''}" data-action="set-status" data-kind="class" data-id="${t.id}" data-val="ignored">不适用</button>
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

    // 只有当前用户有权审核（主班委/老师/该科负责人）的提议才可勾选批量处理
    const approvablePending = pending.filter((t) => canManageChannel(t.channel));
    const approvableIds = new Set(approvablePending.map((t) => t.id));
    state.plazaSelectedProposals = new Set([...state.plazaSelectedProposals].filter((id) => approvableIds.has(id)));
    const selectedCount = state.plazaSelectedProposals.size;
    const allSelected = approvablePending.length > 0 && selectedCount === approvablePending.length;
    const batchBar = approvablePending.length
      ? `<div class="prop-batch-bar" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:0 0 10px">
          <label class="lbl" style="display:inline-flex;align-items:center;gap:4px;cursor:pointer">
            <input type="checkbox" id="plaza-select-all" ${allSelected ? 'checked' : ''} aria-label="全选待审提议"> 全选
          </label>
          <span class="lbl">已选 ${selectedCount} 条</span>
          <button type="button" class="btn-arch solid sm" data-action="batch-approve-proposals" ${selectedCount ? '' : 'disabled'}>批量通过</button>
          <button type="button" class="btn-arch quiet sm" data-action="batch-reject-proposals" ${selectedCount ? '' : 'disabled'}>批量驳回</button>
        </div>`
      : '';

    $('#plaza-pending-lbl').textContent = seesAllPending ? `${pending.length} 待审核` : `${pending.length} 条我的提议`;
    $('#plaza-proposals-list').innerHTML = pending.length
      ? batchBar +
        pending
          .map((t) => {
            const d = parseDue(t.due_at);
            const mine = t.created_by === state.user.id;
            const canApprove = canManageChannel(t.channel);
            const checked = state.plazaSelectedProposals.has(t.id);
            return `
              <div class="prop-item">
                <div style="display:flex;align-items:flex-start;gap:6px">
                  ${
                    canApprove
                      ? `<input type="checkbox" class="plaza-prop-cb" data-id="${t.id}" ${checked ? 'checked' : ''} aria-label="选择该提议批量处理" style="margin-top:4px;flex-shrink:0">`
                      : ''
                  }
                  <button type="button" class="prop-item-title" data-action="open-detail" data-kind="class" data-id="${t.id}">${esc(t.title)}</button>
                </div>
                <div class="prop-item-meta">${esc(t.channel)} · ${fmtMD(d)} ${fmtHM(d)} · ${
                  (t.tags || []).includes('钉钉收录')
                    ? '来自钉钉群自动收录'
                    : `提议人 ${esc(t.creator_name || '同学')}`
                }</div>
                <div class="prop-item-actions">
                  ${
                    canApprove
                      ? `<button type="button" class="btn-arch solid sm" data-action="approve-proposal" data-id="${t.id}">通过并同步</button>
                         <button type="button" class="btn-arch quiet sm" data-action="delete-class" data-id="${t.id}">驳回</button>`
                      : `<span class="lbl">待主班委/负责人审核</span>${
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
      let finished = false;
      const onUp = () => {
        if (finished) return;
        finished = true;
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

      state.adminMembers = data.members || [];
      $('#admin-members-list').innerHTML = state.adminMembers
        .map((m) => {
          const isMe = m.id === state.user.id;
          const mChs = m.managed_channels || [];
          const rLabel =
            m.role === 'teacher'
              ? '教务老师'
              : m.role === 'admin'
                ? '主班委'
                : m.role === 'lead'
                  ? `项目负责人${mChs.length ? ` · ${mChs.join(' / ')}` : '（未选项目）'}`
                  : '普通同学';
          return `
            <div class="admin-mem-row" style="flex-wrap:wrap">
              <div class="admin-mem-info">
                <strong>${esc(m.display_name)}</strong>
                <div class="admin-mem-sub">@${esc(m.username)} · ${esc(rLabel)}</div>
              </div>
              <div class="admin-mem-actions">
                <button type="button" class="btn-arch quiet sm" data-action="admin-view-member" data-id="${m.id}" data-name="${esc(m.display_name)}">查看进度</button>
                ${
                  !isMe && state.ssoMode
                    ? `<span class="lbl" style="padding:0 6px">班委与老师由论坛群组决定</span>`
                    : !isMe
                    ? `<div class="admin-role-seg" role="group" aria-label="调整 ${esc(m.display_name)} 身份">
                        ${[
                          ['member', '同学'],
                          ['lead', '项目负责人'],
                          ['admin', '主班委'],
                          ['teacher', '老师'],
                        ]
                          .map(
                            ([rk, rl]) =>
                              `<button type="button" class="admin-role-btn ${m.role === rk ? `active role-${rk}` : ''}" data-action="admin-set-role" data-id="${m.id}" data-role="${rk}">${rl}</button>`
                          )
                          .join('')}
                       </div>
                       <button type="button" class="btn-arch quiet sm" data-action="admin-reset-pwd" data-id="${m.id}" data-name="${esc(m.display_name)}">重置密码</button>`
                    : `<span class="lbl" style="padding:0 6px">当前账号 (${roleLabel(m.role)})</span>`
                }
              </div>
            </div>
            ${
              !isMe && !state.ssoMode && m.role === 'lead'
                ? `<div class="admin-lead-channels">
                    <span class="lbl" style="color:var(--ink-2)">负责项目/频道（多选）：</span>
                    ${state.channels
                      .map((c) => {
                        const on = mChs.includes(c.name);
                        return `<button type="button" class="lead-ch-chip ${on ? 'active' : ''}" data-action="admin-toggle-lead-ch" data-id="${m.id}" data-ch="${esc(c.name)}">${on ? '✓ ' : ''}${esc(c.name)}</button>`;
                      })
                      .join('')}
                   </div>`
                : ''
            }
          `;
        })
        .join('');

      // Load DingTalk auto-ingestion & AI parser settings
      const dt = await api('/api/admin/dingtalk-settings');
      state.adminDtToken = dt.dingtalk_token || '';
      // 这个开关现在控制的是「钉钉收录的待办是否直接发布」（worker 的 dingtalk_worker_auto_publish，
      // 默认开启）；旧字段 dingtalk_auto_approve 作为回退兼容。
      state.adminDtAutoApprove = Boolean(dt.dingtalk_worker_auto_publish ?? dt.dingtalk_auto_approve);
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
    $('#dt-commit-hint').textContent = state.dtAutoApprove || isStaff()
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

  const ARCH_TYPE_LABELS = {
    file: '站内小文件',
    link: '网盘 / 钉钉云盘',
    note: '攻略笔记',
    bookmark: '网址书签',
  };
  const PROVIDER_CN = {
    dingtalk: '钉钉云盘',
    quark: '夸克网盘',
    baidu: '百度网盘',
    '123pan': '123云盘',
    feishu: '飞书云盘',
    onedrive: 'OneDrive',
    aliyun: '阿里云盘',
    web: '官方网站',
  };
  const FOLDER_SVG = `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="square"><path d="M2.5 4.5h5l2 2h8v9h-15z"/></svg>`;

  function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (n <= 0) return '0 B';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  function renderMarkdownBasic(raw) {
    const lines = String(raw || '').split(/\r?\n/);
    const out = [];
    let listType = null;
    const closeList = () => {
      if (listType) {
        out.push(`</${listType}>`);
        listType = null;
      }
    };
    const inlineFmt = (s) =>
      esc(s)
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

    for (const line of lines) {
      const trim = line.trim();
      if (!trim) {
        closeList();
        continue;
      }
      if (trim.startsWith('### ')) {
        closeList();
        out.push(`<h3>${inlineFmt(trim.slice(4))}</h3>`);
      } else if (trim.startsWith('## ')) {
        closeList();
        out.push(`<h2>${inlineFmt(trim.slice(3))}</h2>`);
      } else if (trim.startsWith('- ') || trim.startsWith('* ')) {
        if (listType !== 'ul') {
          closeList();
          listType = 'ul';
          out.push('<ul>');
        }
        out.push(`<li>${inlineFmt(trim.slice(2))}</li>`);
      } else if (/^\d+\.\s+/.test(trim)) {
        if (listType !== 'ol') {
          closeList();
          listType = 'ol';
          out.push('<ol>');
        }
        out.push(`<li>${inlineFmt(trim.replace(/^\d+\.\s+/, ''))}</li>`);
      } else {
        closeList();
        out.push(`<p style="margin:6px 0">${inlineFmt(trim)}</p>`);
      }
    }
    closeList();
    return out.join('') || '<p style="color:var(--ink-3)">暂无正文内容。</p>';
  }

  function archiveTypeBadge(item) {
    if (item.template_milestones && item.template_milestones.length) {
      return `<span class="arch-type-pill tpl">时间线模板 · ${item.template_milestones.length} 步</span>`;
    }
    if (item.item_type === 'file') {
      return `<span class="arch-type-pill file">${esc((item.file_name || '').split('.').pop()?.toUpperCase() || 'FILE')} · ${formatBytes(item.file_size)}</span>`;
    }
    if (item.item_type === 'link') {
      const pName = PROVIDER_CN[item.link_provider] || '网盘外链';
      return `<span class="arch-type-pill link">${esc(pName)}${item.declared_size ? ` · ${esc(item.declared_size)}` : ''}</span>`;
    }
    return `<span class="arch-type-pill ${item.item_type}">${ARCH_TYPE_LABELS[item.item_type] || '资料'}</span>`;
  }

  function renderArchiveCardHtml(item) {
    const isPending = item.approval_status === 'pending';
    const isPersonal = item.scope === 'personal';
    const shapeCls = isPersonal ? (item.is_private ? 'dia sq' : 'dia solid sq') : 'dia solid';
    const linksCount = (item.linked_tasks || []).length;
    const inOpenFolder = isPersonal ? Boolean(state.archActivePrivFolderId) : Boolean(state.archActiveClassFolderId);
    const hideShelf = inOpenFolder || (state.archFilterShelfId !== 'all' && !isPersonal);
    return `
      <button type="button" class="arch-card ${item.is_pinned ? 'is-pinned' : ''} ${isPending ? 'is-pending' : ''}" data-action="open-archive-item" data-id="${item.id}">
        <div class="arch-row-kind">
          ${archiveTypeBadge(item)}
          ${isPending ? `<span class="arch-pin-mark">待审核</span>` : item.is_pinned ? `<span class="arch-pin-mark">★ 置顶精品</span>` : ''}
        </div>
        <div class="arch-row-main">
          <div class="arch-row-title-line">
            <span class="arch-card-title">${esc(item.title)}</span>
            ${(item.tags || []).slice(0, 3).map((tg) => `<span class="mono-xs" style="color:var(--ink-3)">#${esc(tg)}</span>`).join('')}
          </div>
          ${item.summary ? `<div class="arch-card-summary">${esc(item.summary)}</div>` : ''}
        </div>
        <div class="arch-row-right">
          ${!hideShelf ? `<span class="arch-shelf-tag">${esc(item.shelf)}</span>` : ''}
          ${!inOpenFolder && item.folder_id ? `<span class="arch-link-chip">${FOLDER_SVG}${esc(getFolderFullPathName(item.folder_id, state.archiveFolders) || item.folder_name)}</span>` : ''}
          <span style="display:inline-flex;align-items:center;gap:4px"><i class="${shapeCls}" style="width:5px;height:5px"></i>${esc(formatItemChannels(item))}</span>
          <span class="mono-xs">v${item.version_num || 1}</span>
          <span>@${esc(item.creator_name || '同学')}</span>
          ${linksCount ? `<span>· ${linksCount} 关联DDL</span>` : ''}
          ${item.link_broken_count > 0 ? `<span class="signal-ink">⚠ ${item.link_broken_count} 失效</span>` : ''}
        </div>
        <span class="arch-row-arrow" aria-hidden="true">→</span>
      </button>
    `;
  }

  function getApprovedShelves() {
    return (state.archiveShelves || []).filter((s) => s.approval_status === 'approved');
  }

  function getBrokenAlertItems() {
    return (state.archiveItems || []).filter(
      (it) => it.scope === 'class' && it.link_broken_count > 0 && (canManageItemChannels(it) || it.created_by === state.user?.id)
    );
  }

  function renderArchiveSpines() {
    const wrap = $('#archive-spines');
    if (!wrap) return;
    const shelves = getApprovedShelves();
    if (!shelves.length) {
      wrap.dataset.sig = '';
      wrap.innerHTML = `<div class="empty-stage" style="width:100%;padding:40px 18px"><h3>暂无已启用的资料大库</h3><p>点击右上角「+ 申请新建大库」即可提议建立新的班级资料大库。</p></div>`;
      return;
    }
    if (state.archiveActive >= shelves.length) state.archiveActive = 0;

    const classApproved = state.archiveItems.filter((it) => it.scope === 'class' && it.approval_status === 'approved');
    const counts = {};
    const folderCounts = {};
    const topByShelf = {};
    shelves.forEach((s) => {
      counts[s.id] = 0;
      folderCounts[s.id] = 0;
      topByShelf[s.id] = [];
    });
    classApproved.forEach((it) => {
      if (it.shelf_id && counts[it.shelf_id] !== undefined) {
        counts[it.shelf_id] += 1;
        if (topByShelf[it.shelf_id].length < 3) topByShelf[it.shelf_id].push(it);
      }
    });
    state.archiveFolders.forEach((f) => {
      if (f.scope === 'class' && !f.parent_id && f.shelf_id && folderCounts[f.shelf_id] !== undefined) {
        folderCounts[f.shelf_id] += 1;
      }
    });

    const sig = shelves.map((s) => `${s.id}:${s.code}:${s.name}:${s.en_label}:${s.description}`).join('|');
    if (wrap.dataset.sig !== sig) {
      wrap.dataset.sig = sig;
      wrap.innerHTML = shelves
        .map((s, i) => {
          const vertChars = Array.from(s.name).map((ch) => `<span>${esc(ch)}</span>`).join('');
          return `
            <button type="button" class="spine-btn ${state.archiveActive === i ? 'open' : ''}" data-spine-idx="${i}" data-shelf-id="${s.id}">
              <div class="spine-inner">
                <div class="spine-rail">
                  <span class="num spine-letter">${esc(s.code || pad(i + 1))}</span>
                  <span class="spine-cn-vert">${vertChars}</span>
                  <span class="spine-count" data-spine-cnt="${s.id}">0 份</span>
                </div>
                <div class="spine-detail">
                  <div class="lbl spine-en-lbl">${esc(s.en_label || 'LIBRARY')} · ${esc(s.name)}</div>
                  <p class="spine-desc">${esc(s.description || '班级共享资料大库，大家可在库内自由创建文件夹与上传资料。')}</p>
                  <ul class="spine-list" data-spine-list="${s.id}"></ul>
                </div>
              </div>
            </button>
          `;
        })
        .join('');
    }

    wrap.querySelectorAll('.spine-btn').forEach((btn, i) => {
      btn.classList.toggle('open', i === state.archiveActive);
      const sid = Number(btn.dataset.shelfId);
      const cntEl = btn.querySelector(`[data-spine-cnt="${sid}"]`);
      if (cntEl) {
        const fc = folderCounts[sid] || 0;
        const ic = counts[sid] || 0;
        cntEl.textContent = fc ? `${fc} 夹 · ${ic} 份` : `${ic} 份`;
      }
      const listEl = btn.querySelector(`[data-spine-list="${sid}"]`);
      if (listEl) {
        const real = topByShelf[sid] || [];
        listEl.innerHTML = real.length
          ? real.map((it) => `<li><i class="dia solid"></i>${esc(it.title)}<span>v${it.version_num}</span></li>`).join('')
          : `<li><i class="dia"></i>本大库暂未放入资料，点击「+ 新建文件夹」或「上传 / 收录资料」即可开始<span>待充实</span></li>`;
      }
    });
  }

  function getFolderPathParts(folderId, folders) {
    const byId = new Map((folders || []).map((f) => [f.id, f]));
    const parts = [];
    const seen = new Set();
    let cur = byId.get(Number(folderId));
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      parts.unshift(cur);
      cur = cur.parent_id ? byId.get(Number(cur.parent_id)) : null;
    }
    return parts;
  }

  function getFolderFullPathName(folderId, folders) {
    return getFolderPathParts(folderId, folders)
      .map((p) => p.name)
      .join(' / ');
  }

  function archiveSpineMeta(item) {
    if (item.template_milestones && item.template_milestones.length) {
      return { code: 'TML', color: 'var(--signal)', label: '时间线模板' };
    }
    if (item.item_type === 'file') return { code: 'DOC', color: 'var(--ink-2)', label: '站内文件' };
    if (item.item_type === 'link') return { code: 'DRV', color: 'var(--bronze)', label: '网盘外链' };
    if (item.item_type === 'note') return { code: 'MD', color: 'var(--success)', label: '攻略笔记' };
    if (item.item_type === 'bookmark') return { code: 'URL', color: 'var(--privacy)', label: '网址书签' };
    return { code: 'DOC', color: 'var(--ink-2)', label: '资料' };
  }

  function buildArchViewToggleHtml(scope = 'class') {
    const mode = (scope === 'personal' ? state.archPrivBrowseMode : state.archBrowseMode) === 'ledger' ? 'ledger' : 'spines';
    return `
      <div class="arch-view-toggle" role="group" aria-label="切换浏览视图">
        <button type="button" class="avt-btn ${mode === 'spines' ? 'active' : ''}" data-action="arch-view-mode" data-scope="${scope}" data-mode="spines">书脊</button>
        <button type="button" class="avt-btn ${mode === 'ledger' ? 'active' : ''}" data-action="arch-view-mode" data-scope="${scope}" data-mode="ledger">总目</button>
      </div>
    `;
  }

  function renderFolderBar(hostEl, scope, activeFolderId, opts = {}) {
    if (!hostEl) return;
    const hideChildFolders = Boolean(opts.hideChildFolders);
    const showViewToggle = Boolean(opts.showViewToggle);
    const folders = state.archiveFolders.filter((f) => f.scope === scope);
    if (activeFolderId) {
      const folder = folders.find((f) => f.id === activeFolderId);
      if (!folder) {
        if (scope === 'class') state.archActiveClassFolderId = null;
        else state.archActivePrivFolderId = null;
      } else {
        const canManage = scope === 'personal' ? folder.created_by === state.user.id : canManageChannel(folder.channel) || folder.created_by === state.user.id;
        const crumbs = getFolderPathParts(folder.id, folders);
        const childFolders = folders.filter((f) => f.parent_id === folder.id);
        hostEl.innerHTML = `
          <div class="arch-folder-breadcrumb">
            <div class="arch-folder-crumbs">
              <button type="button" class="arch-crumb-link" data-action="arch-close-folder" data-scope="${scope}">全部</button>
              ${crumbs
                .map((c, idx) =>
                  idx === crumbs.length - 1
                    ? `<span style="color:var(--line-2)">/</span><span class="arch-folder-icon">${FOLDER_SVG}</span><strong>${esc(c.name)}</strong>`
                    : `<span style="color:var(--line-2)">/</span><button type="button" class="arch-crumb-link" data-action="arch-open-folder" data-scope="${scope}" data-id="${c.id}">${esc(c.name)}</button>`
                )
                .join('')}
              <span class="mono-xs" style="color:var(--ink-3);margin-left:4px">· @${esc(folder.creator_name)} · ${childFolders.length ? `${childFolders.length} 子夹 · ` : ''}${folder.item_count} 份资料</span>
            </div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              ${showViewToggle ? buildArchViewToggleHtml(scope) : ''}
              <button type="button" class="btn-arch quiet sm" data-action="arch-new-subfolder" data-scope="${scope}" data-parent-id="${folder.id}">+ 新建子文件夹</button>
              <button type="button" class="btn-arch solid sm" data-action="arch-new-in-folder" data-scope="${scope}" data-fid="${folder.id}">+ 上传到此文件夹</button>
              ${
                canManage
                  ? `<button type="button" class="btn-arch quiet sm" data-action="arch-rename-folder" data-id="${folder.id}">重命名</button>
                     <button type="button" class="btn-arch quiet sm" data-action="arch-delete-folder" data-id="${folder.id}">删除</button>`
                  : ''
              }
            </div>
          </div>
          ${folder.description ? `<p class="arch-folder-desc">${esc(folder.description)}</p>` : ''}
          ${
            !hideChildFolders && childFolders.length
              ? `<div class="arch-folder-list">
                  ${childFolders
                    .map(
                      (f) => `
                    <button type="button" class="arch-folder-row" data-action="arch-open-folder" data-scope="${scope}" data-id="${f.id}">
                      <span class="arch-folder-icon">${FOLDER_SVG}</span>
                      <div class="arch-folder-info">
                        <div class="arch-folder-name">${esc(f.name)}</div>
                      </div>
                      <div class="arch-row-right">
                        <span class="lbl">子文件夹</span>
                        <span>${f.subfolder_count ? `${f.subfolder_count} 子夹 · ` : ''}${f.item_count} 份</span>
                        <span>@${esc(f.creator_name)}</span>
                      </div>
                      <span class="arch-row-arrow" aria-hidden="true">→</span>
                    </button>`
                    )
                    .join('')}
                </div>`
              : ''
          }
        `;
        return;
      }
    }

    const rootFolders = folders.filter(
      (f) =>
        !f.parent_id &&
        (scope !== 'class' || state.archFilterShelfId === 'all' || Number(f.shelf_id) === Number(state.archFilterShelfId))
    );
    const activeShelf =
      scope === 'class' && state.archFilterShelfId !== 'all'
        ? getApprovedShelves().find((s) => String(s.id) === String(state.archFilterShelfId))
        : null;
    const rootBarHtml = showViewToggle
      ? `
        <div class="arch-folder-breadcrumb">
          <div class="arch-folder-crumbs">
            <strong>${scope === 'personal' ? '私人资料柜根目录' : activeShelf ? `${esc(activeShelf.code)} · ${esc(activeShelf.name)}` : '全部大库根目录'}</strong>
            <span class="mono-xs" style="color:var(--ink-3);margin-left:4px">· ${rootFolders.length} 个文件夹</span>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            ${buildArchViewToggleHtml(scope)}
          </div>
        </div>
      `
      : '';

    if (hideChildFolders) {
      hostEl.innerHTML = rootBarHtml;
      return;
    }
    if (!rootFolders.length) {
      hostEl.innerHTML = rootBarHtml;
      return;
    }
    hostEl.innerHTML = `
      ${rootBarHtml}
      <div class="arch-folder-list">
        ${rootFolders
          .map(
            (f) => `
          <button type="button" class="arch-folder-row" data-action="arch-open-folder" data-scope="${scope}" data-id="${f.id}">
            <span class="arch-folder-icon">${FOLDER_SVG}</span>
            <div class="arch-folder-info">
              <div class="arch-folder-name">${esc(f.name)}</div>
            </div>
            <div class="arch-row-right">
              ${scope === 'class' && f.shelf ? `<span class="lbl">${esc(f.shelf)}</span>` : '<span class="lbl">文件夹</span>'}
              <span>${f.subfolder_count ? `${f.subfolder_count} 子夹 · ` : ''}${f.item_count} 份</span>
              <span>@${esc(f.creator_name)}</span>
            </div>
            <span class="arch-row-arrow" aria-hidden="true">→</span>
          </button>`
          )
          .join('')}
      </div>
    `;
  }

  function archiveSpineDesign(it, idx) {
    const title = String(it.title || '');
    const cjkLen = Array.from(title).reduce((sum, ch) => sum + (/[\x00-\xff]/.test(ch) ? 0.56 : 1), 0);
    let w, h;
    if (cjkLen <= 7) {
      w = 40;
      h = [204, 214, 208][idx % 3];
    } else if (cjkLen <= 11) {
      w = 50;
      h = [226, 238, 232][idx % 3];
    } else if (cjkLen <= 14.5) {
      w = 62;
      h = [248, 260, 254][idx % 3];
    } else {
      w = 76;
      h = [274, 286, 280][idx % 3];
    }

    let cls = 'spine-v-obi';
    let eyelet = false;
    let ribbon = Boolean(it.is_pinned);
    let stitched = false;
    let obi = false;

    if (it.template_milestones && it.template_milestones.length) {
      cls = 'spine-v-stitched';
      stitched = true;
      ribbon = true;
    } else if (it.item_type === 'link') {
      cls = 'spine-v-cloth';
      w = Math.max(w, 62);
      h = Math.max(h, 252);
    } else if (it.item_type === 'bookmark') {
      cls = 'spine-v-thin';
      ribbon = true;
    } else if (it.item_type === 'file') {
      cls = 'spine-v-folio';
      eyelet = true;
    } else {
      const cycle = idx % 3;
      if (cycle === 0) {
        cls = 'spine-v-obi';
        obi = true;
      } else if (cycle === 1) {
        cls = 'spine-v-stitched';
        stitched = true;
      } else {
        cls = 'spine-v-folio';
        eyelet = true;
      }
    }

    return { cls, w, h, eyelet, ribbon, stitched, obi };
  }

  let _archTipEl = null;
  function showArchHoverTip(target) {
    if (!target) return;
    if (!_archTipEl) {
      _archTipEl = document.createElement('div');
      _archTipEl.id = 'arch-v2-hover-tip';
      _archTipEl.className = 'arch-v2-hover-tip';
      _archTipEl.setAttribute('role', 'tooltip');
      document.body.appendChild(_archTipEl);
    }
    const kicker = target.dataset.tipKicker || '';
    const title = target.dataset.tipTitle || '';
    const sub = target.dataset.tipSub || '';
    if (!title) return;
    _archTipEl.innerHTML = `
      ${kicker ? `<div class="arch-v2-tip-kicker">${esc(kicker)}</div>` : ''}
      <div class="arch-v2-tip-title">${esc(title)}</div>
      ${sub ? `<div class="arch-v2-tip-sub">${esc(sub)}</div>` : ''}
    `;
    _archTipEl.classList.add('visible');
    const r = target.getBoundingClientRect();
    const tw = _archTipEl.offsetWidth || 240;
    const th = _archTipEl.offsetHeight || 72;
    const liftReserve = target.closest('.arch-v2-slipcases.is-stacked') ? 30 : 24;
    const left = Math.max(12, Math.min(window.innerWidth - tw - 12, r.left + r.width / 2 - tw / 2));
    const top = r.top - th - liftReserve >= 8 ? r.top - th - liftReserve : Math.min(window.innerHeight - th - 12, r.bottom + 14);
    _archTipEl.style.left = `${Math.round(left)}px`;
    _archTipEl.style.top = `${Math.round(top)}px`;
  }
  function hideArchHoverTip() {
    if (_archTipEl) _archTipEl.classList.remove('visible');
  }

  function syncArchStackedShelves() {
    $$('.arch-v2-slipcases').forEach((ledge) => {
      const count = ledge.children.length;
      if (!count || ledge.clientWidth <= 0) return;
      const needed = count * 138 + Math.max(0, count - 1) * 14;
      const stacked = needed > ledge.clientWidth;
      ledge.classList.toggle('is-stacked', stacked);
      const hint = ledge.closest('section')?.querySelector('.arch-v2-shelf-head span');
      if (hint) {
        hint.textContent = stacked ? '已半叠收纳 · 悬停凸起预览' : '轻点抽开函套';
      }
    });
  }

  function renderArchiveV2Spines(host, levelFolders, levelItems, isRoot, scope = 'class') {
    const isPriv = scope === 'personal';
    if (!levelFolders.length && !levelItems.length) {
      host.innerHTML = `<div class="empty-stage" style="padding:42px 16px"><h3>${isPriv ? (isRoot ? '私人资料柜还是空的' : '这个私人文件夹还是空的') : isRoot ? '当前大库暂无文件夹与根目录资料' : '这个文件夹里还没有内容'}</h3><p>${isPriv ? '点击右上角「+ 新建私人文件夹」或「存入私人资料」，安全保存仅自己可见的文书初稿、Brag Sheet 与成绩记录。' : '点击上方「+ 新建文件夹」或「上传 / 收录资料」即可开始沉淀内容。'}</p></div>`;
      return;
    }
    host.innerHTML = `
      <div class="arch-v2-shelf-wrap ${isPriv ? 'is-private' : ''}">
        ${
          levelFolders.length
            ? `<section>
                <div class="arch-v2-shelf-head">
                  <h3>档案函套 · ${isPriv ? '私人文件夹' : '文件夹'}（${levelFolders.length}）</h3>
                  <span>轻点抽开函套</span>
                </div>
                <div class="arch-v2-slipcases">
                  ${levelFolders
                    .map(
                      (f, idx) => `
                    <button type="button" class="arch-v2-slipcase" data-action="arch-open-folder" data-scope="${scope}" data-id="${f.id}" data-tip-kicker="${esc(f.shelf ? `档案函套 · ${f.shelf}` : '档案函套')}" data-tip-title="${esc(f.name)}" data-tip-sub="${esc(`${f.subfolder_count ? `${f.subfolder_count} 子夹 · ` : ''}${f.item_count} 份资料 · @${f.creator_name || '同学'}${f.description ? ` · ${f.description}` : ''}`)}">
                      <div class="arch-v2-slipcase-toprow">
                        <span class="arch-v2-slipcase-idx">${pad(idx + 1)}</span>
                        <span class="arch-v2-slipcase-band"></span>
                      </div>
                      <div class="arch-v2-slipcase-label">
                        <div class="arch-v2-slipcase-title">${esc(f.name)}</div>
                        <div class="arch-v2-slipcase-meta">${f.subfolder_count ? `${f.subfolder_count} 夹 · ` : ''}${f.item_count} 卷</div>
                      </div>
                      <div class="arch-v2-slipcase-foot">
                        <span>@${esc(f.creator_name || '同学')}</span>
                        <span class="arch-v2-eyelet"></span>
                      </div>
                    </button>`
                    )
                    .join('')}
                </div>
              </section>`
            : ''
        }
        <section>
          <div class="arch-v2-shelf-head">
            <h3>立架卷宗 · ${isRoot ? '根目录散落' : '本层资料'}（${levelItems.length}）</h3>
            <span>悬停抽阅 · 点击展卷详情</span>
          </div>
          ${
            levelItems.length
              ? `<div class="arch-v2-spines-ledge">
                  ${levelItems
                    .map((it, idx) => {
                      const sm = archiveSpineMeta(it);
                      const design = archiveSpineDesign(it, idx);
                      const isPinned = Boolean(it.is_pinned);
                      const isPending = it.approval_status === 'pending';
                      const subParts = [`@${it.creator_name || '同学'}`];
                      if (it.declared_size) subParts.push(it.declared_size);
                      if ((it.tags || []).length) subParts.push(it.tags.slice(0, 3).map((t) => `#${t}`).join(' '));
                      if (it.link_broken_count > 0) subParts.push(`⚠ ${it.link_broken_count}人反馈失效`);
                      return `
                        <button type="button" class="arch-v2-spine ${design.cls} ${isPinned ? 'is-pinned' : ''} ${isPending ? 'is-pending' : ''}" style="width:${design.w}px;height:${design.h}px" data-action="open-archive-item" data-id="${it.id}" data-tip-kicker="${esc(`${sm.label} · ${formatItemChannels(it)} · v${it.version_num || 1}${isPinned ? ' · ★置顶' : ''}`)}" data-tip-title="${esc(it.title)}" data-tip-sub="${esc(subParts.join(' · '))}">
                          <div class="arch-v2-spine-top">
                            <span class="arch-v2-headband" style="background:${isPinned ? 'var(--signal)' : sm.color}"></span>
                            <span class="arch-v2-code" style="color:${isPinned ? 'var(--paper)' : sm.color}">${sm.code}</span>
                            ${it.link_broken_count > 0 ? `<span class="arch-v2-broken-dot" title="${it.link_broken_count} 人反馈失效"></span>` : ''}
                          </div>
                          <div class="arch-v2-spine-title">${esc(it.title)}</div>
                          <div class="arch-v2-spine-foot">
                            <span class="arch-v2-spine-rule"></span>
                            ${design.eyelet && !isPinned ? `<span class="arch-v2-eyelet" style="width:7px;height:7px"></span>` : `<span class="mono-xs" style="opacity:0.72">v${it.version_num || 1}</span>`}
                          </div>
                        </button>`;
                    })
                    .join('')}
                </div>`
              : `<div style="padding:18px 4px;font-size:12.5px;color:var(--ink-3)">${isRoot ? '根目录暂无散落资料，可点击上方函套进入子文件夹查看，或直接收录新资料。' : '本文件夹暂无直接放入的资料。'}</div>`
          }
        </section>
      </div>
    `;
    hideArchHoverTip();
    syncArchStackedShelves();
  }

  function renderArchiveGalleryView() {
    renderArchiveSpines();
    const shelves = getApprovedShelves();
    if (state.archFilterShelfId !== 'all' && !shelves.some((s) => String(s.id) === String(state.archFilterShelfId))) {
      state.archFilterShelfId = 'all';
    }
    const tabsHost = $('#arch-shelf-tabs');
    if (tabsHost) {
      tabsHost.innerHTML = [
        `<button type="button" class="seg-tab ${state.archFilterShelfId === 'all' ? 'active' : ''}" data-arch-shelf-id="all">全部大库</button>`,
        ...shelves.map(
          (s) =>
            `<button type="button" class="seg-tab ${String(state.archFilterShelfId) === String(s.id) ? 'active' : ''}" data-arch-shelf-id="${s.id}">${esc(s.code)} ${esc(s.name)}</button>`
        ),
      ].join('');
    }
    const subBtn = $('#arch-sub-btn');
    if (subBtn) {
      subBtn.classList.toggle('active', state.archFilterSubOnly);
      subBtn.setAttribute('aria-pressed', String(state.archFilterSubOnly));
    }
    const typeLbl = { all: '全部', file: '站内小文件', link: '网盘/钉钉云盘', note: '攻略笔记', bookmark: '网址书签' }[state.archFilterType] || '全部';
    const ddVal = $('#dd-val-archtype');
    if (ddVal) ddVal.textContent = typeLbl;
    $$('[data-dd-opt="archtype"]').forEach((o) => o.classList.toggle('active', o.dataset.val === state.archFilterType));

    const chDdVal = $('#dd-val-archch');
    if (chDdVal) chDdVal.textContent = state.archFilterChannel === 'all' ? '全部' : state.archFilterChannel;
    const chDdMenu = $('#arch-ch-dd-menu');
    if (chDdMenu) {
      const chNames = (state.channels || []).map((c) => c.name);
      if (state.archFilterChannel !== 'all' && !chNames.includes(state.archFilterChannel)) {
        state.archFilterChannel = 'all';
        if (chDdVal) chDdVal.textContent = '全部';
      }
      chDdMenu.innerHTML = [
        `<button type="button" class="arch-dd-opt ${state.archFilterChannel === 'all' ? 'active' : ''}" data-dd-opt="archch" data-val="all" data-lbl="全部"><span>全部学科</span><i>✓</i></button>`,
        ...chNames.map(
          (name) =>
            `<button type="button" class="arch-dd-opt ${state.archFilterChannel === name ? 'active' : ''}" data-dd-opt="archch" data-val="${esc(name)}" data-lbl="${esc(name)}"><span>${esc(name)}</span><i>✓</i></button>`
        ),
      ].join('');
    }

    const bannerEl = $('#arch-broken-banner');
    if (bannerEl) {
      const brokenAlerts = getBrokenAlertItems();
      if (brokenAlerts.length) {
        const mineCount = brokenAlerts.filter((x) => x.created_by === state.user?.id).length;
        const isAdmin = isStaff();
        const msg = isAdmin
          ? `班级共有 <strong>${brokenAlerts.length}</strong> 份网盘资料被同学反馈链接失效${mineCount ? `（其中 ${mineCount} 份由你上传）` : ''}，请及时更新或核实。`
          : `你上传的 <strong>${brokenAlerts.length}</strong> 份网盘资料被同学反馈链接可能已过期/失效，请及时补链或核实。`;
        bannerEl.className = 'privacy-notice-bar';
        bannerEl.style.cssText = 'margin-top:16px;border-color:var(--signal);background:var(--signal-soft);justify-content:space-between';
        bannerEl.innerHTML = `
          <span><strong class="signal-ink">⚠ 链接失效提醒：</strong>${msg}</span>
          <button type="button" class="btn-arch solid sm" data-action="arch-go-vault">前往处理 →</button>
        `;
      } else {
        bannerEl.className = 'hidden';
        bannerEl.innerHTML = '';
      }
    }

    const q = (state.archFilterQuery || '').trim().toLowerCase();
    const hasSearchOrType = Boolean(q || state.archFilterType !== 'all' || state.archFilterChannel !== 'all');
    const browseMode = state.archBrowseMode === 'ledger' ? 'ledger' : 'spines';
    const useV2Stage = !hasSearchOrType && browseMode === 'spines';

    renderFolderBar($('#arch-folder-bar'), 'class', state.archActiveClassFolderId, {
      hideChildFolders: useV2Stage,
      showViewToggle: !hasSearchOrType,
    });

    const host = $('#archive-list-host');
    if (!host) return;
    host.className = useV2Stage ? 'arch-stage-v2' : 'arch-card-grid';

    const allClassFolders = state.archiveFolders.filter((f) => f.scope === 'class');
    const allVisibleClassItems = state.archiveItems.filter((it) => {
      if (it.scope !== 'class') return false;
      if (it.approval_status !== 'approved' && it.created_by !== state.user.id && state.user.role !== 'admin') return false;
      return true;
    });

    if (useV2Stage) {
      const curFid = state.archActiveClassFolderId || null;
      const levelFolders = allClassFolders.filter(
        (f) =>
          (f.parent_id || null) === curFid &&
          (curFid !== null || state.archFilterShelfId === 'all' || Number(f.shelf_id) === Number(state.archFilterShelfId))
      );
      const levelItems = allVisibleClassItems.filter((it) => {
        if ((it.folder_id || null) !== curFid) return false;
        if (curFid === null) {
          if (state.archFilterShelfId !== 'all' && Number(it.shelf_id) !== Number(state.archFilterShelfId)) return false;
          if (state.archFilterSubOnly && !it.is_subscribed) return false;
        }
        return true;
      });
      renderArchiveV2Spines(host, levelFolders, levelItems, curFid === null);
      return;
    }

    const hasRootFolders = allClassFolders.some(
      (f) =>
        !f.parent_id &&
        (state.archFilterShelfId === 'all' || Number(f.shelf_id) === Number(state.archFilterShelfId))
    );
    const list = allVisibleClassItems.filter((it) => {
      if (state.archActiveClassFolderId) {
        if (it.folder_id !== state.archActiveClassFolderId) return false;
      } else {
        if (!hasSearchOrType && it.folder_id) return false;
        if (state.archFilterShelfId !== 'all' && Number(it.shelf_id) !== Number(state.archFilterShelfId)) return false;
        if (state.archFilterSubOnly && !it.is_subscribed) return false;
      }
      if (state.archFilterType !== 'all' && it.item_type !== state.archFilterType) return false;
      if (state.archFilterChannel !== 'all' && !getItemChannels(it).includes(state.archFilterChannel)) return false;
      if (q) {
        const hay = `${it.title} ${it.summary} ${it.shelf} ${getItemChannels(it).join(' ')} ${it.folder_name || ''} ${it.creator_name} ${(it.tags || []).map((t) => `#${t} ${t}`).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (list.length) {
      host.innerHTML = list.map(renderArchiveCardHtml).join('');
    } else if (!state.archActiveClassFolderId && !hasSearchOrType && hasRootFolders) {
      host.innerHTML = `<div class="empty-stage" style="grid-column:1/-1;padding:26px 16px"><h3>点击上方文件夹查看内部资料</h3><p>为避免大库根目录杂乱，已放入文件夹的资料在打开对应文件夹后显示；你也可以直接使用上方搜索栏全库查找。</p></div>`;
    } else {
      host.innerHTML = `<div class="empty-stage" style="grid-column:1/-1;padding:42px 16px"><h3>${state.archActiveClassFolderId ? '这个文件夹里还没有资料' : '当前条件暂无根目录资料'}</h3><p>点击上方「+ 新建文件夹」或「+ 上传 / 收录资料」即可开始沉淀内容。</p></div>`;
    }
  }

  function renderArchiveChannelDrawers() {
    const grid = $('#archive-channel-drawers');
    if (!grid) return;
    const subs = new Set(state.user.subscribed_channels || []);
    grid.innerHTML = state.channels
      .map((c, idx) => {
        const isSub = c.is_mandatory || subs.has(c.name);
        const taskCount = state.allClassTasks.filter((t) => t.approval_status === 'approved' && t.channel === c.name).length;
        const chItems = state.archiveItems.filter(
          (it) => it.scope === 'class' && it.approval_status === 'approved' && getItemChannels(it).includes(c.name)
        );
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
            <div class="arch-drawer-items">
              ${
                chItems.length
                  ? chItems
                      .slice(0, 3)
                      .map((it) => {
                        const others = getItemChannels(it).filter((x) => x !== c.name);
                        return `
                    <button type="button" class="arch-drawer-item-btn" data-action="open-archive-item" data-id="${it.id}">
                      <span>[${esc(it.shelf)}] ${esc(it.title)}${others.length ? ` <small style="color:var(--ink-3)">+${esc(others[0])}</small>` : ''}</span>
                      <em>v${it.version_num}</em>
                    </button>`;
                      })
                      .join('')
                  : `<p style="margin:6px 0">该科目抽屉暂未收录公开资料，点击下方即可立即上传第一份。</p>`
              }
            </div>
            <div style="margin-top:auto;padding-top:12px;border-top:1px solid var(--line);display:flex;justify-content:space-between;align-items:center;gap:8px">
              <span class="mono-dim">${chItems.length} 份资料 · ${taskCount} 条 DDL</span>
              <button type="button" class="btn-arch quiet sm" data-action="arch-new-in-ch" data-ch="${esc(c.name)}">+ 传资料</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderArchiveVaultView() {
    const privBrowseMode = state.archPrivBrowseMode === 'ledger' ? 'ledger' : 'spines';
    const usePrivSpines = privBrowseMode === 'spines';
    renderFolderBar($('#arch-priv-folder-bar'), 'personal', state.archActivePrivFolderId, {
      hideChildFolders: usePrivSpines,
      showViewToggle: true,
    });
    const allPriv = state.archiveItems.filter((it) => it.scope === 'personal');
    const privFolders = state.archiveFolders.filter(
      (f) => f.scope === 'personal' && (f.parent_id || null) === (state.archActivePrivFolderId || null)
    );
    const hasPrivFolders = state.archiveFolders.some((f) => f.scope === 'personal' && !f.parent_id);
    const privItems = state.archActivePrivFolderId
      ? allPriv.filter((it) => it.folder_id === state.archActivePrivFolderId)
      : allPriv.filter((it) => !it.folder_id);
    const privCount = $('#arch-private-count-lbl');
    if (privCount) privCount.textContent = `${privItems.length} 件`;
    const privHost = $('#arch-private-host');
    if (privHost) {
      privHost.className = usePrivSpines ? 'arch-stage-v2' : 'arch-card-grid single-col';
      if (usePrivSpines) {
        renderArchiveV2Spines(privHost, privFolders, privItems, !state.archActivePrivFolderId, 'personal');
      } else {
        privHost.innerHTML = privItems.length
          ? privItems.map(renderArchiveCardHtml).join('')
          : !state.archActivePrivFolderId && hasPrivFolders
            ? `<div class="empty-stage" style="padding:26px 12px"><h3>点击上方私人文件夹查看内部文件</h3><p>已归入私人文件夹的文件只在打开文件夹后显示。</p></div>`
            : `<div class="empty-stage" style="padding:32px 12px"><h3>${state.archActivePrivFolderId ? '这个私人文件夹还是空的' : '私人资料柜还是空的'}</h3><p>点击右上角「存入私人资料」，安全保存仅自己可见的文书初稿、Brag Sheet 与成绩记录。</p></div>`;
      }
    }

    const isAdmin = isStaff();
    const leadMode = isLead();
    const autoBox = $('#arch-admin-auto-box');
    const autoToggle = $('#arch-auto-approve-toggle');
    if (autoBox && autoToggle) {
      autoBox.classList.toggle('hidden', !isAdmin);
      autoToggle.classList.toggle('on', state.archiveAutoApprove);
      autoToggle.setAttribute('aria-checked', String(state.archiveAutoApprove));
    }

    const asideTitle = $('#arch-review-aside-title');
    const pendingShelves = state.archiveShelves.filter((s) => s.approval_status === 'pending');
    const approvedShelves = getApprovedShelves();
    const pendingItems = state.archiveItems.filter(
      (it) => it.scope === 'class' && it.approval_status === 'pending' && canManageItemChannels(it)
    );
    const brokenAlerts = getBrokenAlertItems();
    const classApproved = state.archiveItems.filter((it) => it.scope === 'class' && it.approval_status === 'approved');
    const leadApproved = leadMode ? classApproved.filter((it) => canManageItemChannels(it)) : [];
    const myShared = state.archiveItems.filter((it) => it.scope === 'class' && it.created_by === state.user.id);
    const showPendingQueue = (isAdmin || leadMode) && (!state.archiveAutoApprove || pendingItems.length > 0);
    if (asideTitle) {
      asideTitle.textContent = isAdmin
        ? pendingShelves.length > 0 || showPendingQueue || brokenAlerts.length > 0
          ? '大库审批 · 失效巡检台'
          : '大库管理 & 共享巡检'
        : leadMode
          ? '负责项目资料审稿 & 巡检'
          : brokenAlerts.length > 0
            ? '待更新外链 · 我的分享'
            : '我的大库申请与共享记录';
    }
    const pendingLbl = $('#arch-pending-count-lbl');
    if (pendingLbl) {
      const totalPending = pendingShelves.length + pendingItems.length;
      const parts = [];
      if (brokenAlerts.length > 0) parts.push(`${brokenAlerts.length} 失效外链`);
      if (isAdmin && totalPending > 0) parts.push(`${totalPending} 待处理`);
      else if (!isAdmin && pendingShelves.length > 0) parts.push(`${pendingShelves.length} 待批建库`);
      pendingLbl.textContent = parts.length
        ? parts.join(' · ')
        : isAdmin
          ? `${approvedShelves.length} 个大库 · ${classApproved.length} 份`
          : `${myShared.length} 份已发`;
    }

    const reviewList = $('#arch-review-list');
    if (!reviewList) return;
    const brokenAlertSectionHtml = brokenAlerts.length
      ? `<div style="margin-bottom:16px">
          <div class="lbl signal-ink" style="margin-bottom:8px">⚠ 待处理失效外链提醒 (${brokenAlerts.length})</div>
          ${brokenAlerts
            .map(
              (it) => `
            <div class="arch-ver-row" style="flex-direction:column;align-items:stretch;gap:8px;margin-bottom:8px;border-color:var(--signal);background:var(--signal-soft)">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
                <strong style="cursor:pointer" data-action="open-archive-item" data-id="${it.id}">[${esc(it.shelf)}] ${esc(it.title)}</strong>
                <span class="lbl signal-ink">${it.link_broken_count} 人反馈失效</span>
              </div>
              <div style="font-size:11.5px;color:var(--ink-2)">上传者 @${esc(it.creator_name)} · 更新链接后将自动取消失效提示</div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">
                <button type="button" class="btn-arch quiet sm" data-action="open-archive-item" data-id="${it.id}">查看详情</button>
                <button type="button" class="btn-arch solid sm" data-action="arch-edit" data-id="${it.id}">更新外链</button>
                <button type="button" class="btn-arch quiet sm" data-action="arch-clear-broken" data-id="${it.id}">确认有效·清除提示</button>
              </div>
            </div>`
            )
            .join('')}
        </div>`
      : '';
    const shelfSectionHtml = pendingShelves.length
      ? `<div style="margin-bottom:16px">
          <div class="lbl signal-ink" style="margin-bottom:8px">待班委同意的新建大库申请 (${pendingShelves.length})</div>
          ${pendingShelves
            .map(
              (s) => `
            <div class="arch-ver-row" style="flex-direction:column;align-items:stretch;gap:8px;margin-bottom:8px;border-color:var(--signal)">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
                <strong>${esc(s.code)} · ${esc(s.name)}</strong>
                <span class="lbl signal-ink">待班委同意</span>
              </div>
              ${s.description ? `<div style="font-size:12px;color:var(--ink-2)">${esc(s.description)}</div>` : ''}
              <div style="display:flex;align-items:center;justify-content:space-between;font-size:11.5px;color:var(--ink-3)">
                <span>申请人 @${esc(s.creator_name)}</span>
                <div style="display:flex;gap:6px">
                  ${
                    isAdmin
                      ? `<button type="button" class="btn-arch solid sm" data-action="arch-approve-shelf" data-id="${s.id}">同意建立</button>
                         <button type="button" class="btn-arch quiet sm" data-action="arch-delete-shelf" data-id="${s.id}">驳回</button>`
                      : `<button type="button" class="btn-arch quiet sm" data-action="arch-delete-shelf" data-id="${s.id}">撤回申请</button>`
                  }
                </div>
              </div>
            </div>`
            )
            .join('')}
        </div>`
      : '';

    const adminShelvesHtml = isAdmin
      ? `<div style="margin-bottom:16px">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
            <span class="lbl">已启用大库 (${approvedShelves.length})</span>
            <button type="button" class="btn-arch quiet sm" data-action="arch-open-new-shelf">+ 新建大库</button>
          </div>
          ${approvedShelves
            .map(
              (s) => `
            <div class="arch-ver-row" style="margin-bottom:6px">
              <div>
                <strong>${esc(s.code)} · ${esc(s.name)}</strong>
                <span class="mono-xs" style="color:var(--ink-3);margin-left:6px">${s.folder_count} 夹 · ${s.item_count} 份</span>
              </div>
              <button type="button" class="btn-arch quiet sm" data-action="arch-delete-shelf" data-id="${s.id}" data-name="${esc(s.name)}">删除</button>
            </div>`
            )
            .join('')}
        </div>`
      : '';

    const rows = isAdmin
      ? showPendingQueue ? pendingItems : classApproved.slice(0, 8)
      : leadMode
        ? showPendingQueue ? pendingItems : leadApproved.slice(0, 8)
        : myShared;
    const rowsHtml = rows.length
      ? rows
          .map(
            (it) => {
              const canMod = canManageItemChannels(it);
              return `
          <div class="arch-ver-row" style="flex-direction:column;align-items:stretch;gap:8px;margin-bottom:10px">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
              <strong style="font-size:13px;cursor:pointer" data-action="open-archive-item" data-id="${it.id}">[${esc(it.shelf)}] ${esc(it.title)}</strong>
              <span class="lbl ${it.approval_status === 'pending' ? 'signal-ink' : ''}">${it.approval_status === 'pending' ? '待审核' : it.is_pinned ? '★ 已置顶' : '已公开'}</span>
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11.5px;color:var(--ink-3)">
              <span>@${esc(it.creator_name)} · ${esc(it.channel)}</span>
              <div style="display:flex;gap:6px">
                <button type="button" class="btn-arch quiet sm" data-action="open-archive-item" data-id="${it.id}">预览</button>
                ${
                  canMod && it.approval_status === 'pending'
                    ? `<button type="button" class="btn-arch solid sm" data-action="arch-approve" data-id="${it.id}">通过公开</button>
                       <button type="button" class="btn-arch quiet sm" data-action="arch-reject" data-id="${it.id}">驳回</button>`
                    : canMod
                      ? `<button type="button" class="btn-arch quiet sm" data-action="arch-toggle-pin" data-id="${it.id}">${it.is_pinned ? '取消置顶' : '置顶'}</button>
                         <button type="button" class="btn-arch quiet sm" data-action="arch-reject" data-id="${it.id}">删除</button>`
                      : ''
                }
              </div>
            </div>
          </div>`;
            }
          )
          .join('')
      : `<div class="empty-stage" style="padding:20px 10px"><h3>${isAdmin || leadMode ? (showPendingQueue ? '暂无待审核资料' : '暂无共享资料') : '你还没有发布过共享资料'}</h3><p>${isAdmin || leadMode ? '同学上传共享资料后传完即公开，主班委与项目负责人可置顶或管理。' : '在任意大库里可自由新建文件夹并直接上传资料。'}</p></div>`;

    reviewList.innerHTML = brokenAlertSectionHtml + shelfSectionHtml + adminShelvesHtml + rowsHtml;
  }

  function openArchiveDetail(id) {
    state.archDetailId = Number(id);
    state.archConfirmDelete = false;
    state.archVersionMode = false;
    $('#arch-detail-overlay').classList.remove('hidden');
    $('#spatial-stage').classList.add('receded');
    renderArchiveDetailFolio();
  }

  function closeArchiveDetail() {
    state.archDetailId = null;
    state.archConfirmDelete = false;
    state.archVersionMode = false;
    $('#arch-detail-overlay').classList.add('hidden');
    if (!state.detailRef && $('#member-overlay').classList.contains('hidden')) {
      $('#spatial-stage').classList.remove('receded');
    }
  }

  function renderArchiveDetailFolio() {
    if (!state.archDetailId) return;
    const item = state.archiveItems.find((x) => x.id === state.archDetailId);
    if (!item) {
      closeArchiveDetail();
      return;
    }
    const isAdmin = canManageItemChannels(item);
    const canEdit = item.scope === 'personal' ? item.created_by === state.user.id : isAdmin || item.created_by === state.user.id;
    const isPending = item.scope === 'class' && item.approval_status === 'pending';
    const ext = (item.file_name || '').split('.').pop()?.toLowerCase() || '';
    const isImage = ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext);
    const isPdf = ext === 'pdf';

    let contentBlock = '';
    if (item.item_type === 'file') {
      const fileUrl = `/api/archive/items/${item.id}/file`;
      contentBlock = `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:12px 14px;background:var(--paper);border:1px solid var(--line)">
          <div>
            <strong style="font-size:13.5px">${esc(item.file_name)}</strong>
            <div class="mono-xs" style="color:var(--ink-3);margin-top:2px">${formatBytes(item.file_size)} · 当前版本 v${item.version_num} · 下载/查看 ${item.download_count || 0} 次</div>
          </div>
          <a href="${fileUrl}?download=1" class="btn-arch solid sm" style="text-decoration:none">下载文件</a>
        </div>
        ${
          isPdf
            ? `<div class="arch-preview-frame-wrap"><iframe class="arch-preview-iframe" src="${fileUrl}?preview=1" title="${esc(item.file_name)}"></iframe></div>`
            : isImage
              ? `<div class="arch-preview-frame-wrap" style="padding:12px"><img class="arch-preview-img" src="${fileUrl}?preview=1" alt="${esc(item.file_name)}" /></div>`
              : `<div class="mono-xs" style="padding:12px 14px;border:1px dashed var(--line-2);color:var(--ink-2)">此文件格式（.${esc(ext)}）暂不支持浏览器内嵌预览，请点击上方「下载文件」在本地打开。</div>`
        }
      `;
    } else if (item.item_type === 'link') {
      const prov = PROVIDER_CN[item.link_provider] || '云盘链接';
      contentBlock = `
        <div class="arch-cloud-box">
          <div class="arch-cloud-row">
            <div>
              <span class="lbl signal-ink">${esc(prov)}${item.declared_size ? ` · 约 ${esc(item.declared_size)}` : ''}</span>
              <div class="mono-xs" style="color:var(--ink-2);margin-top:4px;word-break:break-all">${esc(item.external_url)}</div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              ${item.extract_code ? `<span class="arch-extract-code">提取码 <strong>${esc(item.extract_code)}</strong> <button type="button" class="btn-arch quiet sm" data-action="arch-copy-code" data-code="${esc(item.extract_code)}">复制</button></span>` : ''}
              <a href="${esc(item.external_url)}" target="_blank" rel="noopener noreferrer" class="btn-arch solid sm" style="text-decoration:none">前往网盘下载 →</a>
            </div>
          </div>
          <div class="arch-cloud-row" style="border-top:1px solid var(--line);padding-top:10px">
            <span class="mono-xs" style="color:var(--ink-3)">大文件存储在第三方云盘，不占用班级服务器带宽。</span>
            ${item.reported_by_me
              ? `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                   <span class="mono-xs signal-ink">✓ 你已反馈失效（已有 ${item.link_broken_count || 1} 人反馈）</span>
                   <button type="button" class="btn-arch quiet sm" data-action="arch-unreport-broken" data-id="${item.id}">取消反馈</button>
                 </div>`
              : `<button type="button" class="text-hover-btn signal-ink" data-action="arch-report-broken" data-id="${item.id}">⚠ 报告链接失效${item.link_broken_count > 0 ? `（已有 ${item.link_broken_count} 人反馈）` : ''}</button>`}
          </div>
        </div>
      `;
    } else if (item.item_type === 'bookmark') {
      contentBlock = `
        <div class="arch-cloud-box">
          <div class="arch-cloud-row">
            <div style="min-width:0;flex:1">
              <span class="lbl">常用官网 / 学习工具书签</span>
              <div class="mono-xs" style="color:var(--ink-2);margin-top:4px;word-break:break-all">${esc(item.external_url)}</div>
            </div>
            <a href="${esc(item.external_url)}" target="_blank" rel="noopener noreferrer" class="btn-arch solid sm" style="text-decoration:none">访问网站 →</a>
          </div>
        </div>
      `;
    }

    const noteHtml = item.body_md ? `<div class="arch-md-body">${renderMarkdownBasic(item.body_md)}</div>` : '';
    const defaultTplDate = toInputDT(addDays(new Date(), 30)).slice(0, 10);
    const tplHtml =
      item.template_milestones && item.template_milestones.length
        ? `
        <div class="arch-tpl-box">
          <div class="arch-cloud-row">
            <div>
              <span class="lbl signal-ink">TIMELINE TEMPLATE · 可一键导入</span>
              <h3 style="font-family:var(--font-display);font-size:18px;margin-top:2px">包含 ${item.template_milestones.length} 个里程碑节点</h3>
            </div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <input type="date" id="arch-tpl-date" class="field mono-field" value="${defaultTplDate}" style="width:auto" />
              <button type="button" class="btn-arch solid sm" data-action="arch-apply-tpl" data-id="${item.id}">一键导入个人待办</button>
            </div>
          </div>
          <ul class="arch-tpl-milestones">
            ${item.template_milestones
              .map(
                (m) => `<li><span class="arch-tpl-offset">${m.offset_days < 0 ? `提前 ${Math.abs(m.offset_days)} 天` : m.offset_days === 0 ? '当天' : `延后 ${m.offset_days} 天`}</span><span><strong>${esc(m.title)}</strong>${m.description ? ` — ${esc(m.description)}` : ''}</span></li>`
              )
              .join('')}
          </ul>
        </div>
      `
        : '';

    $('#arch-detail-folio').innerHTML = `
      <header class="folio-top-bar">
        <div class="folio-top-meta">
          <strong>ARCHIVE #${pad(item.id, 3)}</strong>
          <span style="color:var(--line-2)">/</span>
          <span class="folio-scope-chip ${item.scope === 'personal' ? 'per' : ''}">${item.scope === 'personal' ? '私人资料柜' : isPending ? '待审投稿' : '班级共享'}</span>
          <span class="arch-shelf-tag">${esc(item.shelf)} 柜</span>
          ${getItemChannels(item).map((ch) => `<button type="button" class="arch-meta-pill" data-action="arch-filter-ch" data-ch="${esc(ch)}" title="按「${esc(ch)}」筛选资料">${esc(ch)}</button>`).join('')}
        </div>
        <button type="button" class="sq-btn" data-action="close-arch-detail" aria-label="关闭资料详情">${SVG.close}</button>
      </header>

      <div class="folio-body">
        <div>
          <h1 class="folio-title">${esc(item.title)}</h1>
          <div class="folio-cd-exact">上传者 ${esc(item.creator_name)} · 更新于 ${esc((item.updated_at || '').replace('T', ' ').slice(0, 16))} · 版本 v${item.version_num}</div>
          ${(item.tags || []).length ? `<div class="arch-detail-tags">${item.tags.map((tg) => `<button type="button" class="arch-tag-pill" data-action="arch-filter-tag" data-tag="${esc(tg)}" title="按 #${esc(tg)} 筛选资料">#${esc(tg)}</button>`).join('')}</div>` : ''}
          ${item.summary ? `<p style="margin-top:10px;font-size:13.5px;color:var(--ink-2);line-height:1.65">${esc(item.summary)}</p>` : ''}
        </div>

        ${
          isPending && isAdmin
            ? `<div class="folio-priv-card" style="border-color:var(--signal);background:var(--signal-soft)">
                <span style="font-size:13px">${esc(item.creator_name)} 投稿至公共资料库，等待班委审核上架。</span>
                <div style="display:flex;gap:8px;flex-shrink:0">
                  <button type="button" class="btn-arch solid sm" data-action="arch-approve" data-id="${item.id}">通过并公开</button>
                  <button type="button" class="btn-arch quiet sm" data-action="arch-reject" data-id="${item.id}">驳回</button>
                </div>
              </div>`
            : ''
        }

        ${
          canEdit && item.link_broken_count > 0
            ? `<div class="folio-priv-card" style="border-color:var(--signal);background:var(--signal-soft);flex-wrap:wrap">
                <span style="font-size:13px"><strong class="signal-ink">⚠ 已有 ${item.link_broken_count} 位同学反馈此链接失效</strong> — 更新外链后会自动清除失效提示。</span>
                <div style="display:flex;gap:8px;flex-wrap:wrap;flex-shrink:0">
                  <button type="button" class="btn-arch solid sm" data-action="arch-edit" data-id="${item.id}">更新外链/提取码</button>
                  <button type="button" class="btn-arch quiet sm" data-action="arch-clear-broken" data-id="${item.id}">确认有效·清除提示</button>
                </div>
              </div>`
            : ''
        }

        ${contentBlock}
        ${tplHtml}
        ${noteHtml}

        <div>
          <div class="folio-sec-head">
            <h3>关联 DDL 任务</h3>
            <span class="lbl">点击直达任务详情</span>
          </div>
          ${
            (item.linked_tasks || []).length
              ? `<div style="display:flex;gap:8px;flex-wrap:wrap">
                  ${item.linked_tasks
                    .map(
                      (lt) => `<button type="button" class="arch-link-chip" data-action="jump-task-from-arch" data-kind="${lt.kind}" data-id="${lt.id}">
                        <i class="dia ${lt.kind === 'personal' ? 'solid sq' : 'solid'}" style="width:6px;height:6px"></i>
                        <span>${esc(lt.title)}</span>
                        <em style="font-style:normal;font-family:var(--font-mono)">${esc((lt.due_at || '').slice(5, 10))}</em>
                      </button>`
                    )
                    .join('')}
                </div>`
              : `<div class="mono-xs" style="color:var(--ink-3)">暂未关联具体 DDL，编辑资料或新建 DDL 时可随时挂接。</div>`
          }
        </div>

        <div>
          <div class="folio-sec-head">
            <h3>版本留痕 (${(item.versions || []).length})</h3>
            ${canEdit ? `<button type="button" class="btn-arch quiet sm" data-action="arch-toggle-ver-form">+ 上传新版本 / 修订</button>` : ''}
          </div>
          ${
            state.archVersionMode && canEdit
              ? `<div id="arch-ver-form" style="padding:14px;border:1px solid var(--ink);background:var(--paper);margin-bottom:12px;display:flex;flex-direction:column;gap:10px">
                  <input type="text" id="arch-ver-note" class="field" placeholder="本次修订说明（如：补充第 4 题官方解答 / 更新提取码）" />
                  ${
                    item.item_type === 'file'
                      ? `<input type="file" id="arch-ver-file" class="field" />`
                      : item.item_type === 'note'
                        ? `<textarea id="arch-ver-body" class="field" rows="4">${esc(item.body_md || '')}</textarea>`
                        : `<input type="url" id="arch-ver-url" class="field mono-field" value="${esc(item.external_url || '')}" placeholder="更新后的链接" />
                           <input type="text" id="arch-ver-code" class="field mono-field" value="${esc(item.extract_code || '')}" placeholder="提取码（可选）" />`
                  }
                  <div style="display:flex;gap:8px;justify-content:flex-end">
                    <button type="button" class="btn-arch quiet sm" data-action="arch-toggle-ver-form">取消</button>
                    <button type="button" class="btn-arch solid sm" data-action="arch-submit-ver" data-id="${item.id}">提交为 v${item.version_num + 1}</button>
                  </div>
                </div>`
              : ''
          }
          <div class="arch-ver-list">
            ${(item.versions || [])
              .map(
                (v) => `
              <div class="arch-ver-row">
                <div>
                  <strong>v${v.version_num}</strong> · <span>@${esc(v.uploader_name)}</span>
                  <span style="color:var(--ink-2);margin-left:6px">${esc(v.change_note || '更新')}</span>
                  <div class="mono-xs" style="color:var(--ink-3)">${esc((v.created_at || '').replace('T', ' ').slice(0, 16))}${v.file_name ? ` · ${esc(v.file_name)} (${formatBytes(v.file_size)})` : ''}</div>
                </div>
                ${v.file_name ? `<a href="/api/archive/items/${item.id}/file?version_id=${v.id}&download=1" class="btn-arch quiet sm" style="text-decoration:none">下载此版</a>` : ''}
              </div>`
              )
              .join('')}
          </div>
        </div>

        ${
          canEdit
            ? `<div class="folio-foot-crud">
                ${isAdmin && item.scope === 'class' ? `<button type="button" class="btn-arch quiet sm" data-action="arch-toggle-pin" data-id="${item.id}">${item.is_pinned ? '取消置顶' : '★ 置顶精品'}</button>` : ''}
                <button type="button" class="btn-arch quiet sm" data-action="arch-edit" data-id="${item.id}">${SVG.edit} 编辑信息与关联</button>
                <button type="button" class="btn-arch ${state.archConfirmDelete ? 'danger' : 'quiet'} sm" style="margin-left:auto" data-action="arch-delete" data-id="${item.id}">${SVG.trash} ${state.archConfirmDelete ? '再点一次确认删除' : '删除资料'}</button>
              </div>`
            : ''
        }
      </div>
    `;
  }

  function openArchiveComposer(opts = {}) {
    const isEdit = Boolean(opts.item);
    const it = opts.item;
    $('#arch-edit-id').value = isEdit ? it.id : '';
    $('#arch-uploaded-id').value = '';
    state.archUploadedFile = null;
    state.archUploading = false;

    state.archCompScope = isEdit ? it.scope : opts.scope || 'class';
    state.archCompType = isEdit ? it.item_type : opts.itemType || 'file';
    const approvedShelves = getApprovedShelves();
    state.archCompShelfId = isEdit
      ? it.shelf_id
      : opts.shelfId ||
        (state.archFilterShelfId !== 'all'
          ? Number(state.archFilterShelfId)
          : approvedShelves[0]?.id || null);
    state.archCompChannels = isEdit
      ? getItemChannels(it).slice(0, 2)
      : opts.channels && opts.channels.length
        ? opts.channels.slice(0, 2)
        : [opts.channel || '全体通用'];
    state.archCompFolderId = isEdit
      ? it.folder_id ? String(it.folder_id) : ''
      : opts.folderId
        ? String(opts.folderId)
        : state.archCompScope === 'personal' && state.archActivePrivFolderId
          ? String(state.archActivePrivFolderId)
          : state.archCompScope === 'class' && state.archActiveClassFolderId
            ? String(state.archActiveClassFolderId)
            : '';
    state.archCompLinkedTasks = isEdit ? (it.linked_tasks || []).map((x) => `${x.kind}:${x.id}`) : [];

    $('#arch-comp-scope-wrap').classList.toggle('hidden', isEdit);
    $('#arch-comp-type-wrap').classList.toggle('hidden', isEdit);
    $('#arch-comp-name').value = isEdit ? it.title : '';
    $('#arch-comp-tags').value = isEdit ? (it.tags || []).join(', ') : '';
    $('#arch-comp-url').value = isEdit ? it.external_url || '' : '';
    if ($('#arch-comp-provider')) $('#arch-comp-provider').value = isEdit ? it.link_provider || '' : '';
    $('#arch-comp-code').value = isEdit ? it.extract_code || '' : '';
    $('#arch-comp-size').value = isEdit ? it.declared_size || '' : '';
    $('#arch-comp-body').value = isEdit ? it.body_md || '' : '';
    $('#arch-comp-summary').value = isEdit ? it.summary || '' : '';
    $('#arch-file-input').value = '';
    $('#arch-dropzone-text').textContent = isEdit && it.file_name ? `当前文件：${it.file_name}（如需换文件请在详情页点上传新版本）` : '点击或拖拽文件到这里上传';
    $('#arch-upload-status').textContent = `支持 PDF、Word、PPT、Excel、Markdown、图片、压缩包（≤ ${state.archiveMaxUploadMb} MB）`;

    syncArchiveComposerUI(isEdit);
    $('#arch-comp-overlay').classList.remove('hidden');
    setTimeout(() => $('#arch-comp-name').focus(), 40);
  }

  function closeArchiveComposer() {
    $('#arch-comp-overlay').classList.add('hidden');
  }

  function syncArchiveComposerUI(isEdit = false) {
    $$('[data-arch-scope]').forEach((b) => b.classList.toggle('active', b.dataset.archScope === state.archCompScope));
    $$('[data-arch-type]').forEach((b) => b.classList.toggle('active', b.dataset.archType === state.archCompType));
    const shelves = getApprovedShelves();
    if (!shelves.some((s) => Number(s.id) === Number(state.archCompShelfId))) {
      state.archCompShelfId = shelves[0]?.id || null;
    }
    const shelfChips = $('#arch-comp-shelf-chips');
    if (shelfChips) {
      shelfChips.innerHTML = shelves.length
        ? shelves
            .map(
              (s) =>
                `<button type="button" class="chip-btn ${Number(state.archCompShelfId) === Number(s.id) ? 'active' : ''}" data-arch-comp-shelf-id="${s.id}">${esc(s.code)} ${esc(s.name)}</button>`
            )
            .join('')
        : `<span class="mono-xs" style="color:var(--ink-3)">暂无已启用大库</span>`;
    }

    const tp = state.archCompType;
    $('#arch-field-file').classList.toggle('hidden', isEdit || tp !== 'file');
    $('#arch-field-url').classList.toggle('hidden', tp !== 'link' && tp !== 'bookmark');
    $('#arch-field-cloud-extra').classList.toggle('hidden', tp !== 'link');
    $('#arch-field-note').classList.toggle('hidden', tp !== 'note');

    const chList = state.channels.map((c) => c.name);
    let selectedChs = (state.archCompChannels || []).filter((n) => chList.includes(n));
    if (!selectedChs.length) selectedChs = [chList[0] || '全体通用'];
    if (selectedChs.length > 1 && selectedChs.includes('全体通用')) {
      selectedChs = selectedChs.filter((n) => n !== '全体通用');
    }
    state.archCompChannels = selectedChs.slice(0, 2);
    const chCountEl = $('#arch-comp-ch-count');
    if (chCountEl) chCountEl.textContent = `已选 ${state.archCompChannels.length} / 2`;
    $('#arch-comp-channel-chips').innerHTML = chList
      .map((name) => `<button type="button" class="chip-btn ${state.archCompChannels.includes(name) ? 'active' : ''}" data-arch-comp-ch="${esc(name)}">${esc(name)}</button>`)
      .join('');

    const archQuickWrap = $('#arch-comp-quick-tags');
    if (archQuickWrap) {
      const curTags = ($('#arch-comp-tags')?.value || '')
        .split(/[,，\s]+/)
        .map((x) => x.replace(/^#/, '').trim())
        .filter(Boolean);
      archQuickWrap.innerHTML = ARCH_QUICK_TAGS.map(
        (tg) => `<button type="button" class="qtag-btn ${curTags.includes(tg) ? 'active' : ''}" data-arch-qtag="${esc(tg)}">#${esc(tg)}</button>`
      ).join('');
    }

    const folderSel = $('#arch-comp-folder');
    if (folderSel) {
      const fList = state.archiveFolders.filter((f) => f.scope === state.archCompScope);
      if (state.archCompFolderId && !fList.some((f) => String(f.id) === String(state.archCompFolderId))) {
        state.archCompFolderId = '';
      }
      folderSel.innerHTML = [
        `<option value="">不放入文件夹（根目录）</option>`,
        ...fList.map((f) => `<option value="${f.id}">${esc(getFolderFullPathName(f.id, fList) || f.name)} (@${esc(f.creator_name)})</option>`),
      ].join('');
      folderSel.value = state.archCompFolderId || '';
    }

    const linkCandidates =
      state.archCompScope === 'personal'
        ? allMergedMyTasks()
        : state.allClassTasks.filter((t) => t.approval_status === 'approved').map((t) => ({ ...t, kind: 'class' }));
    const linkSet = new Set(state.archCompLinkedTasks);
    $('#arch-comp-tasks-chips').innerHTML = linkCandidates.length
      ? linkCandidates
          .slice(0, 16)
          .map((t) => {
            const key = `${t.kind}:${t.id}`;
            return `<button type="button" class="chip-btn ${linkSet.has(key) ? 'active' : ''}" data-arch-link-task="${key}">${esc(t.title)}</button>`;
          })
          .join('')
      : `<span class="mono-xs" style="color:var(--ink-3)">暂无可关联的 DDL 任务</span>`;

    $('#arch-comp-eyebrow').textContent = isEdit ? 'EDIT ARCHIVE ENTRY' : state.archCompScope === 'personal' ? 'PERSONAL VAULT' : 'CLASS ARCHIVE';
    $('#arch-comp-title').textContent = isEdit ? '编辑资料条目' : state.archCompScope === 'personal' ? '存入私人资料柜' : '上传 / 收录班级资料';
    $('#arch-comp-submit-btn').textContent = isEdit ? '保存修改' : '确认收录资料';
  }

  async function uploadRawArchiveFile(file) {
    if (!file) return null;
    if (file.size > state.archiveMaxUploadMb * 1024 * 1024) {
      toast(`文件超出 ${state.archiveMaxUploadMb} MB 限制，请改用「网盘大文件卡」`, true);
      return null;
    }
    state.archUploading = true;
    $('#arch-dropzone-text').textContent = `正在上传：${file.name}…`;
    $('#arch-upload-status').textContent = `${formatBytes(file.size)} · 流式写入中`;
    try {
      const res = await fetch('/api/archive/upload', {
        method: 'POST',
        headers: {
          'X-File-Name': encodeURIComponent(file.name),
          'Content-Type': file.type || 'application/octet-stream',
        },
        body: file,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || '文件上传失败');
      state.archUploadedFile = json;
      $('#arch-uploaded-id').value = json.upload_id;
      $('#arch-dropzone-text').textContent = `✓ 已就绪：${json.file_name}`;
      $('#arch-upload-status').textContent = `${formatBytes(json.file_size)} · 上传成功`;
      if (!$('#arch-comp-name').value.trim()) {
        $('#arch-comp-name').value = json.file_name.replace(/\.[^.]+$/, '');
      }
      return json;
    } catch (err) {
      $('#arch-dropzone-text').textContent = '上传失败，请重试';
      $('#arch-upload-status').textContent = err.message;
      toast(err.message, true);
      return null;
    } finally {
      state.archUploading = false;
    }
  }

  // ==================== CLEAN LIGHT ARCHITECTURAL TASK DETAIL FOLIO ====================

  let detailReturnFocus = null;

  function openDetailFolio(kind, id) {
    // 打开任意待办详情即视为“已查看”，把新 DDL 提示的基线推进到此刻；刷新后不再重复提示
    if ((state.newDdlTasks || []).length) acknowledgeNewDdl();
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
    const isAdmin = canManageChannel(t.channel);
    const isPending = t.kind === 'class' && t.approval_status === 'pending';
    const canEdit = t.kind === 'personal' || isAdmin;
    const prio = t.effective_priority || 'medium';
    const subs = new Set(state.user.subscribed_channels || []);
    const chObj = state.channels.find((c) => c.name === t.channel);
    const channelOpts =
      t.kind === 'personal'
        ? [...new Set([...state.channels.map((c) => c.name), ...PERSONAL_EXTRA_CHANNELS])]
        : state.channels.map((c) => c.name).filter((cn) => canManageChannel(cn));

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
            <div class="folio-cd-exact">${fmtFullDue(t.due_at)} · ${t.kind === 'class' ? ((t.tags || []).includes('钉钉收录') ? '来源：钉钉群自动收录' : `发布人 ${esc(t.creator_name || '班委')}`) : '个人专属'}</div>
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
            <span style="font-size:13px">${(t.tags || []).includes('钉钉收录') ? '由钉钉群自动收录，等待班委审核。' : `${esc(t.creator_name || '同学')} 提议同步为全班公共 DDL，等待班委审核。`}</span>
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
            !isPending && !(isTeacher() && t.kind === 'class')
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
                        <span>发布默认：${PRIO_CN[t.default_priority]}（你的修改只影响自己）</span>
                        ${t.is_priority_overridden ? `<button type="button" style="color:var(--accent)" data-action="reset-prio" data-id="${t.id}">恢复默认</button>` : ''}
                      </div>`
                    : ''
                }
              </div>
            </div>
          `
              : !isPending && isTeacher() && t.kind === 'class'
                ? `
            <div class="folio-prop-row">
              <span class="lbl">全班进度</span>
              <div class="teacher-roster-drawer" style="margin-top:0">
                <div class="teacher-roster-row">
                  <span class="lbl signal-ink">待完成 (${(t.todo_members || []).length})：</span>
                  ${
                    (t.todo_members || []).length
                      ? t.todo_members.map((m) => `<span class="teacher-stu-chip todo">${esc(m.display_name)}</span>`).join('')
                      : `<span class="mono-xs" style="color:var(--ink-3)">全员均已完成</span>`
                  }
                  ${
                    (t.todo_members || []).length
                      ? `<button type="button" class="btn-arch quiet sm" style="margin-left:auto" data-action="teacher-copy-remind" data-id="${t.id}">复制催交名单</button>`
                      : ''
                  }
                </div>
                <div class="teacher-roster-row">
                  <span class="lbl">已完成 (${(t.done_members || []).length})：</span>
                  ${
                    (t.done_members || []).length
                      ? t.done_members.map((m) => `<span class="teacher-stu-chip done">${esc(m.display_name)}</span>`).join('')
                      : `<span class="mono-xs" style="color:var(--ink-3)">暂无同学提交</span>`
                  }
                </div>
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

        ${
          (t.linked_materials || []).length
            ? `
          <div>
            <div class="folio-sec-head">
              <h3>配套参考资料 (${t.linked_materials.length})</h3>
              <span class="lbl">点击直达资料库预览</span>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              ${t.linked_materials
                .map(
                  (m) => `<button type="button" class="arch-link-chip" data-action="open-archive-from-ddl" data-id="${m.id}">
                    <span class="arch-shelf-tag" style="min-width:18px;height:16px;font-size:10px">${esc(m.shelf)}</span>
                    <span>${esc(m.title)}</span>
                  </button>`
                )
                .join('')}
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
    state.compPrivate = isEdit && t.kind === 'personal' ? Boolean(t.is_private) : false;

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
    state.compLinkedMaterials = isEdit ? (t.linked_materials || []).map((m) => Number(m.id)) : [];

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

    const matHost = $('#comp-materials-chips');
    if (matHost) {
      const candidates = state.archiveItems.filter(
        (m) => (m.scope === 'class' && m.approval_status === 'approved') || (isPersonal && m.scope === 'personal')
      );
      const selected = new Set(state.compLinkedMaterials || []);
      matHost.innerHTML = candidates.length
        ? candidates
            .slice(0, 18)
            .map(
              (m) => `<button type="button" class="chip-btn ${selected.has(m.id) ? 'active' : ''}" data-comp-mat="${m.id}">[${esc(m.shelf)}] ${esc(m.title)}</button>`
            )
            .join('')
        : `<span class="mono-xs" style="color:var(--ink-3)">资料库暂无可用材料</span>`;
    }

    $('#composer-eyebrow').textContent = isEdit
      ? isRange ? 'EDIT TIME BLOCK' : 'EDIT DEADLINE CUTOFF'
      : isRange ? 'NEW TIME BLOCK' : 'NEW DEADLINE CUTOFF';

    if (!isEdit) {
      if (isPersonal) {
        $('#composer-title').textContent = isRange ? '新建个人时间区间' : '新建个人 DDL 截止线';
      } else {
        const prefix = isStaff() ? '发布班级公共' : '提议班级公共';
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
      ...(isStaff() ? [{ label: 'DDL 专区 · 05 班委中枢', hint: '5', run: () => setDdlLens('admin') }] : []),
      { label: '资料集合库 · 展厅馆藏', hint: 'II', run: () => setArchLens('spines') },
      { label: '资料集合库 · 科目抽屉', hint: 'II', run: () => setArchLens('channels') },
      { label: '资料集合库 · 私人柜与审稿', hint: 'II', run: () => setArchLens('vault') },
      { label: '资料集合库 · 上传 / 收录资料', hint: 'ARCHIVE', run: () => openArchiveComposer({ scope: 'class' }) },
      { label: '新建任务 / 提议公共 DDL', hint: 'N', run: () => openComposer({ scope: 'personal' }) },
      { label: '钉钉群消息智能收录', hint: 'INGEST', run: () => openDingTalkModal('parse') },
      { label: '重温新手交互式引导', hint: 'GUIDE', run: () => startOnboardingTour(true) },
      { label: `切换至${state.theme === 'day' ? '夜间模式' : '日间瓷白'}`, hint: 'THEME', run: () => applyTheme(state.theme === 'day' ? 'night' : 'day') },
    ];
    const matched = q
      ? [
          ...allMergedMyTasks()
            .filter((t) => `${t.title} ${t.channel} ${(t.tags || []).map((x) => `#${x}`).join(' ')}`.toLowerCase().includes(q))
            .slice(0, 6)
            .map((t) => {
              const cd = countdown(t.due_at);
              return {
                label: t.title,
                hint: t.status === 'done' ? '已完成' : `${cd.over ? '−' : ''}${cd.num}${cd.unit}`,
                hot: t.status === 'todo' && (cd.over || cd.urgent),
                run: () => openDetailFolio(t.kind, t.id),
              };
            }),
          ...state.archiveItems
            .filter((m) => `${m.title} ${m.summary} ${m.channel} ${(m.tags || []).map((x) => `#${x}`).join(' ')}`.toLowerCase().includes(q))
            .slice(0, 6)
            .map((m) => ({
              label: `[资料 ${m.shelf}] ${m.title}`,
              hint: m.scope === 'personal' ? '私人柜' : m.channel,
              hot: false,
              run: () => {
                setRealm('archive');
                openArchiveDetail(m.id);
              },
            })),
        ]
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
      title: '顶栏双域分离：DDL 专区 & 资料集合库',
      desc: '顶部将「I DDL 专区」与「II 资料集合库」彻底分开。切换上方大类时，底部导航栏会自动联动变成对应专区的专属子视图。',
      tip: '日常盯作业与排期留在 I DDL 专区；大学申请、AP学习等大库与私人资料柜在 II 资料集合库。',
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
    if (state.user && isStaff()) allowed.push('admin');
    let used = false;
    if (view && allowed.includes(view)) {
      setDdlLens(view);
      used = true;
    }
    if (p.get('new') === '1') {
      openComposer({ scope: 'personal' });
      used = true;
    }
    // 论坛注册成功页的“登录并绑定钉钉”会带 ?bind=dingtalk：登录回来直接打开绑定（已绑定就只打开个人弹层看状态）
    if (p.get('bind') === 'dingtalk' && state.dingtalkEnabled) {
      loadDingtalkBinding().then((b) => {
        if (b && !b.bound) openDingTalkBindFromNotice();
        else openSealPopover();
      });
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
    $('#fill-teacher-btn')?.addEventListener('click', () => {
      $('[data-auth-tab="login"]').click();
      $('#login-username').value = 'teacher';
      $('#login-password').value = 'teacher123';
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
        // 密码登录不经过 /api/auth/me，钉钉开关要由登录响应带上；否则 #pop-dt 要刷新后才出现
        if (res.dingtalk_enabled !== undefined) state.dingtalkEnabled = Boolean(res.dingtalk_enabled);
        state.dtBinding = null;
        state.newDdlTasks = [];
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
        if (res.dingtalk_enabled !== undefined) state.dingtalkEnabled = Boolean(res.dingtalk_enabled);
        state.dtBinding = null;
        state.newDdlTasks = [];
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
      beginDingTalkNameEntry();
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
    let quadCompactMode = window.matchMedia('(max-width: 780px)').matches;
    window.addEventListener('resize', () => {
      if (state.tourActive) renderTourStep();
      // 跨过 780px 断点时在「象限画布」与「四象限列表」之间切换
      const compact = window.matchMedia('(max-width: 780px)').matches;
      if (compact !== quadCompactMode) {
        quadCompactMode = compact;
        if (state.user && state.realm === 'ddl' && state.ddlLens === 'quad') renderQuadrantView();
      }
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
      state.dtBinding = null;
      state.newDdlTasks = [];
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
    $('#arch-ch-dd-menu')?.addEventListener('click', (e) => {
      const opt = e.target.closest('[data-dd-opt="archch"]');
      if (!opt) return;
      e.stopPropagation();
      state.archFilterChannel = opt.dataset.val || 'all';
      closeAllArchDD();
      renderArchiveGalleryView();
    });
    $$('[data-dd-opt]').forEach((opt) => {
      opt.addEventListener('click', (e) => {
        e.stopPropagation();
        const kind = opt.dataset.ddOpt;
        const val = opt.dataset.val;
        if (kind === 'source') state.fSource = val;
        else if (kind === 'prio') state.fPrio = val;
        else if (kind === 'sort') state.fSort = val;
        else if (kind === 'archtype') {
          state.archFilterType = val;
          closeAllArchDD();
          renderArchiveGalleryView();
          return;
        }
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
      if (state.realm === 'archive') {
        hideArchHoverTip();
        syncArchStackedShelves();
      }
    });
    document.addEventListener('mouseover', (e) => {
      const tipEl = e.target.closest('[data-tip-title]');
      if (tipEl) showArchHoverTip(tipEl);
    });
    document.addEventListener('mouseout', (e) => {
      const fromEl = e.target.closest('[data-tip-title]');
      if (!fromEl) return;
      const toEl = e.relatedTarget?.closest?.('[data-tip-title]');
      if (toEl !== fromEl) hideArchHoverTip();
    });
    document.addEventListener('focusin', (e) => {
      const tipEl = e.target.closest('[data-tip-title]');
      if (tipEl) showArchHoverTip(tipEl);
    });
    document.addEventListener('focusout', (e) => {
      if (e.target.closest('[data-tip-title]')) hideArchHoverTip();
    });
    document.addEventListener('scroll', hideArchHoverTip, true);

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
      const sid = b.dataset.shelfId;
      if (sid) state.archFilterShelfId = sid;
      state.archActiveClassFolderId = null;
      renderArchiveGalleryView();
    });

    $('#arch-shelf-tabs')?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-arch-shelf-id]');
      if (!b) return;
      state.archFilterShelfId = b.dataset.archShelfId;
      state.archActiveClassFolderId = null;
      if (state.archFilterShelfId !== 'all') {
        const shelves = getApprovedShelves();
        const idx = shelves.findIndex((s) => String(s.id) === String(state.archFilterShelfId));
        if (idx >= 0) state.archiveActive = idx;
      }
      renderArchiveGalleryView();
    });
    $('#arch-sub-btn')?.addEventListener('click', () => {
      state.archFilterSubOnly = !state.archFilterSubOnly;
      renderArchiveGalleryView();
    });
    $('#arch-search')?.addEventListener('input', (e) => {
      state.archFilterQuery = e.target.value;
      renderArchiveGalleryView();
    });

    $('#arch-new-btn')?.addEventListener('click', () => openArchiveComposer({ scope: 'class' }));
    $('#arch-new-folder-btn')?.addEventListener('click', () =>
      openArchiveFolderModal({ scope: 'class', parentId: state.archActiveClassFolderId || null })
    );
    $('#arch-priv-folder-btn')?.addEventListener('click', () =>
      openArchiveFolderModal({ scope: 'personal', parentId: state.archActivePrivFolderId || null })
    );
    $('#arch-ch-new-btn')?.addEventListener('click', () => openArchiveComposer({ scope: 'class' }));
    $('#arch-private-new-btn')?.addEventListener('click', () => openArchiveComposer({ scope: 'personal' }));
    $('#dock-arch-new-btn')?.addEventListener('click', () =>
      openArchiveComposer({ scope: state.archLens === 'vault' ? 'personal' : 'class' })
    );
    $('#arch-auto-approve-toggle')?.addEventListener('click', async () => {
      try {
        const res = await api('/api/admin/archive-settings', {
          method: 'PATCH',
          body: { archive_auto_approve: !state.archiveAutoApprove },
        });
        state.archiveAutoApprove = Boolean(res.archive_auto_approve);
        toast(state.archiveAutoApprove ? '已开启全员上传直接公开（无需先审）' : '已切换为班委审核后上架');
        await refreshAllData();
      } catch (err) {
        toast(err.message, true);
      }
    });

    // New Big Library (Shelf) Modal
    function openArchiveShelfModal() {
      const isAdmin = isStaff();
      $('#arch-shelf-name').value = '';
      $('#arch-shelf-en').value = '';
      $('#arch-shelf-desc').value = '';
      $('#arch-shelf-modal-title').textContent = isAdmin ? '新建资料大库' : '申请新建资料大库';
      $('#arch-shelf-submit-btn').textContent = isAdmin ? '立即创建大库' : '提交申请';
      $('#arch-shelf-policy-tip').textContent = isAdmin
        ? '你是班委管理员，创建的大库将立即对外启用；同学可在库内自由创建文件夹与上传资料。'
        : '建立新的顶层资料大库需要经过班委同意；提交后将在「03 私人与审稿」等待班委确认。';
      $('#arch-shelf-overlay').classList.remove('hidden');
      setTimeout(() => $('#arch-shelf-name').focus(), 40);
    }
    function closeArchiveShelfModal() {
      $('#arch-shelf-overlay')?.classList.add('hidden');
    }
    window._openArchiveShelfModal = openArchiveShelfModal;
    window._closeArchiveShelfModal = closeArchiveShelfModal;
    $('#arch-new-shelf-btn')?.addEventListener('click', openArchiveShelfModal);
    $('#arch-shelf-backdrop')?.addEventListener('click', closeArchiveShelfModal);
    $('#arch-shelf-close-btn')?.addEventListener('click', closeArchiveShelfModal);
    $('#arch-shelf-cancel-btn')?.addEventListener('click', closeArchiveShelfModal);
    $('#arch-shelf-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        name: $('#arch-shelf-name').value.trim(),
        en_label: $('#arch-shelf-en').value.trim(),
        description: $('#arch-shelf-desc').value.trim(),
      };
      if (!payload.name) return toast('请填写大库名称', true);
      try {
        const res = await api('/api/archive/shelves', { method: 'POST', body: payload });
        toast(res.message || '操作成功');
        closeArchiveShelfModal();
        await refreshAllData();
      } catch (err) {
        toast(err.message, true);
      }
    });

    // Folder Modal
    function renderFolderShelfPicker() {
      const wrap = $('#arch-folder-shelf-wrap');
      const chips = $('#arch-folder-shelf-chips');
      const parentVal = $('#arch-folder-parent-id')?.value;
      const show = state.archFolderScope === 'class' && !parentVal;
      if (wrap) wrap.classList.toggle('hidden', !show);
      if (!show || !chips) return;
      const shelves = getApprovedShelves();
      if (!shelves.some((s) => Number(s.id) === Number(state.archFolderShelfId))) {
        state.archFolderShelfId = shelves[0]?.id || null;
      }
      chips.innerHTML = shelves
        .map(
          (s) =>
            `<button type="button" class="chip-btn ${Number(state.archFolderShelfId) === Number(s.id) ? 'active' : ''}" data-folder-shelf-id="${s.id}">${esc(s.code)} ${esc(s.name)}</button>`
        )
        .join('');
    }
    function openArchiveFolderModal(opts = {}) {
      const f = opts.folder;
      const isEdit = Boolean(f);
      const parentId = isEdit ? (f.parent_id || null) : (opts.parentId || null);
      $('#arch-folder-edit-id').value = isEdit ? f.id : '';
      $('#arch-folder-parent-id').value = parentId ? String(parentId) : '';
      state.archFolderScope = isEdit ? f.scope : opts.scope || 'class';
      const approvedShelves = getApprovedShelves();
      state.archFolderShelfId = isEdit
        ? f.shelf_id
        : opts.shelfId ||
          (state.archFilterShelfId !== 'all' ? Number(state.archFilterShelfId) : approvedShelves[0]?.id || null);
      $('#arch-folder-scope-wrap').classList.toggle('hidden', isEdit || Boolean(parentId));
      $$('[data-folder-scope]').forEach((b) => b.classList.toggle('active', b.dataset.folderScope === state.archFolderScope));
      const hintEl = $('#arch-folder-parent-hint');
      if (hintEl) {
        if (parentId && !isEdit) {
          const pathStr = getFolderFullPathName(parentId, state.archiveFolders);
          hintEl.textContent = `上级目录：${pathStr || '当前文件夹'}`;
          hintEl.classList.remove('hidden');
        } else {
          hintEl.classList.add('hidden');
        }
      }
      renderFolderShelfPicker();
      $('#arch-folder-name').value = isEdit ? f.name : '';
      $('#arch-folder-desc').value = isEdit ? f.description || '' : '';
      $('#arch-folder-modal-title').textContent = isEdit
        ? '重命名文件夹'
        : parentId
          ? '新建子文件夹'
          : state.archFolderScope === 'personal'
            ? '新建私人文件夹'
            : '新建共享文件夹';
      $('#arch-folder-submit-btn').textContent = isEdit ? '保存修改' : '创建文件夹';
      $('#arch-folder-overlay').classList.remove('hidden');
      setTimeout(() => $('#arch-folder-name').focus(), 40);
    }
    function closeArchiveFolderModal() {
      $('#arch-folder-overlay')?.classList.add('hidden');
    }
    window._openArchiveFolderModal = openArchiveFolderModal;
    window._closeArchiveFolderModal = closeArchiveFolderModal;
    $('#arch-folder-backdrop')?.addEventListener('click', closeArchiveFolderModal);
    $('#arch-folder-close-btn')?.addEventListener('click', closeArchiveFolderModal);
    $('#arch-folder-cancel-btn')?.addEventListener('click', closeArchiveFolderModal);
    $('#arch-folder-shelf-chips')?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-folder-shelf-id]');
      if (!b) return;
      state.archFolderShelfId = Number(b.dataset.folderShelfId);
      renderFolderShelfPicker();
    });
    $$('[data-folder-scope]').forEach((b) =>
      b.addEventListener('click', () => {
        state.archFolderScope = b.dataset.folderScope;
        $$('[data-folder-scope]').forEach((x) => x.classList.toggle('active', x.dataset.folderScope === state.archFolderScope));
        $('#arch-folder-modal-title').textContent = state.archFolderScope === 'personal' ? '新建私人文件夹' : '新建共享文件夹';
        renderFolderShelfPicker();
      })
    );
    $('#arch-folder-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const editId = $('#arch-folder-edit-id').value;
      const parentVal = $('#arch-folder-parent-id')?.value;
      const payload = {
        name: $('#arch-folder-name').value.trim(),
        description: $('#arch-folder-desc').value.trim(),
        scope: state.archFolderScope,
        shelf_id: state.archFolderScope === 'class' ? Number(state.archFolderShelfId) || null : null,
        parent_id: parentVal ? Number(parentVal) : null,
      };
      if (!payload.name) return toast('请填写文件夹名称', true);
      try {
        if (editId) {
          await api(`/api/archive/folders/${editId}`, { method: 'PATCH', body: payload });
          toast('文件夹已更新');
        } else {
          const res = await api('/api/archive/folders', { method: 'POST', body: payload });
          if (state.archFolderScope === 'personal') state.archActivePrivFolderId = res.id;
          else state.archActiveClassFolderId = res.id;
          toast(res.message || '文件夹已创建');
        }
        closeArchiveFolderModal();
        await refreshAllData();
      } catch (err) {
        toast(err.message, true);
      }
    });

    // Archive Detail & Composer Overlays
    $('#arch-detail-backdrop')?.addEventListener('click', closeArchiveDetail);
    $('#arch-comp-backdrop')?.addEventListener('click', closeArchiveComposer);
    $('#arch-comp-close-btn')?.addEventListener('click', closeArchiveComposer);
    $('#arch-comp-cancel-btn')?.addEventListener('click', closeArchiveComposer);

    $$('[data-arch-scope]').forEach((b) =>
      b.addEventListener('click', () => {
        state.archCompScope = b.dataset.archScope;
        syncArchiveComposerUI(Boolean($('#arch-edit-id').value));
      })
    );
    $$('[data-arch-type]').forEach((b) =>
      b.addEventListener('click', () => {
        state.archCompType = b.dataset.archType;
        syncArchiveComposerUI(Boolean($('#arch-edit-id').value));
      })
    );
    $('#arch-comp-shelf-chips')?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-arch-comp-shelf-id]');
      if (!b) return;
      state.archCompShelfId = Number(b.dataset.archCompShelfId);
      syncArchiveComposerUI(Boolean($('#arch-edit-id').value));
    });
    $('#arch-comp-channel-chips')?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-arch-comp-ch]');
      if (!b) return;
      const ch = b.dataset.archCompCh;
      let cur = Array.isArray(state.archCompChannels) ? [...state.archCompChannels] : ['全体通用'];
      if (ch === '全体通用') {
        cur = ['全体通用'];
      } else {
        cur = cur.filter((x) => x !== '全体通用');
        if (cur.includes(ch)) {
          cur = cur.filter((x) => x !== ch);
          if (!cur.length) cur = ['全体通用'];
        } else if (cur.length >= 2) {
          toast('每份资料最多选择 2 个学科频道，请先点掉一个再换选', true);
          return;
        } else {
          cur.push(ch);
        }
      }
      state.archCompChannels = cur;
      syncArchiveComposerUI(Boolean($('#arch-edit-id').value));
    });
    $('#arch-comp-quick-tags')?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-arch-qtag]');
      if (!b) return;
      const tg = b.dataset.archQtag;
      const inp = $('#arch-comp-tags');
      if (!inp) return;
      const cur = inp.value
        .split(/[,，\s]+/)
        .map((x) => x.replace(/^#/, '').trim())
        .filter(Boolean);
      const next = cur.includes(tg) ? cur.filter((x) => x !== tg) : [...cur, tg];
      inp.value = next.join(', ');
      syncArchiveComposerUI(Boolean($('#arch-edit-id').value));
    });
    $('#arch-comp-tags')?.addEventListener('input', () => {
      const archQuickWrap = $('#arch-comp-quick-tags');
      if (!archQuickWrap) return;
      const cur = ($('#arch-comp-tags')?.value || '')
        .split(/[,，\s]+/)
        .map((x) => x.replace(/^#/, '').trim())
        .filter(Boolean);
      archQuickWrap.querySelectorAll('[data-arch-qtag]').forEach((btn) => {
        btn.classList.toggle('active', cur.includes(btn.dataset.archQtag));
      });
    });
    $('#arch-comp-tasks-chips')?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-arch-link-task]');
      if (!b) return;
      const key = b.dataset.archLinkTask;
      const set = new Set(state.archCompLinkedTasks || []);
      if (set.has(key)) set.delete(key);
      else set.add(key);
      state.archCompLinkedTasks = Array.from(set);
      syncArchiveComposerUI(Boolean($('#arch-edit-id').value));
    });

    const dz = $('#arch-dropzone');
    const fileInp = $('#arch-file-input');
    if (fileInp) {
      fileInp.addEventListener('change', () => {
        if (fileInp.files && fileInp.files[0]) uploadRawArchiveFile(fileInp.files[0]);
      });
    }
    if (dz) {
      dz.addEventListener('dragover', (e) => {
        e.preventDefault();
        dz.classList.add('drag');
      });
      dz.addEventListener('dragleave', () => dz.classList.remove('drag'));
      dz.addEventListener('drop', (e) => {
        e.preventDefault();
        dz.classList.remove('drag');
        if (e.dataTransfer?.files?.[0]) uploadRawArchiveFile(e.dataTransfer.files[0]);
      });
    }

    $('#arch-comp-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (state.archUploading) return toast('文件正在上传中，请稍候…', true);
      const editId = $('#arch-edit-id').value;
      const tp = state.archCompType;
      const linkedTasks = (state.archCompLinkedTasks || []).map((k) => {
        const [kind, id] = k.split(':');
        return { kind, id: Number(id) };
      });
      const folderVal = $('#arch-comp-folder')?.value || '';
      const selectedChs = (state.archCompChannels && state.archCompChannels.length) ? state.archCompChannels.slice(0, 2) : ['全体通用'];
      const payload = {
        title: $('#arch-comp-name').value.trim(),
        summary: $('#arch-comp-summary').value.trim(),
        shelf_id: Number(state.archCompShelfId) || null,
        channel: selectedChs[0],
        channels: selectedChs,
        folder_id: folderVal ? Number(folderVal) : null,
        tags: $('#arch-comp-tags').value.trim(),
        linked_tasks: linkedTasks,
      };
      if (!payload.title) return toast('请填写资料标题', true);

      if (!editId) {
        payload.scope = state.archCompScope;
        payload.item_type = tp;
        payload.is_private = state.archCompScope === 'personal';
        if (tp === 'file') {
          const uid = $('#arch-uploaded-id').value;
          if (!uid) return toast('请先选择并上传一个文件', true);
          payload.upload_id = uid;
        }
      }
      if (tp === 'link' || tp === 'bookmark') {
        payload.external_url = $('#arch-comp-url').value.trim();
        if (!payload.external_url) return toast('请填写有效的 http(s) 网址链接', true);
        if (tp === 'link') {
          payload.link_provider = $('#arch-comp-provider')?.value || '';
          payload.extract_code = $('#arch-comp-code').value.trim();
          payload.declared_size = $('#arch-comp-size').value.trim();
        }
      }
      if (tp === 'note') {
        payload.body_md = $('#arch-comp-body').value.trim();
        if (!editId && !payload.body_md) return toast('请填写攻略或笔记正文', true);
      }

      try {
        if (editId) {
          await api(`/api/archive/${editId}`, { method: 'PATCH', body: payload });
          toast('资料条目已更新');
        } else {
          const res = await api('/api/archive', { method: 'POST', body: payload });
          toast(res.message || '资料已收录');
        }
        closeArchiveComposer();
        await refreshAllData();
      } catch (err) {
        toast(err.message, true);
      }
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
    $('#comp-materials-chips')?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-comp-mat]');
      if (!b) return;
      const mid = Number(b.dataset.compMat);
      const set = new Set(state.compLinkedMaterials || []);
      if (set.has(mid)) set.delete(mid);
      else set.add(mid);
      state.compLinkedMaterials = Array.from(set);
      syncComposerUI(Boolean($('#comp-edit-id').value));
    });

    $('#composer-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (state.compSubmitting) return;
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
        linked_material_ids: state.compLinkedMaterials || [],
      };
      if (!payload.title || !payload.due_at) return toast('请填写标题和时间', true);
      if (isRange && !payload.start_at) return toast('请选择时间区间的开始时间', true);
      if (isRange && parseDue(payload.start_at) >= parseDue(payload.due_at)) {
        return toast('时间区间的结束时间必须晚于开始时间', true);
      }
      state.compSubmitting = true;
      const submitBtn = $('#composer-submit-btn');
      const prevBtnText = submitBtn ? submitBtn.textContent : '';
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = '提交中…';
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
            isStaff()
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
      } finally {
        state.compSubmitting = false;
        if (submitBtn) {
          submitBtn.disabled = false;
          if (prevBtnText) submitBtn.textContent = prevBtnText;
        }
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

      // 公共广场「提议队列」：勾选 / 全选（批量通过、批量驳回在下面的 data-action 分支里）
      const propCb = e.target.closest('.plaza-prop-cb');
      if (propCb) {
        const id = Number(propCb.dataset.id);
        if (propCb.checked) state.plazaSelectedProposals.add(id);
        else state.plazaSelectedProposals.delete(id);
        renderPlazaView();
        return;
      }
      const selectAllCb = e.target.closest('#plaza-select-all');
      if (selectAllCb) {
        const ids = state.allClassTasks
          .filter((t) => t.approval_status === 'pending' && canManageChannel(t.channel))
          .map((t) => t.id);
        if (selectAllCb.checked) ids.forEach((id) => state.plazaSelectedProposals.add(id));
        else ids.forEach((id) => state.plazaSelectedProposals.delete(id));
        renderPlazaView();
        return;
      }

      const actEl = e.target.closest('[data-action]');
      if (!actEl) return;
      const act = actEl.dataset.action;

      if (act === 'open-detail') {
        if (e.target.closest('[data-stop-card]') && actEl.classList.contains('teacher-class-card')) return;
        e.stopPropagation();
        openDetailFolio(actEl.dataset.kind, actEl.dataset.id);
      } else if (act === 'ack-new-ddl') {
        e.stopPropagation();
        acknowledgeNewDdl();
      } else if (act === 'open-dt-bind') {
        e.stopPropagation();
        openDingTalkBindFromNotice();
      } else if (act === 'dismiss-dt-nudge') {
        e.stopPropagation();
        dismissDtNudge();
      } else if (act === 'teacher-toggle-roster') {
        e.stopPropagation();
        const tid = Number(actEl.dataset.id);
        if (state.teacherOpenProgress.has(tid)) state.teacherOpenProgress.delete(tid);
        else state.teacherOpenProgress.add(tid);
        renderTodoHorizonView();
      } else if (act === 'teacher-copy-remind') {
        e.stopPropagation();
        const t = findTask('class', actEl.dataset.id);
        if (!t) return;
        const names = (t.todo_members || []).map((m) => `@${m.display_name}`).join(' ');
        const msg = names
          ? `【DDL 提醒】${t.title} 将于 ${fmtFullDue(t.due_at)} 截止，目前待提交同学：${names}`
          : `【DDL 提醒】${t.title} 已全员提交完成！`;
        try {
          await navigator.clipboard.writeText(msg);
          toast('已复制未完成催交名单，可直接粘贴到钉钉群');
        } catch {
          toast(msg);
        }
      } else if (act === 'teacher-new-personal') {
        e.stopPropagation();
        openComposer({ scope: 'personal' });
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
      } else if (act === 'batch-approve-proposals' || act === 'batch-reject-proposals') {
        e.stopPropagation();
        const approve = act === 'batch-approve-proposals';
        const ids = state.allClassTasks
          .filter((t) => t.approval_status === 'pending' && canManageChannel(t.channel) && state.plazaSelectedProposals.has(t.id))
          .map((t) => t.id);
        if (!ids.length) {
          toast('请先勾选要处理的待审提议', true);
          return;
        }
        if (!approve && !window.confirm(`确定驳回并删除选中的 ${ids.length} 条提议吗？`)) return;
        const failed = [];
        for (const id of ids) {
          try {
            await api(
              `/api/class-tasks/${id}`,
              approve ? { method: 'PATCH', body: { approval_status: 'approved' } } : { method: 'DELETE' }
            );
          } catch (err) {
            failed.push(id);
          }
        }
        state.plazaSelectedProposals = new Set(failed);
        const okCount = ids.length - failed.length;
        toast(
          failed.length
            ? `${approve ? '已通过' : '已驳回'} ${okCount} 条，${failed.length} 条失败（已保留勾选，可重试）`
            : `${approve ? '已通过' : '已驳回'} ${okCount} 条提议`
        );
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
      } else if (act === 'admin-toggle-role' || act === 'admin-set-role') {
        const nextRole = actEl.dataset.role;
        await api(`/api/admin/users/${actEl.dataset.id}/role`, { method: 'PATCH', body: { role: nextRole } });
        toast(
          nextRole === 'lead'
            ? '已设为「项目负责人」，请在下方勾选他负责的项目/频道'
            : `已将成员身份切换为「${roleLabel(nextRole)}」`
        );
        await refreshAllData();
        loadAndRenderAdminStudio();
      } else if (act === 'admin-toggle-lead-ch') {
        const uid = Number(actEl.dataset.id);
        const ch = actEl.dataset.ch;
        const member = (state.adminMembers || []).find((m) => m.id === uid);
        const cur = new Set(member?.managed_channels || []);
        if (cur.has(ch)) cur.delete(ch);
        else cur.add(ch);
        await api(`/api/admin/users/${uid}/role`, {
          method: 'PATCH',
          body: { role: 'lead', managed_channels: Array.from(cur) },
        });
        toast(`已更新 ${member?.display_name || '负责人'} 的负责项目`);
        await refreshAllData();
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
      } else if (act === 'open-archive-item') {
        openArchiveDetail(Number(actEl.dataset.id));
      } else if (act === 'open-archive-from-ddl') {
        const mid = Number(actEl.dataset.id);
        closeDetailFolio();
        setRealm('archive');
        openArchiveDetail(mid);
      } else if (act === 'close-arch-detail') {
        closeArchiveDetail();
      } else if (act === 'arch-filter-ch') {
        const ch = actEl.dataset.ch || 'all';
        closeArchiveDetail();
        state.archFilterChannel = ch;
        state.archActiveClassFolderId = null;
        setArchLens('spines');
        toast(`已按学科「${ch}」筛选资料`);
      } else if (act === 'arch-filter-tag') {
        const tg = actEl.dataset.tag || '';
        closeArchiveDetail();
        state.archFilterQuery = `#${tg}`;
        const inp = $('#arch-search');
        if (inp) inp.value = `#${tg}`;
        state.archActiveClassFolderId = null;
        setArchLens('spines');
        toast(`已按标签 #${tg} 筛选资料`);
      } else if (act === 'arch-new-in-ch') {
        openArchiveComposer({ scope: 'class', channel: actEl.dataset.ch });
      } else if (act === 'arch-copy-code') {
        try {
          await navigator.clipboard.writeText(actEl.dataset.code || '');
          toast(`已复制提取码：${actEl.dataset.code}`);
        } catch {
          toast(`提取码：${actEl.dataset.code}`);
        }
      } else if (act === 'arch-report-broken') {
        actEl.disabled = true;
        const itemId = Number(actEl.dataset.id);
        const res = await api(`/api/archive/${itemId}/report-broken`, { method: 'POST', body: {} });
        toast(res.already_reported ? '你已反馈过该链接失效，无需重复提交' : '已记录失效反馈，班委与上传者将看到提醒');
        await refreshAllData();
        openArchiveDetail(itemId);
      } else if (act === 'arch-unreport-broken') {
        actEl.disabled = true;
        const itemId = Number(actEl.dataset.id);
        await api(`/api/archive/${itemId}/report-broken`, { method: 'DELETE' });
        toast('已取消失效反馈');
        await refreshAllData();
        openArchiveDetail(itemId);
      } else if (act === 'arch-clear-broken') {
        actEl.disabled = true;
        const itemId = Number(actEl.dataset.id);
        await api(`/api/archive/${itemId}`, { method: 'PATCH', body: { clear_broken_reports: true } });
        toast('已清除该条资料的失效反馈提醒');
        await refreshAllData();
        if (state.archDetailId === itemId) openArchiveDetail(itemId);
      } else if (act === 'arch-go-vault') {
        setArchLens('vault');
      } else if (act === 'arch-apply-tpl') {
        const dtVal = $('#arch-tpl-date')?.value;
        if (!dtVal) return toast('请先选择目标基准日期', true);
        try {
          const res = await api(`/api/archive/${actEl.dataset.id}/apply-template`, {
            method: 'POST',
            body: { target_date: dtVal },
          });
          toast(`已生成 ${res.created_count} 条个人 DDL 至「01 刻线待办」`);
          closeArchiveDetail();
          await refreshAllData();
          setDdlLens('todo');
        } catch (err) {
          toast(err.message, true);
        }
      } else if (act === 'arch-approve') {
        await api(`/api/archive/${actEl.dataset.id}`, { method: 'PATCH', body: { approval_status: 'approved' } });
        toast('已审核通过并上架到班级资料库');
        await refreshAllData();
      } else if (act === 'arch-reject') {
        await api(`/api/archive/${actEl.dataset.id}`, { method: 'DELETE' });
        if (state.archDetailId === Number(actEl.dataset.id)) closeArchiveDetail();
        toast('已驳回并移除该投稿');
        await refreshAllData();
      } else if (act === 'arch-toggle-pin') {
        const item = state.archiveItems.find((x) => x.id === Number(actEl.dataset.id));
        if (!item) return;
        await api(`/api/archive/${item.id}`, { method: 'PATCH', body: { is_pinned: !item.is_pinned } });
        toast(item.is_pinned ? '已取消置顶' : '已置顶为精品资料');
        await refreshAllData();
      } else if (act === 'arch-edit') {
        const item = state.archiveItems.find((x) => x.id === Number(actEl.dataset.id));
        if (item) openArchiveComposer({ item });
      } else if (act === 'arch-delete') {
        if (!state.archConfirmDelete) {
          state.archConfirmDelete = true;
          renderArchiveDetailFolio();
          return;
        }
        await api(`/api/archive/${actEl.dataset.id}`, { method: 'DELETE' });
        closeArchiveDetail();
        toast('资料已删除');
        await refreshAllData();
      } else if (act === 'arch-toggle-ver-form') {
        state.archVersionMode = !state.archVersionMode;
        renderArchiveDetailFolio();
      } else if (act === 'arch-submit-ver') {
        const item = state.archiveItems.find((x) => x.id === Number(actEl.dataset.id));
        if (!item) return;
        const changeNote = $('#arch-ver-note')?.value.trim() || '';
        const body = { change_note: changeNote };
        try {
          if (item.item_type === 'file') {
            const f = $('#arch-ver-file')?.files?.[0];
            if (!f) return toast('请选择要上传的新版本文件', true);
            const receipt = await uploadRawArchiveFile(f);
            if (!receipt) return;
            body.upload_id = receipt.upload_id;
          } else if (item.item_type === 'note') {
            body.body_md = $('#arch-ver-body')?.value.trim() || '';
            if (!body.body_md) return toast('修订正文不能为空', true);
          } else {
            body.external_url = $('#arch-ver-url')?.value.trim() || '';
            body.extract_code = $('#arch-ver-code')?.value.trim() || '';
            if (!body.external_url) return toast('请输入更新后的链接', true);
          }
          const res = await api(`/api/archive/${item.id}/versions`, { method: 'POST', body });
          state.archVersionMode = false;
          toast(`已发布修订版本 v${res.version_num}`);
          await refreshAllData();
        } catch (err) {
          toast(err.message, true);
        }
      } else if (act === 'jump-task-from-arch') {
        const kind = actEl.dataset.kind;
        const tid = Number(actEl.dataset.id);
        closeArchiveDetail();
        setRealm('ddl');
        openDetailFolio(kind, tid);
      } else if (act === 'arch-view-mode') {
        const mode = actEl.dataset.mode === 'ledger' ? 'ledger' : 'spines';
        if (actEl.dataset.scope === 'personal') {
          state.archPrivBrowseMode = mode;
          localStorage.setItem('meridian_arch_priv_browse_mode', mode);
          renderArchiveVaultView();
        } else {
          state.archBrowseMode = mode;
          localStorage.setItem('meridian_arch_browse_mode', mode);
          renderArchiveGalleryView();
        }
      } else if (act === 'arch-open-folder') {
        const fid = Number(actEl.dataset.id);
        if (actEl.dataset.scope === 'personal') {
          state.archActivePrivFolderId = fid;
          renderArchiveVaultView();
        } else {
          state.archActiveClassFolderId = fid;
          renderArchiveGalleryView();
        }
      } else if (act === 'arch-close-folder') {
        if (actEl.dataset.scope === 'personal') {
          state.archActivePrivFolderId = null;
          renderArchiveVaultView();
        } else {
          state.archActiveClassFolderId = null;
          renderArchiveGalleryView();
        }
      } else if (act === 'arch-new-subfolder') {
        if (window._openArchiveFolderModal) {
          window._openArchiveFolderModal({
            scope: actEl.dataset.scope || 'class',
            parentId: Number(actEl.dataset.parentId),
          });
        }
      } else if (act === 'arch-new-in-folder') {
        openArchiveComposer({ scope: actEl.dataset.scope || 'class', folderId: Number(actEl.dataset.fid) });
      } else if (act === 'arch-rename-folder') {
        const f = state.archiveFolders.find((x) => x.id === Number(actEl.dataset.id));
        if (f && window._openArchiveFolderModal) window._openArchiveFolderModal({ folder: f });
      } else if (act === 'arch-delete-folder') {
        const fid = Number(actEl.dataset.id);
        const f = state.archiveFolders.find((x) => x.id === fid);
        if (!f || !window.confirm(`删除文件夹「${f.name}」？（文件夹内的资料不会被删除，将回到根目录）`)) return;
        await api(`/api/archive/folders/${fid}`, { method: 'DELETE' });
        if (state.archActiveClassFolderId === fid) state.archActiveClassFolderId = null;
        if (state.archActivePrivFolderId === fid) state.archActivePrivFolderId = null;
        toast('文件夹已移除');
        await refreshAllData();
      } else if (act === 'arch-open-new-shelf') {
        window._openArchiveShelfModal?.();
      } else if (act === 'arch-approve-shelf') {
        await api(`/api/archive/shelves/${actEl.dataset.id}`, { method: 'PATCH', body: { approval_status: 'approved' } });
        toast('已同意建立该资料大库并生效');
        await refreshAllData();
      } else if (act === 'arch-delete-shelf') {
        const sname = actEl.dataset.name;
        if (sname && !window.confirm(`确定删除大库「${sname}」？（库内资料不会被删掉，但需重新归类大库）`)) return;
        await api(`/api/archive/shelves/${actEl.dataset.id}`, { method: 'DELETE' });
        toast(sname ? `已删除大库「${sname}」` : '已驳回/撤回建库申请');
        await refreshAllData();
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
        else if (!$('#arch-shelf-overlay')?.classList.contains('hidden')) window._closeArchiveShelfModal?.();
        else if (!$('#arch-folder-overlay')?.classList.contains('hidden')) window._closeArchiveFolderModal?.();
        else if (!$('#arch-comp-overlay').classList.contains('hidden')) closeArchiveComposer();
        else if (!$('#composer-overlay').classList.contains('hidden')) closeComposer();
        else if (!$('#member-overlay').classList.contains('hidden')) closeMemberFolio();
        else if (state.archDetailId) closeArchiveDetail();
        else if (state.detailRef) closeDetailFolio();
        else closeSeal();
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey || state.paletteOpen || !$('#composer-overlay').classList.contains('hidden') || !$('#arch-comp-overlay').classList.contains('hidden') || !$('#arch-folder-overlay')?.classList.contains('hidden') || !$('#arch-shelf-overlay')?.classList.contains('hidden') || !$('#dingtalk-overlay').classList.contains('hidden')) return;
      if (state.realm === 'ddl') {
        if (e.key === '1') setDdlLens('todo');
        else if (e.key === '2') setDdlLens('quad');
        else if (e.key === '3') setDdlLens('plaza');
        else if (e.key === '4') setDdlLens('cal');
        else if (e.key === '5' && isStaff()) setDdlLens('admin');
        else if (e.key === 'n' || e.key === 'N') {
          e.preventDefault();
          openComposer({ scope: state.ddlLens === 'plaza' ? 'class' : 'personal' });
        }
      } else if (state.realm === 'archive') {
        if (e.key === '1') setArchLens('spines');
        else if (e.key === '2') setArchLens('channels');
        else if (e.key === '3') setArchLens('vault');
        else if (e.key === 'n' || e.key === 'N') {
          e.preventDefault();
          openArchiveComposer({ scope: state.archLens === 'vault' ? 'personal' : 'class' });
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
