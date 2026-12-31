import { json, fail, updateLoan, deleteLoan } from '@/lib/server.js';
export const dynamic = 'force-dynamic';
export async function PATCH(req, { params }) { try { const body = await req.json().catch(() => ({})); return json(await updateLoan(req, (await params).id, body)); } catch (e) { return fail(e); } }
export async function DELETE(req, { params }) { try { return json(await deleteLoan(req, (await params).id)); } catch (e) { return fail(e); } }
