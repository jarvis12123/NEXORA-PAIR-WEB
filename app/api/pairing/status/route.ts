import { NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { env } from "@/lib/env";
export const runtime="nodejs";
export async function GET(){
 try{
  const started=Date.now();
  const {data,error}=await supabase.from("jarvis_pairing_state").select("status,requested_method,qr_data,pairing_code,account_jid,error_message,updated_at").eq("id",1).maybeSingle();
  if(error)throw error;
  const [{data:session,error:sessionError}]=await Promise.all([supabase.from("jarvis_session_state").select("session_id,status,last_saved_at,account_jid").eq("id",1).maybeSingle()]);
  if(sessionError)throw sessionError;
  const ping=Date.now()-started;
  return NextResponse.json({status:data?.status||session?.status||"idle",requested_method:data?.requested_method,qr_data:data?.qr_data,pairing_code:data?.pairing_code,account_jid:session?.account_jid||data?.account_jid,session_id:session?.session_id,last_saved_at:session?.last_saved_at,ping_ms:ping,error_message:data?.error_message||null,supabase:"connected"},{headers:{"Cache-Control":"no-store"}});
 }catch(e){return NextResponse.json({error:e instanceof Error?e.message:"Status unavailable"},{status:500})}
}