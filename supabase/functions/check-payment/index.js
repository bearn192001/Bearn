
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Supabase Edge Function: check-payment
// Cashi: GET /api/check-status/:orderId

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

function validCashiPaidAmount(expected, paid) {
  return (
    Number.isSafeInteger(expected) &&
    Number.isSafeInteger(paid) &&
    expected >= 2000 &&
    paid >= expected
  );
}

function unwrap(payload) {
  let current = payload;

  for (let i = 0; i < 8; i++) {
    if (
      !current ||
      typeof current !== "object" ||
      Array.isArray(current)
    ) break;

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

// Diagnostic only: capture the response structure without logging personal data,
// API credentials, checkout URLs, or arbitrary response values.
function summarizeCashiResponseShape(payload) {
  const fields = [];
  const visited = new WeakSet();

  function walk(value, path = "response", depth = 0) {
    if (!value || typeof value !== "object" || depth > 8 || visited.has(value)) return;
    visited.add(value);

    if (Array.isArray(value)) {
      value.slice(0, 10).forEach((item, index) => walk(item, `${path}[${index}]`, depth + 1));
      return;
    }

    for (const [key, item] of Object.entries(value)) {
      const fieldPath = `${path}.${key}`;
      const kind = item === null ? "null" : Array.isArray(item) ? "array" : typeof item;
      fields.push({ path: fieldPath, type: kind });
      if (item && typeof item === "object") walk(item, fieldPath, depth + 1);
    }
  }

  walk(payload);
  return fields.slice(0, 160);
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

// Read nominal fields from nested Cashi responses.
// Prefer explicit paid/settled fields over generic amount fields.
function extractPaidAmount(payload, expected) {
  const paidKeys = new Set([
    "settled_amount",
    "settledAmount",
    "paid_amount",
    "paidAmount",
    "payment_amount",
    "paymentAmount",
    "transaction_amount",
    "transactionAmount",
    "total_paid",
    "totalPaid"
  ]);

  const amountKeys = new Set([
    "amount",
    "total_amount",
    "totalAmount"
  ]);

  const candidates = [];
  const visited = new WeakSet();

  function scan(value, path = "response", depth = 0) {
    if (
      !value ||
      typeof value !== "object" ||
      depth > 10 ||
      visited.has(value)
    ) return;

    visited.add(value);

    if (Array.isArray(value)) {
      value.forEach((item, index) => {
        scan(item, `${path}[${index}]`, depth + 1);
      });
      return;
    }

    for (const [key, item] of Object.entries(value)) {
      const currentPath = `${path}.${key}`;

      if (
        (paidKeys.has(key) || amountKeys.has(key)) &&
        (typeof item === "number" || typeof item === "string")
      ) {
        const parsed = parseMoney(item);

        if (String(item).trim() !== "") {
          candidates.push({
            field: currentPath,
            key,
            value: item,
            parsed,
            priority: paidKeys.has(key) ? 1 : 2
          });
        }
      }

      if (item && typeof item === "object") {
        scan(item, currentPath, depth + 1);
      }
    }
  }

  scan(payload);

  // Prefer explicit paid amount fields. Within the same
  // priority, choose the first amount that covers the order.
  const validCandidates = candidates
    .filter(item => item.parsed >= expected)
    .sort((a, b) => a.priority - b.priority);

  console.log("CASHI AMOUNT CANDIDATES", {
    expectedAmount: expected,
    candidates
  });

  if (validCandidates.length) {
    return {
      amount: validCandidates[0].parsed,
      field: validCandidates[0].field,
      candidates
    };
  }

  return {
    amount: NaN,
    field: null,
    candidates
  };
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

  console.log("CASHI CHECK STATUS RESPONSE SHAPE", {
    httpStatus: response.status,
    topLevelKeys: payload && typeof payload === "object" && !Array.isArray(payload)
      ? Object.keys(payload)
      : [],
    unwrappedKeys: transaction && typeof transaction === "object"
      ? Object.keys(transaction)
      : [],
    fields: summarizeCashiResponseShape(payload)
  });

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

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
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

  // Read BEARN order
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

  // Cashi create-order.amount is the AutoLink base price. Cashi applies
  // its own fee in checkout/settlement; do not add an estimated fee here.
  // buyer_total_amount is the immutable total returned by Cashi create-order
  // (including any provider-side amount adjustment). Fall back to base price
  // only for legacy rows where the snapshot is absent.
  const expected = Number(order.buyer_total_amount ?? order.gross_amount);

  if (
    !Number.isSafeInteger(expected) ||
    expected < 2000 ||
    expected > 10000000
  ) {
    return json({
      ok: false,
      message: "Harga dasar AutoLink pada order BEARN tidak valid."
    }, 409);
  }

  if (order.status === "paid") {
    return json({
      ok: true,
      status: "paid",
      verifiedBy: "database"
    });
  }

  // Cashi provider order ID and BEARN merchant order ID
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

  // Cashi documentation exposes check-status/:orderId. Depending on the
  // merchant account, that identifier may be the returned Cashi orderId or
  // the merchant order_id sent during create-order. Try both saved references.
  const statusReferences = [
    ...new Set([providerReference, merchantReference].filter(Boolean))
  ];

  let result = null;
  let lastStatusError = null;

  for (const reference of statusReferences) {
    try {
      const candidate = await checkCashiStatus(reference, cashiApiKey);
      if (!candidate.ok) {
        lastStatusError = candidate;
        continue;
      }

      const candidateReturnedId = extractReturnedId(
        candidate.payload,
        candidate.transaction
      );

      // The status endpoint must identify the same Cashi/merchant order.
      if (
        candidateReturnedId &&
        !allowedReturnedIds.has(candidateReturnedId)
      ) {
        lastStatusError = {
          ok: false,
          httpStatus: 409,
          message: "Order ID dari Cashi tidak cocok dengan referensi transaksi BEARN."
        };
        continue;
      }

      result = candidate;
      break;
    } catch (error) {
      lastStatusError = {
        ok: false,
        message: error instanceof Error ? error.message : String(error)
      };
    }
  }

  if (!result) {
    console.error("check-payment Cashi status lookup failed", {
      paymentId,
      referencesTried: statusReferences,
      message: lastStatusError?.message || "No matching Cashi order response"
    });

    return json({
      ok: false,
      status: order.status,
      message: lastStatusError?.message ||
        "Tidak dapat menemukan transaksi pada endpoint check-status Cashi."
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

  const payload = result.payload;
  const transaction = result.transaction;

  // Verify returned reference if Cashi provides one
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

  // Gateway status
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

  // Handle failed or expired payment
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

  // Payment is not settled yet
  if (gatewayStatus !== "SETTLED") {
    return json({
      ok: true,
      status: order.status,
      gatewayStatus: gatewayStatus || null,
      message:
        "Cashi belum mengonfirmasi pembayaran sebagai SETTLED."
    });
  }

  // Verify the settled amount against the immutable buyer total:
  // AutoLink base price + the 0.7% Cashi fee saved at order creation.
  // Cashi may report a slightly higher settled amount than create-order.amount.

  const amountResult = extractPaidAmount(
    payload,
    expected
  );

  const paid = amountResult.amount;

  console.log("CASHI AMOUNT VERIFICATION", {
    paymentId,
    providerReference,
    gatewayStatus,
    expectedAmount: expected,
    paidAmount: Number.isFinite(paid) ? paid : null,
    selectedField: amountResult.field,
    candidates: amountResult.candidates
  });

  if (!amountResult.candidates.length) {
    // The live Cashi check-status response may contain only SETTLED,
    // provider_tx_id and is_final. Do not reject a paid buyer or mark the
    // order paid from an unsigned status-only response. The signed webhook
    // is the authoritative fallback and will update this order asynchronously.
    return json({
      ok: true,
      status: order.status,
      gatewayStatus,
      verificationPending: true,
      message:
        "Cashi sudah menyatakan SETTLED, tetapi respons status tidak menyertakan nominal. BEARN menunggu konfirmasi webhook Cashi yang tanda tangannya tervalidasi."
    });
  }

  if (!validCashiPaidAmount(expected, paid)) {
    console.error("CASHI PAYMENT AMOUNT INVALID", {
      paymentId,
      providerReference,
      expectedAmount: expected,
      candidates: amountResult.candidates
    });

    return json({
      ok: false,
      status: order.status,
      message:
        "Nominal pembayaran Cashi lebih kecil dari total tagihan BEARN.",
      expectedAmount: expected,
      paidAmount: Number.isFinite(paid) ? paid : null
    }, 409);
  }

  // Mark order as paid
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

  // Confirm database status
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
    paidAmount: paid,
    selectedField: amountResult.field
  });

  return json({
    ok: true,
    status: "paid",
    verifiedBy: "cashi_check_status",
    expectedAmount: expected,
    paidAmount: paid
  });
});
