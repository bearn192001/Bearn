// Supabase Edge Function: create-payment
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" }
});

// Cashi can return IDR amounts as integer numbers or localized strings.
function parseCashiAmount(value) {
  if (typeof value === "number") return Number.isSafeInteger(value) ? value : NaN;
  let text = String(value ?? "").trim()
    .replace(/[\s\u00a0]/g, "")
    .replace(/^(?:IDR|Rp)/i, "");
  if (!text) return NaN;
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(text)) {
    text = text.replace(/\./g, "").replace(/,\d{1,2}$/, "");
  } else if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(text)) {
    text = text.replace(/,/g, "").replace(/\.\d{1,2}$/, "");
  } else if (/^\d+[.,]\d{1,2}$/.test(text)) {
    text = text.replace(/[.,]\d{1,2}$/, "");
  } else {
    text = text.replace(/[.,]/g, "");
  }
  const amount = Number(text);
  return Number.isSafeInteger(amount) ? amount : NaN;
}

// Cashi's response fee is documented as 0.7. Treat it as a percentage only
// to bound an increased returned amount; do not calculate/guess the payable
// amount ourselves. The actual payable total must come from Cashi's response.
function validateGatewayAmount(requestedAmount, gateway) {
  const raw = gateway?.amount;
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return { ok: true, payableAmount: requestedAmount, feeAmount: 0 };
  }
  const returnedAmount = parseCashiAmount(raw);
  if (!Number.isSafeInteger(returnedAmount) || returnedAmount < requestedAmount) {
    return { ok: false, reason: "Nominal Cashi tidak valid atau lebih kecil dari harga akses." };
  }
  const feeRate = Number(gateway?.fee);
  if (returnedAmount > requestedAmount) {
    if (!Number.isFinite(feeRate) || feeRate <= 0 || feeRate > 10) {
      return { ok: false, reason: "Cashi mengembalikan total berbeda tanpa informasi biaya yang valid." };
    }
    const maxFee = Math.ceil(requestedAmount * feeRate / 100) + 1;
    if (returnedAmount - requestedAmount > maxFee) {
      return { ok: false, reason: "Selisih nominal Cashi melebihi batas biaya yang diinformasikan Cashi." };
    }
  }
  return {
    ok: true,
    payableAmount: returnedAmount,
    feeAmount: returnedAmount - requestedAmount
  };
}

