// Xendit payment links (Payment Sessions API, mode PAYMENT_LINK).
// Docs: https://docs.xendit.co/v1-api/apidocs/create-session.md
//
// Secrets (Firebase Secret Manager, one value per project):
//   XENDIT_SECRET_KEY      test key in charamica-8bb03, live key in carramica-prod
//   XENDIT_CALLBACK_TOKEN  "Webhook verification token" from the Xendit dashboard
//   firebase functions:secrets:set XENDIT_SECRET_KEY --project <project>
//   firebase functions:secrets:set XENDIT_CALLBACK_TOKEN --project <project>
// A function that calls Xendit must list XENDIT_SECRETS in runWith({ secrets });
// the webhook also needs XENDIT_WEBHOOK_SECRETS.
//
// Orders keep the payment vocabulary the rest of ERM already uses
// (paymentStatus "pending" / "settlement" / "expire" / "cancel"), and store the
// link in a provider-neutral `payment` field:
//   payment: { provider: "xendit", id: "ps-...", url, referenceId, status,
//              expiresAt, createdAt, paidAt?, paymentId?, paymentRequestId? }
// Old Midtrans orders keep `midtrans.redirect_url` / `midtransRes`; use
// paymentUrl() to read the link of either kind.
const crypto = require("crypto");
const axios = require("axios");
const { Timestamp } = require("firebase-admin/firestore");
const { isProdProject } = require("./qiscusWA");

const XENDIT_SECRETS = ["XENDIT_SECRET_KEY"];
const XENDIT_WEBHOOK_SECRETS = ["XENDIT_SECRET_KEY", "XENDIT_CALLBACK_TOKEN"];
const BASE_URL = "https://api.xendit.co";
// How long a payment link stays payable. The WhatsApp reminders (H+1, H+3,
// H+5) assume 7 days, so keep them in step if this changes.
const PAYMENT_LINK_DAYS = 7;

class XenditError extends Error {
  constructor(message, { status, code } = {}) {
    super(message);
    this.name = "XenditError";
    this.status = status;
    this.code = code;
  }
}

const secretKey = () => {
  const key = (process.env.XENDIT_SECRET_KEY || "").trim();
  if (!key) throw new XenditError("XENDIT_SECRET_KEY belum di-set untuk function ini");
  // Fail safe: a live key must never be used from the testing project.
  if (!isProdProject() && key.startsWith("xnd_production_")) {
    throw new XenditError("Key Xendit LIVE tidak boleh dipakai di ERM testing");
  }
  return key;
};

const client = () =>
  axios.create({
    baseURL: BASE_URL,
    timeout: 20000,
    auth: { username: secretKey(), password: "" },
    headers: { "Content-Type": "application/json" },
  });

const wrap = (e, what) => {
  const status = e.response?.status;
  const code = e.response?.data?.error_code;
  const detail = e.response?.data?.message || e.message;
  return new XenditError(`Xendit ${what} gagal${status ? ` (${status}${code ? ` ${code}` : ""})` : ""}: ${detail}`, { status, code });
};

const toTimestamp = (value) => {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : Timestamp.fromDate(d);
};

// Create a hosted payment link for one ERM invoice.
// invoiceId is the order document id (INV-...). It is sent as reference_id, so
// the webhook can find the order again.
const createPaymentLink = async ({ invoiceId, amount, description, now = new Date() }) => {
  const total = Math.round(Number(amount));
  if (!invoiceId) throw new XenditError("invoiceId wajib");
  if (!Number.isFinite(total) || total <= 0) throw new XenditError(`Total tidak valid untuk ${invoiceId}: ${amount}`);
  const expiresAt = new Date(now.getTime() + PAYMENT_LINK_DAYS * 24 * 60 * 60 * 1000);
  const body = {
    reference_id: invoiceId,
    session_type: "PAY",
    mode: "PAYMENT_LINK",
    amount: total,
    currency: "IDR",
    country: "ID",
    expires_at: expiresAt.toISOString(),
    description: (description || `Pembayaran Carramica ${invoiceId}`).slice(0, 1000),
    metadata: { invoice_id: invoiceId },
  };
  let data;
  try {
    ({ data } = await client().post("/sessions", body));
  } catch (e) {
    throw wrap(e, `membuat link pembayaran ${invoiceId}`);
  }
  const sessionId = data?.payment_session_id || data?.id;
  if (!sessionId || !data?.payment_link_url) {
    throw new XenditError(`Respons Xendit tanpa link pembayaran untuk ${invoiceId}`);
  }
  return {
    provider: "xendit",
    id: sessionId,
    url: data.payment_link_url,
    referenceId: data.reference_id || invoiceId,
    status: data.status || "ACTIVE",
    amount: total,
    expiresAt: toTimestamp(data.expires_at) || Timestamp.fromDate(expiresAt),
    createdAt: Timestamp.fromDate(now),
  };
};

const getSession = async (sessionId) => {
  try {
    const { data } = await client().get(`/sessions/${encodeURIComponent(sessionId)}`);
    return data;
  } catch (e) {
    throw wrap(e, `membaca ${sessionId}`);
  }
};

// Cancel an ACTIVE link so it can no longer be paid. A link that is already
// completed / expired / canceled is left as is.
const cancelPaymentLink = async (sessionId) => {
  try {
    const { data } = await client().post(`/sessions/${encodeURIComponent(sessionId)}/cancel`, {});
    return { canceled: true, status: data?.status || "CANCELED" };
  } catch (e) {
    const status = e.response?.status;
    if (status === 404 || status === 422) {
      return { canceled: false, reason: e.response?.data?.error_code || String(status) };
    }
    throw wrap(e, `membatalkan ${sessionId}`);
  }
};

// Constant-time check of the x-callback-token header.
const isValidCallbackToken = (received) => {
  const expected = (process.env.XENDIT_CALLBACK_TOKEN || "").trim();
  if (!expected || typeof received !== "string" || !received) return false;
  const a = crypto.createHash("sha256").update(received).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
};

// The link of an order, Xendit or (older orders) Midtrans.
const paymentUrl = (order) => order?.payment?.url || order?.midtrans?.redirect_url || null;

// True when the order's link is known to be past its expiry.
const isPaymentLinkExpired = (order, now = new Date()) => {
  const exp = order?.payment?.expiresAt;
  const d = exp?.toDate ? exp.toDate() : exp ? new Date(exp) : null;
  return !!d && !Number.isNaN(d.getTime()) && d.getTime() <= now.getTime();
};

module.exports = {
  XENDIT_SECRETS,
  XENDIT_WEBHOOK_SECRETS,
  PAYMENT_LINK_DAYS,
  XenditError,
  createPaymentLink,
  getSession,
  cancelPaymentLink,
  isValidCallbackToken,
  paymentUrl,
  isPaymentLinkExpired,
};
