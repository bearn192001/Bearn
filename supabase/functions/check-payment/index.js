
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Supabase Edge Function: check-payment
// Cashi:
// GET https://cashi.id/api/check-status/:orderId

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

function unwrap(payload) {
  let current = payload;

  for (let i = 0; i < 6; i++) {
    if (!current || typeof current !== "object") break;

    if (
      current.data &&
      typeof current.data === "object" &&
      !Array.isArray(current.data)
    ) {
      current = current.data;
    } else if (
      current.result &&
      typeof current.result === "object" &&
      !Array.isArray(current.result)
    ) {
      current = current.result;
    } else if (
      current.transaction &&
      typeof current.transaction === "object" &&
      !Array.isArray(current.transaction)
    ) {
      current = current.transaction;
    } else {
      break;
    }
  }

  return current || {};
}

function pickValue(...values) {
  return values.find(
    value =>
      value !== undefined &&
      value !== null &&
      String(value).trim() !== ""
  );
}

function pickString(...values) {
  for (const value of values) {
    if (value === undefined || value === null) continue;

    const result = String(value).trim();
    if (result) return result;
  }

  return "";
}

function parseMoney(value) {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) ? value : NaN;
  }

  let text = String(value ?? "")
    .trim()
    .replace(/[\s\u00a0]/g, "")
    .replace(/^(?:IDR|Rp)/i, "");

  if (!text) return NaN;

  // Indonesian format: 50.078 or 50.078,00
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(text)) {
    text = text.replace(/\./g, "").replace(/,\d{1,2}$/, "");
  }
  // International format: 50,078.00
  else if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(text)) {
    text = text.replace(/,/g, "").replace(/\.\d{1,2}$/, "");
  }
  // Decimal format: 50078.00 or 50078,00
  else if (/^\d+[.,]\d{1,2}$/.test(text)) {
    text = text.replace(/[.,]\d{1,2}$/, "");
  } else {
    text = text.replace(/[.,]/g, "");
  }

  const amount = Number(text);

  return Number.isSafeInteger(amount) ? amount : NaN;
}

function validCashiPaidAmount(expected, paid) {
  return (
    Number.isSafeInteger(expected) &&
    Number.isSafeInteger(paid) &&
    expected >= 2000 &&
    paid >= expected
  );
}

function extractReturnedId(payload, transaction) {
  return pickString(
    transaction?.order_id,
    transaction?.orderId,
    transaction?.merchant_order_id,
    transaction?.merchantOrderId,
    payload?.data?.order_id,
    payload?.data?.orderId,
    payload?.result?.order_id,
    payload?.result?.orderId,
    payload?.order_id,
    payload?.orderId
  );
}

function extractGatewayStatus(payload, transaction) {
  return pickString(
    transaction?.status,
    transaction?.transaction_status,
    transaction?.transactionStatus,
    transaction?.payment_status,
    transaction?.paymentStatus,
    payload?.data?.status,
    payload?.result?.status,
    payload?.status
  ).toUpperCase();
}

function extractPaidAmount(transaction, payload) {
  return pickValue(
    transaction?.amount,
    transaction?.paid_amount,
    transaction?.paidAmount,
    transaction?.total_amount,
    transaction?.totalAmount,
    transaction?.settled_amount,
    transaction?.settledAmount,
    transaction?.payment_amount,
    transaction?.paymentAmount,
    payload?.data?.amount,
    payload?.data?.paid_amount,
    payload?.data?.paidAmount,
    payload?.result?.amount,
    payload?.result?.paid_amount,
    payload?.amount
  );
}

