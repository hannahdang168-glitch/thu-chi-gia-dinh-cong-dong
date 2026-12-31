import { json, fail, joinFamily } from '@/lib/server.js';
export const dynamic = 'force-dynamic';
export async function POST(req) { try { const body = await req.json().catch(() => ({})); return json(await joinFamily(req, body), 201); } catch (e) { return fail(e); } }
