// Pure money + permission logic for Thu Chi Gia Đình V1.
// Used by the API layer (lib/server.js) and unit tests (tests/core.test.mjs).
// No DB, no framework imports here.

export const EXPENSE_CATEGORIES = [
  '🍚 Ăn uống', '🛒 Đi chợ', '🏠 Nhà ở', '💡 Điện nước', '⛽ Xăng xe',
  '🎓 Học phí', '👗 Mua sắm', '💊 Sức khỏe', '💄 Làm đẹp', '🧸 Con cái',
  '🎉 Giải trí', '✈️ Du lịch', '🎁 Quà tặng', '📱 Điện thoại', '💳 Trả nợ', '📦 Khác',
];
export const INCOME_CATEGORIES = [
  '💰 Tiền lương', '💼 Kinh doanh', '💻 Thu nhập online',
  '🎁 Tiền được tặng', '🧧 Tiền lì xì', '📦 Thu nhập khác',
];
export const RECEIPT_MAX_BYTES = 2 * 1024 * 1024;

export const fmtVND = (n) =>
  `${Math.round(Number(n) || 0).toLocaleString('vi-VN')} đ`;

/** Validate a transaction payload. Returns { ok, errors } with brief-exact messages. */
export function validateTransactionInput(input = {}) {
  const errors = {};
  const { type, amount, category, scope, sourceWalletId, destWalletId } = input;
  if (!['income', 'expense', 'transfer'].includes(type)) errors.type = 'Vui lòng chọn loại giao dịch';
  if (amount === '' || amount === null || amount === undefined) {
    errors.amount = 'Vui lòng nhập số tiền';
  } else if (!Number.isFinite(Number(amount)) || !Number.isInteger(Number(amount))) {
    errors.amount = 'Số tiền không hợp lệ';
  } else if (Number(amount) <= 0) {
    errors.amount = 'Số tiền phải lớn hơn 0 đồng';
  }
  if (type !== 'transfer' && !category) errors.category = 'Vui lòng chọn danh mục';
  if (!['family', 'personal'].includes(scope)) errors.scope = 'Vui lòng chọn phạm vi';
  if (!sourceWalletId) errors.sourceWalletId = 'Vui lòng chọn ví';
  if (type === 'transfer') {
    if (!destWalletId) errors.destWalletId = 'Vui lòng chọn ví nhận';
    else if (destWalletId === sourceWalletId) errors.destWalletId = 'Ví nhận phải khác ví nguồn';
  }
  if (input.date && Number.isNaN(Date.parse(input.date))) errors.date = 'Ngày không hợp lệ';
  if (input.receipt) {
    const { mime, size } = input.receipt;
    if (!['image/jpeg', 'image/png'].includes(mime)) errors.receipt = 'Hóa đơn phải là ảnh JPG hoặc PNG';
    else if (size > RECEIPT_MAX_BYTES) errors.receipt = 'Ảnh hóa đơn tối đa 2MB';
  }
  return { ok: Object.keys(errors).length === 0, errors };
}

export function validateGoalInput(input = {}) {
  const errors = {};
  if (!input.name?.trim()) errors.name = 'Vui lòng nhập tên mục tiêu';
  if (!['family', 'personal'].includes(input.scope)) errors.scope = 'Vui lòng chọn phạm vi';
  if (input.targetAmount === '' || input.targetAmount == null) errors.targetAmount = 'Vui lòng nhập số tiền mục tiêu';
  else if (!Number.isInteger(Number(input.targetAmount)) || Number(input.targetAmount) <= 0)
    errors.targetAmount = 'Số tiền mục tiêu phải lớn hơn 0 đồng';
  if (input.deadline && Number.isNaN(Date.parse(input.deadline))) errors.deadline = 'Ngày không hợp lệ';
  return { ok: Object.keys(errors).length === 0, errors };
}

export function validateDebtInput(input = {}) {
  const errors = {};
  if (!input.creditor?.trim()) errors.creditor = 'Vui lòng nhập tên người cho vay';
  if (!['family', 'personal'].includes(input.scope)) errors.scope = 'Vui lòng chọn phạm vi';
  if (input.totalAmount === '' || input.totalAmount == null) errors.totalAmount = 'Vui lòng nhập tổng số tiền nợ';
  else if (!Number.isInteger(Number(input.totalAmount)) || Number(input.totalAmount) <= 0)
    errors.totalAmount = 'Tổng số tiền nợ phải lớn hơn 0 đồng';
  if (input.loanDate && Number.isNaN(Date.parse(input.loanDate))) errors.loanDate = 'Ngày vay không hợp lệ';
  if (input.dueDate && Number.isNaN(Date.parse(input.dueDate))) errors.dueDate = 'Hạn trả không hợp lệ';
  if (!errors.loanDate && !errors.dueDate && input.loanDate && input.dueDate &&
      Date.parse(input.dueDate) < Date.parse(input.loanDate))
    errors.dueDate = 'Hạn trả không được trước ngày vay';
  return { ok: Object.keys(errors).length === 0, errors };
}

