import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateTransactionInput, computeWalletBalance, computeGoalSaved, monthlyTotals,
  canViewWallet, canViewTransaction, editPermission, canDeleteTransaction,
  canCreateGoal, canManageGoal, canViewGoal,
  validateDebtInput, validateRepaymentInput, computeDebtPaid, computeDebtRemaining,
  repaymentError, canCreateDebt, canManageDebt, canViewDebt,
  normalizeInviteCode, registrationDecision,
} from '../lib/core.js';

// In-memory fake repository: plain arrays, balances always derived via core.
const shared = { id: 'w-shared', kind: 'shared', owner_id: null, initial_balance: 25_000_000 };
const hannahPriv = { id: 'w-hannah', kind: 'private', owner_id: 'hannah', initial_balance: 8_000_000 };
const boPriv = { id: 'w-bo', kind: 'private', owner_id: 'bo', initial_balance: 6_000_000 };
const owner = { userId: 'hannah', role: 'owner' };
const adult = { userId: 'bo', role: 'adult' };
const child = { userId: 'lon', role: 'child' };
const month = new Date().toISOString().slice(0, 7);
const now = new Date().toISOString();

test('valid family expense from shared wallet reduces only shared wallet', () => {
  const txs = [{ id: 't1', actor_id: 'hannah', type: 'expense', scope: 'family', amount: 105_000, category: '🛒 Đi chợ', source_wallet_id: 'w-shared', occurred_at: now }];
  assert.equal(computeWalletBalance(shared, txs, []), 25_000_000 - 105_000);
  assert.equal(computeWalletBalance(hannahPriv, txs, []), 8_000_000);
});

test('personal money spent for family: private down, shared unchanged, counted once in family report', () => {
  const txs = [{ id: 't1', actor_id: 'hannah', type: 'expense', scope: 'family', amount: 105_000, category: '🛒 Đi chợ', source_wallet_id: 'w-hannah', occurred_at: now }];
  assert.equal(computeWalletBalance(hannahPriv, txs, []), 8_000_000 - 105_000);
  assert.equal(computeWalletBalance(shared, txs, []), 25_000_000);
  assert.equal(monthlyTotals(txs, { scope: 'family', month }).expense, 105_000);
  assert.equal(monthlyTotals(txs, { scope: 'personal', month }).expense, 0);
});

test('validation errors use brief-exact Vietnamese messages', () => {
  assert.equal(validateTransactionInput({ type: 'expense', amount: '', category: 'x', scope: 'family', sourceWalletId: 'w' }).errors.amount, 'Vui lòng nhập số tiền');
  assert.equal(validateTransactionInput({ type: 'expense', amount: 0, category: 'x', scope: 'family', sourceWalletId: 'w' }).errors.amount, 'Số tiền phải lớn hơn 0 đồng');
  assert.equal(validateTransactionInput({ type: 'expense', amount: 1000, category: '', scope: 'family', sourceWalletId: 'w' }).errors.category, 'Vui lòng chọn danh mục');
  assert.equal(validateTransactionInput({ type: 'expense', amount: 105_000, category: '🛒 Đi chợ', scope: 'family', sourceWalletId: 'w-shared' }).ok, true);
});

test('edit/delete/undo: soft-deleted tx excluded, undo restores balance', () => {
  const tx = { id: 't1', actor_id: 'bo', type: 'expense', scope: 'family', amount: 200_000, category: '⛽ Xăng xe', source_wallet_id: 'w-shared', occurred_at: now };
  assert.equal(computeWalletBalance(shared, [tx], []), 24_800_000);
  const edited = { ...tx, amount: 250_000 };
  assert.equal(computeWalletBalance(shared, [edited], []), 24_750_000);
  const deleted = { ...edited, deleted_at: now };
  assert.equal(computeWalletBalance(shared, [deleted], []), 25_000_000);
  const undone = { ...deleted, deleted_at: null };
  assert.equal(computeWalletBalance(shared, [undone], []), 24_750_000);
  assert.equal(monthlyTotals([deleted], { scope: 'family', month }).expense, 0);
});

