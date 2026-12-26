/**
 * dsh-cmdgo-provider — DSH Go (Android) native UI.
 *
 * The desktop/web console lives in client.js and registers React slots into the
 * DSH web frontend. DSH Go is a native Flutter shell: third-party web settings
 * are not drawn there (it falls back to "open in web version"). This module
 * registers the same provider status and controls through dsh-go-bridge's
 * native plugin protocol (ctx.dshGo):
 *
 *   - one native panel "cmdgo": provider status, login state, account pool,
 *     per-account 5H/weekly/monthly quota, total remaining credit, measured
 *     average cost / estimated calls, cache ledger, and actions;
 *   - one settings entry + quick-panel entry + chat header action opening it.
 *
 * The native view is plain JSON (v1 components). It is rebuilt on the host and
 * pushed via dshGo.refresh() whenever the rendered content changes (login
 * callback, quota refresh, account toggle/remove, countdown, meter update).
 *
 * This file only activates when the optional dshGo service exists; on desktop
 * DSH it is a no-op and the web UI remains in charge.
 */

export const NATIVE_PANEL_ID = 'cmdgo';
const POLL_MS = 1500;
const STRIP_ID = 'quota';
const STRIP_POLL_MS = 2000;
const MAX_DETAIL_ACCOUNTS = 6;
const LINK_TIMEOUT_NOTE = '授权页由浏览器打开；完成后账户会自动出现在这里。';

function isNum(v) { return typeof v === 'number' && Number.isFinite(v); }

export function fmtMoney(n) {
  if (!isNum(n)) return '—';
  return '$' + (n >= 100 ? n.toFixed(0) : n.toFixed(2));
}
export function fmtPct(p) {
  if (!isNum(p)) return '—';
  const v = p * 100;
  return (v > 0 && v < 1 ? v.toFixed(2) : v.toFixed(1)) + '%';
}
function fmtCountdown(resetAt, now) {
  if (!isNum(resetAt)) return '';
  const ms = resetAt - now;
  if (ms <= 0) return '即将重置';
  const mins = Math.floor(ms / 60000);
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  if (d > 0) return d + 'd' + (h > 0 ? h + 'h' : '') + ' 后重置';
  if (h > 0) return h + 'h' + (m > 0 ? m + 'm' : '') + ' 后重置';
  return Math.max(1, m) + 'm 后重置';
}
function fmtDay(ms) {
  if (!isNum(ms)) return '';
  try {
    const d = new Date(ms);
    return (d.getMonth() + 1) + '-' + d.getDate() + ' 重置';
  } catch { return ''; }
}
function fmtAge(ts, now) {
  if (!isNum(ts) || ts <= 0) return '';
  const secs = Math.max(0, Math.round((now - ts) / 1000));
  if (secs < 60) return secs + 's 前更新';
  const mins = Math.round(secs / 60);
  if (mins < 60) return mins + 'm 前更新';
  return Math.round(mins / 60) + 'h 前更新';
}
function fmtTokens(n) {
  if (!isNum(n)) return '—';
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e4 ? 0 : 1) + 'k';
  return String(Math.round(n));
}
function fmtTime(ms) {
  if (!isNum(ms)) return '';
  try { return new Date(ms).toLocaleString('zh-CN', { hour12: false }); } catch { return ''; }
}
function quotaTone(p) {
  if (!isNum(p)) return 'good';
  return p >= 0.9 ? 'bad' : (p >= 0.7 ? 'warn' : 'good');
}
function cacheHit(row) {
  const read = row.cacheReadTokens || 0;
  const billed = (row.inputTokens || 0) + read + (row.cacheWriteTokens || 0);
  return billed > 0 ? read / billed : undefined;
}
function cacheLine(row) {
  if (!row) return '—';
  const parts = [row.requests + ' 次请求', '输入 ' + fmtTokens(row.inputTokens), '缓存读 ' + fmtTokens(row.cacheReadTokens)];
  if ((row.cacheWriteTokens || 0) > 0) parts.push('缓存写 ' + fmtTokens(row.cacheWriteTokens));
  const hit = cacheHit(row);
  if (hit !== undefined && (row.cacheReportedRequests || 0) > 0) parts.push('命中 ' + (hit * 100).toFixed(0) + '%');
  if (row.model) parts.push(row.model);
  return parts.join(' · ');
}
/** Same wording as the web HUD's cacheSummary(). */
export function cacheSummary(cache) {
  if (!cache) return ['缓存台账暂不可用（宿主未返回 cache）'];
  const lines = [];
  if (cache.current) lines.push('本会话（' + cache.current.label + '）：' + cacheLine(cache.current));
  const last = cache.last;
  if (last) {
    lines.push('最近一次（' + (last.model || '?') + (isNum(last.at) ? ' · ' + fmtTime(last.at) : '') + '）：输入 '
      + fmtTokens(last.inputTokens) + ' · 输出 ' + fmtTokens(last.outputTokens)
      + (last.cacheReported
        ? ' · 缓存读 ' + fmtTokens(last.cacheReadTokens || 0) + ' / 写 ' + fmtTokens(last.cacheWriteTokens || 0)
          + ' · 命中 ' + (((last.cacheHitRate || 0) * 100).toFixed(0)) + '%'
        : ' · 网关未报缓存字段'));
  } else {
    lines.push('还没有本插件的请求记录 —— 发一条消息后出现');
  }
  const t = cache.total;
  if (t && t.requests > 0) {
    lines.push('进程内累计：' + t.requests + ' 次 · 缓存读 ' + fmtTokens(t.cacheReadTokens)
      + ((t.cacheWriteTokens || 0) > 0 ? ' / 写 ' + fmtTokens(t.cacheWriteTokens) : '')
      + ' · 报告缓存字段 ' + t.cacheReportedRequests + '/' + t.requests);
  }
  const others = (cache.sessions || []).filter((r) => !cache.current || r.label !== cache.current.label).slice(0, 3);
  if (others.length > 0) {
    lines.push('最近会话：' + others.map((r) => r.label + ' ' + r.requests + '次 读' + fmtTokens(r.cacheReadTokens)).join(' · '));
  }
  return lines;
}