export function validateRepaymentInput(input = {}) {
  const errors = {};
  if (!input.debtId) errors.debtId = 'Vui lòng chọn khoản nợ';
  if (input.amount === '' || input.amount == null) errors.amount = 'Vui lòng nhập số tiền';
  else if (!Number.isInteger(Number(input.amount)) || Number(input.amount) <= 0)
    errors.amount = 'Số tiền phải lớn hơn 0 đồng';
  if (!input.sourceWalletId) errors.sourceWalletId = 'Vui lòng chọn ví trả nợ';
  if (input.date && Number.isNaN(Date.parse(input.date))) errors.date = 'Ngày không hợp lệ';
  return { ok: Object.keys(errors).length === 0, errors };
}

export function validateContributionInput(input = {}) {
  const errors = {};
  if (!input.goalId) errors.goalId = 'Vui lòng chọn mục tiêu';
  if (input.amount === '' || input.amount == null) errors.amount = 'Vui lòng nhập số tiền';
  else if (!Number.isInteger(Number(input.amount)) || Number(input.amount) <= 0)
    errors.amount = 'Số tiền phải lớn hơn 0 đồng';
  if (!input.sourceWalletId) errors.sourceWalletId = 'Vui lòng chọn ví nguồn';
  if (!['contribute', 'withdraw'].includes(input.kind)) errors.kind = 'Vui lòng chọn loại thao tác';
  return { ok: Object.keys(errors).length === 0, errors };
}

/**
 * Balance is always derived, never stored:
 * initial balance (recorded separately, never counted as income)
 * + income into wallet − expense from wallet ± transfers
 * − savings contributions from wallet + savings withdrawals back to wallet.
 * Soft-deleted / undone rows are excluded.
 */
export function computeWalletBalance(wallet, transactions = [], contributions = []) {
  let balance = Number(wallet.initial_balance ?? wallet.initialBalance ?? 0);
  for (const tx of transactions) {
    if (tx.deleted_at || tx.deletedAt) continue;
    const amt = Number(tx.amount);
    const src = tx.source_wallet_id ?? tx.sourceWalletId;
    const dst = tx.dest_wallet_id ?? tx.destWalletId;
    if (tx.type === 'income' && src === wallet.id) balance += amt;
    else if (tx.type === 'expense' && src === wallet.id) balance -= amt;
    else if (tx.type === 'transfer') {
      if (src === wallet.id) balance -= amt;
      if (dst === wallet.id) balance += amt;
    }
  }
  for (const c of contributions) {
    if (c.undone_at || c.undoneAt) continue;
    const src = c.source_wallet_id ?? c.sourceWalletId;
    if (src !== wallet.id) continue;
    balance += c.kind === 'withdraw' ? Number(c.amount) : -Number(c.amount);
  }
  return balance;
}

export function computeGoalSaved(goalId, contributions = []) {
  let saved = 0;
  for (const c of contributions) {
    if ((c.goal_id ?? c.goalId) !== goalId || c.undone_at || c.undoneAt) continue;
    saved += c.kind === 'withdraw' ? -Number(c.amount) : Number(c.amount);
  }
  return saved;
}

/** Debt paid-so-far is derived from active repayments (undone excluded),
 *  never stored, so undo restores the exact remaining amount. */
export function computeDebtPaid(debtId, repayments = []) {
  let paid = 0;
  for (const r of repayments) {
    if ((r.debt_id ?? r.debtId) !== debtId || r.undone_at || r.undoneAt) continue;
    paid += Number(r.amount);
  }
  return paid;
}

export function computeDebtRemaining(debt, repayments = []) {
  const total = Number(debt.total_amount ?? debt.totalAmount ?? 0);
  return Math.max(0, total - computeDebtPaid(debt.id, repayments));
}

/** Overpayment is blocked (not capped): returns an error message or null. */
export function repaymentError(amount, debt, repayments = []) {
  const remaining = computeDebtRemaining(debt, repayments);
  if (remaining <= 0) return 'Khoản nợ này đã trả hết.';
  if (Number(amount) > remaining)
    return `Số tiền trả vượt quá số còn nợ. Còn nợ ${fmtVND(remaining)}, vui lòng nhập số tiền không quá số này.`;
  return null;
}

/** Monthly income/expense for a scope. Savings contributions and initial
 *  balances are NOT living income/expense and never appear here.
 *  A family expense paid from a private wallet counts once, in family scope. */
export function monthlyTotals(transactions, { scope, month, actorId } = {}) {
  let income = 0, expense = 0;
  for (const tx of transactions) {
    if (tx.deleted_at || tx.deletedAt || tx.type === 'transfer') continue;
    if (String(tx.category || '').startsWith('🤝')) continue; // mượn tiền không phải thu/chi
    if (scope && tx.scope !== scope) continue;
    if (actorId && (tx.actor_id ?? tx.actorId) !== actorId) continue;
    const d = new Date(tx.occurred_at ?? tx.date);
    if (month && `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` !== month) continue;
    if (tx.type === 'income') income += Number(tx.amount);
    else if (tx.type === 'expense') expense += Number(tx.amount);
  }
  return { income, expense, difference: income - expense };
}

