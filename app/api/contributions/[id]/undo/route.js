import { json, fail, undoContribution } from '@/lib/server.js';
export const dynamic='force-dynamic';
export async function POST(req,{params}){ try{ const {id}=await params; return json(await undoContribution(req,id)); }catch(e){ return fail(e);} }
