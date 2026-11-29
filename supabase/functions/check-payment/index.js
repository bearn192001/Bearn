// Supabase Edge Function: check-payment. Payment state is confirmed by signed Cashi webhook.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store"}});
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return json({ok:false,message:"Method tidak diizinkan."},405);
 const url=Deno.env.get("SUPABASE_URL")||"",key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
 if(!url||!key)return json({ok:false,message:"Konfigurasi Supabase belum lengkap."},503);
 let body;try{body=await req.json()}catch{return json({ok:false,message:"Data permintaan tidak valid."},400)}
 const paymentId=String(body?.paymentId||"");
 if(!/^[0-9a-f-]{36}$/i.test(paymentId))return json({ok:false,message:"ID pembayaran tidak valid."},400);
 const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
 const {data:order,error}=await db.from("auto_link_orders").select("id,status,gross_amount,provider").eq("id",paymentId).maybeSingle();
 if(error)return json({ok:false,message:"Gagal memeriksa pembayaran: "+error.message},500);
 if(!order||order.provider!=="CASHI"||Number(order.gross_amount)!==3500)return json({ok:false,message:"Transaksi tidak ditemukan atau tidak valid."},404);
 return json({ok:true,status:order.status});
});
