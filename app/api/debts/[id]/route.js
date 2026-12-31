import { json, fail, deleteDebt, updateDebt } from '@/lib/server.js';
export const dynamic='force-dynamic';
export async function PATCH(req,{params}){ try{ const {id}=await params; const body=await req.json().catch(()=>({})); return json(await updateDebt(req,id,body)); }catch(e){ return fail(e);} }
export async function DELETE(req,{params}){ try{ const {id}=await params; const permanent=new URL(req.url).searchParams.get('permanent')==='1'; return json(await deleteDebt(req,id,permanent)); }catch(e){ return fail(e);} }