/** Total remaining quota across accounts that returned an ok snapshot. */
export function quotaTotals(accounts) {
  const sum = { monthly: 0, fiveHour: 0, weekly: 0, extra: 0, counted: 0 };
  for (const acct of accounts) {
    const usage = acct && acct.usage;
    if (!usage || usage.ok !== true) continue;
    sum.counted += 1;
    const monthly = usage.monthly || {};
    if (isNum(monthly.remaining)) sum.monthly += monthly.remaining;
    if (isNum(monthly.extra)) sum.extra += monthly.extra;
    if (usage.fiveHour && isNum(usage.fiveHour.remaining)) sum.fiveHour += usage.fiveHour.remaining;
    if (usage.weekly && isNum(usage.weekly.remaining)) sum.weekly += usage.weekly.remaining;
  }
  return sum;
}
function callsFor(credits, meter) {
  if (!meter || meter.ready !== true) return undefined;
  const perCall = meter.perCall;
  if (!isNum(perCall) || !(perCall > 0)) return undefined;
  if (!isNum(credits) || !(credits > 0)) return 0;
  return Math.floor(credits / perCall);
}
export function meterSummary(totals, meter) {
  if (meter === undefined) return { value: '需要宿主 0.8.0', note: '' };
  const callsMonthly = callsFor(totals.monthly, meter);
  if (meter.ready !== true || callsMonthly === undefined) {
    return {
      value: '样本不足',
      note: '已计 ' + (meter.totalCalls ?? 0) + ' 次调用 · ' + (meter.samples ?? 0)
        + ' 个额度样本；继续使用一段时间后自动估算（不是凭空假设单价）',
    };
  }
  const callsFiveHour = callsFor(totals.fiveHour, meter);
  let note = '合计剩余额度 ÷ 实测 ' + fmtMoney(meter.perCall) + '/次 · 已归因 '
    + (meter.attributedCalls ?? 0) + ' 次调用 / ' + (meter.samples ?? 0) + ' 个额度样本';
  if (callsFiveHour !== undefined) note += ' · 5H 窗口内 ≈ ' + callsFiveHour + ' 次';
  return { value: '≈ ' + callsMonthly + ' 次', note: note + '（理论估算，按近期实测均值）' };
}

