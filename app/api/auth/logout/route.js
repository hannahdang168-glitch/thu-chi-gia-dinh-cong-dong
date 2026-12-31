import { json, fail, clearCookie } from '@/lib/server.js';
export const dynamic = 'force-dynamic';
export async function POST(req) { try { const body = await req.json().catch(() => ({})); return json({ok:true}, 200, clearCookie); } catch (e) { return fail(e); } }
