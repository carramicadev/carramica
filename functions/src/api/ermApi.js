// ERM public API for carramica.com (and other trusted servers).
//
//   GET  /v1/products              Live products (price, stock, weight, size)
//   GET  /v1/products/:sku         one Live product
//   POST /v1/orders                create an order (Midtrans link + WhatsApp)
//   GET  /v1/orders/:orderId       payment / order status (API orders only)
//   GET  /v1/orders?external_order_no=...
//
// Auth: "Authorization: Bearer erm_test_..." (only in the testing project
// charamica-8bb03) or "erm_live_..." (only in carramica-prod).
// Keys are never stored: only HMAC-SHA256(API_KEY_PEPPER, key). Firestore rules
// currently allow public reads, so nothing stored here may be secret or PII.
//
// Key management for the "Integrasi API" page: callable integrasiApiAdmin,
// allowed only for OWNER_EMAIL (checked here, server side).

const crypto = require("crypto");
const functions = require("firebase-functions");
const admin = require("firebase-admin");
const midtransClient = require("midtrans-client");
const {
  QISCUS_SECRETS,
  TEMPLATES,
  WHITELIST_DOC,
  DEFAULT_WA_WHITELIST,
  sendQiscusTemplate,
  formatRupiah,
  toWhatsAppNumber,
  currentProjectId,
  isProdProject,
  getWaWhitelist,
  clearWaWhitelistCache,
} = require("../services/qiscusWA");

const REGION = "asia-southeast2";
const OWNER_EMAIL = "carramicadev@gmail.com";
const PEPPER_SECRET = "API_KEY_PEPPER";
const API_VERSION = "v1";

const SCOPES = ["products:read", "orders:write", "orders:read"];
const MAX_ACTIVE_KEYS = 5;

// Price rule: without a saved "Harga Website", a website price may be at most
// 20% below the ERM price (never above it). Accepted prices are saved as
// hargaWebsite with hargaWebsiteAuto = true ("perlu dicek").
const MAX_AUTO_DISCOUNT = 0.2;

const LIMITS = {
  requestsPerMinute: 120, // per key, all endpoints
  ordersPerMinute: 20, // per key, POST /v1/orders
  ordersPerPhonePerDay: 20, // per buyer phone, POST /v1/orders
};

const DEFAULT_WAREHOUSE = {
  "carramica-prod": "wThhs7RSqV3JOBClZFzs",
  "charamica-8bb03": "SSUWQwC374ZY3pg4gPEt",
};

const db = () => admin.firestore();
const { FieldValue, Timestamp } = require("firebase-admin/firestore");

const apiEnv = () => (isProdProject() ? "live" : "test");
const baseUrl = () =>
  `https://${REGION}-${currentProjectId()}.cloudfunctions.net/ermApi`;

// ---------------------------------------------------------------------------
// helpers

class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const sha256 = (text) => crypto.createHash("sha256").update(text).digest("hex");

const hashKey = (key) => {
  const pepper = process.env[PEPPER_SECRET];
  if (!pepper) {
    throw new ApiError(500, "SERVER_CONFIG", "API belum dikonfigurasi (API_KEY_PEPPER)");
  }
  return crypto.createHmac("sha256", pepper).update(key).digest("hex");
};

const generateKey = (env) =>
  `erm_${env}_${crypto.randomBytes(24).toString("base64url")}`;

const KEY_PATTERN = /^erm_(test|live)_[A-Za-z0-9_-]{20,100}$/;

const toInt = (value) =>
  typeof value === "number" && Number.isInteger(value) ? value : NaN;

const isPlainObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const cleanText = (value, max) =>
  typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";

const cleanMultiline = (value, max) =>
  typeof value === "string" ? value.replace(/\r\n/g, "\n").trim().slice(0, max) : "";

const normalizePhone = (value) => {
  const phone = toWhatsAppNumber(value);
  return /^62\d{8,13}$/.test(phone) ? phone : "";
};

const isEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

const toIso = (value) => (value?.toDate ? value.toDate().toISOString() : null);