// ---- native view v1 node helpers -------------------------------------------------
const N = {
  stack(children, title) { const n = { type: 'stack', children }; if (title) n.title = title; return n; },
  row(children) { return { type: 'row', children }; },
  text(text, tone) { const n = { type: 'text', text: String(text) }; if (tone) n.tone = tone; return n; },
  bold(text) { return { type: 'text', text: '**' + text + '**' }; },
  heading(text) { return { type: 'text', text: '**' + text + '**' }; },
  metric(label, value, tone, caption) {
    const n = { type: 'metric', label: String(label), value: value === undefined || value === null ? '—' : String(value) };
    if (tone) n.tone = tone;
    if (caption) n.caption = String(caption);
    return n;
  },
  callout(text, tone) { return { type: 'callout', text: String(text), tone: tone || 'info' }; },
  keyValue(items) { return { type: 'keyValue', items }; },
  progress(label, percent, caption, tone) {
    const p = isNum(percent) ? Math.max(0, Math.min(1, percent)) : 0;
    const n = { type: 'progress', label: String(label), value: Math.round(p * 1000) / 10, max: 100, caption: caption || fmtPct(percent) };
    n.tone = tone || quotaTone(percent);
    return n;
  },
  actions(items) { return { type: 'actions', items }; },
  confirm(id, confirmLabel, cancelLabel) { return { type: 'confirm', id, confirmLabel, cancelLabel }; },
  list(items) { return { type: 'list', items }; },
};

/**
 * Build the complete native view tree from one statusSnapshot() result.
 * Pure and exported for host-side smoke tests.
 */