test('contribution reduces source wallet, is not living expense, undo restores exact amount', () => {
  const goal = { id: 'g1', scope: 'family', owner_id: null };
  const c = { id: 'c1', goal_id: 'g1', actor_id: 'hannah', kind: 'contribute', amount: 2_000_000, source_wallet_id: 'w-shared', occurred_at: now };
  assert.equal(computeWalletBalance(shared, [], [c]), 23_000_000);
  assert.equal(computeGoalSaved('g1', [c]), 2_000_000);
  assert.equal(monthlyTotals([], { scope: 'family', month }).expense, 0);
  const undone = { ...c, undone_at: now };
  assert.equal(computeWalletBalance(shared, [], [undone]), 25_000_000);
  assert.equal(computeGoalSaved('g1', [undone]), 0);
  const withdraw = { id: 'c2', goal_id: 'g1', actor_id: 'hannah', kind: 'withdraw', amount: 500_000, source_wallet_id: 'w-shared', occurred_at: now };
  assert.equal(computeWalletBalance(shared, [], [c, withdraw]), 23_500_000);
  assert.equal(computeGoalSaved('g1', [c, withdraw]), 1_500_000);
});

test('child cannot create/manage shared goals but can view progress and manage personal goals', () => {
  const sharedGoal = { id: 'g1', scope: 'family', owner_id: null };
  const childGoal = { id: 'g2', scope: 'personal', owner_id: 'lon' };
  assert.equal(canCreateGoal(child, 'family'), false);
  assert.equal(canManageGoal(child, sharedGoal), false);
  assert.equal(canViewGoal(child, sharedGoal), true);
  assert.equal(canCreateGoal(child, 'personal'), true);
  assert.equal(canManageGoal(child, childGoal), true);
  assert.equal(canCreateGoal(adult, 'family'), true);
  assert.equal(canManageGoal(owner, sharedGoal), true);
});

test('private wallet isolation: nobody else sees it, not even the house owner', () => {
  assert.equal(canViewWallet(owner, boPriv), false);
  assert.equal(canViewWallet(adult, hannahPriv), false);
  assert.equal(canViewWallet(child, hannahPriv), false);
  assert.equal(canViewWallet(owner, hannahPriv), true);
  assert.equal(canViewWallet(child, shared), true);
  const personalTx = { actor_id: 'bo', scope: 'personal' };
  assert.equal(canViewTransaction(owner, personalTx), false);
  assert.equal(canViewTransaction(adult, personalTx), true);
  assert.equal(canViewTransaction(child, { actor_id: 'bo', scope: 'family' }), true);
});

test('owner editing another member family expense paid from their private wallet: category/note only', () => {
  const txFromPrivate = { actor_id: 'bo', scope: 'family', source_wallet_id: 'w-bo' };
  const perm = editPermission(owner, txFromPrivate, boPriv);
  assert.equal(perm.allowed, true);
  assert.equal(perm.fields, 'category-note');
  assert.equal(canDeleteTransaction(owner, txFromPrivate, boPriv), false);
  const txFromShared = { actor_id: 'bo', scope: 'family', source_wallet_id: 'w-shared' };
  assert.equal(editPermission(owner, txFromShared, shared).fields, 'all');
  assert.equal(canDeleteTransaction(owner, txFromShared, shared), true);
  assert.equal(editPermission(adult, { actor_id: 'hannah', scope: 'family' }, shared).allowed, false);
  assert.equal(editPermission(child, { actor_id: 'lon', scope: 'family' }, shared).fields, 'all');
});

test('initial balance excluded from monthly income; transfer is neither income nor expense', () => {
  const txs = [
    { actor_id: 'hannah', type: 'transfer', scope: 'family', amount: 1_000_000, source_wallet_id: 'w-shared', dest_wallet_id: 'w-hannah', occurred_at: now },
    { actor_id: 'hannah', type: 'income', scope: 'family', amount: 35_000_000, source_wallet_id: 'w-shared', occurred_at: now },
  ];
  assert.deepEqual(monthlyTotals(txs, { scope: 'family', month }), { income: 35_000_000, expense: 0, difference: 35_000_000 });
  assert.equal(computeWalletBalance(hannahPriv, txs, []), 9_000_000);
});

test('debt remaining math: paid-so-far derived, undo restores remaining', () => {
  const debt = { id: 'd1', scope: 'family', owner_id: null, total_amount: 50_000_000 };
  const r1 = { id: 'r1', debt_id: 'd1', actor_id: 'hannah', amount: 5_000_000, source_wallet_id: 'w-shared', occurred_at: now };
  const r2 = { id: 'r2', debt_id: 'd1', actor_id: 'bo', amount: 3_000_000, source_wallet_id: 'w-bo', occurred_at: now };
  assert.equal(computeDebtPaid('d1', [r1, r2]), 8_000_000);
  assert.equal(computeDebtRemaining(debt, [r1, r2]), 42_000_000);
  assert.equal(computeDebtRemaining(debt, [r1, { ...r2, undone_at: now }]), 45_000_000);
  assert.equal(computeDebtRemaining(debt, []), 50_000_000);
});

