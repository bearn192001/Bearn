
// Supabase Edge Function: create-payment
// Cashi API: POST https://cashi.id/api/create-order

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      ...cors,
      "Content-Type": "application/json",
      "Cache-Control": "no-store"
    }
  });

function parseCashiAmount(value) {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) ? value : NaN;
  }

  let text = String(value ?? "")
    .trim()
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

function validateGatewayAmount(requestedAmount, gateway) {
  if (
    !Number.isSafeInteger(requestedAmount) ||
    requestedAmount < 2000 ||
    requestedAmount > 10000000
  ) {
    return {
      ok: false,
      reason: "Nominal permintaan tidak valid."
    };
  }

  const rawAmount = gateway?.amount;

  // Cashi's create-order sample echoes the requested amount, while its
  // check-status sample can report a higher settled amount. Treat a higher
  // returned amount as the provider's payable total (fee already included).
  // Never calculate an assumed 0.7% surcharge: the docs do not define that
  // as a formula for the amount field.
  if (
    rawAmount === undefined ||
    rawAmount === null ||
    String(rawAmount).trim() === ""
  ) {
    return {
      ok: true,
      payableAmount: requestedAmount,
      amountSource: "request"
    };
  }

  const returnedAmount = parseCashiAmount(rawAmount);

  if (
    !Number.isSafeInteger(returnedAmount) ||
    returnedAmount < requestedAmount
  ) {
    return {
      ok: false,
      reason: "Nominal respons Cashi lebih kecil dari harga dasar atau tidak valid.",
      returnedAmount
    };
  }

  return {
    ok: true,
    payableAmount: returnedAmount,
    amountSource: "cashi_response"
  };
}

