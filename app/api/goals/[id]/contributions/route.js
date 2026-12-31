import { json, fail, createContribution } from '@/lib/server.js';
export const dynamic='force-dynamic';
export async function POST(req,{params}){ try{ const {id}=await params; const body=await req.json().catch(()=>({})); return json(await createContribution(req,id,body),201); }catch(e){ return fail(e);} }
