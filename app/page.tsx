// @ts-nocheck — UI props are plain JSON from the API; core logic is unit-tested in lib/core.js
'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES, fmtVND, monthlyTotals } from '@/lib/core.js';

const ROLE_LABEL = { owner: '👑 Chủ nhà', adult: '👨 Người lớn', child: '👧 Trẻ em' };
const thisMonth = () => new Date().toISOString().slice(0, 7);

async function api(path, opts = {}) {
  const familyId = typeof localStorage !== 'undefined' ? localStorage.getItem('atv_family_id') : '';
  let res;
  try {
    res = await fetch(path, {
      cache: 'no-store',
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', ...(familyId ? { 'x-family-id': familyId } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      // Never leave a button spinning forever on a stalled connection.
      signal: AbortSignal.timeout(30000),
    });
  } catch (e) {
    throw new Error(e?.name === 'TimeoutError' || e?.name === 'AbortError'
      ? 'Mạng đang chậm, chưa lưu được. Chị kiểm tra mạng rồi bấm lưu lại giúp em nhé'
      : 'Không kết nối được tới app. Chị kiểm tra mạng rồi thử lại giúp em nhé');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || 'Có lỗi xảy ra'); e.errors = data.errors; e.status = res.status; throw e; }
  return data;
}
const digits = (s) => String(s || '').replace(/\D/g, '');
const fmtInput = (s) => (digits(s) ? Number(digits(s)).toLocaleString('vi-VN') : '');

function InstallButton() {
  const [installPrompt, setInstallPrompt] = useState(null);
  const [installed, setInstalled] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
    const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone;
    setInstalled(Boolean(standalone));
    const onPrompt = (event) => {
      event.preventDefault();
      setInstallPrompt(event);
    };
    const onInstalled = () => {
      setInstalled(true);
      setInstallPrompt(null);
      setShowHelp(false);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (installed) return null;

  const install = async () => {
    if (installPrompt) {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice.catch(() => null);
      if (choice?.outcome === 'accepted') setInstalled(true);
      setInstallPrompt(null);
      return;
    }
    setShowHelp(true);
  };
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);

  return (
    <>
      <button className="install-btn" type="button" onClick={install} aria-label="Tải Thu Chi Gia Đình về máy">
        ⬇ Tải app về máy
      </button>
      {showHelp && (
        <div className="sheet" role="dialog" aria-modal="true" aria-label="Hướng dẫn cài app">
          <div className="sheetbox">
            <div className="row">
              <h2 className="grow">Tải Thu Chi Gia Đình về máy</h2>
              <button className="avatar" type="button" aria-label="Đóng" onClick={() => setShowHelp(false)}>✕</button>
            </div>
            {isIOS ? (
              <ol style={{ lineHeight: 1.8, paddingLeft: 22 }}>
                <li>Bấm nút <b>Chia sẻ</b> ở thanh dưới Safari.</li>
                <li>Chọn <b>Thêm vào Màn hình chính</b>.</li>
                <li>Bấm <b>Thêm</b> ở góc trên bên phải.</li>
              </ol>
            ) : (
              <ol style={{ lineHeight: 1.8, paddingLeft: 22 }}>
                <li>Trên điện thoại Android, mở app bằng trình duyệt <b>Chrome</b>, rồi bấm nút <b>⋮</b> ở góc trên bên phải.</li>
                <li>Chọn <b>Cài đặt ứng dụng</b> hoặc <b>Thêm vào Màn hình chính</b>.</li>
                <li>Bấm <b>Cài đặt</b> để hoàn tất. Trên máy tính, bấm biểu tượng cài đặt ở cuối thanh địa chỉ của Chrome.</li>
              </ol>
            )}
            <p className="muted">Sau khi cài, mở biểu tượng Thu Chi Gia Đình trên điện thoại. Đăng nhập một lần, app sẽ giữ đăng nhập trên thiết bị này cho tới khi bạn tự đăng xuất.</p>
            <button className="btn" type="button" onClick={() => setShowHelp(false)}>Đã hiểu</button>
          </div>
        </div>
      )}
    </>
  );
}

export default function Page() {
  const [state, setState] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('home');
  const [toast, setToast] = useState(null);
  const [sheet, setSheet] = useState(null); // {kind:'add'|'tx'|'goal'|'contribute'|'account', ...}
  const showToast = (msg, action) => { setToast({ msg, action }); setTimeout(() => setToast(null), 6000); };

  const reload = useCallback(async () => {
    try {
      const next = await api('/api/state');
      if (next.family?.id) localStorage.setItem('atv_family_id', next.family.id);
      setState(next);
    }
    catch (e) { if (e.status === 401) setState(null); else showToast(e.message); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { reload(); }, [reload]);
  // Switching tabs starts at the top of the new screen instead of
  // keeping the previous screen's scroll position.
  useEffect(() => { window.scrollTo(0, 0); }, [tab]);

  if (loading) return (
    <div className="wrap" aria-label="Đang tải Thu Chi Gia Đình">
      <div className="skeleton" style={{ height: 190 }} />
      <div className="skeleton" style={{ height: 90 }} />
      <div className="skeleton" style={{ height: 150 }} />
      <p className="muted" style={{ textAlign: 'center' }}>Đang tải Thu Chi Gia Đình…</p>
    </div>
  );
  if (!state) return <Auth onDone={reload} />;
  if (!state.membership) return <Onboarding user={state.user} onDone={reload} />;
  if (state.membership.status === 'pending')
    return (
      <div className="wrap">
        <div className="card" style={{ textAlign: 'center', marginTop: 60 }}>
          <div style={{ fontSize: 52 }}>🏡</div>
          <h1>Đang chờ chủ nhà xác nhận</h1>
          <p className="muted">Bạn đã xin tham gia <b>{state.family?.name}</b>. Chủ nhà cần xác nhận vai trò trước khi bạn vào được. Sau khi chủ nhà xác nhận, bấm Kiểm tra lại để vào nhà.</p>
          {(state.workspaces || []).filter((w) => w.status === 'active').map((w) => (
            <button key={w.id} className="btn secondary" style={{ marginTop: 10 }}
              onClick={() => { localStorage.setItem('atv_family_id', w.id); reload(); }}>
              Vào {w.avatar} {w.name}
            </button>
          ))}
          <button className="btn secondary" style={{ marginTop: 10 }} onClick={reload}>Kiểm tra lại</button>
          <button className="btn" style={{ marginTop: 10 }} onClick={async () => { await api('/api/auth/logout', { method: 'POST' }); reload(); }}>Đăng xuất</button>
        </div>
      </div>
    );

  const shared = state.wallets.find((w) => w.kind === 'shared');
  const mine = state.wallets.find((w) => w.kind === 'private');
  const ctx = { state, shared, mine, reload, showToast, setSheet, setTab };

  return (
    <div className="wrap">
      {tab !== 'home' && (<header className="row" style={{ marginBottom: 14 }}>
        <div className="grow">
          <div className="muted">Xin chào, {state.user.display_name}! 💜</div>
          <h1>{state.family.avatar} {state.family.name}</h1>
        </div>
        <InstallButton />
        <button className="avatar" aria-label="Tài khoản và gia đình" onClick={() => setSheet({ kind: 'account' })}>
          {state.user.avatar || state.user.display_name[0]}
        </button>
      </header>)}

      {tab === 'home' && <Home {...ctx} />}
      {tab === 'wallet' && <Wallet {...ctx} />}
      {tab === 'savings' && <Savings {...ctx} />}
      {tab === 'debts' && <Debts {...ctx} />}
      {tab === 'report' && <Report {...ctx} />}

      <nav className="nav">
        <button className={tab === 'home' ? 'on' : ''} onClick={() => setTab('home')}><span className="ic">🏠</span>Tổng quan{tab === 'home' && <span className="dot" />}</button>
        <button className={tab === 'wallet' ? 'on' : ''} onClick={() => setTab('wallet')}><span className="ic">📖</span>Thu chi{tab === 'wallet' && <span className="dot" />}</button>
        <button className="addbtn" aria-label="Thêm giao dịch" onClick={() => setSheet({ kind: 'add' })}><span className="ic">＋</span></button>
        <button className={tab === 'debts' ? 'on' : ''} onClick={() => setTab('debts')}><span className="ic">💳</span>Trả nợ{tab === 'debts' && <span className="dot" />}</button>
        <button onClick={() => setSheet({ kind: 'account' })}><span className="ic">👥</span>Cá nhân</button>
      </nav>

      {sheet?.kind === 'add' && <AddSheet {...ctx} preset={sheet.preset} close={() => setSheet(null)} />}
      {sheet?.kind === 'tx' && <TxSheet {...ctx} tx={sheet.tx} close={() => setSheet(null)} />}
      {sheet?.kind === 'goal' && <GoalSheet {...ctx} presetScope={sheet.scope} close={() => setSheet(null)} />}
      {sheet?.kind === 'contribute' && <ContributeSheet {...ctx} goal={sheet.goal} mode={sheet.mode} close={() => setSheet(null)} />}
      {sheet?.kind === 'debt' && <DebtSheet {...ctx} presetScope={sheet.scope} debt={sheet.debt} close={() => setSheet(null)} />}
      {sheet?.kind === 'repay' && <RepaySheet {...ctx} debt={sheet.debt} close={() => setSheet(null)} />}
      {sheet?.kind === 'account' && <AccountSheet {...ctx} close={() => setSheet(null)} />}
      {sheet?.kind === 'transfer' && <TransferSheet {...ctx} close={() => setSheet(null)} />}
      {sheet?.kind === 'loan' && <LoanSheet {...ctx} presetScope={sheet.scope} direction={sheet.direction} loan={sheet.loan} close={() => setSheet(null)} />}
      {sheet?.kind === 'loanRepay' && <LoanRepaySheet {...ctx} loan={sheet.loan} close={() => setSheet(null)} />}
      {toast && (
        <div className="toast"><span>{toast.msg}</span>
          {toast.action && <button onClick={() => { toast.action.fn(); setToast(null); }}>{toast.action.label}</button>}
        </div>
      )}
    </div>
  );
}

function Auth({ onDone }) {
  const [mode, setMode] = useState('login');
  const [f, setF] = useState({ email: '', password: '', displayName: '', token: '', inviteCode: '', code: '' });
  const [errs, setErrs] = useState({});
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const t = new URLSearchParams(location.search).get('reset');
    if (t) { setMode('reset'); setF((s) => ({ ...s, token: t })); }
  }, []);
  const submit = async () => {
    setBusy(true); setErrs({}); setMsg('');
    try {
      if (mode === 'forgot') { const r = await api('/api/auth/forgot', { method: 'POST', body: f }); setMsg(r.message); }
      else if (mode === 'reset') { const r = await api('/api/auth/reset', { method: 'POST', body: f }); setMsg(r.message); setMode('login'); }
      else { await api(`/api/auth/${mode}`, { method: 'POST', body: f }); onDone(); }
    } catch (e) { setErrs(e.errors || {}); setMsg(e.message); }
    finally { setBusy(false); }
  };
  return (
    <div className="wrap" style={{ paddingTop: 24 }}>
      <div style={{ textAlign: 'center', marginBottom: 20 }}>
        <div style={{fontSize:72}}>🏡</div>
        <h1>Thu Chi Gia Đình</h1>
        <p className="muted">Cùng nhau vun vén tổ ấm 💜</p>
        <div style={{ marginTop: 14 }}>
          <InstallButton />
        </div>
      </div>
      <div className="card">
        <div className="seg">
          <button className={mode === 'login' ? 'on' : ''} onClick={() => setMode('login')}>Đăng nhập</button>
          <button className={mode === 'register' ? 'on' : ''} onClick={() => setMode('register')}>Đăng ký</button>
        </div>
        {mode === 'register' && (<>
          <p className="muted">Đăng ký miễn phí: tạo tài khoản là có ngay ngôi nhà thu chi của riêng gia đình bạn. Nếu người thân đã gửi mã mời, nhập mã ở ô dưới để tham gia nhà của họ (chủ nhà sẽ xác nhận).</p>
          <label>Tên hiển thị *</label>
          <input className="input" value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} placeholder="Tên của bạn" />
          {errs.displayName && <p className="err">{errs.displayName}</p>}
          <label>Mã mời (không bắt buộc)</label>
          <input className="input" value={f.inviteCode} onChange={(e) => setF({ ...f, inviteCode: e.target.value.toUpperCase() })} placeholder="TV-XXXXXXXX" />
          {errs.inviteCode && <p className="err">{errs.inviteCode}</p>}
        </>)}
        {mode !== 'reset' && (<>
          <label>Email *</label>
          <input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="ban@email.com" />
          {errs.email && <p className="err">{errs.email}</p>}
        </>)}
        {mode !== 'forgot' && (<>
          <label>{mode === 'reset' ? 'Mật khẩu mới *' : 'Mật khẩu *'}</label>
          <input className="input" type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
          {errs.password && <p className="err">{errs.password}</p>}
          {mode === 'register' && <p className="muted">Mật khẩu cần ít nhất 8 ký tự.</p>}
        </>)}
        {msg && <p className="muted" style={{ margin: '10px 0' }}>{msg}</p>}
        <button className="btn" disabled={busy} onClick={submit}>
          {mode === 'login' ? 'Đăng nhập' : mode === 'register' ? 'Đăng ký' : mode === 'forgot' ? 'Gửi hướng dẫn đặt lại' : 'Đặt lại mật khẩu'}
        </button>
        {mode === 'login' && <button className="btn secondary" style={{ marginTop: 10 }} onClick={() => setMode('forgot')}>Quên mật khẩu?</button>}
      </div>
    </div>
  );
}

