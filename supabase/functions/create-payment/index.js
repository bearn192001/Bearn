// Supabase Edge Function: create-payment
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors = {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const json = (body, status=200) => new Response(JSON.stringify(body), {status, headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store"}});
Deno.serve(async (req) => {
  if (req.method==="OPTIONS") return new Response("ok",{headers:cors});
  if (req.method!=="POST") return json({ok:false,message:"Method tidak diizinkan."},405);
  const url=Deno.env.get("SUPABASE_URL")||"", key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"", cashiKey=Deno.env.get("CASHI_API_KEY")||"";
  if(!url||!key) return json({ok:false,message:"Konfigurasi Supabase belum lengkap."},503);
  if(!cashiKey) return json({ok:false,message:"CASHI_API_KEY belum dipasang pada Supabase Secrets."},503);
  let body; try{body=await req.json()}catch{return json({ok:false,message:"Data permintaan tidak valid."},400)}
  const slug=String(body?.slug||"").trim();
  if(!/^[A-Za-z0-9_-]{3,80}$/.test(slug)) return json({ok:false,message:"Auto Link tidak valid."},400);
  const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  // Checkout is public. If the visitor already has a valid BEARN session, attach
  // the buyer id for their records; an absent/expired session never blocks guests.
  let buyerUserId=null;
  const bearer=String(req.headers.get("authorization")||"").match(/^Bearer\s+(.+)$/i)?.[1]||"";
  if(bearer){
    try{const {data}=await db.auth.getUser(bearer);buyerUserId=data?.user?.id||null;}catch{buyerUserId=null;}
  }
  const {data:link,error:linkError}=await db.from("auto_links").select("id,slug,is_published,access_mode").eq("slug",slug).eq("is_published",true).maybeSingle();
  if(linkError) return json({ok:false,message:"Gagal membaca Auto Link: "+linkError.message},500);
  if(!link||!["paid_direct","choice"].includes(link.access_mode)) return json({ok:false,message:"Auto Link tidak tersedia untuk akses langsung berbayar."},404);
  // The database trigger is the source of truth for gross_amount, platform_fee,
  // and creator_net. Do not duplicate the revenue split in Edge Function code.
  const {data:order,error:orderError}=await db.from("auto_link_orders")
    .insert({auto_link_id:link.id,buyer_user_id:buyerUserId,status:"pending",provider:"CASHI"})
    .select("id,gross_amount,buyer_total_amount,platform_fee,creator_net").single();
  if(orderError||!order?.id) return json({ok:false,message:"Gagal membuat order di Supabase: "+(orderError?.message||"ID order tidak ditemukan")},500);
  const requestedAmount=Number(order.gross_amount);
  const payableAmount=Number(order.buyer_total_amount);
  const expectedAdminFee=Math.ceil(requestedAmount*0.007);
  if(!Number.isSafeInteger(requestedAmount)||requestedAmount!==2500||!Number.isSafeInteger(payableAmount)||payableAmount!==requestedAmount+expectedAdminFee) {
    await db.from("auto_link_orders").update({status:"failed"}).eq("id",order.id).eq("status","pending");
    return json({ok:false,message:"Nominal Auto Link pada database bukan Rp2.500. Jalankan migrasi AutoLink Rp2.500 terlebih dahulu."},409);
  }
  const merchantOrderId="BEARNAL-"+String(order.id).replaceAll("-","").toUpperCase();
  try {
    // kode_channel tidak dikirim agar Cashi memakai QRIS Utama default merchant.
    const response=await fetch("https://cashi.id/api/create-order",{method:"POST",headers:{"x-api-key":cashiKey,"Content-Type":"application/json","Accept":"application/json"},body:JSON.stringify({amount:payableAmount,order_id:merchantOrderId}),signal:AbortSignal.timeout(20000)});
    const raw=await response.text();
    let gateway={}; try{gateway=raw?JSON.parse(raw):{};}catch{throw new Error("Respons Cashi bukan JSON yang valid.");}
    if(!response.ok||gateway?.success!==true) throw new Error(gateway?.message||gateway?.error||`Cashi menolak pembuatan pembayaran (HTTP ${response.status}).`);
    if(gateway.amount!==undefined&&Number(gateway.amount)!==payableAmount) throw new Error("Nominal yang dikembalikan Cashi tidak sama dengan total pembayaran BEARN.");
    const providerReference=String(gateway.orderId||gateway.order_id||"").trim();
    const qrUrl=typeof gateway.qrUrl==="string"?gateway.qrUrl:"", checkoutUrl=typeof gateway.checkout_url==="string"?gateway.checkout_url:"";
    if(!providerReference) throw new Error("Respons Cashi tidak berisi orderId.");
    if(!qrUrl&&!checkoutUrl) throw new Error("Respons Cashi tidak berisi qrUrl maupun checkout_url.");
    // provider_payload is optional until migration 20 is applied. The essential
    // Cashi references must still be persisted even if PostgREST schema cache is stale.
    // Persist the references first; these are essential for later status checks.
    const {error:updateError}=await db.from("auto_link_orders")
      .update({provider_reference:providerReference,provider_merchant_reference:merchantOrderId})
      .eq("id",order.id).eq("status","pending");
    if(updateError) throw new Error("Pembayaran dibuat tetapi referensi gagal disimpan: "+updateError.message);

    // Keep the full Cashi response for reconciliation when the optional column exists.
    // A missing provider_payload column must never invalidate the saved payment reference.
    await db.from("auto_link_orders")
      .update({provider_payload:gateway})
      .eq("id",order.id).eq("status","pending");

    const reportedFeeRate=Number(gateway.fee);
    const cashiFeeRate=Number.isFinite(reportedFeeRate)&&reportedFeeRate>=0&&reportedFeeRate<=0.7?reportedFeeRate:0.7;
    const adminFee=expectedAdminFee;
    return json({ok:true,paymentId:order.id,orderId:providerReference,
      amount:payableAmount,requestedAmount,adminFee,cashiFeeRate,
      platformFee:Number(order.platform_fee),creatorNet:Number(order.creator_net),qrUrl,checkoutUrl,
      expiresAt:gateway.expires_at??null},201);
  } catch(error) {
    await db.from("auto_link_orders").update({status:"failed"}).eq("id",order.id).eq("status","pending");
    return json({ok:false,message:error instanceof Error?error.message:"Gagal membuat pembayaran Auto Link."},502);
  }
});
