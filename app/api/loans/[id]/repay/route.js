import { json, fail, repayLoan } from '@/lib/server.js';
export const dynamic = 'force-dynamic';
export async function POST(req, { params }) { try { const body = await req.json().catch(() => ({})); return json(await repayLoan(req, (await params).id, body)); } catch (e) { return fail(e); } }