function Onboarding({ user, onDone }) {
  const [mode, setMode] = useState('create');
  const [f, setF] = useState({ name: 'Nhà mình', sharedInitialBalance: '', privateInitialBalance: '', inviteCode: '' });
  const [errs, setErrs] = useState({});
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true); setErrs({});
    try {
      const body = { ...f, sharedInitialBalance: Number(digits(f.sharedInitialBalance) || 0), privateInitialBalance: Number(digits(f.privateInitialBalance) || 0) };
      await api(mode === 'create' ? '/api/family' : '/api/family/join', { method: 'POST', body });
      onDone();
    } catch (e) { setErrs(e.errors || {}); alert(e.message); }
    finally { setBusy(false); }
  };
  return (
    <div className="wrap" style={{ paddingTop: 40 }}>
      <h1>Xin chào, {user.display_name}! 💜</h1>
      <p className="muted">Tạo ngôi nhà thu chi của riêng bạn, hoặc nhập mã mời để tham gia nhà của người thân.</p>
      <div className="card">
        <div className="seg">
          <button className={mode === 'create' ? 'on' : ''} onClick={() => setMode('create')}>Tạo ngôi nhà mới</button>
          <button className={mode === 'join' ? 'on' : ''} onClick={() => setMode('join')}>Tham gia nhà có sẵn</button>
        </div>
        {mode === 'create' ? (<>
          <label>Tên gia đình *</label>
          <input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          {errs.name && <p className="err">{errs.name}</p>}
          <label>Số dư ví chung ban đầu (đ)</label>
          <input className="input" inputMode="numeric" value={fmtInput(f.sharedInitialBalance)} onChange={(e) => setF({ ...f, sharedInitialBalance: e.target.value })} placeholder="0" />
        </>) : (<>
          <label>Mã tham gia *</label>
          <input className="input" value={f.inviteCode} onChange={(e) => setF({ ...f, inviteCode: e.target.value.toUpperCase() })} placeholder="TV-XXXXXXXX" />
          {errs.inviteCode && <p className="err">{errs.inviteCode}</p>}
        </>)}
        <label>Số dư ví riêng ban đầu của tôi (đ)</label>
        <input className="input" inputMode="numeric" value={fmtInput(f.privateInitialBalance)} onChange={(e) => setF({ ...f, privateInitialBalance: e.target.value })} placeholder="0" />
        <p className="muted">Số dư ban đầu được ghi nhận riêng, không tính vào thu nhập tháng.</p>
        <button className="btn" disabled={busy} onClick={submit}>{mode === 'create' ? 'Tạo nhà' : 'Tham gia'}</button>
      </div>
    </div>
  );
}

function memberName(state, id) {
  return state.members.find((m) => m.id === id)?.display_name || 'Thành viên';
}

function groupSplitTxs(txs) {
  // Phiếu chia nhiều ví: gộp thành một phiếu tổng, bấm vào xem chi tiết từng ví.
  const groups = [];
  for (const tx of txs) {
    const prev = groups[groups.length - 1];
    const same = prev && !tx.deleted_at && !prev[0].deleted_at
      && prev[0].type === tx.type && prev[0].category === tx.category
      && (prev[0].note || '') === (tx.note || '')
      && prev[0].actor_id === tx.actor_id && prev[0].scope === tx.scope
      && prev[0].source_wallet_id !== tx.source_wallet_id
      && Math.abs(new Date(prev[0].created_at || prev[0].occurred_at) - new Date(tx.created_at || tx.occurred_at)) < 5 * 60 * 1000;
    if (same) prev.push(tx); else groups.push([tx]);
  }
  return groups;
}
function TxGroup({ state, group, setSheet, reload, showToast }) {
  const [open, setOpen] = useState(false);
  if (group.length === 1) {
    const tx = group[0];
    return <TxRow state={state} tx={tx} reload={reload} showToast={showToast}
      onClick={() => setSheet({ kind: 'tx', tx })} />;
  }
  const tx = group[0];
  const total = group.reduce((sum, t) => sum + t.amount, 0);
  const sign = tx.type === 'income' ? '+' : tx.type === 'expense' ? '−' : '⇄';
  const cls = tx.type === 'income' ? 'income' : tx.type === 'expense' ? 'expense' : '';
  return (
    <div>
      <div className="tx" onClick={() => setOpen(!open)} role="button" tabIndex={0}>
        <span className="avatar">{(tx.category || '🔄').split(' ')[0]}</span>
        <span className="grow">
          <b>{tx.note || tx.category || 'Chuyển ví'}</b>
          <div className="muted">
            {memberName(state, tx.actor_id)} · {new Date(tx.occurred_at).toLocaleDateString('vi-VN')}
            {tx.scope === 'family' ? ' · Gia đình' : ' · Cá nhân'} · chia {group.length} ví {open ? '▲' : '▼ xem chi tiết'}
          </div>
        </span>
        <span className={cls}>{sign}{fmtVND(total)}</span>
      </div>
      {open && group.map((t) => (
        <div key={t.id} className="row muted" style={{ padding: '4px 8px 4px 52px' }}>
          <span className="grow">· {walletLabel(state, t.source_wallet_id)}</span>
          <span>{sign}{fmtVND(t.amount)}</span>
          <button className="avatar" aria-label="Sửa phần này" title="Sửa"
            onClick={() => setSheet({ kind: 'tx', tx: t })}>✏️</button>
        </div>
      ))}
    </div>
  );
}

function TxRow({ state, tx, onClick, reload, showToast }) {
  const sign = tx.type === 'income' ? '+' : tx.type === 'expense' ? '−' : '⇄';
  const cls = tx.type === 'income' ? 'income' : tx.type === 'expense' ? 'expense' : '';
  const del = async (e) => {
    e.stopPropagation();
    const b = e.currentTarget;
    if (!b.dataset.armed) {
      b.dataset.armed = '1'; b.textContent = '⚠️';
      setTimeout(() => { delete b.dataset.armed; b.textContent = '🗑️'; }, 5000);
      return;
    }
    try {
      await api(`/api/transactions/${tx.id}`, { method: 'DELETE' });
      await reload();
      showToast('Đã xóa giao dịch', { label: 'Hoàn tác', fn: async () => {
        await api(`/api/transactions/${tx.id}/undo`, { method: 'POST' }); reload();
      } });
    } catch (err) { alert(err.message); }
  };
  return (
    <div className="tx" onClick={onClick} role="button" tabIndex={0}>
      <span className="avatar">{(tx.category || '🔄').split(' ')[0]}</span>
      <span className="grow">
        <b>{tx.note || tx.category || 'Chuyển ví'}</b>
        <div className="muted">
          {memberName(state, tx.actor_id)} · {new Date(tx.occurred_at).toLocaleDateString('vi-VN')}
          {tx.scope === 'family' ? ' · Gia đình' : ' · Cá nhân'}{tx.has_receipt ? ' · 🧾' : ''}
          {tx.deleted_at ? ' · Đã xóa' : ''}
        </div>
      </span>
      <span className={cls}>{sign}{fmtVND(tx.amount)}</span>
      {!tx.deleted_at && reload && (<>
        <button className="avatar" aria-label="Sửa giao dịch" title="Sửa"
          onClick={(e) => { e.stopPropagation(); onClick(); }}>✏️</button>
        <button className="avatar" aria-label="Xóa giao dịch" title="Xóa (bấm hai lần)" onClick={del}>🗑️</button>
      </>)}
    </div>
  );
}
function GoalCard({ state, goal, setSheet }) {
  const pct = Math.min(100, Math.round((goal.saved / goal.target_amount) * 100));
  const history = state.contributions.filter((c) => c.goal_id === goal.id);
  const canManage = goal.scope === 'personal'
    ? goal.owner_id === state.user.id
    : state.membership.role !== 'child';
  return (
    <div className="card">
      <div className="row"><span style={{ fontSize: 30 }}>{goal.icon}</span>
        <div className="grow"><b>{goal.name}</b>
          <div className="muted">{fmtVND(goal.saved)} / {fmtVND(goal.target_amount)}</div></div>
        <b className="savings">{pct}%</b></div>
      <div className="progress"><div style={{ width: `${pct}%` }} /></div>
      <div className="muted">Còn thiếu {fmtVND(Math.max(0, goal.target_amount - goal.saved))}
        {goal.deadline ? ` · Dự kiến ${new Date(goal.deadline).toLocaleDateString('vi-VN')}` : ''}</div>
      {canManage ? (
        <div className="row" style={{ marginTop: 12 }}>
          <button className="btn small grow" onClick={() => setSheet({ kind: 'contribute', goal, mode: 'contribute' })}>Đóng góp</button>
          <button className="btn small secondary grow" onClick={() => setSheet({ kind: 'contribute', goal, mode: 'withdraw' })}>Rút tiền</button>
        </div>
      ) : <p className="muted">Bạn xem được tiến độ; quỹ chung do chủ nhà/người lớn quản lý.</p>}
      <details><summary>Lịch sử đóng góp ({history.length})</summary>
        {history.map((c) => (
          <div key={c.id} className="row" style={{ padding: '7px 0', borderBottom: '1px solid #F3F4F6' }}>
            <span className="grow">{c.kind === 'contribute' ? '＋ Đóng góp' : '− Rút'} · {memberName(state, c.actor_id)}
              <div className="muted">{new Date(c.occurred_at).toLocaleDateString('vi-VN')}{c.note ? ` · ${c.note}` : ''}{c.undone_at ? ' · Đã hoàn tác' : ''}</div></span>
            <b className="savings">{fmtVND(c.amount)}</b>
            {!c.undone_at && canManage && <UndoContribution id={c.id} />}
          </div>
        ))}
        {!history.length && <p className="muted">Chưa có đóng góp.</p>}
      </details>
    </div>
  );
}
function UndoContribution({ id }) {
  return <button className="btn small secondary" onClick={async () => {
    if (!confirm('Hoàn tác khoản này? Tiền sẽ trở về đúng ví nguồn.')) return;
    await api(`/api/contributions/${id}/undo`, { method: 'POST' }); location.reload();
  }}>Hoàn tác</button>;
}

function walletLabel(state, walletId) {
  const w = state.wallets.find((x) => x.id === walletId);
  if (!w) return 'Ví riêng của thành viên';
  if (w.kind === 'shared') return '👛 Quỹ chung gia đình';
  if (w.kind === 'shared_personal') {
    const holder = state.members.find((m) => m.id === w.owner_id);
    return `👛 Ví chung của ${holder ? holder.display_name : 'thành viên'}`;
  }
  return '🔒 Ví riêng tiết kiệm';
}

// One category row (e.g. 🛒 Đi chợ) that expands in place to every
// transaction in it: date, note (mua gì), who, which wallet, amount.
function ExpandableCategory({ state, label, total, txs, sign = '−', color, format }) {
  const [open, setOpen] = useState(false);
  const fmt = format || fmtVND;
  const sorted = [...txs].sort((a, b) => new Date(b.occurred_at) - new Date(a.occurred_at));
  return (
    <div style={{ borderBottom: '1px solid #F3F4F6' }}>
      <button type="button" onClick={() => setOpen(!open)}
        style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '10px 0', background: 'none', border: 'none', font: 'inherit', textAlign: 'left', cursor: 'pointer', color: 'inherit' }}>
        {color && <span style={{ width: 12, height: 12, borderRadius: 3, background: color, flex: '0 0 auto' }} />}
        <span className="grow">{label} <span className="muted">({txs.length} khoản) {open ? '▲' : '▼ bấm xem chi tiết'}</span></span>
        <b className={sign === '+' ? 'income' : sign === '−' ? 'expense' : ''}>{sign}{fmt(total)}</b>
      </button>
      {open && (
        <div style={{ padding: '0 0 10px 8px' }}>
          {sorted.map((t) => (
            <div key={t.id} className="row" style={{ padding: '6px 0', alignItems: 'flex-start' }}>
              <span className="grow">
                <b>{t.note || t.category || 'Không ghi chú'}</b>
                <div className="muted">
                  {new Date(t.occurred_at).toLocaleDateString('vi-VN')} · {memberName(state, t.actor_id)} · {walletLabel(state, t.source_wallet_id)}
                  {t.dest_wallet_id ? ` → ${walletLabel(state, t.dest_wallet_id)}` : ''}
                </div>
              </span>
              <b className={sign === '+' ? 'income' : sign === '−' ? 'expense' : ''}>{sign}{fmt(t.amount)}</b>
            </div>
          ))}
          {!sorted.length && <p className="muted">Chưa có khoản nào.</p>}
          <div className="row" style={{ paddingTop: 6 }}>
            <span className="grow"><b>Tổng {label}</b></span>
            <b>{sign}{fmt(total)}</b>
          </div>
        </div>
      )}
    </div>
  );
}
function DebtCard({ state, debt, setSheet, reload, showToast }) {
  const pct = Math.min(100, Math.round((debt.paid / debt.total_amount) * 100));
  const history = (state.repayments || []).filter((r) => r.debt_id === debt.id);
  const canManage = debt.scope === 'personal'
    ? debt.owner_id === state.user.id
    : state.membership.role !== 'child';
  const overdue = debt.remaining > 0 && debt.due_date &&
    new Date(debt.due_date) < new Date(new Date().toISOString().slice(0, 10));
  const delPermanent = async (e) => {
    const b = e.currentTarget;
    if (!b.dataset.armed) {
      b.dataset.armed = '1'; b.textContent = '⚠️ Bấm lần nữa để xóa hẳn';
      setTimeout(() => { delete b.dataset.armed; b.textContent = '🗑️ Xóa hẳn'; }, 6000);
      return;
    }
    try {
      await api(`/api/debts/${debt.id}?permanent=1`, { method: 'DELETE' });
      await reload(); showToast('Đã xóa hẳn khoản nợ');
    } catch (err) { alert(err.message); }
  };
  return (
    <div className="card">
      <div className="row"><span style={{ fontSize: 30 }}>💳</span>
        <div className="grow"><b>Nợ {debt.creditor}</b>
          <div className="muted">Đã trả {fmtVND(debt.paid)} / {fmtVND(debt.total_amount)}</div></div>
        <b className={debt.remaining > 0 ? 'expense' : 'savings'}>{debt.remaining > 0 ? `${pct}%` : 'Đã trả hết ✅'}</b></div>
      <div className="progress"><div style={{ width: `${pct}%` }} /></div>
      <div className="muted">Còn nợ <b className="expense">{fmtVND(debt.remaining)}</b>
        {debt.loan_date ? ` · Ngày vay ${new Date(debt.loan_date).toLocaleDateString('vi-VN')}` : ''}
        {debt.due_date ? ` · Hạn trả ${new Date(debt.due_date).toLocaleDateString('vi-VN')}` : ''}
        {overdue ? <span className="expense"> · ⚠️ Quá hạn</span> : ''}
        {debt.note ? ` · ${debt.note}` : ''}</div>
      {debt.monthly_payment > 0 && (
        <div className="muted">Gốc vay {fmtVND(debt.total_amount)} · Lãi/tháng {fmtVND(debt.monthly_interest)} ·
          Trả gốc + lãi/tháng <b>{fmtVND(debt.monthly_payment)}</b>
          {debt.plan_start_month ? ` · Kế hoạch ${debt.plan_months} tháng từ ${debt.plan_start_month.split('-').reverse().join('/')}` : ''}
          {debt.auto_wallet_id ? ` · Tự trừ từ ${walletLabel(state, debt.auto_wallet_id)}` : ''}</div>
      )}
      {canManage ? (
        <div className="row" style={{ marginTop: 12 }}>
          {debt.remaining > 0 &&
            <button className="btn small grow" onClick={() => setSheet({ kind: 'repay', debt })}>Trả nợ</button>}
          <button className="btn small secondary grow" onClick={() => setSheet({ kind: 'debt', debt })}>✏️ Sửa</button>
          <button className="btn small danger grow" onClick={delPermanent}>🗑️ Xóa hẳn</button>
        </div>
      ) : <p className="muted">Bạn xem được tiến độ; khoản nợ chung do chủ nhà/người lớn quản lý.</p>}
      <details><summary>Lịch sử trả nợ ({history.length})</summary>
        {history.map((r) => (
          <div key={r.id} className="row" style={{ padding: '7px 0', borderBottom: '1px solid #F3F4F6' }}>
            <span className="grow">− Trả nợ · {memberName(state, r.actor_id)} · {walletLabel(state, r.source_wallet_id)}
              <div className="muted">{new Date(r.occurred_at).toLocaleDateString('vi-VN')}{r.note ? ` · ${r.note}` : ''}{r.undone_at ? ' · Đã hoàn tác' : ''}</div></span>
            <b className="expense">{fmtVND(r.amount)}</b>
            {!r.undone_at && canManage && (r.actor_id === state.user.id || walletLabel(state, r.source_wallet_id) !== 'Ví riêng của thành viên') &&
              <UndoRepayment id={r.id} />}
          </div>
        ))}
        {!history.length && <p className="muted">Chưa trả lần nào.</p>}
      </details>
    </div>
  );
}
function UndoRepayment({ id }) {
  return <button className="btn small secondary" onClick={async () => {
    if (!confirm('Hoàn tác lần trả này? Tiền sẽ trở về đúng ví đã trả và số còn nợ tăng lại.')) return;
    try { await api(`/api/repayments/${id}/undo`, { method: 'POST' }); location.reload(); }
    catch (e) { alert(e.message); }
  }}>Hoàn tác</button>;
}