Deno.serve(async (req) => {
  let stage = "request";
  let db = null;
  let orderId = null;

  try {
    if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
    if (req.method !== "POST") return json({ ok: false, message: "Method tidak diizinkan." }, 405);

    stage = "configuration";
    const url = Deno.env.get("SUPABASE_URL") || "";
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    const cashiKey = Deno.env.get("CASHI_API_KEY") || "";
    if (!url || !key) return json({ ok: false, message: "Konfigurasi Supabase belum lengkap." }, 503);
    if (!cashiKey) return json({ ok: false, message: "CASHI_API_KEY belum dipasang pada Supabase Secrets." }, 503);

    stage = "parse_request";
    let body;
    try { body = await req.json(); }
    catch { return json({ ok: false, message: "Data permintaan tidak valid." }, 400); }
    const slug = String(body?.slug || "").trim();
    if (!/^[A-Za-z0-9_-]{3,80}$/.test(slug)) {
      return json({ ok: false, message: "Auto Link tidak valid." }, 400);
    }

    stage = "initialize_supabase";
    db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

    let buyerUserId = null;
    const bearer = String(req.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i)?.[1] || "";
    if (bearer) {
      try {
        const { data } = await db.auth.getUser(bearer);
        buyerUserId = data?.user?.id || null;
      } catch { buyerUserId = null; }
    }

    stage = "read_auto_link";
    const { data: link, error: linkError } = await db.from("auto_links")
      .select("id,slug,is_published,access_mode")
      .eq("slug", slug).eq("is_published", true).maybeSingle();
    if (linkError) {
      console.error("create-payment read_auto_link failed", { message: linkError.message });
      return json({ ok: false, message: "Gagal membaca Auto Link." }, 500);
    }
    if (!link || !["paid_direct", "choice"].includes(link.access_mode)) {
      return json({ ok: false, message: "Auto Link tidak tersedia untuk akses langsung berbayar." }, 404);
    }

    stage = "insert_order";
    const { data: order, error: orderError } = await db.from("auto_link_orders")
      .insert({ auto_link_id: link.id, buyer_user_id: buyerUserId, status: "pending", provider: "CASHI" })
      .select("id,gross_amount,buyer_total_amount,platform_fee,creator_net").single();
    if (orderError || !order?.id) {
      console.error("create-payment insert_order failed", { message: orderError?.message || "order id missing" });
      return json({ ok: false, message: "Gagal membuat order di Supabase." }, 500);
    }
    orderId = order.id;

    const requestedAmount = Number(order.gross_amount);
    const initialBuyerTotal = Number(order.buyer_total_amount);
    if (!Number.isSafeInteger(requestedAmount) || requestedAmount < 2000 || requestedAmount > 10000000 ||
        !Number.isSafeInteger(initialBuyerTotal) || initialBuyerTotal !== requestedAmount) {
      await db.from("auto_link_orders").update({ status: "failed" }).eq("id", order.id).eq("status", "pending");
      return json({
        ok: false,
        message: "Nominal order Auto Link tidak sesuai harga link. Periksa migrasi 41 dan trigger auto_link_orders."
      }, 409);
    }

    const merchantOrderId = "BEARNAL-" + String(order.id).replaceAll("-", "").toUpperCase();
    stage = "cashi_create_order";
    const response = await fetch("https://cashi.id/api/create-order", {
      method: "POST",
      headers: {
        "x-api-key": cashiKey,
        "Content-Type": "application/json",
        "Accept": "application/json"
      },
      body: JSON.stringify({ amount: requestedAmount, order_id: merchantOrderId }),
      signal: AbortSignal.timeout(20000)
    });
    const raw = await response.text();
    let gateway = {};
    try { gateway = raw ? JSON.parse(raw) : {}; }
    catch {
      console.error("create-payment Cashi returned non-JSON", { httpStatus: response.status });
      throw new Error("Respons Cashi bukan JSON yang valid.");
    }
    if (!response.ok || gateway?.success !== true) {
      console.error("create-payment Cashi rejected request", {
        httpStatus: response.status,
        success: gateway?.success === true,
        message: String(gateway?.message || gateway?.error || "Cashi rejected request").slice(0, 240)
      });
      throw new Error(gateway?.message || gateway?.error || `Cashi menolak pembuatan pembayaran (HTTP ${response.status}).`);
    }

    const amountCheck = validateGatewayAmount(requestedAmount, gateway);
    if (!amountCheck.ok) {
      console.warn("create-payment Cashi amount rejected", {
        orderId: merchantOrderId,
        requestedAmount,
        returnedAmount: gateway?.amount ?? null,
        fee: gateway?.fee ?? null,
        reason: amountCheck.reason
      });
      throw new Error(`${amountCheck.reason} BEARN mengirim Rp${requestedAmount.toLocaleString("id-ID")}, Cashi mengembalikan ${String(gateway?.amount ?? "nominal kosong")}.`);
    }
    const payableAmount = amountCheck.payableAmount;

    const providerReference = String(gateway.orderId || gateway.order_id || "").trim();
    const qrUrl = typeof gateway.qrUrl === "string" ? gateway.qrUrl : "";
    const checkoutUrl = typeof gateway.checkout_url === "string" ? gateway.checkout_url : "";
    if (!providerReference) throw new Error("Respons Cashi tidak berisi orderId.");
    if (!qrUrl && !checkoutUrl) throw new Error("Respons Cashi tidak berisi qrUrl maupun checkout_url.");

    stage = "save_gateway_reference";
    const { error: updateError } = await db.from("auto_link_orders")
      .update({
        buyer_total_amount: payableAmount,
        provider_reference: providerReference,
        provider_merchant_reference: merchantOrderId
      })
      .eq("id", order.id).eq("status", "pending");
    if (updateError) {
      console.error("create-payment save_gateway_reference failed", { orderId, message: updateError.message });
      throw new Error("Pembayaran dibuat Cashi, tetapi detail transaksi gagal disimpan ke BEARN.");
    }

    stage = "save_gateway_payload";
    const { error: payloadError } = await db.from("auto_link_orders")
      .update({ provider_payload: gateway })
      .eq("id", order.id).eq("status", "pending");
    if (payloadError) {
      // The provider reference and buyer total have already been saved. The
      // optional payload is for reconciliation and must not break checkout.
      console.warn("create-payment optional provider_payload save failed", {
        orderId, message: payloadError.message
      });
    }

    console.log("create-payment order created", {
      orderId,
      requestedAmount,
      payableAmount,
      cashiFee: gateway?.fee ?? null,
      cashiAmount: gateway?.amount ?? null
    });

    return json({
      ok: true,
      paymentId: order.id,
      orderId: providerReference,
      amount: payableAmount,
      requestedAmount,
      adminFee: amountCheck.feeAmount,
      cashiFee: gateway.fee ?? null,
      platformFee: Number(order.platform_fee),
      creatorNet: Number(order.creator_net),
      qrUrl,
      checkoutUrl,
      expiresAt: gateway.expires_at ?? null
    }, 201);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Gagal membuat pembayaran Auto Link.";
    console.error("create-payment failed", {
      stage,
      orderId,
      message: String(message).slice(0, 500),
      stack: error instanceof Error ? String(error.stack || "").slice(0, 1200) : null
    });
    if (db && orderId) {
      const { error: markError } = await db.from("auto_link_orders")
        .update({ status: "failed" }).eq("id", orderId).eq("status", "pending");
      if (markError) console.error("create-payment failed to mark order failed", { orderId, message: markError.message });
    }
    return json({ ok: false, message }, 502);
  }
});
