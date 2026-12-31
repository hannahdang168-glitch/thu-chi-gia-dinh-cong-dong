import { json, fail, createFamily, updateFamily } from '@/lib/server.js';
export const dynamic = 'force-dynamic';
export async function POST(req) { try { const body = await req.json().catch(() => ({})); return json(await createFamily(req, body), 201); } catch (e) { return fail(e); } }
export async function PATCH(req) { try { const body = await req.json().catch(() => ({})); return json(await updateFamily(req, body)); } catch (e) { return fail(e); } }