function Home({ state, shared, mine, setSheet, setTab, reload, showToast }) {
  const [hide, setHide] = useState(false);
  const [decidingTransfer, setDecidingTransfer] = useState(null);
  const decideTransfer = async (t, decision) => {
    if (decidingTransfer) return;
    setDecidingTransfer(t.id);
    try {
      await api(`/api/transfers/${t.id}`, { method: 'POST', body: { decision } });
      showToast(decision === 'confirm' ? 'Đã xác nhận nhận tiền ✅' : 'Đã từ chối khoản chuyển');
      await reload();
      setDecidingTransfer(null);
    } catch (e) {
      alert(e.message || 'Chưa xác nhận được, chị thử lại giúp em nhé');
      setDecidingTransfer(null);
    }
  };
  const month = thisMonth();
  const totals = monthlyTotals(state.transactions, { scope: 'family', month });
  const recent = state.transactions.filter((t) => !t.deleted_at).slice(0, 6);
  const hour = new Date().getHours();
  const greeting = hour < 11 ? '☀️ Chào buổi sáng' : hour < 18 ? '🌤️ Chào buổi chiều' : '🌙 Chào buổi tối';
  const byCat = {};
  state.transactions
    .filter((t) => !t.deleted_at && t.scope === 'family' && t.type === 'expense' && t.occurred_at.startsWith(month))
    .forEach((t) => { byCat[t.category] = (byCat[t.category] || 0) + t.amount; });
  const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]).slice(0, 4);
  const sharedWallets = state.wallets.filter((w) => w.kind === 'shared_personal');
  const legacyShared = state.wallets.find((w) => w.kind === 'shared');
  const sharedBalance = sharedWallets.reduce((sum, w) => sum + (w.balance || 0), 0) + (legacyShared?.balance || 0);
  const totalAssets = sharedBalance + (mine?.balance || 0);
  const sharedPct = totalAssets > 0 ? Math.min(100, Math.max(0, (sharedBalance / totalAssets) * 100)) : 0;
  const money = (v) => (hide ? '•••••• đ' : fmtVND(v));
  return (<>
    <section className="hero-home">
      <div className="row">
        <div style={{fontSize:72}}>🏡</div>
        <div className="grow">
          <div className="hero-greet">{greeting}</div>
          <div className="hero-name">{state.family.name} ✨</div>
        </div>
        <button className="hero-bell" aria-label="Tài khoản và gia đình" onClick={() => setSheet({ kind: 'account' })}>🔔</button>
      </div>
      <div className="row" style={{ marginTop: 22 }}>
        <span className="hero-label">Ví chung của gia đình còn</span>
        <button className="hero-eye" onClick={() => setHide(!hide)} aria-label="Ẩn/hiện số tiền">{hide ? '🙈' : '👁️'}</button>
      </div>
      <div className="hero-balance">{money(sharedBalance)}</div>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <InstallButton />
        <div style={{fontSize:72}}>🏡</div>
      </div>
    </section>

    <div className="card overlap-card">
      <div className="grid2">
        <div><div className="muted">Đã chi</div><b className="expense">{money(totals.expense)}</b></div>
        <div style={{ borderLeft: '1px solid #EEF1F6', paddingLeft: 14 }}><div className="muted">Đã thu</div><b className="income">{money(totals.income)}</b></div>
      </div>
    </div>

    <div className="card">
      <h2 style={{ marginTop: 0 }}>👛 Tiền chung đang ở túi ai</h2>
      {sharedWallets.map((w) => (
        <div key={w.id} className="row" style={{ padding: '7px 0', borderBottom: '1px solid #F3F4F6' }}>
          <span className="grow">{walletLabel(state, w.id)}</span><b>{money(w.balance)}</b>
        </div>
      ))}
      <div className="row" style={{ padding: '9px 0 2px' }}>
        <span className="grow"><b>🏠 Ví chung của gia đình</b> <span className="muted">(tổng hai vợ chồng)</span></span>
        <b>{money(sharedBalance)}</b>
      </div>
    </div>

    {(state.transfers || []).filter((t) => t.status === 'pending').map((t) => (
      <div key={t.id} className="card" style={{ border: '2px solid var(--gold)' }}>
        <b>🔁 {t.to_user_id === state.user.id
          ? `${memberName(state, t.from_user_id)} chuyển cho bạn ${money(t.amount)}`
          : `Đang chờ ${memberName(state, t.to_user_id)} xác nhận nhận ${money(t.amount)}`}</b>
        <div className="muted">Vào {walletLabel(state, t.dest_wallet_id)}{t.note ? ` · ${t.note}` : ''}</div>
        {t.to_user_id === state.user.id && (
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn small grow" disabled={decidingTransfer === t.id} onClick={() => decideTransfer(t, 'confirm')}>{decidingTransfer === t.id ? '⏳ Đang xác nhận…' : '✅ Xác nhận đã nhận'}</button>
            <button className="btn small danger grow" disabled={decidingTransfer === t.id} onClick={() => decideTransfer(t, 'reject')}>Từ chối</button>
          </div>
        )}
      </div>
    ))}
    <button className="btn gold" style={{ marginBottom: 14 }} onClick={() => setSheet({ kind: 'transfer' })}>🔁 Chuyển tiền cho nhau</button>

    <div className="quick">
      <button onClick={() => setSheet({ kind: 'add' })}><span className="ic">📖</span>Ghi chép</button>
      <button onClick={() => setTab('savings')}><span className="ic">🌱</span>Hũ</button>
      <button onClick={() => setTab('debts')}><span className="ic">💳</span>Trả nợ</button>
      <button onClick={() => setTab('report')}><span className="ic">🧾</span>Báo cáo</button>
    </div>

    <div className="card">
      <div className="row"><h2 className="grow" style={{ margin: 0 }}>Chi theo danh mục</h2>
        <button className="pill-btn" onClick={() => setTab('report')}>Xem bảng &gt;</button></div>
      {cats.map(([c, v]) => (
        <ExpandableCategory key={c} state={state} label={c} total={v} format={money}
          txs={state.transactions.filter((t) => !t.deleted_at && t.scope === 'family' && t.type === 'expense' && t.category === c && t.occurred_at.startsWith(month))} />
      ))}
      {!cats.length && <p className="muted" style={{ marginBottom: 0 }}>Chưa có khoản chi nào tháng này.</p>}
    </div>

    <div className="card">
      <div className="summary3">
        <div className="pastel green"><span>Thu</span><b>{money(totals.income)}</b></div>
        <div className="pastel pink"><span>Chi</span><b>{money(totals.expense)}</b></div>
        <div className="pastel blue"><span>Còn dư</span><b>{money(totals.difference)}</b></div>
      </div>
      <div className="muted" style={{ marginTop: 16 }}>Tổng tài sản hai vợ chồng</div>
      <div className="assets">{money(totalAssets)}</div>
      <div className="progress"><div style={{ width: `${sharedPct}%`, background: 'var(--navy)' }} /></div>
    </div>

    <h2>🎯 Mục tiêu tiết kiệm nổi bật</h2>
    {state.goals.filter((g) => g.scope === 'family').slice(0, 3).map((g) => (
      <GoalCard key={g.id} state={state} goal={g} setSheet={setSheet} />
    ))}
    {!state.goals.length && <div className="card muted">Chưa có mục tiêu tiết kiệm.</div>}
    <h2>Giao dịch gần đây</h2>
    <div className="card">
      {groupSplitTxs(recent).map((g) => <TxGroup key={g[0].id} state={state} group={g} setSheet={setSheet} reload={reload} showToast={showToast} />)}
      {!recent.length && <p className="muted">Chưa có giao dịch. Bấm nút ＋ để thêm.</p>}
    </div>
  </>);
}

function Wallet({ state, shared, mine, setSheet, reload, showToast }) {
  const [tab, setTab] = useState('shared');
  const [month, setMonth] = useState('');
  const [member, setMember] = useState('');
  const [category, setCategory] = useState('');
  const wallet = tab === 'shared'
    ? { balance: state.wallets.filter((w) => w.kind !== 'private').reduce((sum, w) => sum + (w.balance || 0), 0) }
    : mine;
  const list = state.transactions.filter((t) => {
    if (tab === 'shared' && t.scope !== 'family') return false;
    if (tab === 'mine' && !(t.actor_id === state.user.id &&
      (t.source_wallet_id === mine?.id || t.dest_wallet_id === mine?.id))) return false;
    if (month && !t.occurred_at.startsWith(month)) return false;
    if (member && t.actor_id !== member) return false;
    if (category && t.category !== category) return false;
    return true;
  });
  const totals = monthlyTotals(state.transactions, {
    scope: tab === 'shared' ? 'family' : 'personal', month: thisMonth(),
    actorId: tab === 'mine' ? state.user.id : undefined,
  });
  const paidForFamily = state.transactions.filter((t) => !t.deleted_at && t.scope === 'family' &&
    t.type === 'expense' && t.actor_id === state.user.id && t.source_wallet_id === mine?.id)
    .reduce((s, t) => s + t.amount, 0);
  const contributed = state.contributions.filter((c) => !c.undone_at && c.kind === 'contribute' &&
    c.actor_id === state.user.id && c.source_wallet_id === mine?.id).reduce((s, c) => s + c.amount, 0);
  return (<>
    <div className="seg">
      <button className={tab === 'shared' ? 'on' : ''} onClick={() => setTab('shared')}>👛 Ví chung</button>
      <button className={tab === 'mine' ? 'on' : ''} onClick={() => setTab('mine')}>🔒 Ví riêng tiết kiệm</button>
    </div>
    <div className="hero">
      <div className="label">{tab === 'shared' ? 'SỐ DƯ GIA ĐÌNH' : 'SỐ DƯ CÁ NHÂN (chỉ mình bạn thấy)'}</div>
      <div className="balance">{fmtVND(wallet?.balance || 0)}</div>
      <div className="grid2">
        <div><div className="label">Thu tháng này</div><b>+{fmtVND(totals.income)}</b></div>
        <div><div className="label">Chi tháng này</div><b>−{fmtVND(totals.expense)}</b></div>
      </div>
    </div>
    {tab === 'mine' && (
      <div className="card grid2">
        <div><div className="muted">Đã chi hộ gia đình bằng tiền cá nhân</div><b>{fmtVND(paidForFamily)}</b></div>
        <div><div className="muted">Đã đóng góp tiết kiệm từ ví riêng</div><b className="savings">{fmtVND(contributed)}</b></div>
      </div>
    )}
    <div className="card">
      <h2>Bộ lọc</h2>
      <div className="grid2">
        <div><label>Tháng</label><input className="input" type="month" value={month} onChange={(e) => setMonth(e.target.value)} /></div>
        <div><label>Thành viên</label>
          <select className="input" value={member} onChange={(e) => setMember(e.target.value)}>
            <option value="">Tất cả</option>
            {state.members.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}
          </select></div>
      </div>
      <label>Danh mục</label>
      <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
        <option value="">Tất cả danh mục</option>
        {[...EXPENSE_CATEGORIES, ...INCOME_CATEGORIES].map((c) => <option key={c}>{c}</option>)}
      </select>
    </div>
    <div className="card">
      <h2>Lịch sử giao dịch</h2>
      {groupSplitTxs(list).map((g) => <TxGroup key={g[0].id} state={state} group={g} setSheet={setSheet} reload={reload} showToast={showToast} />)}
      {!list.length && <p className="muted">Không có giao dịch phù hợp.</p>}
    </div>
    {tab === 'shared' && (<>
      <div className="card"><h2>Thành viên</h2>
        {state.members.map((m) => (
          <div key={m.id} className="row" style={{ padding: '8px 0' }}>
            <span className="avatar">{m.avatar || m.display_name[0]}</span>
            <span className="grow"><b>{m.display_name}</b><div className="muted">{ROLE_LABEL[m.role]}{m.status === 'pending' ? ' · chờ xác nhận' : ''}</div></span>
          </div>
        ))}
      </div>
      <div className="card"><h2>Lịch sử thay đổi</h2>
        {state.audit.slice(0, 20).map((a) => (
          <div key={a.id} style={{ padding: '7px 0', borderBottom: '1px solid #F3F4F6' }}>
            {a.detail}<div className="muted">{a.actor_name} · {new Date(a.created_at).toLocaleString('vi-VN')}</div>
          </div>
        ))}
        {!state.audit.length && <p className="muted">Chưa có thay đổi.</p>}
      </div>
    </>)}
  </>);
}

