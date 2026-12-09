import { API_BASE_URLS } from "./constants";

// Dokumentasi API ERM dalam Markdown. Teks yang sama ditampilkan di tab
// Dokumentasi dan disalin lewat tombol "Salin untuk Claude".
// Tidak pernah berisi API key: key selalu ditulis sebagai env ERM_API_KEY.
// Harus sama dengan perilaku functions/src/api/ermApi.js.
export const buildApiDocs = ({
  limits = { requestsPerMinute: 120, ordersPerMinute: 20, ordersPerPhonePerDay: 20 },
  maxAutoDiscountPercent = 20,
} = {}) => `# API ERM Carramica — Dokumentasi v1

> **Untuk Claude / AI assistant:** dokumen ini adalah spesifikasi lengkap API ERM Carramica.
> Gunakan untuk menghubungkan backend website carramica.com ke ERM. Aturan wajib:
> 1. API key **hanya** dipakai di server (mis. Cloudflare Worker / Pages Functions), dibaca dari env \`ERM_API_KEY\`. Jangan pernah menaruh key di kode frontend, di browser, di git, atau di log.
> 2. Base URL dibaca dari env \`ERM_API_BASE_URL\` (testing dan production berbeda).
> 3. Kirim harga satuan final yang dilihat pembeli di setiap item order. ERM menolak harga yang tidak cocok (lihat **Aturan harga**).
> 4. Pakai \`external_order_no\` yang unik per order website agar aman di-retry.
> 5. Jangan kirim WhatsApp/reminder pembayaran dari website: ERM yang mengirim.
> Jika ada yang tidak jelas di dokumen ini, tanyakan ke tim ERM, jangan menebak.

## 1. Alur singkat

1. Website mengambil daftar produk, harga dan stok dari ERM (\`GET /v1/products\`), lalu menampilkannya. Foto/teks tampilan boleh tetap dari website, dicocokkan lewat **SKU**.
2. Pembeli checkout di website. Website menghitung ongkir sendiri (alamat tidak diedit di ERM).
3. Backend website memanggil \`POST /v1/orders\`. ERM:
   - membuat order (status **pending**) dengan nomor invoice \`INV-...\`,
   - membuat link pembayaran **Midtrans**,
   - mengirim WhatsApp "link pembayaran" ke pembeli,
   - menjalankan reminder pembayaran H+1, H+3, H+5 selama belum dibayar.
4. Website mengarahkan pembeli ke \`payment_url\` dari respons.
5. Website mengecek status dengan \`GET /v1/orders/{order_id}\` (mis. di halaman "status pesanan" atau setelah pembeli kembali dari Midtrans).

## 2. Lingkungan (testing & production)

| | Testing | Production |
|---|---|---|
| Base URL (\`ERM_API_BASE_URL\`) | \`${API_BASE_URLS.test}\` | \`${API_BASE_URLS.live}\` |
| Awalan API key | \`erm_test_\` | \`erm_live_\` |
| Pembayaran | Midtrans **sandbox** (tidak ada uang sungguhan) | Midtrans **live** |
| WhatsApp | hanya ke nomor **whitelist** internal; nomor lain dilewati | ke nomor pembeli |

- Key test **hanya** berlaku di base URL testing, key live **hanya** di production. Salah pasang → \`401 WRONG_ENVIRONMENT\`.
- Simpan sebagai secret di server website, contoh Cloudflare: \`wrangler secret put ERM_API_KEY\`. Untuk preview/staging pakai key test, untuk production pakai key live.
- API key dibuat di ERM: menu nama user → **Integrasi API** → tab **API Key**. Key hanya tampil **sekali** saat dibuat. Jika bocor: cabut di halaman yang sama, lalu buat yang baru.

## 3. Autentikasi

Setiap request wajib membawa header:

\`\`\`
Authorization: Bearer <ERM_API_KEY>
Content-Type: application/json
\`\`\`

API ini untuk server-to-server. Tidak ada CORS: request langsung dari browser akan diblokir, dan itu disengaja.

Izin (scope) per key: \`products:read\`, \`orders:write\`, \`orders:read\`. Key tanpa izin yang dibutuhkan → \`403 FORBIDDEN\`.

## 4. Format respons

Sukses:

\`\`\`json
{ "data": { ... } }
\`\`\`

Gagal:

\`\`\`json
{
  "error": {
    "code": "PRICE_MISMATCH",
    "message": "Order ditolak: cek details ...",
    "details": [ { "field": "recipients[0].items[0]", "sku": "CRM-N26-GFR-TS", "code": "PRICE_MISMATCH", "sent_price": 360000, "normal_price": 400000, "website_price": 350000 } ]
  }
}
\`\`\`

Semua harga dan ongkir dalam **rupiah, bilangan bulat** (tanpa desimal, tanpa titik). Waktu dalam ISO 8601 UTC. Tanggal kirim \`YYYY-MM-DD\` (WIB).

## 5. Endpoint

### GET /v1/products

Semua produk berstatus **Live** di ERM. Scope: \`products:read\`.

\`\`\`bash
curl -s "$ERM_API_BASE_URL/v1/products" -H "Authorization: Bearer $ERM_API_KEY"
\`\`\`

\`\`\`json
{
  "count": 1,
  "data": [
    {
      "sku": "CRM-N26-GFR-TS",
      "name": "Hampers Gold Frost TS",
      "normal_price": 500000,
      "website_price": 450000,
      "price": 450000,
      "discount": 50000,
      "stock": 12,
      "available": true,
      "weight_gram": 3000,
      "dimensions_cm": { "length": 35, "width": 20, "height": 10 },
      "images": ["https://..."],
      "category": "Hampers",
      "updated_at": "2026-12-03T08:00:00.000Z"
    }
  ]
}
\`\`\`

| Field | Arti |
|---|---|
| \`normal_price\` | harga normal ERM → tampilkan sebagai **harga coret** jika lebih besar dari \`price\` |
| \`website_price\` | "Harga Website" di ERM (\`null\` jika belum diisi) |
| \`price\` | harga jual yang harus dipakai website = \`website_price\` jika ada, jika tidak \`normal_price\` |
| \`discount\` | \`normal_price - price\` |
| \`stock\` / \`available\` | stok tersedia (bilangan bulat ≥ 0); \`available\` = \`stock > 0\` |
| \`weight_gram\`, \`dimensions_cm\` | untuk hitung ongkir |

Produk yang tidak Live (Discontinued, Hold, dll.) tidak muncul. Sinkronkan secara berkala (mis. cache 5–15 menit) dan selalu cek ulang saat checkout.

### GET /v1/products/{sku}

Satu produk Live. SKU di-encode URL (SKU bisa mengandung spasi): \`encodeURIComponent(sku)\`. Tidak ada / tidak Live → \`404 NOT_FOUND\`.

### POST /v1/orders

Membuat order di ERM. Scope: \`orders:write\`.

\`\`\`json
{
  "external_order_no": "WEB-20261203-0001",
  "buyer": { "name": "Budi Santoso", "phone": "081234567890", "email": "budi@example.com" },
  "shipping_date": "2026-12-05",
  "notes": "Tolong dibungkus rapi",
  "expected_total": 945000,
  "recipients": [
    {
      "name": "Siti Aminah",
      "phone": "081298765432",
      "address": "Jl. Mawar No. 1, RT 02/RW 03",
      "area": "Kebayoran Baru, Jakarta Selatan, DKI Jakarta",
      "postal_code": "12110",
      "courier": "Paxel Regular",
      "shipping_cost": 45000,
      "gift_message": "Selamat Natal!",
      "items": [ { "sku": "CRM-N26-GFR-TS", "quantity": 2, "price": 450000 } ]
    }
  ]
}
\`\`\`

| Field | Wajib | Aturan |
|---|---|---|
| \`external_order_no\` | ya | unik per order website, 1–64 karakter \`A-Z a-z 0-9 . _ -\`, diawali huruf/angka |
| \`buyer.name\` | ya | pengirim / pemesan |
| \`buyer.phone\` | ya | nomor Indonesia (\`08…\`, \`628…\`, \`+62 8…\`); dipakai untuk WhatsApp link pembayaran & reminder |
| \`buyer.email\` | tidak | dikirim ke Midtrans |
| \`shipping_date\` | tidak | \`YYYY-MM-DD\`, hari ini s/d 90 hari ke depan (WIB). Kosong → hari ini, atau besok jika sudah lewat 14:00 WIB |
| \`notes\` | tidak | catatan untuk tim ERM, maks 1000 karakter |
| \`expected_total\` | disarankan | total yang dilihat pembeli; jika berbeda dengan hitungan ERM → \`409 TOTAL_MISMATCH\` dan order **tidak** dibuat |
| \`recipients\` | ya | 1–20 penerima; tiap penerima jadi satu sub-order (nomor \`OS-…\`) |
| \`recipients[].name\`, \`.phone\`, \`.address\` | ya | alamat lengkap (maks 500 karakter) |
| \`recipients[].area\`, \`.postal_code\` | tidak | kecamatan/kota/provinsi, kode pos 5 digit |
| \`recipients[].courier\` | ya | nama kurir + layanan yang dipilih pembeli, mis. \`Paxel Regular\`, \`Lalamove\`, \`SAP Regular\` |
| \`recipients[].shipping_cost\` | ya | ongkir penerima ini (bilangan bulat ≥ 0). ERM menerima apa adanya |
| \`recipients[].gift_message\` | tidak | isi kartu ucapan |
| \`recipients[].items[]\` | ya | 1–50 item: \`sku\`, \`quantity\` (1–1000), \`price\` = harga satuan **final** yang dilihat pembeli |

Total = Σ(\`price\` × \`quantity\`) + Σ \`shipping_cost\`.

Respons \`201\`:

\`\`\`json
{
  "data": {
    "order_id": "INV-2026-14003",
    "invoice_id": "INV-2026-14003",
    "external_order_no": "WEB-20261203-0001",
    "payment_status": "pending",
    "paid": false,
    "order_status": "pending",
    "total": 945000,
    "subtotal": 1000000,
    "discount": 100000,
    "shipping_cost": 45000,
    "payment_url": "https://app.midtrans.com/snap/v4/redirection/...",
    "created_at": "2026-12-03T08:00:00.000Z",
    "paid_at": null,
    "shipping_date": "2026-12-05",
    "sub_orders": [ { "recipient_index": 0, "sub_order_id": "OS-14003-19511", "courier": "Paxel Regular", "status": "pending", "tracking_number": null } ],
    "whatsapp": { "sent": true },
    "website_price_saved": [ { "sku": "CRM-N26-GFR-TS", "website_price": 450000 } ]
  }
}
\`\`\`

- Simpan \`order_id\` di database website dan arahkan pembeli ke \`payment_url\` (berlaku 7 hari).
- \`whatsapp.sent = false\` tidak membatalkan order (\`reason\`: \`not_whitelisted\` di testing, \`send_failed\` jika gagal kirim). Tampilkan \`payment_url\` di halaman website juga.

### GET /v1/orders/{order_id}

Status order yang dibuat lewat API ini. Scope: \`orders:read\`. Alternatif: \`GET /v1/orders?external_order_no=WEB-20261203-0001\`.

Isi \`data\` sama seperti respons \`POST\` (tanpa \`subtotal\`, \`discount\`, \`shipping_cost\`, \`whatsapp\`, \`website_price_saved\`). Order yang dibuat manual di ERM atau di lingkungan lain → \`404\`. Data pribadi (nama, telepon, alamat) tidak dikembalikan.

| \`payment_status\` | Arti |
|---|---|
| \`pending\` | menunggu pembayaran |
| \`settlement\`, \`capture\` | **lunas** (\`paid: true\`) |
| \`expire\` | link kedaluwarsa (7 hari) |
| \`cancel\`, \`deny\`, \`failure\` | batal / ditolak |

\`order_status\` (per invoice): \`pending\` → \`processing\` (setelah lunas).

\`sub_orders[].status\` (per penerima), sama dengan kolom Order Status di ERM:

| \`status\` | Arti |
|---|---|
| \`pending\` | belum dibayar |
| \`processing\` | sudah lunas, sedang disiapkan |
| \`sent\` | sudah dikirim, \`tracking_number\` (resi) terisi |
| \`cancel\` | pengiriman ke penerima ini dibatalkan |
| \`refund\` | dana untuk penerima ini dikembalikan |

Tampilkan status ke pembeli per penerima dari \`sub_orders[].status\`, bukan dari \`payment_status\` saja. \`courier\` berisi persis teks yang dikirim website saat membuat order, jadi kirim nama layanan sama seperti yang dipilih pembeli (mis. "SAP Regular Service").

Polling: cek saat pembeli membuka halaman status / kembali dari Midtrans, atau paling sering tiap 1 menit per order. Jangan polling semua order terus-menerus.

## 6. Aturan harga

ERM adalah sumber harga. Untuk setiap item yang dikirim:

1. **Harga Website sudah diisi di ERM** → \`price\` harus **sama persis** dengan \`website_price\`. Beda → \`409 PRICE_MISMATCH\`.
2. **Harga Website belum diisi**:
   - \`price\` = \`normal_price\` → diterima.
   - \`price\` > \`normal_price\` → \`409 PRICE_ABOVE_NORMAL\`.
   - \`price\` maksimal **${maxAutoDiscountPercent}%** di bawah \`normal_price\` → diterima, dan ERM **menyimpan harga ini sebagai Harga Website** (ditandai "perlu dicek" untuk tim ERM).
   - lebih dari ${maxAutoDiscountPercent}% di bawah → \`409 PRICE_TOO_LOW\` (\`details[].minimum_price\`). Tim ERM harus mengisi Harga Website dulu.
   - SKU sama dalam satu order dengan harga berbeda → \`409 PRICE_INCONSISTENT\`.

Di ERM order tercatat dengan harga normal + diskon sebesar selisihnya, sehingga total = harga yang dilihat pembeli.

Saat menerima \`PRICE_*\`: ambil ulang \`GET /v1/products\`, perbarui harga di keranjang, minta pembeli konfirmasi. Jangan mengubah harga diam-diam.

## 7. Stok

- \`stock\` dari ERM adalah stok tersedia. Order ditolak jika jumlah per SKU (dijumlah dari **semua** penerima) melebihi stok → \`409 OUT_OF_STOCK\` (\`details[].requested\`, \`details[].stock\`).
- Stok di ERM berkurang saat order **lunas**, bukan saat dibuat.

## 8. Retry & idempotensi

- \`external_order_no\` yang sama + isi yang sama → ERM mengembalikan order yang **sudah ada** (\`200\`, \`"idempotent_replay": true\`). Tidak ada order, link, atau WhatsApp ganda.
- \`external_order_no\` sama tetapi isi berbeda → \`409 DUPLICATE_EXTERNAL_ORDER_NO\`.
- Order sebelumnya gagal (mis. \`502\`) → boleh dikirim ulang dengan nomor yang sama.
- \`409 IN_PROGRESS\` → tunggu beberapa detik, lalu \`GET /v1/orders?external_order_no=...\`.
- Timeout / error jaringan / \`5xx\` → ulangi request yang **sama persis** (maks 3x, jeda 1s, 3s, 9s).
- \`4xx\` selain \`409 IN_PROGRESS\` dan \`429\` → jangan diulang tanpa memperbaiki data.

## 9. Kode error

| HTTP | \`code\` | Arti / tindakan |
|---|---|---|
| 400 | \`INVALID_JSON\` | body bukan JSON object |
| 401 | \`UNAUTHORIZED\` | key tidak ada, salah, atau sudah dicabut |
| 401 | \`WRONG_ENVIRONMENT\` | key test di production atau sebaliknya |
| 403 | \`FORBIDDEN\` | key tidak punya scope yang dibutuhkan |
| 404 | \`NOT_FOUND\` | endpoint / produk / order tidak ada |
| 409 | \`PRICE_MISMATCH\`, \`PRICE_ABOVE_NORMAL\`, \`PRICE_TOO_LOW\`, \`PRICE_INCONSISTENT\` | lihat **Aturan harga** |
| 409 | \`OUT_OF_STOCK\` | stok tidak cukup |
| 409 | \`PRODUCT_UNAVAILABLE\` | produk tidak Live |
| 409 | \`PRICE_CONFIG_INVALID\` | Harga Website di ERM salah (lebih tinggi dari harga normal); hubungi tim ERM |
| 409 | \`ORDER_REJECTED\` | beberapa masalah sekaligus, lihat \`details[].code\` |
| 409 | \`TOTAL_MISMATCH\` | \`expected_total\` ≠ hitungan ERM (\`details\` berisi rincian ERM) |
| 409 | \`DUPLICATE_EXTERNAL_ORDER_NO\`, \`IN_PROGRESS\` | lihat **Retry & idempotensi** |
| 422 | \`VALIDATION_ERROR\` | data salah; \`details[]\` berisi \`field\` + \`message\` |
| 422 | \`UNKNOWN_SKU\` | SKU tidak ada di ERM |
| 422 | \`INVALID_TOTAL\` | total order 0 |
| 429 | \`RATE_LIMITED\`, \`PHONE_DAILY_LIMIT\` | terlalu banyak request; tunggu lalu coba lagi |
| 500 | \`INTERNAL\`, \`SERVER_CONFIG\` | masalah di ERM; boleh retry, hubungi tim ERM jika berulang |
| 502 | \`PAYMENT_PROVIDER_ERROR\` | Midtrans gagal; order tidak dibuat, boleh retry |

## 10. Batasan

- ${limits.requestsPerMinute} request/menit per API key (semua endpoint).
- ${limits.ordersPerMinute} order/menit per API key.
- ${limits.ordersPerPhonePerDay} order/hari per nomor pembeli.
- Maks 20 penerima per order, 50 item per penerima.

## 11. WhatsApp & reminder

- ERM mengirim WhatsApp "link pembayaran" saat order dibuat, lalu reminder H+1, H+3, H+5 (05:00–22:30 WIB) selama status masih pending. **Matikan pengiriman WhatsApp/reminder pembayaran di website.**
- Di **testing**, WhatsApp hanya dikirim ke nomor internal yang ada di whitelist (halaman Integrasi API ERM testing). Untuk mencoba, isi \`buyer.phone\` dengan salah satu nomor whitelist.

## 12. Contoh kode (Cloudflare Worker / Pages Function)

\`\`\`js
// env.ERM_API_BASE_URL dan env.ERM_API_KEY diset sebagai secret, bukan di kode.
async function ermFetch(env, path, { method = "GET", body } = {}) {
  const res = await fetch(env.ERM_API_BASE_URL + path, {
    method,
    headers: {
      Authorization: "Bearer " + env.ERM_API_KEY,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json?.error?.message || "ERM error " + res.status);
    err.status = res.status;
    err.code = json?.error?.code;
    err.details = json?.error?.details;
    throw err;
  }
  return json;
}

// Daftar produk (cache di server website)
const { data: products } = await ermFetch(env, "/v1/products");

// Buat order
const { data: order } = await ermFetch(env, "/v1/orders", {
  method: "POST",
  body: {
    external_order_no: websiteOrderNo,
    buyer: { name, phone, email },
    expected_total: totalDiKeranjang,
    recipients: [
      {
        name: penerima.name,
        phone: penerima.phone,
        address: penerima.address,
        area: penerima.area,
        postal_code: penerima.postal,
        courier: penerima.courierLabel,
        shipping_cost: penerima.ongkir,
        gift_message: penerima.message,
        items: penerima.items.map((i) => ({ sku: i.sku, quantity: i.qty, price: i.price })),
      },
    ],
  },
});
// simpan order.order_id, lalu redirect ke order.payment_url

// Cek status
const { data: status } = await ermFetch(env, "/v1/orders/" + encodeURIComponent(orderId));
if (status.paid) { /* tampilkan "Pembayaran diterima" */ }
\`\`\`

## 13. Checklist sebelum go-live

1. Uji semua alur di **testing** dengan key \`erm_test_\` dan nomor whitelist: produk, order sukses, harga salah (409), stok kurang (409), retry dengan \`external_order_no\` sama, bayar di Midtrans sandbox, cek status \`settlement\`.
2. Pastikan semua SKU di website ada di \`GET /v1/products\` production.
3. Matikan WhatsApp/reminder pembayaran di website.
4. Ganti env production: \`ERM_API_BASE_URL\` = URL production, \`ERM_API_KEY\` = key \`erm_live_\`.
5. Pastikan key tidak ada di frontend, repo, atau log.
`;