// ---- Permissions (brief §2.2) ----
// actor: { userId, role: 'owner'|'adult'|'child' }
// wallet: { id, kind: 'shared'|'private', owner_id }
// tx: { actor_id, scope, source_wallet_id } ; sourceWallet resolved by caller.

export function canViewWallet(actor, wallet) {
  if (!actor || !wallet) return false;
  // shared = family fund; shared_personal = family money held by one person
  // (e.g. ví chung của vợ/chồng) — everyone sees the balance.
  if (wallet.kind === 'shared' || wallet.kind === 'shared_personal') return true;
  return wallet.owner_id === actor.userId; // private savings: holder only
}

export function canUseWallet(actor, wallet) {
  if (!actor || !wallet) return false;
  if (wallet.kind === 'shared' || wallet.kind === 'shared_personal') return true;
  // Private savings can only be spent by that person. Family money held by
  // either spouse (shared_personal) can be spent for the family by either.
  return wallet.owner_id === actor.userId;
}

export function canViewTransaction(actor, tx) {
  if (!actor || !tx) return false;
  if (tx.scope === 'family') return true;
  return tx.actor_id === actor.userId;
}

/**
 * Edit rules:
 * - own transaction: full edit.
 * - owner editing another member's FAMILY transaction: allowed, BUT if it was
 *   paid from that member's private wallet, only category/note may change
 *   (amount/source/scope/date locked) to protect their private balance.
 * - everyone else: no.
 * Returns { allowed, fields: 'all'|'category-note'|null, reason }
 */
export function editPermission(actor, tx, sourceWallet) {
  if (!actor || !tx) return { allowed: false, fields: null, reason: 'Không có quyền' };
  if (tx.actor_id === actor.userId) return { allowed: true, fields: 'all' };
  if (actor.role === 'owner' && tx.scope === 'family') {
    if (sourceWallet?.kind === 'private')
      return { allowed: true, fields: 'category-note', reason: 'Khoản chi bằng ví riêng của thành viên khác: chủ nhà chỉ sửa được danh mục và ghi chú' };
    return { allowed: true, fields: 'all' };
  }
  return { allowed: false, fields: null, reason: 'Bạn chỉ sửa được giao dịch của mình' };
}

export function canDeleteTransaction(actor, tx, sourceWallet) {
  if (!actor || !tx) return false;
  if (tx.actor_id === actor.userId) return true;
  // Owner may delete another member's family tx only when it did not touch
  // that member's private wallet.
  return actor.role === 'owner' && tx.scope === 'family' && sourceWallet?.kind !== 'private';
}

export function canCreateGoal(actor, scope) {
  if (!actor) return false;
  if (scope === 'personal') return true;
  return actor.role === 'owner' || actor.role === 'adult'; // child: no shared goals
}

export function canManageGoal(actor, goal) {
  // Contribute/withdraw/edit shared goal fund; personal goal: its owner only.
  if (!actor || !goal) return false;
  if (goal.scope === 'personal') return goal.owner_id === actor.userId;
  return actor.role === 'owner' || actor.role === 'adult';
}

export function canViewGoal(actor, goal) {
  if (!actor || !goal) return false;
  if (goal.scope === 'family') return true; // child may view shared progress
  return goal.owner_id === actor.userId;
}

// Debts mirror goals: family debt visible to all, managed by owner/adult
// (child views progress only); personal debt is its owner's alone.
export function canCreateDebt(actor, scope) {
  if (!actor) return false;
  if (scope === 'personal') return true;
  return actor.role === 'owner' || actor.role === 'adult';
}

export function canManageDebt(actor, debt) {
  if (!actor || !debt) return false;
  if (debt.scope === 'personal') return debt.owner_id === actor.userId;
  return actor.role === 'owner' || actor.role === 'adult';
}

export function canViewDebt(actor, debt) {
  if (!actor || !debt) return false;
  if (debt.scope === 'family') return true;
  return debt.owner_id === actor.userId;
}

export const isOwner = (actor) => actor?.role === 'owner'; // invite / change role / remove member

// Registration is invite-only: a stranger with the link cannot create an
// account or a family. The single exception is bootstrap — when the
// database has zero users, the first registration needs no code and
// creates the first family. After that a valid family invite code is
// mandatory and the new user joins that family as pending.
export const normalizeInviteCode = (code) => String(code || '').trim().toUpperCase();

export function registrationDecision({ userCount, inviteCode } = {}) {
  if (!Number(userCount)) return { mode: 'bootstrap', ok: true, errors: {} };
  if (!normalizeInviteCode(inviteCode)) {
    return {
      mode: 'blocked', ok: false,
      errors: { inviteCode: 'Đăng ký chỉ dành cho người được mời. Vui lòng nhập mã mời của chủ nhà.' },
    };
  }
  return { mode: 'invite', ok: true, errors: {} };
}