function Savings({ state, setSheet }) {
  const [tab, setTab] = useState('family');
  const goals = state.goals.filter((g) => g.scope === tab);
  const canCreate = tab === 'personal' || state.membership.role !== 'child';
  return (<>
    <div className="seg">
      <button className={tab === 'family' ? 'on' : ''} onClick={() => setTab('family')}>Tiết kiệm gia đình</button>
      <button className={tab === 'personal' ? 'on' : ''} onClick={() => setTab('personal')}>Tiết kiệm của tôi</button>
    </div>
    {goals.map((g) => <GoalCard key={g.id} state={state} goal={g} setSheet={setSheet} />)}
    {!goals.length && <div className="card muted">Chưa có mục tiêu nào.</div>}
    {canCreate
      ? <button className="btn" onClick={() => setSheet({ kind: 'goal', scope: tab })}>＋ Tạo mục tiêu tiết kiệm</button>
      : <p className="muted">Trẻ em xem được tiến độ tiết kiệm chung; tạo/quản lý quỹ chung thuộc về chủ nhà và người lớn.</p>}
  </>);
}

function Debts({ state, setSheet, reload, showToast }) {
  const [tab, setTab] = useState('family');
  const [planOpen, setPlanOpen] = useState(false);
  const debts = (state.debts || []).filter((d) => d.scope === tab);
  const borrowed = (state.loans || []).filter((l) => l.scope === tab && l.direction === 'borrowed' && l.remaining > 0);
  const canCreate = tab === 'personal' || state.membership.role !== 'child';
  const totalRemaining = debts.reduce((s, d) => s + d.remaining, 0)
    + borrowed.reduce((s, l) => s + l.remaining, 0);
  const totalPrincipal = debts.reduce((s, d) => s + d.total_amount, 0)
    + borrowed.reduce((s, l) => s + l.total_amount, 0);
  const monthlyTotal = debts.reduce((s, d) => s + (d.remaining > 0 ? (d.monthly_payment || 0) : 0), 0);
  const monthlyInterest = debts.reduce((s, d) => s + (d.remaining > 0 ? (d.monthly_interest || 0) : 0), 0);
  // Kế hoạch trả theo từng tháng: cộng các khoản nợ có kế hoạch vào đúng tháng.
  const planByMonth = {};
  debts.forEach((d) => {
    if (d.remaining <= 0) return;
    if (!d.monthly_payment || !d.plan_start_month || !d.plan_months) {
      // Nợ không trả góp: tới tháng hạn trả phải trả hết phần còn lại.
      const mk = d.due_date ? String(d.due_date).slice(0, 7) : thisMonth();
      const paidInMonth = (state.repayments || [])
        .filter((r) => r.debt_id === d.id && !r.undone_at && String(r.occurred_at).startsWith(mk))
        .reduce((sum, r) => sum + r.amount, 0);
      if (!planByMonth[mk]) planByMonth[mk] = { total: 0, items: [] };
      planByMonth[mk].total += d.remaining;
      planByMonth[mk].items.push({ creditor: d.creditor,
        amount: d.remaining + paidInMonth, paid: paidInMonth });
      return;
    }
    // Kế hoạch không bắt đầu trước tháng vay.
    const loanMonth = d.loan_date ? String(d.loan_date).slice(0, 7) : d.plan_start_month;
    const startMonth = loanMonth > d.plan_start_month ? loanMonth : d.plan_start_month;
    const [sy, sm] = startMonth.split('-').map(Number);
    let left = d.remaining;
    for (let i = 0; i < d.plan_months && left > 0; i++) {
      const dt = new Date(sy, sm - 1 + i, 1);
      const mk = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
      const amt = Math.min(d.monthly_payment, left);
      if (!planByMonth[mk]) planByMonth[mk] = { total: 0, items: [] };
      planByMonth[mk].total += amt;
      const paidInMonth = (state.repayments || [])
        .filter((r) => r.debt_id === d.id && !r.undone_at && String(r.occurred_at).startsWith(mk))
        .reduce((sum, r) => sum + r.amount, 0);
      planByMonth[mk].items.push({ creditor: d.creditor, amount: amt, paid: Math.min(paidInMonth, amt) });
      left -= amt;
    }
  });
  // Tiền đi mượn cũng vào kế hoạch trả: tới tháng hẹn trả thì phải trả.
  borrowed.forEach((l) => {
    const mk = l.due_date ? String(l.due_date).slice(0, 7) : thisMonth();
    if (!planByMonth[mk]) planByMonth[mk] = { total: 0, items: [] };
    planByMonth[mk].total += l.remaining;
    const paidBorrowed = (state.loanRepayments || [])
      .filter((r) => r.loan_id === l.id && String(r.occurred_at).startsWith(mk))
      .reduce((sum, r) => sum + r.amount, 0);
    planByMonth[mk].items.push({ creditor: `🤝 Đi mượn · ${l.person}`,
      amount: l.remaining + paidBorrowed, paid: paidBorrowed });
  });
  const planMonths = Object.entries(planByMonth).sort((a, b) => a[0].localeCompare(b[0]));
  return (<>
    <div className="seg">
      <button className={tab === 'family' ? 'on' : ''} onClick={() => setTab('family')}>Nợ gia đình</button>
      <button className={tab === 'personal' ? 'on' : ''} onClick={() => setTab('personal')}>Nợ của tôi</button>
    </div>
    <div className="hero">
      <div className="label">{tab === 'family' ? 'TỔNG NỢ CÒN LẠI CỦA GIA ĐÌNH' : 'TỔNG NỢ CÒN LẠI CỦA TÔI'}</div>
      <div className="balance">{fmtVND(totalRemaining)}</div>
      <div className="grid2">
        <div><div className="label">Tổng gốc vay</div><b>{fmtVND(totalPrincipal)}</b></div>
        <div><div className="label">Trả mỗi tháng (gốc + lãi)</div><b>{fmtVND(monthlyTotal)}</b></div>
      </div>
      <div className="label" style={{ marginTop: 8 }}>Trong đó lãi mỗi tháng: {fmtVND(monthlyInterest)}
        {borrowed.length > 0 ? ` · Đã gồm tiền đi mượn còn phải trả ${fmtVND(borrowed.reduce((s, l) => s + l.remaining, 0))}` : ''}</div>
    </div>
    {planMonths.length > 0 && (
      <div className="card">
        <div className="row">
          <h2 className="grow" style={{ margin: 0 }}>📅 Kế hoạch trả theo tháng</h2>
          <button className="pill-btn" onClick={() => setPlanOpen(!planOpen)}>{planOpen ? 'Thu gọn ▲' : 'Xổ ra ▼'}</button>
        </div>
        {planOpen && (<>
        {planMonths.map(([mk, v]) => (
          <div key={mk} style={{ padding: '8px 0', borderBottom: '1px solid #F3F4F6' }}>
            <div className="row"><b className="grow">Tháng {mk.split('-').reverse().join('/')}</b><b className="expense">{fmtVND(v.items.reduce((sum, it) => sum + Math.max(0, it.amount - (it.paid || 0)), 0))}</b></div>
            {v.items.map((it, i) => {
              const left = Math.max(0, it.amount - (it.paid || 0));
              const done = left === 0 && it.amount > 0;
              return (
                <div key={i} className="row muted" style={done ? { textDecoration: 'line-through', opacity: 0.55 } : {}}>
                  <span className="grow">· {it.creditor}{done ? ' ✅ đã trả' : it.paid > 0 ? ` (đã trả ${fmtVND(it.paid)})` : ''}</span>
                  <span>{done ? fmtVND(it.amount) : fmtVND(left)}</span>
                </div>
              );
            })}
          </div>
        ))}
        </>)}
      </div>
    )}
    {debts.map((d) => <DebtCard key={d.id} state={state} debt={d} setSheet={setSheet} reload={reload} showToast={showToast} />)}
    {borrowed.map((l) => (
      <div className="card" key={l.id}>
        <div className="row"><b className="grow">🤝 Đi mượn · {l.person}</b>
          <b className="expense">{fmtVND(l.remaining)}</b></div>
        <div className="muted">
          Mượn {fmtVND(l.total_amount)} · Đã trả {fmtVND(l.paid)}
          {l.due_date ? ` · Hẹn trả ${new Date(l.due_date).toLocaleDateString('vi-VN')}` : ''}
        </div>
        <div className="progress"><div style={{ width: `${Math.min(100, Math.round((l.paid / l.total_amount) * 100))}%` }} /></div>
        <div className="row" style={{ marginTop: 10, gap: 8 }}>
          <button className="btn small grow" onClick={() => setSheet({ kind: 'loanRepay', loan: l })}>Trả bớt</button>
          <button className="btn small secondary grow" onClick={() => setSheet({ kind: 'loan', scope: tab, direction: 'borrowed', loan: l })}>✏️ Sửa</button>
        </div>
      </div>
    ))}
    {!debts.length && !borrowed.length && <div className="card muted">Chưa có khoản nợ nào. 🎉</div>}
    {canCreate
      ? <button className="btn" onClick={() => setSheet({ kind: 'debt', scope: tab })}>＋ Thêm khoản nợ</button>
      : <p className="muted">Trẻ em xem được khoản nợ chung; tạo/quản lý khoản nợ chung thuộc về chủ nhà và người lớn.</p>}
    <Loans state={state} scope={tab} setSheet={setSheet} reload={reload} showToast={showToast} />
  </>);
}



function WalletTickList({ state, wallets, ticked, setTicked, amount }) {
  const sharedPersonal = wallets.filter((w) => w.kind === 'shared_personal' || w.kind === 'shared');
  const familyTotal = sharedPersonal.reduce((sum, w) => sum + (w.balance || 0), 0);
  const expand = (ids) => ids.flatMap((id) =>
    id === 'family' ? sharedPersonal.map((w) => w.id) : [id]);
  const previewFor = (ids) => {
    const map = {};
    if (!digits(amount)) return map;
    let rem = Number(digits(amount));
    for (const id of expand(ids)) {
      const ww = wallets.find((x) => x.id === id);
      const take = Math.min(Math.max(ww?.balance || 0, 0), rem);
      map[id] = (map[id] || 0) + take;
      rem -= take;
    }
    return map;
  };
  const previews = previewFor(ticked);
  const row = (id, label, balance) => {
    const idx = ticked.indexOf(id);
    const take = id === 'family'
      ? sharedPersonal.reduce((sum, w) => sum + (previews[w.id] || 0), 0)
      : previews[id];
    return (
      <button key={id} className={`chip ${idx >= 0 ? 'on' : ''}`}
        style={{ display: 'block', width: '100%', textAlign: 'left', margin: '6px 0' }}
        onClick={() => setTicked(idx >= 0 ? ticked.filter((x) => x !== id) : [...ticked, id])}>
        {idx >= 0 ? `☑ ${idx + 1}. ` : '☐ '}{label} · {fmtVND(balance)}
        {idx >= 0 && digits(amount) ? ` · trừ ${fmtVND(take || 0)}` : ''}
      </button>
    );
  };
  return (<>
    {sharedPersonal.length > 0 && row('family', '🏠 Ví chung của gia đình (tổng hai vợ chồng)', familyTotal)}
    {wallets.map((w) => row(w.id, walletLabel(state, w.id), w.balance))}
  </>);
}
function expandTicked(state, ticked) {
  const sharedPersonal = state.wallets.filter((w) => w.kind === 'shared_personal' || w.kind === 'shared');
  const out = [];
  for (const id of ticked) {
    if (id === 'family') sharedPersonal.forEach((w) => { if (!out.includes(w.id)) out.push(w.id); });
    else if (!out.includes(id)) out.push(id);
  }
  return out;
}