export function buildNativeView(snap, now, notice, error) {
  const s = snap && typeof snap === 'object' ? snap : {};
  const accounts = Array.isArray(s.accounts) ? s.accounts : [];
  const poolCount = accounts.length;
  const linked = !!(s.credentialConfigured || poolCount > 0);
  const login = s.login && typeof s.login === 'object' ? s.login : { status: 'idle' };
  const waiting = login.status === 'waiting' && typeof login.authUrl === 'string' && login.authUrl.length > 0;
  const out = [];

  if (error) out.push(N.callout('读取状态失败：' + String(error).slice(0, 180), 'bad'));
  if (notice && notice.text) out.push(N.callout(notice.text, notice.tone || 'info'));

  // ---- status overview ---------------------------------------------------------
  out.push(N.row([
    N.metric('连接状态', linked ? '已连接' : (waiting ? '等待授权' : '未登录'), linked ? 'good' : (waiting ? 'warn' : 'info'), s.provider || 'commandcode'),
    N.metric('可用账号', (s.activeAccounts ?? 0) + ' / ' + poolCount, poolCount > 0 ? 'info' : undefined, poolCount > 0 ? '可调度 / 全部' : '账号池为空'),
    N.metric('可用模型', String(s.modelCount ?? 0), s.catalogError ? 'bad' : 'info', s.catalogError ? '目录同步失败' : 'Go 套餐目录'),
  ]));
  if (s.catalogError) out.push(N.callout('模型目录同步失败：' + String(s.catalogError).slice(0, 160), 'bad'));
  if (s.credentialConfigured) out.push(N.text('主凭据 ' + (s.credentialRef || 'COMMANDCODE_API_KEY') + ' 已配置' + (s.credentialSource ? '（来源 ' + s.credentialSource + '）' : ''), 'muted'));

  // ---- login / OAuth -----------------------------------------------------------
  out.push(N.heading('登录与账号'));
  if (waiting) {
    out.push(N.callout('等待 CommandCode 授权回调……在浏览器完成授权后，新账号会自动入池并出现在这里。', 'info'));
    out.push(N.keyValue([
      ['授权状态', '等待回调中'],
      ['回调地址', login.callbackUrl || 'http://localhost:5959/callback'],
      ['提示', LINK_TIMEOUT_NOTE],
    ]));
    out.push(N.actions([
      { label: '打开授权页', style: 'primary', action: 'login_open' },
      { label: '复制授权链接', action: 'login_copy' },
      { label: '取消登录', action: 'login_cancel' },
    ]));
  } else {
    if (login.status === 'success') {
      const who = [login.userName, login.keyName].filter(Boolean).join(' · ');
      out.push(N.callout('授权成功' + (who ? '：' + who : '') + '（' + fmtTime(login.at) + '）', 'good'));
    } else if (login.status === 'error') {
      out.push(N.callout('上次授权失败：' + String(login.message || '未知错误').slice(0, 160), 'bad'));
    } else {
      out.push(N.text(linked
        ? '已连接。需要更多额度时可再次 OAuth 登录，新账号会自动入池并参与轮询。'
        : '尚未登录。点击下方按钮生成 CommandCode 授权链接；授权页会在系统浏览器打开，完成后本页面自动更新。', 'muted'));
    }
    out.push(N.actions([{ label: linked ? '添加账号（OAuth）' : 'OAuth 登录', style: 'primary', action: 'login_start' }]));
  }

  // ---- pool summary: total remaining, estimated calls, cache ledger -----------
  if (poolCount > 0) {
    const totals = quotaTotals(accounts);
    const meter = s.meter;
    const meterInfo = meterSummary(totals, meter);
    const kv = [
      ['合计剩余（月度）', totals.counted > 0 ? fmtMoney(totals.monthly) : '等待额度'],
      ['5H 窗口合计', totals.counted > 0 ? fmtMoney(totals.fiveHour) : '等待额度'],
      ['周窗口合计', totals.counted > 0 ? fmtMoney(totals.weekly) : '等待额度'],
    ];
    if (totals.extra > 0) kv.push(['其中额外额度', fmtMoney(totals.extra)]);
    kv.push(['理论调用次数', meterInfo.value]);
    kv.push(['额度数据', totals.counted + ' / ' + poolCount + ' 个账号有快照']);
    out.push(N.heading('账号汇总'));
    out.push(N.keyValue(kv));
    if (meterInfo.note) out.push(N.text(meterInfo.note, 'muted'));
    out.push(N.actions([{ label: '刷新全部额度', action: 'refresh_usage', args: {} }]));
  }

  // ---- cache ledger ------------------------------------------------------------
  out.push(N.heading('缓存台账'));
  const cacheLines = cacheSummary(s.cache);
  out.push(N.text(cacheLines.join('\n'), 'muted'));

  // ---- account rows ------------------------------------------------------------
  if (poolCount === 0) {
    out.push(N.callout('暂无账号 —— 完成一次 OAuth 登录后会自动入池；多账号按请求轮询、失败自动冷却并故障转移。', 'info'));
  } else {
    out.push(N.heading('账号与额度'));
    const shown = accounts.slice(0, MAX_DETAIL_ACCOUNTS);
    for (let i = 0; i < shown.length; i++) {
      const acct = shown[i];
      const usage = acct && acct.usage;
      const who = [acct.userName, acct.keyName].filter(Boolean).join(' · ') || acct.id;
      const ch = [];
      ch.push(N.bold((i + 1) + '. ' + who + (acct.id && who !== acct.id ? '（' + acct.id + '）' : '')));

      let statusText;
      if (!acct.configured) statusText = '缺凭据';
      else if (!acct.enabled) statusText = '已停用';
      else if (acct.cooling) statusText = '冷却中';
      else if ((acct.failCount || 0) > 0) statusText = '正常（近期失败×' + acct.failCount + '）';
      else statusText = '正常';
      if (acct.synthetic) statusText += ' · 主凭据（只读）';
      const meta = [['状态', statusText], ['账号 ID', acct.id], ['凭据引用', acct.ref]];
      if (acct.lastError) meta.push(['最近错误', String(acct.lastError).slice(0, 160)]);
      ch.push(N.keyValue(meta));

      if (!usage) {
        ch.push(N.callout('正在读取额度…首次读取需要几秒。', 'info'));
      } else if (usage.ok !== true) {
        ch.push(N.callout('额度读取失败：' + String(usage.error || '未知错误').slice(0, 140), 'bad'));
      } else {
        const plan = usage.plan || {};
        const monthly = usage.monthly || {};
        let line = plan.name || 'Command Code';
        if (plan.status) line += ' · ' + plan.status;
        const age = fmtAge(usage.fetchedAt, now);
        if (age) line += ' · ' + age + (usage.stale ? '（待刷新）' : '');
        if (usage.warning) line += ' · ⚠ 上次刷新失败';
        ch.push(N.text(line, 'muted'));

        if (usage.fiveHour) {
          const q = usage.fiveHour;
          const label = '5H 已用 ' + fmtMoney(q.used) + ' / ' + fmtMoney(q.cap);
          let caption = '剩' + fmtMoney(q.remaining) + ' · ' + fmtPct(q.percent);
          const reset = fmtCountdown(q.resetAt, now);
          if (reset) caption += ' · ' + reset;
          ch.push(N.progress(label, q.percent, caption, quotaTone(q.percent)));
        }
        if (usage.weekly) {
          const q = usage.weekly;
          const label = '周已用 ' + fmtMoney(q.used) + ' / ' + fmtMoney(q.cap);
          let caption = '剩' + fmtMoney(q.remaining) + ' · ' + fmtPct(q.percent);
          const reset = fmtCountdown(q.resetAt, now);
          if (reset) caption += ' · ' + reset;
          ch.push(N.progress(label, q.percent, caption, quotaTone(q.percent)));
        }
        if (usage.monthly) {
          const label = (isNum(monthly.total) && isNum(monthly.used))
            ? '月度已用 ' + fmtMoney(monthly.used) + ' / ' + fmtMoney(monthly.total)
            : '月度剩余 ' + fmtMoney(monthly.remaining);
          let caption = '剩' + fmtMoney(monthly.remaining) + ' · ' + fmtPct(monthly.percent);
          const day = fmtDay(plan.currentPeriodEnd);
          if (day) caption += ' · ' + day;
          if (isNum(monthly.percent)) ch.push(N.progress(label, monthly.percent, caption, quotaTone(monthly.percent)));
          else ch.push(N.text(label + ' · ' + caption, 'muted'));
        }
        if (isNum(monthly.extra) && monthly.extra > 0) ch.push(N.text('额外额度（不受滚动窗口限制）：' + fmtMoney(monthly.extra), 'muted'));
        if (usage.limited === false) ch.push(N.text('该账号当前不受滚动窗口限制', 'muted'));
      }

      const buttons = [{ label: '刷新额度', action: 'refresh_usage', args: { id: acct.id } }];
      if (!acct.synthetic) {
        buttons.push({ label: acct.enabled ? '停用账号' : '启用账号', action: 'toggle_account', args: { id: acct.id, enabled: !acct.enabled } });
      }
      ch.push(N.actions(buttons));
      if (!acct.synthetic) ch.push(N.confirm('remove:' + acct.id, '确认移除', '保留'));
      out.push(N.stack(ch));
    }
    if (accounts.length > shown.length) {
      out.push(N.callout('还有 ' + (accounts.length - shown.length) + ' 个账号未展开（原生面板最多详细展示 ' + MAX_DETAIL_ACCOUNTS + ' 个）。可在终端查看 ~/.dsh/cmdgo-accounts.json；汇总与理论次数已包含全部账号。', 'warn'));
    }
  }

  // ---- danger zone: clear whole pool (only when there is something to clear) --
  if ((linked && s.credentialSource !== 'env') || poolCount > 0) {
    out.push(N.heading('清空账号池'));
    out.push(N.text('清空会移除全部已入池账号及其保存的 CommandCode API Key，且不可撤销；需要重新 OAuth 登录。', 'muted'));
    out.push(N.confirm('logout_all', '确认清空', '保留账号'));
  }

  return N.stack(out, 'CommandCode Go');
}

