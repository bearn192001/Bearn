// Supabase Edge Function: cashi-webhook. Verifies Cashi HMAC signature before updating an order.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
function hex(buffer){return [...new Uint8Array(buffer)].map(v=>v.toString(16).padStart(2,"0")).join("")}
function equal(a,b){if(a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0}
async function verify(raw,signature,secret){const k=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);return equal(hex(await crypto.subtle.sign("HMAC",k,raw)),signature.trim().toLowerCase())}
Deno.serve(async(req)=>{
 if(req.method!=="POST")return json({ok:false,message:"Method tidak diizinkan."},405);
 const url=Deno.env.get("SUPABASE_URL")||"",key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"",secret=Deno.env.get("CASHI_WEBHOOK_SECRET")||"";
 if(!url||!key||!secret)return json({ok:false,message:"Konfigurasi webhook belum lengkap."},503);
 const raw=await req.arrayBuffer(),signature=req.headers.get("x-gateway-signature")||"";
 if(!signature||!(await verify(raw,signature,secret)))return json({ok:false,message:"Invalid signature."},401);
 let payload;try{payload=JSON.parse(new TextDecoder().decode(raw))}catch{return json({ok:false,message:"Invalid JSON."},400)}
 if(payload?.event!=="PAYMENT_SETTLED")return json({ok:true,ignored:true});
 const data=payload?.data||{},orderId=String(data.order_id||"").trim();
 if(String(data.status||"").toUpperCase()!=="SETTLED"||!orderId)return json({ok:true,ignored:true});
 const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
 let {data:order,error}=await db.from("auto_link_orders").select("id,status").eq("provider","CASHI").eq("gross_amount",3500).eq("provider_merchant_reference",orderId).maybeSingle();
 if(!order&&!error){const r=await db.from("auto_link_orders").select("id,status").eq("provider","CASHI").eq("gross_amount",3500).eq("provider_reference",orderId).maybeSingle();order=r.data;error=r.error}
 if(error)return json({ok:false,message:"Database error: "+error.message},500);
 if(!order)return json({ok:true,ignored:true});
 if(order.status!=="paid"){const {error:updateError}=await db.from("auto_link_orders").update({status:"paid",paid_at:new Date().toISOString()}).eq("id",order.id).eq("status","pending");if(updateError)return json({ok:false,message:"Gagal memperbarui order: "+updateError.message},500)}
 return json({ok:true});
});