function Loans({ state, scope, setSheet, reload, showToast }) {
  const [dir, setDir] = useState('lent');
  const loans = (state.loans || []).filter((l) => l.scope === scope && l.direction === dir);
  const totalRemaining = loans.reduce((sum, l) => sum + l.remaining, 0);
  const del = async (loan, e) => {
    const b = e.currentTarget;
    if (!b.dataset.armed) {
      b.dataset.armed = '1'; b.textContent = '⚠️ Xóa hẳn?';
      setTimeout(() => { delete b.dataset.armed; b.textContent = '🗑️ Xóa hẳn'; }, 5000);
      return;
    }
    try {
      await api(`/api/loans/${loan.id}`, { method: 'DELETE' });
      await reload(); showToast('Đã xóa hẳn khoản mượn ✅');
    } catch (err) { alert(err.message); }
  };
  return (<>
    <h2 style={{ marginTop: 24 }}>🤝 Mượn tiền</h2>
    <p className="muted">Tiền cho mượn / đi mượn ghi riêng ở đây, không tính vào khoản thu hay khoản chi. Tới hồi thu lại hoặc trả thì ghi lần thu/trả.</p>
    <div className="seg">
      <button className={dir === 'lent' ? 'on' : ''} onClick={() => setDir('lent')}>Cho mượn</button>
      <button className={dir === 'borrowed' ? 'on' : ''} onClick={() => setDir('borrowed')}>Đi mượn</button>
    </div>
    <div className="card">
      <div className="row"><b className="grow">{dir === 'lent' ? 'Tổng còn phải thu lại' : 'Tổng còn phải trả'}</b>
        <b className={dir === 'lent' ? 'income' : 'expense'}>{fmtVND(totalRemaining)}</b></div>
    </div>
    {loans.map((l) => (
      <div className="card" key={l.id}>
        <div className="row"><b className="grow">{l.person}</b>
          <b className={dir === 'lent' ? 'income' : 'expense'}>{fmtVND(l.remaining)}</b></div>
        <div className="muted">
          {dir === 'lent' ? 'Cho mượn' : 'Mượn'} {fmtVND(l.total_amount)} · Đã {dir === 'lent' ? 'thu lại' : 'trả'} {fmtVND(l.paid)}
          {l.due_date ? ` · Hẹn ${new Date(l.due_date).toLocaleDateString('vi-VN')}` : ''}
          {l.remaining === 0 ? ' · ✅ Xong' : ''}
        </div>
        {l.note ? <div className="muted">{l.note}</div> : null}
        <div className="row" style={{ marginTop: 10, gap: 8 }}>
          {l.remaining > 0 && (
            <button className="btn small grow" onClick={() => setSheet({ kind: 'loanRepay', loan: l })}>
              {dir === 'lent' ? 'Thu lại' : 'Trả bớt'}</button>
          )}
          <button className="btn small secondary grow" onClick={() => setSheet({ kind: 'loan', scope, direction: dir, loan: l })}>✏️ Sửa</button>
          <button className="btn small danger grow" onClick={(e) => del(l, e)}>🗑️ Xóa hẳn</button>
        </div>
      </div>
    ))}
    {!loans.length && <div className="card muted">{dir === 'lent' ? 'Chưa cho ai mượn.' : 'Chưa mượn của ai.'}</div>}
    <button className="btn" onClick={() => setSheet({ kind: 'loan', scope, direction: dir })}>
      {dir === 'lent' ? '＋ Ghi khoản cho mượn' : '＋ Ghi khoản đi mượn'}</button>
  </>);
}
function LoanSheet({ state, presetScope, direction, loan, close, reload, showToast }) {
  const wallets = presetScope === 'personal'
    ? state.wallets.filter((w) => w.kind === 'private')
    : state.wallets.filter((w) => w.kind !== 'shared' || (w.balance || 0) !== 0);
  // Tiền đi mượn của gia đình vào ví chung: mặc định ví chung của người ghi,
  // chỉ chọn trong các ví chung, không vào ví riêng.
  const inflowWallets = presetScope === 'personal' ? wallets
    : wallets.filter((w) => w.kind === 'shared_personal' || w.kind === 'shared');
  const myShared = inflowWallets.find((w) => w.kind === 'shared_personal' && w.owner_id === state.user.id);
  const [person, setPerson] = useState(loan?.person || '');
  const [amount, setAmount] = useState(loan ? String(loan.total_amount) : '');
  const [walletId, setWalletId] = useState(myShared?.id || inflowWallets[0]?.id || wallets[0]?.id || '');
  const [ticked, setTicked] = useState([]);
  const [dueDate, setDueDate] = useState(loan?.due_date ? String(loan.due_date).slice(0, 10) : '');
  const [note, setNote] = useState(loan?.note || '');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const body = { person, totalAmount: Number(digits(amount)), dueDate: dueDate || null, note };
      if (loan) {
        await api(`/api/loans/${loan.id}`, { method: 'PATCH', body });
        showToast('Đã sửa khoản mượn ✅');
      } else {
        await api('/api/loans', { method: 'POST', body: { ...body, direction, scope: presetScope,
          walletId: expandTicked(state, ticked)[0] || walletId, walletIds: direction === 'lent' ? expandTicked(state, ticked) : undefined } });
        showToast(direction === 'lent' ? 'Đã ghi khoản cho mượn 🤝' : 'Đã ghi khoản đi mượn 🤝');
      }
      close(); await reload();
    } catch (e) { alert(e.message); }
    finally { setBusy(false); }
  };
  return (
    <Sheet title={loan ? 'Sửa khoản mượn' : direction === 'lent' ? 'Ghi khoản cho mượn' : 'Ghi khoản đi mượn'} close={close}>
      <label>{direction === 'lent' ? 'Cho ai mượn *' : 'Mượn của ai *'}</label>
      <input className="input" value={person} onChange={(e) => setPerson(e.target.value)} placeholder="Tên người" />
      <label>Số tiền (đ) *</label>
      <input className="input" inputMode="numeric" value={fmtInput(amount)}
        onChange={(e) => setAmount(e.target.value)} placeholder="5.000.000" />
      {!loan && (direction === 'lent' ? (<>
        <label>Lấy từ ví nào? Tick theo thứ tự trừ *</label>
        <p className="muted">Ví tick trước bị trừ trước, thiếu mới trừ qua ví tick sau. Ví chung gia đình = tổng ví chung hai vợ chồng.</p>
        <WalletTickList state={state} wallets={wallets} ticked={ticked} setTicked={setTicked} amount={amount} />
      </>) : (<>
        <label>Tiền mượn vào ví chung nào *</label>
        <select className="input" value={walletId} onChange={(e) => setWalletId(e.target.value)}>
          {inflowWallets.map((w) => (
            <option key={w.id} value={w.id}>{walletLabel(state, w.id)} · {fmtVND(w.balance)}</option>
          ))}
        </select>
      </>))}
      <label>Ngày hẹn {direction === 'lent' ? 'thu lại' : 'trả'}</label>
      <input className="input" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
      <label>Ghi chú</label>
      <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Mượn làm ăn, mượn đóng học…" />
      <p className="muted">Khoản này ghi riêng mục Mượn tiền, không tính vào thu/chi của nhà.</p>
      <button className="btn" disabled={busy} onClick={submit} style={{ marginTop: 12 }}>
        {busy ? 'Đang lưu…' : loan ? 'Lưu sửa' : 'Ghi khoản mượn'}
      </button>
    </Sheet>
  );
}
function LoanRepaySheet({ state, loan, close, reload, showToast }) {
  const wallets = loan.scope === 'personal'
    ? state.wallets.filter((w) => w.kind === 'private')
    : state.wallets.filter((w) => w.kind !== 'shared' || (w.balance || 0) !== 0);
  const myShared = wallets.find((w) => w.kind === 'shared_personal' && w.owner_id === state.user.id);
  const [amount, setAmount] = useState('');
  const [walletId, setWalletId] = useState(myShared?.id || wallets[0]?.id || '');
  const [ticked, setTicked] = useState([]);
  const [busy, setBusy] = useState(false);
  const lent = loan.direction === 'lent';
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await api(`/api/loans/${loan.id}/repay`, { method: 'POST',
        body: { amount: Number(digits(amount)), walletId: expandTicked(state, ticked)[0] || walletId,
          walletIds: lent ? undefined : expandTicked(state, ticked) } });
      close(); await reload();
      showToast(lent ? 'Đã thu lại tiền cho mượn 🤝' : 'Đã trả bớt tiền đã mượn 🤝');
    } catch (e) { alert(e.message); }
    finally { setBusy(false); }
  };
  return (
    <Sheet title={`${lent ? 'Thu lại' : 'Trả bớt'} · ${loan.person}`} close={close}>
      <p className="muted">Tổng {fmtVND(loan.total_amount)} · Đã {lent ? 'thu' : 'trả'} {fmtVND(loan.paid)} ·
        Còn <b>{fmtVND(loan.remaining)}</b></p>
      <label>Số tiền lần này (đ) *</label>
      <input className="input" inputMode="numeric" value={fmtInput(amount)}
        onChange={(e) => setAmount(e.target.value)} placeholder="1.000.000" />
      {lent ? (<>
        <label>Thu vào ví *</label>
        <select className="input" value={walletId} onChange={(e) => setWalletId(e.target.value)}>
          {wallets.map((w) => (
            <option key={w.id} value={w.id}>{walletLabel(state, w.id)} · {fmtVND(w.balance)}</option>
          ))}
        </select>
      </>) : (<>
        <label>Trả từ ví nào? Tick theo thứ tự trừ *</label>
        <p className="muted">Ví tick trước bị trừ trước, thiếu mới trừ qua ví tick sau. Ví chung gia đình = tổng ví chung hai vợ chồng.</p>
        <WalletTickList state={state} wallets={wallets} ticked={ticked} setTicked={setTicked} amount={amount} />
      </>)}
      <button className="btn" disabled={busy} onClick={submit} style={{ marginTop: 12 }}>
        {busy ? 'Đang lưu…' : lent ? 'Xác nhận thu lại' : 'Xác nhận trả'}
      </button>
    </Sheet>
  );
}