/** Build the one-line composer strip payload shown right above the chat input.
 *  Shape { text, icon, tone }; text is capped to the protocol's 24 characters.
 *  Priority: tightest quota (5H/weekly/monthly by used ratio) remaining, then
 *  total remaining, then measured estimated calls, then account count.
 */
export function buildStripPayload(snap, now) {
  const s = snap && typeof snap === 'object' ? snap : {};
  const accounts = Array.isArray(s.accounts) ? s.accounts : [];
  const login = s.login && typeof s.login === 'object' ? s.login : { status: 'idle' };
  const icon = 'coin';
  if (accounts.length === 0) {
    if (login.status === 'waiting') return { text: 'CC 等待浏览器授权…', icon, tone: 'warn' };
    if (login.status === 'success') return { text: 'CC 授权成功 · 正在入池…', icon, tone: 'good' };
    if (s.credentialConfigured) return { text: 'CC 已配置 · 等待额度…', icon, tone: 'info' };
    return { text: 'CC Go 未登录 · 点此登录', icon, tone: 'muted' };
  }
  const totals = quotaTotals(accounts);
  if (totals.counted === 0) {
    const failed = accounts.every((a) => a.usage && a.usage.ok === false);
    return { text: failed ? ('CC ' + accounts.length + '账号 · 额度读取失败') : ('CC Go · 正在读取额度…'), icon, tone: failed ? 'warn' : 'info' };
  }
  // Tightest = highest used ratio across every account and every present window.
  let best = null;
  for (const acct of accounts) {
    const usage = acct && acct.usage;
    if (!usage || usage.ok !== true) continue;
    const rows = [];
    if (usage.fiveHour) rows.push(['5H', usage.fiveHour]);
    if (usage.weekly) rows.push(['周', usage.weekly]);
    if (usage.monthly) rows.push(['月', usage.monthly]);
    for (const [tag, q] of rows) {
      if (!isNum(q.percent) || !isNum(q.remaining)) continue;
      if (best === null || q.percent > best.percent) best = { tag, percent: q.percent, remaining: q.remaining };
    }
  }
  const meter = s.meter;
  const calls = callsFor(totals.monthly, meter);
  let text;
  let tone = 'good';
  if (best === null) {
    text = 'CC 月 剩' + fmtMoney(totals.monthly);
  } else {
    text = 'CC ' + best.tag + ' 剩' + fmtMoney(best.remaining);
    tone = best.percent >= 0.9 ? 'bad' : (best.percent >= 0.7 ? 'warn' : 'good');
    const suffixes = [];
    if (!(best.tag === '月' && accounts.length === 1)) suffixes.push(' · 总' + fmtMoney(totals.monthly));
    if (calls !== undefined) suffixes.push(' · ≈' + calls + '次');
    if (accounts.length > 1) suffixes.push(' · ×' + accounts.length);
    for (const suffix of suffixes) {
      if (Array.from(text + suffix).length <= 24) text += suffix;
    }
  }
  text = Array.from(text).slice(0, 24).join('');
  return { text, icon, tone };
}