async function checkCashiStatus(orderId, apiKey) {
  const url =
    "https://cashi.id/api/check-status/" +
    encodeURIComponent(orderId);

  const response = await fetch(url, {
    method: "GET",
    headers: {
      "x-api-key": apiKey,
      "Accept": "application/json"
    },
    cache: "no-store",
    signal: AbortSignal.timeout(20000)
  });

  const raw = await response.text();

  let payload;

  try {
    payload = raw ? JSON.parse(raw) : {};
  } catch {
    return {
      ok: false,
      message: "Respons check-status Cashi bukan JSON yang valid."
    };
  }

  const transaction = unwrap(payload);

  const success =
    payload?.success === true ||
    payload?.data?.success === true ||
    payload?.result?.success === true ||
    transaction?.success === true;

  if (!response.ok || !success) {
    return {
      ok: false,
      httpStatus: response.status,
      message:
        payload?.message ||
        payload?.error ||
        transaction?.message ||
        `Cashi check-status gagal (HTTP ${response.status}).`
    };
  }

  return {
    ok: true,
    payload,
    transaction
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: cors });
  }

  if (req.method !== "POST") {
    return json({
      ok: false,
      message: "Method tidak diizinkan."
    }, 405);
  }

  const supabaseUrl =
    Deno.env.get("SUPABASE_URL") || "";

  const serviceKey =
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

  const cashiApiKey =
    Deno.env.get("CASHI_API_KEY") || "";

  if (!supabaseUrl || !serviceKey) {
    return json({
      ok: false,
      message: "Konfigurasi Supabase belum lengkap."
    }, 503);
  }

  if (!cashiApiKey) {
    return json({
      ok: false,
      message: "CASHI_API_KEY belum dipasang pada Supabase Secrets."
    }, 503);
  }

  // 1. Read request
  let body;

  try {
    body = await req.json();
  } catch {
    return json({
      ok: false,
      message: "Data permintaan tidak valid."
    }, 400);
  }

  const paymentId = String(
    body?.paymentId || body?.id || ""
  ).trim();

  const uuidPattern =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  if (!uuidPattern.test(paymentId)) {
    return json({
      ok: false,
      message:
        "ID pembayaran tidak valid. Gunakan paymentId UUID dari respons create-payment, bukan orderId Cashi."
    }, 400);
  }

  // 2. Initialize Supabase
  const db = createClient(
    supabaseUrl,
    serviceKey,
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false
      }
    }
  );

  // 3. Read BEARN order
  const { data: order, error: readError } = await db
    .from("auto_link_orders")
    .select(`
      id,
      status,
      gross_amount,
      buyer_total_amount,
      provider,
      provider_reference,
      provider_merchant_reference
    `)
    .eq("id", paymentId)
    .maybeSingle();

  if (readError) {
    console.error("check-payment read order failed", {
      paymentId,
      message: readError.message
    });

    return json({
      ok: false,
      message: "Gagal membaca order Supabase."
    }, 500);
  }

  if (!order || order.provider !== "CASHI") {
    return json({
      ok: false,
      message: "Transaksi tidak ditemukan atau tidak valid."
    }, 404);
  }

  const expected = Number(order.gross_amount);

  if (
    !Number.isSafeInteger(expected) ||
    expected < 2000 ||
    expected > 10000000
  ) {
    return json({
      ok: false,
      message: "Nominal order BEARN tidak valid."
    }, 409);
  }

  // 4. Already paid
  if (order.status === "paid") {
    return json({
      ok: true,
      status: "paid",
      verifiedBy: "database"
    });
  }

  // 5. Read Cashi references
  const providerReference = String(
    order.provider_reference || ""
  ).trim();

  const merchantReference = String(
    order.provider_merchant_reference || ""
  ).trim();

  if (!providerReference) {
    console.error("check-payment missing provider reference", {
      paymentId,
      merchantReference
    });

    return json({
      ok: false,
      status: order.status,
      message:
        "Referensi order Cashi belum tersimpan. Transaksi belum dapat diverifikasi."
    }, 409);
  }

  const allowedReturnedIds = new Set(
    [providerReference, merchantReference].filter(Boolean)
  );

  // 6. Check Cashi status
  let result;

  try {
    result = await checkCashiStatus(
      providerReference,
      cashiApiKey
    );
  } catch (error) {
    console.error("check-payment Cashi request failed", {
      paymentId,
      providerReference,
      message: error instanceof Error
        ? error.message
        : String(error)
    });

    return json({
      ok: false,
      status: order.status,
      message: "Tidak dapat menghubungi server Cashi. Silakan coba lagi."
    }, 502);
  }

  if (!result.ok) {
    console.error("check-payment Cashi response failed", {
      paymentId,
      providerReference,
      httpStatus: result.httpStatus,
      message: result.message
    });

    return json({
      ok: false,
      status: order.status,
      message: result.message
    }, 502);
  }

  const transaction = result.transaction;
  const payload = result.payload;

  // 7. Verify returned transaction ID
  const returnedId = extractReturnedId(
    payload,
    transaction
  );

  if (
    returnedId &&
    !allowedReturnedIds.has(returnedId)
  ) {
    console.error("check-payment reference mismatch", {
      paymentId,
      providerReference,
      merchantReference,
      returnedId
    });

    return json({
      ok: false,
      status: order.status,
      message:
        "Order ID dari Cashi tidak cocok dengan referensi transaksi BEARN."
    }, 409);
  }

  // 8. Read gateway status
  const gatewayStatus = extractGatewayStatus(
    payload,
    transaction
  );

  console.log("check-payment gateway response", {
    paymentId,
    providerReference,
    returnedId: returnedId || null,
    gatewayStatus,
    expectedAmount: expected
  });

  // 9. Handle unsuccessful payment statuses
  if (
    ["FAILED", "EXPIRED", "CANCELLED", "CANCELED"].includes(
      gatewayStatus
    )
  ) {
    const localStatus =
      gatewayStatus === "EXPIRED"
        ? "expired"
        : "failed";

    const { error: stateError } = await db
      .from("auto_link_orders")
      .update({
        status: localStatus
      })
      .eq("id", order.id)
      .eq("status", "pending");

    if (stateError) {
      console.error("check-payment status update failed", {
        paymentId,
        message: stateError.message
      });

      return json({
        ok: false,
        message: "Gagal memperbarui status transaksi."
      }, 500);
    }

    return json({
      ok: true,
      status: localStatus,
      gatewayStatus
    });
  }

  // 10. Pending or unknown status
  if (gatewayStatus !== "SETTLED") {
    return json({
      ok: true,
      status: order.status,
      gatewayStatus: gatewayStatus || null,
      message:
        "Cashi belum mengonfirmasi pembayaran sebagai SETTLED."
    });
  }

  // 11. Verify paid amount
  // Example in Cashi documentation:
  // Create Order: 50000
  // Check Status: 50078
  //
  // BEARN compares the settled amount against gross_amount.
  // Provider fee is not added manually here.

  const rawPaid = extractPaidAmount(
    transaction,
    payload
  );

  const paid = parseMoney(rawPaid);

  console.log("check-payment amount verification", {
    paymentId,
    providerReference,
    expectedAmount: expected,
    rawPaidAmount: rawPaid ?? null,
    parsedPaidAmount: Number.isFinite(paid) ? paid : null
  });

  if (!validCashiPaidAmount(expected, paid)) {
    return json({
      ok: false,
      status: order.status,
      message:
        "Nominal penyelesaian Cashi lebih kecil dari harga dasar order BEARN atau nominal tidak terbaca.",
      expectedAmount: expected,
      paidAmount: Number.isFinite(paid) ? paid : null
    }, 409);
  }

  // 12. Mark order as paid
  const { error: updateError } = await db
    .from("auto_link_orders")
    .update({
      status: "paid",
      paid_at: new Date().toISOString()
    })
    .eq("id", order.id)
    .in("status", ["pending", "failed", "expired"]);

  if (updateError) {
    console.error("check-payment mark paid failed", {
      paymentId,
      message: updateError.message
    });

    return json({
      ok: false,
      message:
        "Cashi menyatakan SETTLED, tetapi Supabase gagal memperbarui order."
    }, 500);
  }

  // 13. Confirm database status
  const { data: confirmed, error: confirmError } = await db
    .from("auto_link_orders")
    .select("status")
    .eq("id", order.id)
    .maybeSingle();

  if (confirmError || !confirmed) {
    console.error("check-payment confirmation failed", {
      paymentId,
      message: confirmError?.message || "Order tidak ditemukan"
    });

    return json({
      ok: false,
      message:
        "Status pembayaran gagal dibaca ulang dari Supabase."
    }, 500);
  }

  if (confirmed.status !== "paid") {
    return json({
      ok: false,
      status: confirmed.status,
      message:
        "Pembayaran Cashi sudah SETTLED, tetapi status order BEARN belum berubah menjadi paid."
    }, 409);
  }

  console.log("check-payment verified successfully", {
    paymentId,
    providerReference,
    expectedAmount: expected,
    paidAmount: paid
  });

  return json({
    ok: true,
    status: "paid",
    verifiedBy: "cashi_check_status",
    expectedAmount: expected,
    paidAmount: paid
  });
});