function Report({ state, shared, mine }) {
  const [scope, setScope] = useState('family');
  const [month, setMonth] = useState(thisMonth());
  const txs = state.transactions.filter((t) => !t.deleted_at && t.scope === scope &&
    t.occurred_at.startsWith(month) && (scope === 'family' || t.actor_id === state.user.id));
  const totals = monthlyTotals(state.transactions, {
    scope, month, actorId: scope === 'personal' ? state.user.id : undefined,
  });
  const byCat = {};
  txs.filter((t) => t.type === 'expense').forEach((t) => { byCat[t.category] = (byCat[t.category] || 0) + t.amount; });
  const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  const colors = ['#5B21B6', '#D4A843', '#0F766E', '#DC2626', '#2563EB', '#DB2777', '#65A30D', '#9333EA'];
  let acc = 0;
  const pie = cats.length ? `conic-gradient(${cats.map(([, v], i) => {
    const from = acc; acc += (v / (totals.expense || 1)) * 360;
    return `${colors[i % colors.length]} ${from}deg ${acc}deg`;
  }).join(',')})` : '#E5E7EB';
  const largest = [...txs].filter((t) => t.type === 'expense').sort((a, b) => b.amount - a.amount).slice(0, 5);
  const byMember = {};
  txs.filter((t) => t.type === 'expense').forEach((t) => { byMember[t.actor_id] = (byMember[t.actor_id] || 0) + t.amount; });
  const savingTotal = state.goals.filter((g) => g.scope === scope).reduce((s, g) => s + g.saved, 0);
  const maxBar = Math.max(totals.income, totals.expense, 1);
  // Sao kê chi tiết: gom mọi khoản trong tháng theo loại + danh mục
  // (thu, chi, trả nợ, chuyển ví, mượn) để bấm vào là xổ từng khoản.
  const groupMap = {};
  for (const t of txs) {
    const key = `${t.type}|${t.category || 'Chuyển ví'}`;
    if (!groupMap[key]) groupMap[key] = { key, type: t.type, category: t.category || '🔁 Chuyển ví', total: 0, txs: [] };
    groupMap[key].total += t.amount;
    groupMap[key].txs.push(t);
  }
  const typeOrder = { income: 0, expense: 1, transfer: 2 };
  const typeLabel = { income: 'Thu', expense: 'Chi', transfer: 'Chuyển ví' };
  const statementGroups = Object.values(groupMap)
    .sort((a, b) => (typeOrder[a.type] - typeOrder[b.type]) || (b.total - a.total));
  const incomeCats = statementGroups.filter((g) => g.type === 'income');
  const debtPaidMonth = txs.filter((t) => t.type === 'expense' && String(t.category || '').startsWith('💳'))
    .reduce((s, t) => s + t.amount, 0);
  const exportStatement = () => {
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [];
    lines.push(esc(`Sao kê ${scope === 'family' ? 'gia đình' : 'cá nhân'} tháng ${month} — ${state.family.name}`));
    lines.push(['Tổng thu', totals.income].map(esc).join(';'));
    lines.push(['Tổng chi (gồm trả nợ)', totals.expense].map(esc).join(';'));
    lines.push(['Trong đó trả nợ', debtPaidMonth].map(esc).join(';'));
    lines.push(['Chênh lệch thu chi', totals.difference].map(esc).join(';'));
    lines.push('');
    lines.push(['TỔNG HỢP THEO DANH MỤC'].map(esc).join(';'));
    lines.push(['Loại', 'Danh mục', 'Số khoản', 'Tổng tiền'].map(esc).join(';'));
    for (const g of statementGroups)
      lines.push([typeLabel[g.type], g.category, g.txs.length, g.total].map(esc).join(';'));
    lines.push('');
    lines.push(['CHI TIẾT TỪNG KHOẢN'].map(esc).join(';'));
    lines.push(['Ngày', 'Loại', 'Danh mục', 'Ghi chú (mua gì / thu từ đâu)', 'Người thực hiện', 'Ví nguồn', 'Ví nhận', 'Số tiền'].map(esc).join(';'));
    const sorted = [...txs].sort((a, b) => new Date(a.occurred_at) - new Date(b.occurred_at));
    for (const t of sorted) {
      lines.push([
        new Date(t.occurred_at).toLocaleDateString('vi-VN'),
        typeLabel[t.type] || t.type,
        t.category || 'Chuyển ví',
        t.note || '',
        memberName(state, t.actor_id),
        walletLabel(state, t.source_wallet_id),
        t.dest_wallet_id ? walletLabel(state, t.dest_wallet_id) : '',
        t.type === 'income' ? t.amount : t.type === 'expense' ? -t.amount : t.amount,
      ].map(esc).join(';'));
    }
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sao-ke-${scope === 'family' ? 'gia-dinh' : 'ca-nhan'}-${month}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (<>
    <div className="seg">
      <button className={scope === 'family' ? 'on' : ''} onClick={() => setScope('family')}>Báo cáo chung</button>
      <button className={scope === 'personal' ? 'on' : ''} onClick={() => setScope('personal')}>Báo cáo cá nhân</button>
    </div>
    <div className="card">
      <label>Tháng</label>
      <input className="input" type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
      <div className="grid2" style={{ marginTop: 12 }}>
        <div><div className="muted">Tổng thu</div><b className="income">+{fmtVND(totals.income)}</b></div>
        <div><div className="muted">Tổng chi</div><b className="expense">−{fmtVND(totals.expense)}</b></div>
        <div><div className="muted">Chênh lệch thu chi</div><b>{fmtVND(totals.difference)}</b></div>
        <div><div className="muted">Số dư khả dụng</div><b>{fmtVND(scope === 'family' ? shared?.balance : mine?.balance)}</b></div>
        <div><div className="muted">Tổng đang tiết kiệm</div><b className="savings">{fmtVND(savingTotal)}</b></div>
        <div><div className="muted">Đã trả nợ trong tháng</div><b className="expense">−{fmtVND(debtPaidMonth)}</b></div>
      </div>
      <button className="btn gold" style={{ marginTop: 14 }} onClick={exportStatement}>
        🧾 Xuất sao kê tháng {month.slice(5)}/{month.slice(0, 4)} (file Excel)
      </button>
      <p className="muted" style={{ marginBottom: 0 }}>File sao kê gồm tổng thu, tổng chi, tiền trả nợ, tổng theo từng danh mục và chi tiết từng khoản theo ngày kèm ghi chú. Cuối tháng chị bấm nút này để giữ một bản sao lưu riêng.</p>
    </div>
    <div className="card"><h2>Thu / chi trong tháng</h2>
      <div className="bar-row"><span style={{ width: 52 }}>Thu</span><div className="bar" style={{ width: `${(totals.income / maxBar) * 55}%`, background: '#15803D' }} /><b>+{fmtVND(totals.income)}</b></div>
      <div className="bar-row"><span style={{ width: 52 }}>Chi</span><div className="bar" style={{ width: `${(totals.expense / maxBar) * 55}%`, background: '#DC2626' }} /><b>−{fmtVND(totals.expense)}</b></div>
    </div>
    <div className="card"><h2>Chi tiêu theo danh mục</h2>
      <div className="row" style={{ marginBottom: 8 }}>
        <div style={{ width: 110, height: 110, borderRadius: '50%', background: pie, flex: '0 0 auto' }} />
        <div className="grow">
          {cats.map(([c, v], i) => (
            <div key={c} className="row" style={{ padding: '4px 0' }}>
              <span style={{ width: 12, height: 12, borderRadius: 3, background: colors[i % colors.length] }} />
              <span className="grow">{c}</span><b>{Math.round((v / (totals.expense || 1)) * 100)}%</b>
            </div>
          ))}
          {!cats.length && <p className="muted">Chưa có chi tiêu trong tháng.</p>}
        </div>
      </div>
      <p className="muted">Bấm vào từng danh mục, ví dụ Đi chợ, để xổ xuống từng khoản theo ngày và ghi chú mua gì.</p>
      {cats.map(([c, v], i) => (
        <ExpandableCategory key={c} state={state} label={c} total={v} color={colors[i % colors.length]}
          txs={txs.filter((t) => t.type === 'expense' && t.category === c)} />
      ))}
    </div>
    <div className="card"><h2>Thu theo danh mục</h2>
      {incomeCats.map((g) => (
        <ExpandableCategory key={g.key} state={state} label={g.category} total={g.total} sign="+" txs={g.txs} />
      ))}
      {!incomeCats.length && <p className="muted">Chưa có khoản thu trong tháng.</p>}
    </div>
    <div className="card"><h2>🧾 Sao kê chi tiết trong tháng</h2>
      <p className="muted">Tất cả thu, chi, trả nợ và chuyển ví trong tháng, gom theo danh mục. Bấm từng mục để xem rõ ngày nào, mua gì, ghi chú gì và tổng của mục đó.</p>
      {statementGroups.map((g) => (
        <ExpandableCategory key={g.key} state={state}
          label={`${typeLabel[g.type]} · ${g.category}`} total={g.total}
          sign={g.type === 'income' ? '+' : g.type === 'expense' ? '−' : '⇄'} txs={g.txs} />
      ))}
      {!statementGroups.length && <p className="muted">Chưa có giao dịch nào trong tháng này.</p>}
      <div className="row" style={{ paddingTop: 12 }}>
        <span className="grow"><b>Tổng thu − tổng chi</b></span>
        <b>{fmtVND(totals.difference)}</b>
      </div>
    </div>
    <div className="card"><h2>Khoản chi lớn nhất</h2>
      {largest.map((t) => <div key={t.id} className="row" style={{ padding: '7px 0' }}>
        <span className="grow">{t.category} · {memberName(state, t.actor_id)}</span><b className="expense">−{fmtVND(t.amount)}</b></div>)}
      {!largest.length && <p className="muted">Chưa có khoản chi.</p>}
    </div>
    {scope === 'family' && (
      <div className="card"><h2>Chi chung theo người thực hiện</h2>
        {Object.entries(byMember).map(([id, v]) => (
          <div key={id} className="row" style={{ padding: '7px 0' }}>
            <span className="grow">{memberName(state, id)}</span><b>−{fmtVND(v)}</b></div>
        ))}
        {!Object.keys(byMember).length && <p className="muted">Chưa có dữ liệu.</p>}
      </div>
    )}
  </>);
}

function Sheet({ title, close, children }) {
  return (
    <div className="sheet" onClick={close}>
      <div className="sheetbox" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 className="grow">{title}</h2>
          <button className="btn small secondary" onClick={close}>Đóng</button></div>
        {children}
      </div>
    </div>
  );
}

function AddSheet({ state, shared, mine, preset, close, reload, showToast }) {
  const [type, setType] = useState(preset?.type || 'expense');
  const [amount, setAmount] = useState('');
  const [scope, setScope] = useState('family');
  // Default to the money this person holds for the family, so saving a
  // normal expense never silently fails for "no wallet chosen".
  const myShared = state.wallets.find((w) => w.kind === 'shared_personal' && w.owner_id === state.user.id);
  const firstWallet = state.wallets.find((w) => w.kind !== 'shared');
  const [sourceId, setSourceId] = useState(myShared?.id || shared?.id || firstWallet?.id || '');
  const [ticked, setTicked] = useState(myShared ? [myShared.id] : []); // ví tick theo thứ tự trừ tiền
  const [destId, setDestId] = useState(mine?.id || firstWallet?.id || '');
  const [category, setCategory] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [receipt, setReceipt] = useState(null);
  const [errs, setErrs] = useState({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const requestId = useRef(crypto.randomUUID());
  const cats = type === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;

  const onReceipt = (file) => {
    if (!file) return setReceipt(null);
    if (!['image/jpeg', 'image/png'].includes(file.type)) return setErrs({ receipt: 'Hóa đơn phải là ảnh JPG hoặc PNG' });
    if (file.size > 2 * 1024 * 1024) return setErrs({ receipt: 'Ảnh hóa đơn tối đa 2MB' });
    const reader = new FileReader();
    reader.onload = () => setReceipt({ mime: file.type, data: String(reader.result).split(',')[1] });
    reader.onerror = () => setErrs({ receipt: 'Tải ảnh lỗi, vui lòng thử lại' });
    reader.readAsDataURL(file);
  };
  const submit = async () => {
    if (busy) return; // double-submit protection (plus server idempotency key)
    const e = {};
    if (!digits(amount)) e.amount = 'Vui lòng nhập số tiền';
    else if (Number(digits(amount)) <= 0) e.amount = 'Số tiền phải lớn hơn 0 đồng';
    if (type !== 'transfer' && !category) e.category = 'Vui lòng chọn danh mục';
    if (type === 'expense' && scope === 'family' && !ticked.length) e.sourceWalletId = 'Tick ít nhất một ví để trừ tiền';
    else if (!(type === 'expense' && scope === 'family') && !sourceId) e.sourceWalletId = 'Vui lòng chọn ví';
    setErrs(e);
    if (Object.keys(e).length) {
      // Show the reason right above the save button: field errors higher
      // up the long sheet are off-screen and looked like a frozen button.
      setFormError(Object.values(e)[0]);
      return;
    }
    setFormError('');
    setBusy(true);
    try {
      await api('/api/transactions', { method: 'POST', body: {
        type, amount: Number(digits(amount)), scope: type === 'transfer' ? 'family' : scope,
        sourceWalletId: expandTicked(state, ticked)[0] || sourceId,
        sourceWalletIds: type === 'expense' && scope === 'family' ? expandTicked(state, ticked) : undefined,
        destWalletId: type === 'transfer' ? destId : undefined,
        category, note, date: new Date(date).toISOString(), receipt,
        clientRequestId: requestId.current,
      } });
      close(); showToast('Đã lưu giao dịch ✅'); reload();
    } catch (err) {
      setErrs(err.errors || {});
      setFormError(err.errors ? Object.values(err.errors)[0] : err.message);
    }
    finally { setBusy(false); }
  };
  return (
    <Sheet title="Thêm giao dịch" close={close}>
      <div className="seg">
        {[['expense', 'Khoản chi'], ['income', 'Khoản thu'], ['transfer', 'Chuyển ví']].map(([v, l]) => (
          <button key={v} className={type === v ? 'on' : ''} onClick={() => { setType(v); setCategory(''); }}>{l}</button>
        ))}
      </div>
      <label>Số tiền (đ) *</label>
      <input className="input" inputMode="numeric" style={{ fontSize: 24, fontWeight: 800 }}
        value={fmtInput(amount)} onChange={(e) => setAmount(e.target.value)} placeholder="105.000" />
      {errs.amount && <p className="err">{errs.amount}</p>}
      {type !== 'transfer' && (<>
        <label>{type === 'expense' ? 'Chi cho' : 'Thu cho'} *</label>
        <div className="chips" style={{ margin: '6px 0 12px' }}>
          <button className={`chip ${scope === 'family' ? 'on' : ''}`} onClick={() => setScope('family')}>Gia đình</button>
          <button className={`chip ${scope === 'personal' ? 'on' : ''}`}
            onClick={() => { setScope('personal'); setSourceId(mine?.id || ''); }}>Cá nhân</button>
        </div>
      </>)}
      {type === 'expense' && scope === 'family' ? (<>
        <label>Trừ tiền từ ví nào? Tick theo thứ tự trừ *</label>
        <p className="muted">Ví tick trước bị trừ trước, thiếu mới trừ qua ví tick sau. Ví chung gia đình = tổng ví chung hai vợ chồng.</p>
        <WalletTickList state={state} wallets={state.wallets.filter((w) => w.kind === 'shared_personal' || w.kind === 'private' || (w.kind === 'shared' && (w.balance || 0) !== 0))} ticked={ticked} setTicked={setTicked} amount={amount} />
        {errs.sourceWalletId && <p className="err">{errs.sourceWalletId}</p>}
      </>) : (<>
        <label>{type === 'income' ? 'Ví nhận' : 'Nguồn tiền'} *</label>
        <select className="input" value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
          {state.wallets.filter((w) => w.kind !== 'shared').map((w) => (
            <option key={w.id} value={w.id}>{walletLabel(state, w.id)} · {fmtVND(w.balance)}</option>
          ))}
        </select>
        {errs.sourceWalletId && <p className="err">{errs.sourceWalletId}</p>}
      </>)}
      {type === 'transfer' && (<>
        <label>Ví nhận *</label>
        <select className="input" value={destId} onChange={(e) => setDestId(e.target.value)}>
          {state.wallets.filter((w) => w.kind !== 'shared').map((w) => (
            <option key={w.id} value={w.id}>{walletLabel(state, w.id)} · {fmtVND(w.balance)}</option>
          ))}
        </select>
        {errs.destWalletId && <p className="err">{errs.destWalletId}</p>}
      </>)}
      {type !== 'transfer' && (<>
        <label>Danh mục *</label>
        <div className="chips" style={{ margin: '6px 0' }}>
          {cats.map((c) => <button key={c} className={`chip ${category === c ? 'on' : ''}`} onClick={() => setCategory(c)}>{c}</button>)}
        </div>
        {errs.category && <p className="err">{errs.category}</p>}
      </>)}
      <label>Ghi chú — {type === 'income' ? 'thu từ đâu?' : type === 'transfer' ? 'chuyển để làm gì?' : 'mua gì?'}</label>
      <input className="input" value={note} onChange={(e) => setNote(e.target.value)}
        placeholder={type === 'expense' ? 'Ví dụ: thịt heo, rau củ, trái cây…' : 'Ghi rõ để cuối tháng xem sao kê là nhớ ngay'} />
      <p className="muted">Người thực hiện: {state.user.display_name} · Thời gian: hôm nay</p>
      <details><summary>Tùy chỉnh thêm</summary>
        <label>Ngày</label>
        <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <label>Đính kèm hóa đơn (JPG/PNG, tối đa 2MB)</label>
        <input className="input" type="file" accept="image/jpeg,image/png" onChange={(e) => onReceipt(e.target.files[0])} />
        {errs.receipt && <p className="err">{errs.receipt}</p>}
        {receipt && <p className="muted">🧾 Đã đính kèm hóa đơn</p>}
      </details>
      {formError && <p className="err" style={{ fontSize: 16 }}>⚠️ {formError}</p>}
      <button className="btn" disabled={busy} onClick={submit}>{busy ? 'Đang lưu…' : 'LƯU GIAO DỊCH'}</button>
    </Sheet>
  );
}

function TxSheet({ state, tx, close, reload, showToast }) {
  const isMine = tx.actor_id === state.user.id;
  const sourceVisible = state.wallets.find((w) => w.id === tx.source_wallet_id);
  // Owner editing another member's family expense paid from their private
  // wallet (source not visible to us) may only change category/note.
  const categoryOnly = !isMine && state.membership.role === 'owner' && tx.scope === 'family' && !sourceVisible;
  const canEdit = isMine || (state.membership.role === 'owner' && tx.scope === 'family');
  const canDelete = isMine || (state.membership.role === 'owner' && tx.scope === 'family' && !!sourceVisible);
  const [amount, setAmount] = useState(String(tx.amount));
  const [category, setCategory] = useState(tx.category);
  const [note, setNote] = useState(tx.note || '');
  const [errs, setErrs] = useState({});
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const cats = tx.type === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
  const save = async () => {
    setBusy(true);
    try {
      await api(`/api/transactions/${tx.id}`, { method: 'PATCH', body: categoryOnly
        ? { category, note }
        : { amount: Number(digits(amount)), category, note } });
      close(); await reload(); showToast('Đã sửa giao dịch ✅');
    } catch (e) { setErrs(e.errors || {}); alert(e.message); }
    finally { setBusy(false); }
  };
  const del = async () => {
    setBusy(true);
    try {
      await api(`/api/transactions/${tx.id}`, { method: 'DELETE' });
      close(); await reload();
      showToast('Đã xóa giao dịch', { label: 'Hoàn tác', fn: async () => {
        await api(`/api/transactions/${tx.id}/undo`, { method: 'POST' }); reload();
      } });
    } catch (e) { alert(e.message); }
    finally { setBusy(false); }
  };
  const undoDelete = async () => {
    await api(`/api/transactions/${tx.id}/undo`, { method: 'POST' });
    close(); await reload(); showToast('Đã khôi phục giao dịch ✅');
  };
  return (
    <Sheet title="Chi tiết giao dịch" close={close}>
      <p className="muted">{memberName(state, tx.actor_id)} · {new Date(tx.occurred_at).toLocaleString('vi-VN')} ·
        {tx.scope === 'family' ? ' Gia đình' : ' Cá nhân'}{tx.has_receipt ? ' · 🧾 Có hóa đơn' : ''}</p>
      {categoryOnly && <p className="err">Khoản chi bằng ví riêng của thành viên khác: chủ nhà chỉ sửa được danh mục và ghi chú.</p>}
      {!canEdit && <p className="muted">Bạn chỉ xem được giao dịch này (chỉ người thực hiện hoặc chủ nhà mới sửa được).</p>}
      <label>Số tiền (đ)</label>
      <input className="input" inputMode="numeric" disabled={!canEdit || categoryOnly}
        value={fmtInput(amount)} onChange={(e) => setAmount(e.target.value)} />
      {errs.amount && <p className="err">{errs.amount}</p>}
      {tx.type !== 'transfer' && (<>
        <label>Danh mục</label>
        <div className="chips" style={{ margin: '6px 0' }}>
          {cats.map((c) => <button key={c} disabled={!canEdit} className={`chip ${category === c ? 'on' : ''}`} onClick={() => setCategory(c)}>{c}</button>)}
        </div>
      </>)}
      <label>Ghi chú</label>
      <input className="input" disabled={!canEdit} value={note} onChange={(e) => setNote(e.target.value)} />
      {canEdit && !tx.deleted_at && <button className="btn" disabled={busy} onClick={save}>Lưu thay đổi</button>}
      {tx.deleted_at
        ? canDelete && <button className="btn gold" style={{ marginTop: 10 }} onClick={undoDelete}>Hoàn tác xóa</button>
        : canDelete && (confirmDelete ? (
          <div style={{ marginTop: 10 }}>
            <p className="err">Xóa giao dịch này? Bạn có thể hoàn tác ngay sau đó.</p>
            <button className="btn danger" disabled={busy} onClick={del}>{busy ? 'Đang xóa…' : 'Xác nhận xóa'}</button>
            <button className="btn secondary" disabled={busy} style={{ marginTop: 8 }} onClick={() => setConfirmDelete(false)}>Không xóa</button>
          </div>
        ) : <button className="btn danger" style={{ marginTop: 10 }} onClick={() => setConfirmDelete(true)}>Xóa giao dịch</button>)}
    </Sheet>
  );
}

function GoalSheet({ state, presetScope, close, reload, showToast }) {
  const [f, setF] = useState({ name: '', scope: presetScope || 'family', targetAmount: '', deadline: '', icon: '🏖️' });
  const [errs, setErrs] = useState({});
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      await api('/api/goals', { method: 'POST', body: { ...f, targetAmount: digits(f.targetAmount) ? Number(digits(f.targetAmount)) : '', deadline: f.deadline || undefined } });
      close(); await reload(); showToast('Đã tạo mục tiêu tiết kiệm 🐷');
    } catch (e) { setErrs(e.errors || {}); alert(e.message); }
    finally { setBusy(false); }
  };
  return (
    <Sheet title="Tạo mục tiêu tiết kiệm" close={close}>
      <label>Tên mục tiêu *</label>
      <input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Du lịch gia đình" />
      {errs.name && <p className="err">{errs.name}</p>}
      <label>Phạm vi *</label>
      <div className="chips" style={{ margin: '6px 0 12px' }}>
        <button className={`chip ${f.scope === 'family' ? 'on' : ''}`} disabled={state.membership.role === 'child'}
          onClick={() => setF({ ...f, scope: 'family' })}>Chung</button>
        <button className={`chip ${f.scope === 'personal' ? 'on' : ''}`} onClick={() => setF({ ...f, scope: 'personal' })}>Cá nhân</button>
      </div>
      {state.membership.role === 'child' && <p className="muted">Trẻ em không tạo được mục tiêu chung.</p>}
      <label>Số tiền mục tiêu (đ) *</label>
      <input className="input" inputMode="numeric" value={fmtInput(f.targetAmount)}
        onChange={(e) => setF({ ...f, targetAmount: e.target.value })} placeholder="30.000.000" />
      {errs.targetAmount && <p className="err">{errs.targetAmount}</p>}
      <label>Ngày hoàn thành dự kiến</label>
      <input className="input" type="date" value={f.deadline} onChange={(e) => setF({ ...f, deadline: e.target.value })} />
      <label>Biểu tượng</label>
      <div className="chips" style={{ margin: '6px 0 14px' }}>
        {['🏖️', '🎓', '❤️', '🏠', '🚗', '🐷'].map((i) => (
          <button key={i} className={`chip ${f.icon === i ? 'on' : ''}`} onClick={() => setF({ ...f, icon: i })}>{i}</button>
        ))}
      </div>
      <button className="btn" disabled={busy} onClick={submit}>Lưu mục tiêu</button>
    </Sheet>
  );
}

function ContributeSheet({ state, goal, mode, close, reload, showToast }) {
  const [amount, setAmount] = useState('');
  const [sourceId, setSourceId] = useState(state.wallets.find((w) => w.kind !== 'shared')?.id || '');
  const [note, setNote] = useState('');
  const [errs, setErrs] = useState({});
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      await api(`/api/goals/${goal.id}/contributions`, { method: 'POST', body: {
        kind: mode, amount: digits(amount) ? Number(digits(amount)) : '', sourceWalletId: sourceId, note,
      } });
      close(); await reload();
      showToast(mode === 'contribute' ? 'Đã đóng góp 🐷' : 'Đã rút về ví ✅');
    } catch (e) { setErrs(e.errors || {}); alert(e.message); }
    finally { setBusy(false); }
  };
  return (
    <Sheet title={`${mode === 'contribute' ? 'Đóng góp' : 'Rút tiền'} · ${goal.icon} ${goal.name}`} close={close}>
      <p className="muted">Đã tích lũy {fmtVND(goal.saved)} / {fmtVND(goal.target_amount)} · Người thực hiện: {state.user.display_name}</p>
      <label>Số tiền (đ) *</label>
      <input className="input" inputMode="numeric" value={fmtInput(amount)}
        onChange={(e) => setAmount(e.target.value)} placeholder="2.000.000" />
      {errs.amount && <p className="err">{errs.amount}</p>}
      <label>{mode === 'contribute' ? 'Ví nguồn' : 'Ví nhận lại'} *</label>
      <select className="input" value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
        {state.wallets.filter((w) => w.kind !== 'shared').map((w) => (
          <option key={w.id} value={w.id}>{walletLabel(state, w.id)} · {fmtVND(w.balance)}</option>
        ))}
      </select>
      <label>Ghi chú</label>
      <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Tiết kiệm tháng 12" />
      <button className="btn" disabled={busy} onClick={submit} style={{ marginTop: 12 }}>
        {mode === 'contribute' ? 'Xác nhận đóng góp' : 'Xác nhận rút tiền'}
      </button>
    </Sheet>
  );
}