// Date in Asia/Jakarta as {y, m, d, hour}
const jakartaParts = (date = new Date()) => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value])
  );
  return { y: Number(parts.year), m: Number(parts.month), d: Number(parts.day), hour: Number(parts.hour) };
};
const ymd = ({ y, m, d }) =>
  `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

// Same default as AddOrder: today, or tomorrow after 14:00 WIB.
const defaultShippingDate = (now = new Date()) => {
  const today = jakartaParts(now);
  if (today.hour <= 14) return ymd(today);
  return ymd(jakartaParts(new Date(now.getTime() + 24 * 3600 * 1000)));
};

// ---------------------------------------------------------------------------
// products

// Harga Website only counts when it is set and not above the normal price.
const effectivePrice = (p) => {
  const website = Number(p.hargaWebsite);
  return website > 0 && website <= Number(p.harga) ? website : Number(p.harga);
};

const productView = (p) => {
  const normal = Number(p.harga) || 0;
  const price = effectivePrice(p) || 0;
  const stock = Math.max(0, Math.floor(Number(p.stok) || 0));
  return {
    sku: p.sku,
    name: p.nama || "",
    normal_price: normal,
    website_price: Number(p.hargaWebsite) > 0 ? Number(p.hargaWebsite) : null,
    price,
    discount: Math.max(0, normal - price),
    stock,
    available: stock > 0,
    weight_gram: Number(p.weight) || 0,
    dimensions_cm: {
      length: Number(p.length) || 0,
      width: Number(p.width) || 0,
      height: Number(p.height) || 0,
    },
    images: Array.isArray(p.thumbnail) ? p.thumbnail.filter((u) => typeof u === "string") : [],
    category: p.category?.nama || p.category?.name || null,
    updated_at: toIso(p.updatedAt),
  };
};

const listLiveProducts = async () => {
  const snap = await db().collection("product").where("status", "==", "Live").get();
  return snap.docs
    .map((d) => ({ ...d.data(), id: d.id }))
    .filter((p) => p.sku)
    .sort((a, b) => String(a.sku).localeCompare(String(b.sku)));
};

const findProductsBySku = async (skus) => {
  const unique = [...new Set(skus)];
  const found = {};
  for (let i = 0; i < unique.length; i += 30) {
    const chunk = unique.slice(i, i + 30);
    const snap = await db().collection("product").where("sku", "in", chunk).get();
    snap.docs.forEach((d) => {
      const p = { ...d.data(), id: d.id };
      // prefer a Live document if a SKU exists more than once
      if (!found[p.sku] || (found[p.sku].status !== "Live" && p.status === "Live")) found[p.sku] = p;
    });
  }
  return found;
};

// ---------------------------------------------------------------------------
// rate limits (one Firestore doc per window; old docs carry expireAt for a TTL)

const hit = async (id, limit, windowMs) => {
  const ref = db().collection("apiRateLimits").doc(id);
  return db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const count = snap.exists ? snap.data().count || 0 : 0;
    if (count >= limit) return false;
    tx.set(
      ref,
      { count: count + 1, expireAt: Timestamp.fromMillis(Date.now() + windowMs * 2) },
      { merge: true }
    );
    return true;
  });
};

const enforceKeyLimit = async (keyId, name, limit) => {
  const bucket = Math.floor(Date.now() / 60000);
  if (!(await hit(`${keyId}_${name}_${bucket}`, limit, 60000))) {
    throw new ApiError(429, "RATE_LIMITED", `Terlalu banyak permintaan (maks ${limit}/menit). Coba lagi sebentar.`);
  }
};

const enforcePhoneLimit = async (phone) => {
  const day = ymd(jakartaParts());
  const id = `phone_${sha256(phone).slice(0, 24)}_${day}`;
  if (!(await hit(id, LIMITS.ordersPerPhonePerDay, 24 * 3600 * 1000))) {
    throw new ApiError(429, "PHONE_DAILY_LIMIT", `Nomor pembeli ini sudah mencapai ${LIMITS.ordersPerPhonePerDay} order hari ini.`);
  }
};

// ---------------------------------------------------------------------------
// auth

const authenticate = async (req) => {
  const header = req.get("authorization") || "";
  const match = header.match(/^Bearer\s+(\S+)$/i);
  const key = match?.[1] || "";
  if (!KEY_PATTERN.test(key)) {
    throw new ApiError(401, "UNAUTHORIZED", "API key tidak ada atau formatnya salah. Kirim header Authorization: Bearer <API key>.");
  }
  const keyEnv = key.startsWith("erm_live_") ? "live" : "test";
  if (keyEnv !== apiEnv()) {
    throw new ApiError(
      401,
      "WRONG_ENVIRONMENT",
      keyEnv === "live"
        ? "Key LIVE (erm_live_) tidak berlaku di ERM testing. Pakai key erm_test_."
        : "Key TEST (erm_test_) tidak berlaku di ERM production. Pakai key erm_live_."
    );
  }
  const snap = await db().collection("apiKeys").where("hash", "==", hashKey(key)).limit(1).get();
  const doc = snap.docs[0];
  if (!doc || doc.data().status !== "active") {
    throw new ApiError(401, "UNAUTHORIZED", "API key tidak dikenal atau sudah dicabut.");
  }
  const data = doc.data();
  const lastUsed = data.lastUsedAt?.toMillis?.() || 0;
  if (Date.now() - lastUsed > 5 * 60 * 1000) {
    doc.ref.update({ lastUsedAt: FieldValue.serverTimestamp() }).catch(() => {});
  }
  return { id: doc.id, prefix: data.prefix, scopes: data.scopes || [], name: data.name };
};

const requireScope = (apiKey, scope) => {
  if (!apiKey.scopes.includes(scope)) {
    throw new ApiError(403, "FORBIDDEN", `API key ini tidak punya izin ${scope}.`);
  }
};

// ---------------------------------------------------------------------------
// order validation

// starts with a letter/digit: also a valid Firestore document id
const EXTERNAL_NO_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const validateOrderBody = (body) => {
  const errors = [];
  const err = (field, message) => errors.push({ field, message });
  if (!isPlainObject(body)) {
    throw new ApiError(400, "INVALID_JSON", "Body harus JSON object (Content-Type: application/json).");
  }

  const externalNo = typeof body.external_order_no === "string" ? body.external_order_no.trim() : "";
  if (!EXTERNAL_NO_PATTERN.test(externalNo)) {
    err("external_order_no", "wajib, 1-64 karakter: huruf, angka, titik, minus, garis bawah; diawali huruf/angka");
  }

  const buyerIn = isPlainObject(body.buyer) ? body.buyer : {};
  const buyer = {
    name: cleanText(buyerIn.name, 100),
    phone: normalizePhone(buyerIn.phone),
    email: cleanText(buyerIn.email, 120).toLowerCase(),
  };
  if (!buyer.name) err("buyer.name", "wajib");
  if (!buyer.phone) err("buyer.phone", "wajib, nomor Indonesia (08..., 628..., +628...)");
  if (buyer.email && !isEmail(buyer.email)) err("buyer.email", "format email salah");

  let shippingDate = defaultShippingDate();
  if (body.shipping_date !== undefined && body.shipping_date !== null && body.shipping_date !== "") {
    const value = String(body.shipping_date);
    const parsed = new Date(`${value}T00:00:00Z`);
    const today = ymd(jakartaParts());
    const max = ymd(jakartaParts(new Date(Date.now() + 90 * 24 * 3600 * 1000)));
    if (!DATE_PATTERN.test(value) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
      err("shipping_date", "format YYYY-MM-DD");
    } else if (value < today || value > max) {
      err("shipping_date", `harus antara ${today} dan ${max} (WIB)`);
    } else {
      shippingDate = value;
    }
  }

  const notes = cleanMultiline(body.notes, 1000);

  let expectedTotal = null;
  if (body.expected_total !== undefined && body.expected_total !== null) {
    expectedTotal = toInt(body.expected_total);
    if (!(expectedTotal > 0)) err("expected_total", "harus bilangan bulat > 0");
  }

  const recipientsIn = Array.isArray(body.recipients) ? body.recipients : [];
  if (recipientsIn.length < 1 || recipientsIn.length > 20) {
    err("recipients", "wajib, 1-20 penerima");
  }
  const recipients = recipientsIn.slice(0, 20).map((r, i) => {
    const at = `recipients[${i}]`;
    const rec = isPlainObject(r) ? r : {};
    const out = {
      name: cleanText(rec.name, 100),
      phone: normalizePhone(rec.phone),
      address: cleanMultiline(rec.address, 500),
      area: cleanText(rec.area, 200),
      postal_code: cleanText(rec.postal_code, 10),
      courier: cleanText(rec.courier, 60),
      shipping_cost: toInt(rec.shipping_cost),
      gift_message: cleanMultiline(rec.gift_message, 500),
      items: [],
    };
    if (!out.name) err(`${at}.name`, "wajib");
    if (!out.phone) err(`${at}.phone`, "wajib, nomor Indonesia");
    if (out.address.length < 5) err(`${at}.address`, "wajib, minimal 5 karakter");
    if (out.postal_code && !/^\d{5}$/.test(out.postal_code)) err(`${at}.postal_code`, "5 digit");
    if (!out.courier) err(`${at}.courier`, "wajib, nama kurir/layanan");
    if (!(out.shipping_cost >= 0 && out.shipping_cost <= 10000000)) {
      err(`${at}.shipping_cost`, "wajib, bilangan bulat rupiah 0 - 10.000.000");
    }
    const itemsIn = Array.isArray(rec.items) ? rec.items : [];
    if (itemsIn.length < 1 || itemsIn.length > 50) err(`${at}.items`, "wajib, 1-50 produk");
    out.items = itemsIn.slice(0, 50).map((it, j) => {
      const item = isPlainObject(it) ? it : {};
      const sku = typeof item.sku === "string" ? item.sku.trim() : "";
      const quantity = toInt(item.quantity);
      const price = toInt(item.price);
      if (!sku || sku.length > 100) err(`${at}.items[${j}].sku`, "wajib");
      if (!(quantity >= 1 && quantity <= 1000)) err(`${at}.items[${j}].quantity`, "bilangan bulat 1 - 1000");
      if (!(price >= 0)) err(`${at}.items[${j}].price`, "wajib, harga satuan final (rupiah, bilangan bulat) yang dilihat pembeli");
      return { sku, quantity, price };
    });
    return out;
  });

  if (errors.length) {
    throw new ApiError(422, "VALIDATION_ERROR", "Data order tidak valid.", errors);
  }
  return { externalNo, buyer, shippingDate, notes, expectedTotal, recipients };
};

// Decide the price of every line. Returns lines with ERM product data plus the
// list of products whose hargaWebsite should be saved (auto, "perlu dicek").
const priceOrder = (input, products) => {
  const problems = [];
  const autoPrice = {}; // sku -> accepted website price
  const qtyBySku = {};

  input.recipients.forEach((r, i) =>
    r.items.forEach((item, j) => {
      const at = `recipients[${i}].items[${j}]`;
      const p = products[item.sku];
      if (!p) {
        problems.push({ field: at, sku: item.sku, code: "UNKNOWN_SKU", message: "SKU tidak ada di ERM" });
        return;
      }
      if (p.status !== "Live") {
        problems.push({ field: at, sku: item.sku, code: "PRODUCT_UNAVAILABLE", message: `status produk di ERM: ${p.status || "-"}` });
        return;
      }
      qtyBySku[item.sku] = (qtyBySku[item.sku] || 0) + item.quantity;

      const normal = Number(p.harga) || 0;
      const website = Number(p.hargaWebsite) > 0 ? Number(p.hargaWebsite) : null;
      const prices = { sent_price: item.price, normal_price: normal, website_price: website };

      if (website !== null) {
        if (website > normal) {
          problems.push({ field: at, sku: item.sku, code: "PRICE_CONFIG_INVALID", message: "Harga Website di ERM lebih tinggi dari harga normal; hubungi tim ERM", ...prices });
          return;
        }
        if (item.price !== website) {
          problems.push({ field: at, sku: item.sku, code: "PRICE_MISMATCH", message: "harga berbeda dengan Harga Website di ERM", ...prices });
        }
        return;
      }
      if (item.price === normal) return;
      if (item.price > normal) {
        problems.push({ field: at, sku: item.sku, code: "PRICE_ABOVE_NORMAL", message: "harga lebih tinggi dari harga ERM", ...prices });
        return;
      }
      const minimum = Math.ceil(normal * (1 - MAX_AUTO_DISCOUNT));
      if (item.price < minimum) {
        problems.push({
          field: at,
          sku: item.sku,
          code: "PRICE_TOO_LOW",
          message: `harga lebih dari ${MAX_AUTO_DISCOUNT * 100}% di bawah harga ERM (minimal ${minimum}). Isi Harga Website di ERM dulu.`,
          ...prices,
          minimum_price: minimum,
        });
        return;
      }
      if (autoPrice[item.sku] !== undefined && autoPrice[item.sku] !== item.price) {
        problems.push({ field: at, sku: item.sku, code: "PRICE_INCONSISTENT", message: "SKU yang sama dikirim dengan harga berbeda", ...prices });
        return;
      }
      autoPrice[item.sku] = item.price;
    })
  );

  Object.entries(qtyBySku).forEach(([sku, qty]) => {
    const stock = Math.max(0, Math.floor(Number(products[sku]?.stok) || 0));
    if (qty > stock) {
      problems.push({ sku, code: "OUT_OF_STOCK", message: `stok tidak cukup (diminta ${qty}, tersedia ${stock})`, requested: qty, stock });
    }
  });

  if (problems.length) {
    const codes = [...new Set(problems.map((p) => p.code))];
    const status = codes.every((c) => c === "UNKNOWN_SKU") ? 422 : 409;
    const code = codes.length === 1 ? codes[0] : "ORDER_REJECTED";
    throw new ApiError(status, code, "Order ditolak: cek details (harga/stok terbaru ada di GET /v1/products).", problems);
  }
  return { autoPrice };
};

// Build the ERM sub-orders exactly like AddOrder does. The website price is
// recorded as an "Rp" discount on the normal ERM price.
const buildSubOrders = (input, products, osIds) =>
  input.recipients.map((r, i) => {
    const productLines = r.items.map((item) => {
      const p = products[item.sku];
      const normal = Number(p.harga) || 0;
      const discount = (normal - item.price) * item.quantity;
      return {
        nama: p.nama || item.sku,
        quantity: item.quantity,
        price: normal,
        discount,
        discount_type: "Rp",
        amount: item.price * item.quantity,
        weight: Number(p.weight) || 0,
        height: Number(p.height) || 0,
        width: Number(p.width) || 0,
        length: Number(p.length) || 0,
        sku: p.sku,
        id: p.id,
        stock: Number(p.stok) || 0,
        prod: [{ ...p }],
      };
    });
    const addressParts = [r.address, r.area, r.postal_code].filter(Boolean);
    return {
      receiverName: r.name,
      receiverPhone: r.phone,
      address: addressParts.join(", "),
      kecamatan: r.area || "",
      kurir: "Dedicated",
      kurirService: r.courier,
      kurirProduk: "",
      ongkir: String(r.shipping_cost),
      shippingCost: r.shipping_cost,
      giftCard: r.gift_message || "",
      ordId: osIds[i],
      orderId: osIds[i],
      products: productLines,
    };
  });

const totalsOf = (subOrders) => {
  const lines = subOrders.flatMap((o) => o.products);
  const subTotal = lines.reduce((s, l) => s + l.price * l.quantity, 0);
  const discount = lines.reduce((s, l) => s + l.discount, 0);
  const shipping = subOrders.reduce((s, o) => s + o.shippingCost, 0);
  return { subTotal, discount, shipping, total: subTotal - discount + shipping };
};

// Same item_details layout as AddOrder (sum must equal gross_amount).
const midtransItems = (subOrders, shipping) => {
  const items = [];
  subOrders.forEach((o) =>
    o.products.forEach((l) => {
      items.push({ name: l.nama.slice(0, 40), id: l.sku.slice(0, 50), price: l.price, quantity: l.quantity });
      if (l.discount > 0) {
        items.push({ name: `discount-${l.nama.slice(0, 40)}`, id: l.sku.slice(0, 50), price: -l.discount, quantity: 1 });
      }
    })
  );
  if (shipping > 0) items.push({ name: "ongkir", id: "ongkir", price: shipping, quantity: 1 });
  return items;
};

// Same Midtrans settings as the createOrder callable.
const createMidtransTransaction = async ({ orderId, amount, items, customer }) => {
  const config = functions.config();
  const snap = new midtransClient.Snap({
    isProduction: config?.environment?.status === "prod",
    serverKey: config?.midtrans?.server?.key,
    clientKey: config?.midtrans?.client?.key,
  });
  return snap.createTransaction({
    transaction_details: { order_id: `ORDER_${orderId}`, gross_amount: amount },
    credit_card: { secure: true },
    item_details: items,
    customer_details: customer,
    page_expiry: { duration: 7, unit: "days" },
  });
};

const getIntegrationSettings = async () => {
  const snap = await db().doc(WHITELIST_DOC).get();
  return snap.exists ? snap.data() : {};
};

// Request fingerprint for idempotency (no PII stored: only a hash).
const requestHash = (input) =>
  sha256(
    JSON.stringify({
      b: input.buyer.phone,
      r: input.recipients.map((r) => [r.phone, r.shipping_cost, r.items.map((i) => [i.sku, i.quantity, i.price])]),
    })
  );

const orderView = (id, o) => {
  const paymentStatus = o.paymentStatus || "pending";
  const paid = paymentStatus === "settlement" || paymentStatus === "capture";
  const orderStatus = o.orderStatus || "pending";
  return {
    order_id: id,
    invoice_id: o.invoice_id || id,
    external_order_no: o.api?.externalOrderNo || null,
    payment_status: paymentStatus,
    paid,
    order_status: orderStatus,
    total: Number(o.totalAfterDiskonDanOngkir) || 0,
    payment_url: o.midtrans?.redirect_url || null,
    created_at: toIso(o.createdAt),
    paid_at: toIso(o.paidDate),
    shipping_date: o.shippingDate?.toDate ? ymd(jakartaParts(o.shippingDate.toDate())) : null,
    sub_orders: (o.orders || []).map((s, i) => ({
      recipient_index: i,
      sub_order_id: s.orderId || s.ordId || null,
      courier: s.kurirService || s.kurir || null,
      // A sub-order only gets its own orderStatus from a staff action in ERM
      // (sent / cancel / refund). Until then it follows the invoice, the same
      // way the /orders table shows it ("processing" once paid).
      status: s.orderStatus || (paid ? "processing" : orderStatus),
      tracking_number: s.resi || null,
    })),
  };
};

// ---------------------------------------------------------------------------
// handlers

const getProducts = async () => {
  const products = await listLiveProducts();
  return { status: 200, body: { data: products.map(productView), count: products.length } };
};

const getProduct = async (sku) => {
  const found = await findProductsBySku([sku]);
  const p = found[sku];
  if (!p || p.status !== "Live") {
    throw new ApiError(404, "NOT_FOUND", "Produk tidak ditemukan atau tidak Live.");
  }
  return { status: 200, body: { data: productView(p) } };
};

const getOrder = async ({ orderId, externalNo }) => {
  let id = orderId;
  if (!id && externalNo) {
    const ref = await db().collection("apiOrderRefs").doc(externalNo).get();
    // orderId is set as soon as the order doc exists; a failed attempt's order
    // is deleted, so it simply is not found below.
    id = ref.exists ? ref.data().orderId || null : null;
  }
  const snap = id ? await db().collection("orders").doc(id).get() : null;
  // Only orders created through the API of this environment can be read.
  if (!snap?.exists || snap.data().api?.env !== apiEnv()) {
    throw new ApiError(404, "NOT_FOUND", "Order tidak ditemukan.");
  }
  return { status: 200, body: { data: orderView(snap.id, snap.data()) } };
};

const createOrder = async (body, apiKey, logCtx) => {
  const input = validateOrderBody(body);
  const fingerprint = requestHash(input);

  // Idempotency: one ERM order per external_order_no.
  const refDoc = db().collection("apiOrderRefs").doc(input.externalNo);
  try {
    await refDoc.create({
      status: "creating",
      keyId: apiKey.id,
      requestHash: fingerprint,
      createdAt: FieldValue.serverTimestamp(),
    });
  } catch (e) {
    if (e.code !== 6 && !/already exists/i.test(e.message)) throw e;
    const existing = (await refDoc.get()).data() || {};
    if (existing.status === "created") {
      if (existing.requestHash !== fingerprint) {
        throw new ApiError(409, "DUPLICATE_EXTERNAL_ORDER_NO", "external_order_no sudah dipakai untuk order lain.", { order_id: existing.orderId });
      }
      const replay = await getOrder({ orderId: existing.orderId });
      logCtx.orderId = existing.orderId;
      return { status: 200, body: { ...replay.body, idempotent_replay: true } };
    }
    if (existing.status === "failed") {
      // previous attempt failed before anything was charged: retry is allowed
      const claimed = await db().runTransaction(async (tx) => {
        const s = await tx.get(refDoc);
        if (s.data()?.status !== "failed") return false;
        tx.set(refDoc, { status: "creating", keyId: apiKey.id, requestHash: fingerprint, createdAt: FieldValue.serverTimestamp() });
        return true;
      });
      if (!claimed) throw new ApiError(409, "IN_PROGRESS", "Order dengan external_order_no ini sedang diproses. Cek lagi dengan GET /v1/orders?external_order_no=...");
    } else {
      // "creating" but the order already has its payment link: the attempt
      // finished and only the final bookkeeping failed -> treat as created.
      const order = existing.orderId ? await db().collection("orders").doc(existing.orderId).get() : null;
      if (order?.exists && order.data().midtrans?.redirect_url && existing.requestHash === fingerprint) {
        logCtx.orderId = existing.orderId;
        return { status: 200, body: { data: orderView(order.id, order.data()), idempotent_replay: true } };
      }
      throw new ApiError(409, "IN_PROGRESS", "Order dengan external_order_no ini sedang diproses. Cek lagi dengan GET /v1/orders?external_order_no=...");
    }
  }

  let orderRef = null;
  let committed = false;
  try {
    const skus = input.recipients.flatMap((r) => r.items.map((i) => i.sku));
    const products = await findProductsBySku(skus);
    const { autoPrice } = priceOrder(input, products);

    // Totals are checked before a number is taken, so rejected orders leave no
    // gap in the invoice numbers.
    const draft = buildSubOrders(input, products, input.recipients.map(() => ""));
    const totals = totalsOf(draft);
    if (!(totals.total > 0)) throw new ApiError(422, "INVALID_TOTAL", "Total order harus lebih dari 0.");
    if (input.expectedTotal !== null && input.expectedTotal !== totals.total) {
      throw new ApiError(409, "TOTAL_MISMATCH", `Total di ERM ${totals.total}, berbeda dengan expected_total ${input.expectedTotal}.`, {
        subtotal: totals.subTotal,
        discount: totals.discount,
        shipping_cost: totals.shipping,
        total: totals.total,
      });
    }

    await enforcePhoneLimit(input.buyer.phone);

    const settings = await getIntegrationSettings();
    const projectId = currentProjectId();
    const warehouse = settings.defaultWarehouse || DEFAULT_WAREHOUSE[projectId] || "";

    // Invoice number and one OS number per recipient, in one transaction.
    const counterRef = db().doc("settings/counter");
    const { invoiceId, osIds } = await db().runTransaction(async (tx) => {
      const counter = await tx.get(counterRef);
      if (!counter.exists) throw new Error("settings/counter tidak ada");
      const inv = (counter.data().invoiceId || 0) + 1;
      const ord = counter.data().orderId || 0;
      tx.update(counterRef, { invoiceId: inv, orderId: ord + input.recipients.length });
      const year = jakartaParts().y;
      const invNo = String(inv).padStart(4, "0");
      return {
        invoiceId: `INV-${year}-${invNo}`,
        osIds: input.recipients.map((_, i) => `OS-${invNo}-${String(ord + i + 1).padStart(4, "0")}`),
      };
    });
    logCtx.orderId = invoiceId;
    const subOrders = draft.map((o, i) => ({ ...o, ordId: osIds[i], orderId: osIds[i] }));

    const [y, m, d] = input.shippingDate.split("-").map(Number);
    const orderDoc = {
      email: input.buyer.email,
      warehouse,
      senderName: input.buyer.name,
      senderPhone: input.buyer.phone,
      additionalDiscount: 0,
      deliveryFee: "",
      day: String(d),
      month: String(m),
      year: String(y),
      notes: input.notes,
      orders: subOrders,
      totalOngkir: totals.shipping,
      createdAt: FieldValue.serverTimestamp(),
      paymentStatus: "pending",
      orderStatus: "pending",
      totalHargaProduk: totals.subTotal,
      userId: "",
      invoice_id: invoiceId,
      // AddOrder stores new Date("YYYY-MM-DD") = 00:00 UTC
      shippingDate: Timestamp.fromDate(new Date(`${input.shippingDate}T00:00:00Z`)),
      totalAfterDiskonDanOngkir: totals.total,
      source: "website",
      api: {
        env: apiEnv(),
        keyId: apiKey.id,
        keyPrefix: apiKey.prefix,
        externalOrderNo: input.externalNo,
        version: API_VERSION,
      },
    };

    orderRef = db().collection("orders").doc(invoiceId);
    await orderRef.create(orderDoc);
    await refDoc.update({ orderId: invoiceId });

    let payment;
    try {
      const customer = { first_name: input.buyer.name, last_name: "", phone: input.buyer.phone };
      if (input.buyer.email) customer.email = input.buyer.email;
      payment = await createMidtransTransaction({
        orderId: invoiceId,
        amount: totals.total,
        items: midtransItems(subOrders, totals.shipping),
        customer,
      });
    } catch (e) {
      console.error(`[ermApi] Midtrans gagal untuk ${invoiceId}:`, e.message);
      throw new ApiError(502, "PAYMENT_PROVIDER_ERROR", "Gagal membuat link pembayaran Midtrans. Order tidak dibuat, silakan coba lagi.");
    }
    const midtrans = { redirect_url: payment.redirect_url, token: payment.token };

    // WhatsApp "link pembayaran" (same template as AddOrder). Never blocks.
    let whatsapp = { sent: false };
    try {
      const res = await sendQiscusTemplate({
        to: input.buyer.phone,
        template: TEMPLATES.linkPembayaran,
        params: [input.buyer.name, formatRupiah(totals.total), midtrans.redirect_url],
      });
      whatsapp = res?.skipped ? { sent: false, reason: res.reason } : { sent: true };
    } catch (e) {
      console.error(`[ermApi] WA link pembayaran gagal untuk ${invoiceId}:`, e.message);
      whatsapp = { sent: false, reason: "send_failed" };
    }

    await orderRef.set({ midtrans, isInvWASent: whatsapp.sent }, { merge: true });
    orderRef = null; // from here on the order stays, even if a later step fails
    committed = true;

    const followUps = [
      db().doc("settings/counter/orders/counter").set({ totalOrder: FieldValue.increment(subOrders.length) }, { merge: true }),
      db().collection("orders-backup").doc(invoiceId).set({ ...orderDoc, midtrans, isInvWASent: whatsapp.sent }, { merge: true }),
      db().collection("contact").doc(input.buyer.phone).set({
        createdAt: FieldValue.serverTimestamp(),
        nama: input.buyer.name,
        phone: input.buyer.phone,
        email: input.buyer.email || "",
        type: "sender",
      }),
      ...subOrders.map((o) =>
        db().collection("contact").doc(o.receiverPhone).set({
          createdAt: FieldValue.serverTimestamp(),
          nama: o.receiverName,
          phone: o.receiverPhone,
          email: "",
          type: "receiver",
        })
      ),
      // Website price accepted within the 20% rule -> save as Harga Website
      // (only if still empty) and flag it "perlu dicek" in ERM.
      ...Object.entries(autoPrice).map(([sku, price]) => {
        const productRef = db().collection("product").doc(products[sku].id);
        return db().runTransaction(async (tx) => {
          const s = await tx.get(productRef);
          if (Number(s.data()?.hargaWebsite) > 0) return;
          tx.update(productRef, {
            hargaWebsite: price,
            hargaWebsiteAuto: true,
            hargaWebsiteAutoAt: FieldValue.serverTimestamp(),
            hargaWebsiteAutoOrderId: invoiceId,
          });
        });
      }),
    ];
    const results = await Promise.allSettled(followUps);
    results
      .filter((r) => r.status === "rejected")
      .forEach((r) => console.error(`[ermApi] langkah lanjutan gagal untuk ${invoiceId}:`, r.reason?.message));

    await refDoc
      .update({ status: "created", orderId: invoiceId, createdAtDone: FieldValue.serverTimestamp() })
      .catch((e) => console.error(`[ermApi] apiOrderRefs ${invoiceId} gagal diperbarui:`, e.message));

    return {
      status: 201,
      body: {
        data: {
          ...orderView(invoiceId, { ...orderDoc, midtrans, createdAt: Timestamp.now() }),
          subtotal: totals.subTotal,
          discount: totals.discount,
          shipping_cost: totals.shipping,
          whatsapp,
          website_price_saved: Object.entries(autoPrice).map(([sku, price]) => ({ sku, website_price: price })),
        },
      },
    };
  } catch (e) {
    if (orderRef) {
      await orderRef.delete().catch((err) => console.error("[ermApi] hapus order gagal:", err.message));
    }
    if (!committed) {
      await refDoc.update({ status: "failed", error: e.code || "INTERNAL" }).catch(() => {});
    }
    throw e;
  }
};

// ---------------------------------------------------------------------------
// HTTP entry

const route = (method, path) => {
  const parts = path.replace(/\/+$/, "").split("/").filter(Boolean);
  if (parts[0] !== API_VERSION) return null;
  if (parts[1] === "products" && parts.length === 2 && method === "GET") return { name: "GET /v1/products" };
  if (parts[1] === "products" && parts.length === 3 && method === "GET") {
    return { name: "GET /v1/products/:sku", sku: decodeURIComponent(parts[2]) };
  }
  if (parts[1] === "orders" && parts.length === 2 && method === "POST") return { name: "POST /v1/orders" };
  if (parts[1] === "orders" && parts.length === 2 && method === "GET") return { name: "GET /v1/orders?external_order_no" };
  if (parts[1] === "orders" && parts.length === 3 && method === "GET") {
    return { name: "GET /v1/orders/:id", orderId: decodeURIComponent(parts[2]) };
  }
  return null;
};

const writeLog = (entry) =>
  db()
    .collection("apiLogs")
    .add({ ...entry, at: FieldValue.serverTimestamp(), expireAt: Timestamp.fromMillis(Date.now() + 90 * 24 * 3600 * 1000) })
    .catch((e) => console.error("[ermApi] apiLogs gagal:", e.message));

const handleRequest = async (req, res) => {
  const started = Date.now();
  const logCtx = { env: apiEnv(), method: req.method, route: "unknown", keyId: null, keyPrefix: null, orderId: null };
  let status = 500;
  let body;
  res.set("Cache-Control", "no-store");
  try {
    const r = route(req.method, req.path || "/");
    if (r) logCtx.route = r.name;
    const apiKey = await authenticate(req);
    logCtx.keyId = apiKey.id;
    logCtx.keyPrefix = apiKey.prefix;
    if (!r) throw new ApiError(404, "NOT_FOUND", "Endpoint tidak ada. Lihat dokumentasi di ERM > Integrasi API.");
    await enforceKeyLimit(apiKey.id, "all", LIMITS.requestsPerMinute);

    let result;
    if (r.name === "GET /v1/products") {
      requireScope(apiKey, "products:read");
      result = await getProducts();
    } else if (r.name === "GET /v1/products/:sku") {
      requireScope(apiKey, "products:read");
      result = await getProduct(r.sku);
    } else if (r.name === "POST /v1/orders") {
      requireScope(apiKey, "orders:write");
      await enforceKeyLimit(apiKey.id, "orders", LIMITS.ordersPerMinute);
      result = await createOrder(req.body, apiKey, logCtx);
    } else if (r.name === "GET /v1/orders/:id") {
      requireScope(apiKey, "orders:read");
      result = await getOrder({ orderId: r.orderId });
      logCtx.orderId = r.orderId;
    } else {
      requireScope(apiKey, "orders:read");
      const externalNo = String(req.query?.external_order_no || "");
      if (!EXTERNAL_NO_PATTERN.test(externalNo)) {
        throw new ApiError(422, "VALIDATION_ERROR", "Query external_order_no wajib.");
      }
      result = await getOrder({ externalNo });
    }
    status = result.status;
    body = result.body;
  } catch (e) {
    if (e instanceof ApiError) {
      status = e.status;
      body = { error: { code: e.code, message: e.message, ...(e.details ? { details: e.details } : {}) } };
    } else {
      console.error("[ermApi] error:", e);
      status = 500;
      body = { error: { code: "INTERNAL", message: "Terjadi kesalahan di server ERM." } };
    }
  }
  logCtx.status = status;
  logCtx.code = body?.error?.code || null;
  logCtx.ms = Date.now() - started;
  await writeLog(logCtx);
  res.status(status).json(body);
};

// ---------------------------------------------------------------------------
// admin callable for the "Integrasi API" page

const assertOwner = (context) => {
  const email = context?.auth?.token?.email;
  if (!context?.auth || String(email || "").toLowerCase() !== OWNER_EMAIL) {
    throw new functions.https.HttpsError("permission-denied", "Hanya akun pemilik yang boleh mengakses Integrasi API.");
  }
  return email;
};

const keyView = (d) => {
  const k = d.data();
  return {
    id: d.id,
    name: k.name,
    prefix: k.prefix,
    last4: k.last4,
    env: k.env,
    scopes: k.scopes || [],
    status: k.status,
    createdAt: toIso(k.createdAt),
    createdBy: k.createdBy || null,
    lastUsedAt: toIso(k.lastUsedAt),
    revokedAt: toIso(k.revokedAt),
  };
};

const adminActions = {
  overview: async () => {
    const env = apiEnv();
    const [keys, logs, settings] = await Promise.all([
      db().collection("apiKeys").orderBy("createdAt", "desc").limit(50).get(),
      db().collection("apiLogs").orderBy("at", "desc").limit(50).get(),
      getIntegrationSettings(),
    ]);
    return {
      env,
      projectId: currentProjectId(),
      baseUrl: baseUrl(),
      scopes: SCOPES,
      limits: LIMITS,
      maxAutoDiscountPercent: MAX_AUTO_DISCOUNT * 100,
      keys: keys.docs.map(keyView),
      logs: logs.docs.map((d) => {
        const l = d.data();
        return { id: d.id, at: toIso(l.at), method: l.method, route: l.route, status: l.status, code: l.code, ms: l.ms, keyPrefix: l.keyPrefix, orderId: l.orderId };
      }),
      waWhitelist: env === "test" ? (Array.isArray(settings.waWhitelist) ? settings.waWhitelist : DEFAULT_WA_WHITELIST) : null,
      waWhitelistIsDefault: env === "test" ? !Array.isArray(settings.waWhitelist) : null,
    };
  },

  createKey: async (data, email) => {
    const name = cleanText(data?.name, 60);
    if (!name) throw new functions.https.HttpsError("invalid-argument", "Nama key wajib diisi");
    const scopes = Array.isArray(data?.scopes) ? data.scopes.filter((s) => SCOPES.includes(s)) : SCOPES;
    if (!scopes.length) throw new functions.https.HttpsError("invalid-argument", "Pilih minimal satu izin");
    const active = await db().collection("apiKeys").where("status", "==", "active").get();
    if (active.size >= MAX_ACTIVE_KEYS) {
      throw new functions.https.HttpsError("failed-precondition", `Maksimal ${MAX_ACTIVE_KEYS} key aktif. Cabut key lama dulu.`);
    }
    const env = apiEnv();
    const key = generateKey(env);
    const ref = await db().collection("apiKeys").add({
      name,
      env,
      scopes,
      hash: hashKey(key),
      prefix: key.slice(0, 13),
      last4: key.slice(-4),
      status: "active",
      createdAt: FieldValue.serverTimestamp(),
      createdBy: email,
      lastUsedAt: null,
      revokedAt: null,
    });
    // The full key is returned only this once.
    return { id: ref.id, key, env, baseUrl: baseUrl() };
  },

  revokeKey: async (data, email) => {
    const id = String(data?.id || "");
    if (!id) throw new functions.https.HttpsError("invalid-argument", "id wajib");
    const ref = db().collection("apiKeys").doc(id);
    const snap = await ref.get();
    if (!snap.exists) throw new functions.https.HttpsError("not-found", "Key tidak ditemukan");
    await ref.update({ status: "revoked", revokedAt: FieldValue.serverTimestamp(), revokedBy: email });
    return { ok: true };
  },

  saveWhitelist: async (data, email) => {
    if (apiEnv() !== "test") {
      throw new functions.https.HttpsError("failed-precondition", "Whitelist hanya dipakai di ERM testing");
    }
    const list = Array.isArray(data?.numbers) ? data.numbers : [];
    const cleaned = [];
    const seen = new Set();
    for (const item of list.slice(0, 50)) {
      const number = normalizePhone(item?.number);
      if (!number) {
        throw new functions.https.HttpsError("invalid-argument", `Nomor tidak valid: ${String(item?.number || "").slice(0, 20)}`);
      }
      if (seen.has(number)) continue;
      seen.add(number);
      cleaned.push({ number, name: cleanText(item?.name, 40) });
    }
    await db().doc(WHITELIST_DOC).set(
      { waWhitelist: cleaned, waWhitelistUpdatedAt: FieldValue.serverTimestamp(), waWhitelistUpdatedBy: email },
      { merge: true }
    );
    clearWaWhitelistCache();
    return { ok: true, waWhitelist: cleaned };
  },
};

const handleAdmin = async (data, context) => {
  const email = assertOwner(context);
  const action = adminActions[data?.action];
  if (!action) throw new functions.https.HttpsError("invalid-argument", "action tidak dikenal");
  try {
    return await action(data, email);
  } catch (e) {
    if (e instanceof functions.https.HttpsError) throw e;
    console.error(`[integrasiApiAdmin] ${data?.action} gagal:`, e.message);
    throw new functions.https.HttpsError("internal", e instanceof ApiError ? e.message : "Terjadi kesalahan di server");
  }
};

// Fresh builders: runWith() mutates the builder it is called on.
exports.ermApi = functions
  .region(REGION)
  .runWith({ secrets: [...QISCUS_SECRETS, PEPPER_SECRET], timeoutSeconds: 60, memory: "256MB" })
  .https.onRequest(handleRequest);

exports.integrasiApiAdmin = functions
  .region(REGION)
  .runWith({ secrets: [PEPPER_SECRET] })
  .https.onCall(handleAdmin);

// for tests
exports._internal = {
  ApiError,
  validateOrderBody,
  priceOrder,
  buildSubOrders,
  totalsOf,
  midtransItems,
  productView,
  orderView,
  defaultShippingDate,
  route,
  handleRequest,
  handleAdmin,
  hashKey,
  getWaWhitelist,
  LIMITS,
  MAX_AUTO_DISCOUNT,
};
