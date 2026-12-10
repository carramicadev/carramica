// Payment link / paid time / due date of an order, for both payment providers:
// - Xendit (since 2026-12): order.payment = { url, expiresAt, ... } and
//   order.paidDate once paid
// - Midtrans (older orders): order.midtrans.redirect_url and
//   order.midtransRes.{settlement_time, expiry_time}
// Firestore gives Timestamps; Typesense search results give unix seconds.

const toDate = (value) => {
  if (!value) return null;
  if (typeof value?.toDate === "function") return value.toDate();
  if (typeof value === "number") return new Date(value * 1000);
  if (typeof value?.seconds === "number") return new Date(value.seconds * 1000);
  if (typeof value?._seconds === "number") return new Date(value._seconds * 1000);
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

// "YYYY-MM-DD HH:mm:ss" in WIB, the same format Midtrans used
const toWibText = (value) => {
  const d = toDate(value);
  if (!d) return undefined;
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    })
      .formatToParts(d)
      .map((x) => [x.type, x.value])
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour === "24" ? "00" : p.hour}:${p.minute}:${p.second}`;
};

export const paymentLink = (order) =>
  order?.payment?.url || order?.midtrans?.redirect_url;

export const paidAtText = (order) =>
  order?.midtransRes?.settlement_time ||
  (order?.paymentStatus === "settlement"
    ? toWibText(order?.payment?.paidAt || order?.paidDate)
    : undefined);

export const dueDateText = (order) =>
  order?.midtransRes?.expiry_time || toWibText(order?.payment?.expiresAt);

// ISO-like time the order was paid, for revenue charts
export const paidAtIso = (order) => {
  if (order?.midtransRes?.settlement_time) return order.midtransRes.settlement_time;
  const d = toDate(order?.payment?.paidAt || order?.paidDate);
  return d ? d.toISOString() : null;
};