function DebtSheet({ state, presetScope, debt, close, reload, showToast }) {
  const today = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState(debt ? {
    creditor: debt.creditor, scope: debt.scope, totalAmount: String(debt.total_amount),
    loanDate: debt.loan_date ? debt.loan_date.slice(0, 10) : '', dueDate: debt.due_date ? debt.due_date.slice(0, 10) : '',
    note: debt.note || '', monthlyInterest: String(debt.monthly_interest || ''), monthlyPayment: String(debt.monthly_payment || ''),
    planStartMonth: debt.plan_start_month || today.slice(0, 7), planMonths: String(debt.plan_months || ''),
    autoWalletId: debt.auto_wallet_id || '',
  } : { creditor: '', scope: presetScope || 'family', totalAmount: '', loanDate: today, dueDate: '', note: '', monthlyInterest: '', monthlyPayment: '', planStartMonth: today.slice(0, 7), planMonths: '', autoWalletId: '' });
  const [errs, setErrs] = useState({});
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      await api(debt ? `/api/debts/${debt.id}` : '/api/debts', { method: debt ? 'PATCH' : 'POST', body: {
        ...f, totalAmount: digits(f.totalAmount) ? Number(digits(f.totalAmount)) : '',
        monthlyInterest: digits(f.monthlyInterest) ? Number(digits(f.monthlyInterest)) : 0,
        monthlyPayment: digits(f.monthlyPayment) ? Number(digits(f.monthlyPayment)) : 0,
        planMonths: digits(f.planMonths) ? Number(digits(f.planMonths)) : 0,
        planStartMonth: f.planStartMonth || undefined,
        autoWalletId: f.autoWalletId || undefined,
        loanDate: f.loanDate || undefined, dueDate: f.dueDate || undefined,
      } });
      close(); await reload(); showToast(debt ? 'Đã sửa khoản nợ 💳' : 'Đã thêm khoản nợ 💳');
    } catch (e) { setErrs(e.errors || {}); alert(e.message); }
    finally { setBusy(false); }
  };
  return (
    <Sheet title={debt ? "Sửa khoản nợ" : "Thêm khoản nợ"} close={close}>
      <label>Nợ ai (người cho vay) *</label>
      <input className="input" value={f.creditor} onChange={(e) => setF({ ...f, creditor: e.target.value })} placeholder="Ngân hàng / Chị Lan / Mẹ" />
      {errs.creditor && <p className="err">{errs.creditor}</p>}
      <label>Phạm vi *</label>
      <div className="chips" style={{ margin: '6px 0 12px' }}>
        <button className={`chip ${f.scope === 'family' ? 'on' : ''}`} disabled={state.membership.role === 'child'}
          onClick={() => setF({ ...f, scope: 'family' })}>Nợ chung gia đình</button>
        <button className={`chip ${f.scope === 'personal' ? 'on' : ''}`} onClick={() => setF({ ...f, scope: 'personal' })}>Nợ cá nhân</button>
      </div>
      {state.membership.role === 'child' && <p className="muted">Trẻ em không tạo được khoản nợ chung.</p>}
      <label>Tiền gốc vay / tổng số tiền nợ (đ) *</label>
      <input className="input" inputMode="numeric" value={fmtInput(f.totalAmount)}
        onChange={(e) => setF({ ...f, totalAmount: e.target.value })} placeholder="50.000.000" />
      {errs.totalAmount && <p className="err">{errs.totalAmount}</p>}
      <div className="grid2">
        <div><label>Ngày vay</label>
          <input className="input" type="date" value={f.loanDate} onChange={(e) => setF({ ...f, loanDate: e.target.value })} />
          {errs.loanDate && <p className="err">{errs.loanDate}</p>}</div>
        <div><label>Hạn trả</label>
          <input className="input" type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} />
          {errs.dueDate && <p className="err">{errs.dueDate}</p>}</div>
      </div>
      <h3>Kế hoạch trả hằng tháng</h3>
      <div className="grid2">
        <div><label>Tiền lãi mỗi tháng (đ)</label>
          <input className="input" inputMode="numeric" value={fmtInput(f.monthlyInterest)}
            onChange={(e) => setF({ ...f, monthlyInterest: e.target.value })} placeholder="500.000" /></div>
        <div><label>Trả cả gốc + lãi mỗi tháng (đ)</label>
          <input className="input" inputMode="numeric" value={fmtInput(f.monthlyPayment)}
            onChange={(e) => setF({ ...f, monthlyPayment: e.target.value })} placeholder="5.500.000" /></div>
      </div>
      <div className="grid2">
        <div><label>Trả từ tháng</label>
          <input className="input" type="month" value={f.planStartMonth}
            onChange={(e) => setF({ ...f, planStartMonth: e.target.value })} /></div>
        <div><label>Số tháng trả</label>
          <input className="input" inputMode="numeric" value={f.planMonths}
            onChange={(e) => setF({ ...f, planMonths: e.target.value })} placeholder="12" /></div>
      </div>
      <label>Tự động trừ từ ví</label>
      <select className="input" value={f.autoWalletId} onChange={(e) => setF({ ...f, autoWalletId: e.target.value })}>
        <option value="">Không tự động trừ</option>
        {state.wallets.filter((w) => w.kind !== 'shared' && (f.scope === 'personal' ? w.kind === 'private' : w.kind !== 'private' || w.owner_id === state.user.id))
          .map((w) => <option key={w.id} value={w.id}>{walletLabel(state, w.id)} · {fmtVND(w.balance)}</option>)}
      </select>
      <p className="muted">Tới tháng trả, app tự ghi khoản trả gốc + lãi và trừ khỏi ví này (ví đủ tiền mới trừ).</p>
      <label>Ghi chú</label>
      <input className="input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="Vay mua xe, trả góp hằng tháng…" />
      <button className="btn" disabled={busy} onClick={submit} style={{ marginTop: 12 }}>{debt ? "Lưu thay đổi" : "Lưu khoản nợ"}</button>
    </Sheet>
  );
}