test('overpayment is blocked with remaining amount; exact remaining is allowed', () => {
  const debt = { id: 'd1', scope: 'family', owner_id: null, total_amount: 10_000_000 };
  const r1 = { id: 'r1', debt_id: 'd1', amount: 8_000_000, occurred_at: now };
  assert.equal(repaymentError(2_000_000, debt, [r1]), null);
  assert.match(repaymentError(2_000_001, debt, [r1]), /vượt quá số còn nợ/);
  assert.match(repaymentError(1, debt, [{ ...r1, amount: 10_000_000 }]), /đã trả hết/);
});

test('repayment deducts chosen wallet via its expense transaction and counts in report', () => {
  // Server creates a '💳 Trả nợ' expense tx alongside each repayment.
  const tx = { id: 't9', actor_id: 'hannah', type: 'expense', scope: 'family', amount: 5_000_000, category: '💳 Trả nợ', source_wallet_id: 'w-hannah', occurred_at: now };
  assert.equal(computeWalletBalance(hannahPriv, [tx], []), 8_000_000 - 5_000_000);
  assert.equal(computeWalletBalance(shared, [tx], []), 25_000_000);
  assert.equal(monthlyTotals([tx], { scope: 'family', month }).expense, 5_000_000);
  // Undo soft-deletes the tx: wallet restored.
  assert.equal(computeWalletBalance(hannahPriv, [{ ...tx, deleted_at: now }], []), 8_000_000);
});

test('debt validation and permissions mirror goals', () => {
  assert.equal(validateDebtInput({ creditor: '', scope: 'family', totalAmount: 1000 }).errors.creditor, 'Vui lòng nhập tên người cho vay');
  assert.equal(validateDebtInput({ creditor: 'Mẹ', scope: 'family', totalAmount: 0 }).errors.totalAmount, 'Tổng số tiền nợ phải lớn hơn 0 đồng');
  assert.equal(validateDebtInput({ creditor: 'Mẹ', scope: 'family', totalAmount: 1000, loanDate: '2026-12-10', dueDate: '2026-12-01' }).errors.dueDate, 'Hạn trả không được trước ngày vay');
  assert.equal(validateDebtInput({ creditor: 'Mẹ', scope: 'personal', totalAmount: 1000 }).ok, true);
  assert.equal(validateRepaymentInput({ debtId: 'd1', amount: '', sourceWalletId: 'w' }).errors.amount, 'Vui lòng nhập số tiền');
  assert.equal(validateRepaymentInput({ debtId: 'd1', amount: 1000, sourceWalletId: '' }).errors.sourceWalletId, 'Vui lòng chọn ví trả nợ');
  const familyDebt = { id: 'd1', scope: 'family', owner_id: null };
  const personalDebt = { id: 'd2', scope: 'personal', owner_id: 'bo' };
  assert.equal(canCreateDebt(child, 'family'), false);
  assert.equal(canManageDebt(child, familyDebt), false);
  assert.equal(canViewDebt(child, familyDebt), true);
  assert.equal(canCreateDebt(child, 'personal'), true);
  assert.equal(canManageDebt(adult, familyDebt), true);
  assert.equal(canViewDebt(owner, personalDebt), false);
  assert.equal(canManageDebt(adult, personalDebt), true);
});

test('invite-only registration: bootstrap first user, then code is mandatory', () => {
  // Zero users: first registration needs no code and creates the first family.
  assert.equal(registrationDecision({ userCount: 0, inviteCode: '' }).mode, 'bootstrap');
  assert.equal(registrationDecision({ userCount: 0, inviteCode: 'TV-ABCD2345' }).mode, 'bootstrap');
  // After that, a stranger without a code is blocked with a clear message.
  const blocked = registrationDecision({ userCount: 1, inviteCode: '  ' });
  assert.equal(blocked.mode, 'blocked');
  assert.equal(blocked.ok, false);
  assert.match(blocked.errors.inviteCode, /chỉ dành cho người được mời/);
  assert.equal(registrationDecision({ userCount: 5 }).mode, 'blocked');
  // With a code, registration proceeds to the invite lookup.
  assert.equal(registrationDecision({ userCount: 1, inviteCode: 'TV-ABCD2345' }).mode, 'invite');
  assert.equal(normalizeInviteCode(' tv-abcd2345 '), 'TV-ABCD2345');
  assert.equal(normalizeInviteCode(null), '');
});
