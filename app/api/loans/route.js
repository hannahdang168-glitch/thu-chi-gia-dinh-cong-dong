import { json, fail, createLoan } from '@/lib/server.js';
export const dynamic = 'force-dynamic';
export async function POST(req) { try { const body = await req.json().catch(() => ({})); return json(await createLoan(req, body)); } catch (e) { return fail(e); } }