function RepaySheet({ state, debt, close, reload, showToast }) {
  const wallets = debt.scope === 'personal'
    ? state.wallets.filter((w) => w.kind === 'private')
    : state.wallets.filter((w) => w.kind !== 'shared' || (w.balance || 0) !== 0);
  const [amount, setAmount] = useState('');
  const [ticked, setTicked] = useState([]);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState('');
  const [errs, setErrs] = useState({});
  const [busy, setBusy] = useState(false);
  const requestId = useRef(crypto.randomUUID());
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await api(`/api/debts/${debt.id}/repayments`, { method: 'POST', body: {
        amount: digits(amount) ? Number(digits(amount)) : '',
        sourceWalletId: expandTicked(state, ticked)[0] || wallets[0]?.id, sourceWalletIds: expandTicked(state, ticked),
        date: new Date(date).toISOString(), note, clientRequestId: requestId.current,
      } });
      close(); await reload(); showToast('Đã ghi lần trả nợ 💳');
    } catch (e) { setErrs(e.errors || {}); alert(e.message); }
    finally { setBusy(false); }
  };
  return (
    <Sheet title={`Trả nợ · ${debt.creditor}`} close={close}>
      <p className="muted">Tổng nợ {fmtVND(debt.total_amount)} · Đã trả {fmtVND(debt.paid)} ·
        Còn nợ <b className="expense">{fmtVND(debt.remaining)}</b> · Người trả: {state.user.display_name}</p>
      <label>Số tiền trả lần này (đ) *</label>
      <input className="input" inputMode="numeric" value={fmtInput(amount)}
        onChange={(e) => setAmount(e.target.value)} placeholder="5.000.000" />
      {errs.amount && <p className="err">{errs.amount}</p>}
      <label>Trừ tiền từ ví nào? Tick theo thứ tự trừ *</label>
      <p className="muted">Ví tick trước bị trừ trước, thiếu mới trừ qua ví tick sau. Ví dụ trả 3,6 triệu: tick ví riêng 1 triệu trước, rồi ví chung 3 triệu, app tự trừ 1 triệu + 2,6 triệu.</p>
      <WalletTickList state={state} wallets={wallets} ticked={ticked} setTicked={setTicked} amount={amount} />
      {errs.sourceWalletId && <p className="err">{errs.sourceWalletId}</p>}
      <label>Ngày trả</label>
      <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      <label>Ghi chú</label>
      <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Trả góp tháng 12" />
      <p className="muted">Số tiền này sẽ trừ lần lượt vào các ví đã tick và ghi vào sổ chi tiêu, mục 💳 Trả nợ.</p>
      <button className="btn" disabled={busy} onClick={submit} style={{ marginTop: 12 }}>
        {busy ? 'Đang lưu…' : 'Xác nhận trả nợ'}
      </button>
    </Sheet>
  );
}

function TransferSheet({ state, close, reload, showToast }) {
  const mine = state.wallets.filter((w) => w.owner_id === state.user.id);
  const targets = state.transferTargets || [];
  const [amount, setAmount] = useState('');
  const [sourceId, setSourceId] = useState(mine[0]?.id || '');
  const [destId, setDestId] = useState(targets[0]?.id || '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const targetLabel = (w) => {
    const holder = state.members.find((m) => m.id === w.owner_id);
    return w.kind === 'private'
      ? `🔒 Ví riêng tiết kiệm của ${holder ? holder.display_name : ''}`
      : `👛 Ví chung của ${holder ? holder.display_name : ''}`;
  };
  const submit = async () => {
    setBusy(true);
    try {
      await api('/api/transfers', { method: 'POST', body: {
        amount: digits(amount) ? Number(digits(amount)) : '',
        sourceWalletId: sourceId, destWalletId: destId, note,
      } });
      close(); await reload(); showToast('Đã gửi, chờ người kia xác nhận 🔁');
    } catch (e) { alert(e.message); }
    finally { setBusy(false); }
  };
  return (
    <Sheet title="Chuyển tiền cho nhau" close={close}>
      {!targets.length && <p className="muted">Chưa có thành viên nào khác trong nhà để chuyển tiền.</p>}
      <label>Số tiền chuyển (đ) *</label>
      <input className="input" inputMode="numeric" value={fmtInput(amount)}
        onChange={(e) => setAmount(e.target.value)} placeholder="2.000.000" />
      <label>Từ ví của tôi *</label>
      <select className="input" value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
        {mine.map((w) => <option key={w.id} value={w.id}>{walletLabel(state, w.id)} · {fmtVND(w.balance)}</option>)}
      </select>
      <label>Vào ví của người kia *</label>
      <select className="input" value={destId} onChange={(e) => setDestId(e.target.value)}>
        {targets.map((w) => <option key={w.id} value={w.id}>{targetLabel(w)}</option>)}
      </select>
      <label>Ghi chú</label>
      <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Tiền chợ tuần này…" />
      <p className="muted">Người kia bấm xác nhận đã nhận thì tiền mới trừ ví bạn và vào ví người kia.</p>
      <button className="btn" disabled={busy || !targets.length} onClick={submit} style={{ marginTop: 12 }}>Gửi chuyển tiền</button>
    </Sheet>
  );
}
function AccountSheet({ state, close, reload, showToast }) {
  const isOwner = state.membership.role === 'owner';
  const [name, setName] = useState(state.family.name);
  const [avatar, setAvatar] = useState(state.family.avatar);
  const [newAreaName, setNewAreaName] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [deleteEmail, setDeleteEmail] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [tempPass, setTempPass] = useState('');
  const [passwordForm, setPasswordForm] = useState({ password: '', confirmPassword: '' });
  const [passwordBusy, setPasswordBusy] = useState(false);
  const act = async (fn, msg) => { try { await fn(); await reload(); showToast(msg); } catch (e) { alert(e.message); } };
  const switchArea = async (id) => {
    localStorage.setItem('atv_family_id', id);
    close();
    await reload();
    showToast('Đã chuyển khu vực ✅');
  };
  const createArea = async () => {
    const areaName = newAreaName.trim() || `Gia đình của ${state.user.display_name}`;
    const r = await api('/api/family', { method: 'POST', body: { name: areaName } });
    localStorage.setItem('atv_family_id', r.family.id);
    close();
  };
  const joinArea = async () => {
    const r = await api('/api/family/join', { method: 'POST', body: { inviteCode: joinCode } });
    localStorage.setItem('atv_family_id', r.family.id);
    close();
  };
  const updatePassword = async () => {
    setPasswordBusy(true);
    try {
      await api('/api/auth/change-password', { method: 'POST', body: passwordForm });
      setPasswordForm({ password: '', confirmPassword: '' });
      showToast('Đã cập nhật mật khẩu mới ✅');
    } catch (e) { alert(e.message); }
    finally { setPasswordBusy(false); }
  };
  return (
    <Sheet title="Tài khoản & gia đình" close={close}>
      <div className="row">
        <span className="avatar">{state.user.avatar || state.user.display_name[0]}</span>
        <div><b>{state.user.display_name}</b><div className="muted">{state.user.email} · {ROLE_LABEL[state.membership.role]}</div></div>
      </div>
            <h3>Đổi mật khẩu</h3>
      <p className="muted">Bạn đang đăng nhập trên thiết bị này nên chỉ cần nhập mật khẩu mới, không cần nhớ mật khẩu cũ. Trước khi đổi điện thoại, hãy cập nhật mật khẩu mới rồi dùng mật khẩu đó để đăng nhập trên máy mới.</p>
      <label>Mật khẩu mới *</label>
      <input className="input" type="password" autoComplete="new-password" value={passwordForm.password}
        onChange={(e) => setPasswordForm({ ...passwordForm, password: e.target.value })} placeholder="Ít nhất 8 ký tự" />
      <label>Nhập lại mật khẩu mới *</label>
      <input className="input" type="password" autoComplete="new-password" value={passwordForm.confirmPassword}
        onChange={(e) => setPasswordForm({ ...passwordForm, confirmPassword: e.target.value })} placeholder="Nhập lại mật khẩu mới" />
      <button className="btn gold" style={{ marginTop: 10 }} disabled={passwordBusy} onClick={updatePassword}>
        {passwordBusy ? 'Đang cập nhật…' : 'Cập nhật mật khẩu mới'}
      </button>
      <h3>Gia đình & phòng riêng của tôi</h3>
      <p className="muted">Mỗi tài khoản có một gia đình riêng và phòng riêng để nhập dữ liệu, tự theo dõi và thi đua tiết kiệm. Dữ liệu ở gia đình này không hiện sang gia đình khác.</p>
      {(state.workspaces || []).map((w) => (
        <button key={w.id} className={w.id === state.family.id ? 'btn' : 'btn secondary'}
          style={{ marginTop: 8, textAlign: 'left' }} onClick={() => switchArea(w.id)}>
          {w.avatar} {w.name} · {ROLE_LABEL[w.role]}{w.status === 'pending' ? ' · chờ xác nhận' : ''}{w.id === state.family.id ? ' · đang mở' : ''}
        </button>
      ))}
      {(state.workspaces || []).length > 1 && (
        <button className="btn danger" style={{ marginTop: 10 }}
          onClick={(e) => { const b = e.currentTarget; if (b.dataset.armed) { act(async () => { const r = await api('/api/family/cleanup-duplicates', { method: 'POST' }); localStorage.setItem('atv_family_id', r.kept); }, 'Đã dọn nhà trùng ✅'); } else { b.dataset.armed = '1'; b.textContent = '⚠️ Bấm lần nữa để xóa nhà trùng, giữ 1 nhà chính'; setTimeout(() => { delete b.dataset.armed; b.textContent = '🧹 Dọn nhà trùng (giữ 1 nhà chính)'; }, 6000); } }}>
          🧹 Dọn nhà trùng (giữ 1 nhà chính)
        </button>
      )}
      <label>Tạo thêm gia đình riêng</label>
      <input className="input" value={newAreaName} onChange={(e) => setNewAreaName(e.target.value)}
        placeholder={`Gia đình của ${state.user.display_name}`} />
      <button className="btn secondary" style={{ marginTop: 8 }}
        onClick={() => act(createArea, 'Đã tạo khu vực riêng mới 🎉')}>Tạo gia đình mới</button>
      <label>Tham gia gia đình khác bằng mã mời</label>
      <input className="input" value={joinCode} onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
        placeholder="TV-XXXXXXXX" />
      <button className="btn secondary" style={{ marginTop: 8 }}
        onClick={() => act(joinArea, 'Đã gửi yêu cầu tham gia ⏳')}>Gửi yêu cầu tham gia</button>
      <h3>{state.family.avatar} {state.family.name}</h3>
      {isOwner ? (<>
        <label>Tên gia đình</label>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        <label>Ảnh đại diện gia đình</label>
        <div className="chips" style={{ margin: '6px 0' }}>
          {['🏡', '💜', '🌻', '🏠', '⭐'].map((a) => (
            <button key={a} className={`chip ${avatar === a ? 'on' : ''}`} onClick={() => setAvatar(a)}>{a}</button>
          ))}
        </div>
        <button className="btn secondary" onClick={() => act(() => api('/api/family', { method: 'PATCH', body: { name, avatar } }), 'Đã cập nhật gia đình ✅')}>
          Lưu thông tin gia đình</button>
        <p style={{ marginTop: 14 }}>Mã mời tham gia: <b style={{ fontSize: 20, letterSpacing: 2 }}>{state.family.inviteCode}</b></p>
        <p className="muted">Chia sẻ mã này để thành viên tham gia; bạn sẽ xác nhận vai trò của họ.</p>
      </>) : <p className="muted">Chỉ chủ nhà mới mời thành viên, thay đổi vai trò hoặc xóa thành viên.</p>}
      <h3>Thành viên</h3>
      {state.members.map((m) => (
        <div key={m.id} className="row" style={{ padding: '9px 0', borderBottom: '1px solid #F3F4F6' }}>
          <span className="avatar">{m.avatar || m.display_name[0]}</span>
          <span className="grow"><b>{m.display_name}</b>
            <div className="muted">{ROLE_LABEL[m.role]}{m.status === 'pending' ? ' · chờ xác nhận' : ''}</div></span>
          {isOwner && m.id !== state.user.id && (<>
            <select className="input" style={{ width: 150 }} value={m.role}
              onChange={(e) => act(() => api(`/api/members/${m.id}`, { method: 'PATCH', body: { role: e.target.value } }), 'Đã cập nhật vai trò ✅')}>
              <option value="owner">👑 Chủ nhà</option>
              <option value="adult">👨 Người lớn</option>
              <option value="child">👧 Trẻ em</option>
            </select>
            {m.status === 'pending'
              ? <button className="btn small" onClick={() => act(() => api(`/api/members/${m.id}`, { method: 'PATCH', body: { role: m.role } }), 'Đã xác nhận thành viên ✅')}>Xác nhận</button>
              : <button className="btn small danger" onClick={() => { if (confirm(`Xóa ${m.display_name} khỏi nhà?`)) act(() => api(`/api/members/${m.id}`, { method: 'DELETE' }), 'Đã xóa thành viên'); }}>Xóa</button>}
          </>)}
        </div>
      ))}
      <h3>Quyền riêng tư</h3>
      <p className="muted">Dữ liệu thu chi thuộc về gia đình bạn: chỉ thành viên trong nhà mới xem được, nhà này không thấy dữ liệu nhà khác. App không có chức năng để quản trị viên xem giao dịch của từng gia đình. Đây là bản tặng cộng đồng miễn phí, ghi sổ thu chi chứ không chuyển tiền thật.</p>
      <button className="btn danger" style={{ marginTop: 10 }}
        onClick={async () => { const pw = prompt('Nhập mật khẩu để xóa hẳn tài khoản và dữ liệu của bạn:'); if (!pw) return; try { await api('/api/auth/delete-account', { method: 'POST', body: { password: pw } }); localStorage.removeItem('atv_family_id'); location.reload(); } catch (e) { alert(e.message); } }}>
        🗑️ Xóa tài khoản và dữ liệu của tôi</button>
      <button className="btn danger" style={{ marginTop: 18 }}
        onClick={async () => { await api('/api/auth/logout', { method: 'POST' }); localStorage.removeItem('atv_family_id'); location.reload(); }}>
        Đăng xuất</button>
    </Sheet>
  );
}
