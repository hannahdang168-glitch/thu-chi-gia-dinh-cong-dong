import { json, fail, cleanupDuplicateFamilies } from '@/lib/server.js';
export const dynamic = 'force-dynamic';
export async function POST(req) { try { return json(await cleanupDuplicateFamilies(req)); } catch (e) { return fail(e); } }