/**
 * Register the native panel + action handler on a dshGo-capable host.
 * @param goCtx cordis context that has dshGo (from ctx.inject(['dshGo'], ...)).
 * @param deps  { ctx, statusSnapshot, login, pool, beginLogin, forceRefreshUsage, currentRef }
 */
export function installNativeUi(goCtx, deps) {
  const go = goCtx.dshGo;
  if (!go || typeof go.panel !== 'function' || typeof go.on !== 'function') return;
  const { ctx, statusSnapshot, login, pool, beginLogin, forceRefreshUsage, currentRef } = deps;
  let latest = null;
  let latestError = '';
  let lastViewText = '';
  let notice = null;
  let currentSessionId = '';
  let disposed = false;
  const stripSubscribers = new Set();
  function broadcastStrip(snapshot, now) {
    if (disposed || stripSubscribers.size === 0) return;
    const payload = buildStripPayload(snapshot, now ?? Date.now());
    for (const emit of [...stripSubscribers]) {
      try { emit(payload); } catch { /* subscriber closed between ticks */ }
    }
  }

  const credentials = () => ctx.get('credentials');
  const log = (message) => { try { ctx.logger.info('[cmdgo/native] ' + message); } catch { /* logger optional */ } };
  const setNotice = (text, tone) => { notice = text ? { text: String(text).slice(0, 240), tone: tone || 'info' } : null; };

  function render(now) {
    return buildNativeView(latest, now ?? Date.now(), notice, latestError || undefined);
  }
  function viewText(now) {
    return JSON.stringify(render(now));
  }
  async function reload(sessionId) {
    const next = await statusSnapshot(sessionId || currentSessionId || undefined);
    latest = next;
    latestError = '';
    return next;
  }
  /** Re-read state and tell subscribed App panels to GET the fresh view. */
  async function announce(force) {
    if (disposed) return;
    try { await reload(currentSessionId); } catch (error) { latestError = error instanceof Error ? error.message : String(error); }
    const text = viewText();
    if (force || text !== lastViewText) {
      lastViewText = text;
      try { go.refresh(NATIVE_PANEL_ID); } catch { /* no subscribers yet */ }
    }
    broadcastStrip(latest, Date.now());
  }

  async function refreshUsageNow(id) {
    const pooled = await pool.list();
    let targets;
    if (typeof id === 'string' && id.length > 0) {
      if (pooled.length > 0) targets = pooled.filter((a) => a.id === id);
      else targets = id === 'default' ? [{ ref: currentRef() }] : [];
    } else {
      targets = pooled.length > 0 ? pooled : [{ ref: currentRef() }];
    }
    await Promise.all(targets.map((account) => forceRefreshUsage(account)));
    return targets.length;
  }
  async function logoutAll() {
    const creds = credentials();
    const removed = await pool.clear(creds);
    if (removed === 0 && creds !== undefined) await creds.unset(currentRef());
    return removed;
  }

  let refreshing = false;
  async function runRefresh(id) {
    if (refreshing) return;
    refreshing = true;
    try {
      const count = await refreshUsageNow(id);
      setNotice(count > 0 ? '额度已刷新（' + count + ' 个账号）' : '没有找到可刷新的账号', count > 0 ? 'good' : 'warn');
    } catch (error) {
      setNotice('刷新额度失败：' + (error instanceof Error ? error.message : String(error)), 'bad');
    } finally {
      refreshing = false;
      await announce(false);
    }
  }

  // ---- panel view + live data feed --------------------------------------------
  go.panel(NATIVE_PANEL_ID, {
    view: async (scope) => {
      if (scope && typeof scope.sessionId === 'string') currentSessionId = scope.sessionId;
      try { await reload(currentSessionId); } catch (error) { latestError = error instanceof Error ? error.message : String(error); }
      const text = viewText();
      lastViewText = text;
      return JSON.parse(text);
    },
    data: (scope, emit) => {
      if (scope && typeof scope.sessionId === 'string' && scope.sessionId) currentSessionId = scope.sessionId;
      let stopped = false;
      let busy = false;
      emit({ ok: true, updatedAt: Date.now(), pollMs: POLL_MS });
      const tick = async () => {
        if (stopped || busy || disposed) return;
        busy = true;
        try {
          const next = await statusSnapshot(scope && scope.sessionId ? scope.sessionId : (currentSessionId || undefined));
          if (stopped || disposed) return;
          latest = next;
          latestError = '';
          const text = viewText();
          if (text !== lastViewText) {
            lastViewText = text;
            try { go.refresh(NATIVE_PANEL_ID); } catch { /* no subscribers */ }
          }
          emit({ ok: true, updatedAt: Date.now(), accounts: (next.accounts || []).length });
        } catch (error) {
          if (!stopped) latestError = error instanceof Error ? error.message : String(error);
        } finally {
          busy = false;
        }
      };
      const timer = setInterval(() => { void tick(); }, POLL_MS);
      timer.unref?.();
      return () => { stopped = true; clearInterval(timer); };
    },
  });

  // ---- composer strip: live quota line right above the chat input -------------
  // Tapping the strip opens the cmdgo panel (declared via composer.strip.panel).
  if (typeof go.strip === 'function') {
    go.strip(STRIP_ID, (scope, emit) => {
      let stopped = false;
      let busy = false;
      stripSubscribers.add(emit);
      const tick = async () => {
        if (stopped || busy || disposed) return;
        busy = true;
        try {
          const next = await statusSnapshot(scope && scope.sessionId ? scope.sessionId : (currentSessionId || undefined));
          if (stopped || disposed) return;
          latest = next;
          latestError = '';
          broadcastStrip(next, Date.now());
        } catch { /* keep the previous strip text */ }
        finally { busy = false; }
      };
      void tick();
      const timer = setInterval(() => { void tick(); }, STRIP_POLL_MS);
      timer.unref?.();
      return () => { stopped = true; clearInterval(timer); stripSubscribers.delete(emit); };
    });
  }

  // ---- actions (invoked by native view buttons / confirm / list rows) --------
  go.on(NATIVE_PANEL_ID, async (scope, event) => {
    const action = typeof event?.action === 'string' ? event.action : '';
    const value = event?.value && typeof event.value === 'object' ? event.value : {};
    const toast = (text) => ({ type: 'toast', text: String(text).slice(0, 40) });
    try {
      if (action === 'login_start') {
        const started = await beginLogin();
        setNotice('已生成 CommandCode 授权链接，请在浏览器完成授权；本页面会自动更新。', 'info');
        await announce(true);
        log('native login_start');
        return [{ type: 'toast', text: '正在打开 CommandCode 授权页' }, { type: 'link', url: started.authUrl }];
      }
      if (action === 'login_open') {
        const status = login.status;
        if (status.status === 'waiting' && status.authUrl) return [{ type: 'link', url: status.authUrl }];
        return [toast('授权链接已失效，请重新发起登录')];
      }
      if (action === 'login_copy') {
        const status = login.status;
        if (status.status === 'waiting' && status.authUrl) return [{ type: 'copy', text: status.authUrl }];
        return [toast('授权链接已失效，请重新发起登录')];
      }
      if (action === 'login_cancel') {
        await login.stop('用户取消');
        setNotice('已取消本次登录。', 'info');
        await announce(true);
        return [toast('已取消登录')];
      }
      if (action === 'refresh_usage') {
        const id = typeof value.id === 'string' ? value.id : '';
        if (refreshing) return [toast('正在刷新额度，请稍候…')];
        setNotice('正在刷新额度…', 'info');
        void runRefresh(id);
        return [toast('正在刷新额度…')];
      }
      if (action === 'toggle_account') {
        const id = typeof value.id === 'string' ? value.id : '';
        const enabled = value.enabled === true;
        const changed = id.length > 0 && pool.toggle(id, enabled);
        setNotice(changed ? (enabled ? '已启用账号 ' : '已停用账号 ') + id : '账号不存在或状态未变化', changed ? 'good' : 'warn');
        await announce(true);
        return [toast(changed ? (enabled ? '已启用账号' : '已停用账号') : '账号不存在或状态未变化')];
      }
      if (action === 'logout_all') {
        if (value.confirmed !== true) { setNotice('已保留账号池。', 'info'); await announce(true); return [toast('已保留账号池')]; }
        const removed = await logoutAll();
        setNotice('已清空账号池（移除 ' + removed + ' 个账号）。', 'good');
        await announce(true);
        log('native logout_all removed=' + removed);
        return [toast('已清空账号池')];
      }
      if (action.startsWith('remove:')) {
        const id = action.slice('remove:'.length);
        if (value.confirmed !== true) { setNotice('已保留账号 ' + id + '。', 'info'); await announce(true); return [toast('已保留账号')]; }
        const removed = await pool.remove(credentials(), id);
        setNotice(removed ? '已移除账号 ' + id + '，其 API Key 已删除。' : '账号不存在或已移除', removed ? 'good' : 'warn');
        await announce(true);
        log('native remove account=' + id + ' removed=' + removed);
        return [toast(removed ? '已移除账号 ' + id : '账号不存在或已移除')];
      }
      return [toast('不支持的操作')];
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setNotice('操作失败：' + message, 'bad');
      try { await announce(true); } catch { /* keep original error */ }
      log('native action ' + action + ' failed: ' + message);
      return [toast('操作失败：' + message)];
    }
  });
}
