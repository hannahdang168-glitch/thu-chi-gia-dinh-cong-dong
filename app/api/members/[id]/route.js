import { json, fail, updateMember, removeMember } from '@/lib/server.js';
export const dynamic='force-dynamic';
export async function PATCH(req,{params}){ try{ const {id}=await params; const body=await req.json().catch(()=>({})); return json(await updateMember(req,id,body)); }catch(e){ return fail(e);} }
export async function DELETE(req,{params}){ try{ const {id}=await params; return json(await removeMember(req,id)); }catch(e){ return fail(e);} }