Deno.serve(async (req) => {
  let stage = "request";
  let db = null;
  let paymentId = null;

  try {
    if (req.method === "OPTIONS") {
      return new Response("ok", { headers: cors });
    }

    if (req.method !== "POST") {
      return json({
        ok: false,
        message: "Method tidak diizinkan."
      }, 405);
    }

    // 1. Configuration
    stage = "configuration";

    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const serviceKey =
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    const cashiKey = Deno.env.get("CASHI_API_KEY") || "";

    if (!supabaseUrl || !serviceKey) {
      return json({
        ok: false,
        message: "Konfigurasi Supabase belum lengkap."
      }, 503);
    }

    if (!cashiKey) {
      return json({
        ok: false,
        message: "CASHI_API_KEY belum dipasang pada Supabase Secrets."
      }, 503);
    }

    // 2. Read request
    stage = "parse_request";

    let body;

    try {
      body = await req.json();
    } catch {
      return json({
        ok: false,
        message: "Data permintaan JSON tidak valid."
      }, 400);
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json({
        ok: false,
        message: "Format permintaan tidak valid."
      }, 400);
    }

    const slug = String(
      body.slug ||
      body.autoLinkSlug ||
      new URL(req.url).searchParams.get("slug") ||
      ""
    ).trim();

    if (!/^[A-Za-z0-9_-]{3,80}$/.test(slug)) {
      return json({
        ok: false,
        message: "Slug AutoLink tidak valid."
      }, 400);
    }

    // 3. Initialize Supabase
    stage = "initialize_supabase";

    db = createClient(supabaseUrl, serviceKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false
      }
    });

    let buyerUserId = null;

    const bearer =
      String(req.headers.get("authorization") || "")
        .match(/^Bearer\s+(.+)$/i)?.[1] || "";

    if (bearer) {
      try {
        const { data } = await db.auth.getUser(bearer);
        buyerUserId = data?.user?.id || null;
      } catch {
        buyerUserId = null;
      }
    }

    // 4. Read AutoLink
    stage = "read_auto_link";

    const { data: link, error: linkError } = await db
      .from("auto_links")
      .select("id,slug,is_published,access_mode")
      .eq("slug", slug)
      .eq("is_published", true)
      .maybeSingle();

    if (linkError) {
      console.error("create-payment read_auto_link failed", {
        message: linkError.message
      });

      return json({
        ok: false,
        message: "Gagal membaca data AutoLink."
      }, 500);
    }

    if (
      !link ||
      !["paid_direct", "choice"].includes(link.access_mode)
    ) {
      return json({
        ok: false,
        message: "AutoLink tidak tersedia untuk akses langsung berbayar."
      }, 404);
    }

    // 5. Create internal BEARN order
    stage = "insert_order";

    const { data: order, error: orderError } = await db
      .from("auto_link_orders")
      .insert({
        auto_link_id: link.id,
        buyer_user_id: buyerUserId,
        status: "pending",
        provider: "CASHI"
      })
      .select(
        "id,gross_amount,buyer_total_amount,platform_fee,creator_net"
      )
      .single();

    if (orderError || !order?.id) {
      console.error("create-payment insert_order failed", {
        message: orderError?.message || "Order ID missing"
      });

      return json({
        ok: false,
        message: "Gagal membuat order BEARN."
      }, 500);
    }

    paymentId = order.id;

    const requestedAmount = Number(order.gross_amount);
    const initialBuyerTotal = Number(order.buyer_total_amount);

    if (
      !Number.isSafeInteger(requestedAmount) ||
      requestedAmount < 2000 ||
      requestedAmount > 10000000 ||
      !Number.isSafeInteger(initialBuyerTotal) ||
      initialBuyerTotal !== requestedAmount
    ) {
      await db
        .from("auto_link_orders")
        .update({ status: "failed" })
        .eq("id", paymentId)
        .eq("status", "pending");

      return json({
        ok: false,
        message:
          "Nominal order BEARN tidak sesuai harga AutoLink. Periksa trigger dan migrasi 41."
      }, 409);
    }

    // 6. Create Cashi order
    stage = "cashi_create_order";

    const merchantOrderId =
      "BEARNAL-" +
      String(paymentId).replaceAll("-", "").toUpperCase();

    const response = await fetch(
      "https://cashi.id/api/create-order",
      {
        method: "POST",
        headers: {
          "x-api-key": cashiKey,
          "Content-Type": "application/json",
          "Accept": "application/json"
        },
        body: JSON.stringify({
          amount: requestedAmount,
          order_id: merchantOrderId
        }),
        signal: AbortSignal.timeout(20000)
      }
    );

    const rawResponse = await response.text();

    let gateway;

    try {
      gateway = rawResponse ? JSON.parse(rawResponse) : {};
    } catch {
      console.error("Cashi returned invalid JSON", {
        httpStatus: response.status
      });

      throw new Error("Respons Cashi bukan JSON yang valid.");
    }

    if (!response.ok || gateway?.success !== true) {
      console.error("Cashi create-order rejected", {
        httpStatus: response.status,
        message: String(
          gateway?.message ||
          gateway?.error ||
          "Cashi rejected request"
        ).slice(0, 250)
      });

      throw new Error(
        gateway?.message ||
        gateway?.error ||
        `Cashi gagal membuat order (HTTP ${response.status}).`
      );
    }

    // 7. Validate Create Order response
    stage = "validate_cashi_response";

    const amountCheck = validateGatewayAmount(
      requestedAmount,
      gateway
    );

    if (!amountCheck.ok) {
      console.error("Cashi amount mismatch", {
        paymentId,
        requestedAmount,
        returnedAmount: gateway?.amount ?? null,
        reason: amountCheck.reason
      });

      throw new Error(
        "Nominal Create Order Cashi tidak sesuai dengan harga AutoLink."
      );
    }

    const payableAmount = amountCheck.payableAmount;
    const cashiFeeAmount = payableAmount - requestedAmount;

    const providerReference = String(
      gateway.orderId || gateway.order_id || ""
    ).trim();

    const qrUrl =
      typeof gateway.qrUrl === "string" ? gateway.qrUrl : "";

    const checkoutUrl =
      typeof gateway.checkout_url === "string"
        ? gateway.checkout_url
        : "";

    if (!providerReference) {
      throw new Error(
        "Respons Cashi tidak berisi orderId."
      );
    }

    if (!qrUrl && !checkoutUrl) {
      throw new Error(
        "Respons Cashi tidak berisi QRIS atau checkout_url."
      );
    }

    // 8. Save provider reference
    stage = "save_gateway_reference";

    const { data: updatedOrder, error: updateError } = await db
      .from("auto_link_orders")
      .update({
        buyer_total_amount: payableAmount,
        provider_reference: providerReference,
        provider_merchant_reference: merchantOrderId
      })
      .eq("id", paymentId)
      .eq("status", "pending")
      .select("id")
      .maybeSingle();

    if (updateError || !updatedOrder) {
      console.error("Failed saving Cashi reference", {
        paymentId,
        message: updateError?.message || "Order was not updated"
      });

      throw new Error(
        "Pembayaran Cashi dibuat, tetapi referensi transaksi gagal disimpan."
      );
    }

    // 9. Save provider payload for reconciliation
    stage = "save_gateway_payload";

    const { error: payloadError } = await db
      .from("auto_link_orders")
      .update({
        provider_payload: gateway
      })
      .eq("id", paymentId)
      .eq("status", "pending");

    if (payloadError) {
      console.warn("Failed saving optional Cashi payload", {
        paymentId,
        message: payloadError.message
      });
    }

    // 10. Success
    console.log("create-payment order created", {
      paymentId,
      providerReference,
      requestedAmount,
      payableAmount,
      cashiFeeAmount,
      cashiAmount: gateway.amount ?? null,
      cashiFee: gateway.fee ?? null
    });

    return json({
      ok: true,
      paymentId,
      orderId: providerReference,
      amount: payableAmount,
      requestedAmount,
      adminFee: cashiFeeAmount,
      cashiFee: gateway.fee ?? null,
      platformFee: Number(order.platform_fee),
      creatorNet: Number(order.creator_net),
      qrUrl,
      checkoutUrl,
      expiresAt: gateway.expires_at ?? null
    }, 201);

  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Gagal membuat pembayaran.";

    console.error("create-payment failed", {
      stage,
      paymentId,
      message: String(message).slice(0, 500)
    });

    if (db && paymentId) {
      const { error: updateError } = await db
        .from("auto_link_orders")
        .update({ status: "failed" })
        .eq("id", paymentId)
        .eq("status", "pending");

      if (updateError) {
        console.error("Failed marking order as failed", {
          paymentId,
          message: updateError.message
        });
      }
    }

    return json({
      ok: false,
      stage,
      message
    }, 502);
  }
});
