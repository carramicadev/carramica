/* eslint-disable */

/**
 * Import function triggers from their respective submodules:
 *
 * const {onCall} = require("firebase-functions/v2/https");
 * const {onDocumentWritten} = require("firebase-functions/v2/firestore");
 *
 * See a full list of supported triggers at https://firebase.google.com/docs/functions
 */

// const { onRequest } = require("firebase-functions/v2/https");
const functions = require("firebase-functions");
const { jakartaFn, jakartaQiscusFn } = require("./functions-regions");
const {
  QISCUS_SECRETS,
  TEMPLATES: QISCUS_TEMPLATES,
  sendQiscusTemplate,
  formatRupiah,
  formatThousands,
} = require("./src/services/qiscusWA");
const {
  XENDIT_SECRETS,
  XENDIT_WEBHOOK_SECRETS,
  createPaymentLink,
  getSession: getXenditSession,
  cancelPaymentLink,
  isValidCallbackToken,
  paymentUrl,
  isPaymentLinkExpired,
} = require("./src/services/xendit");
const admin = require("firebase-admin");
const axios = require("axios");
// Midtrans is no longer used for new payment links (Xendit is). It stays only
// so old Midtrans links keep working until they expire: the `notification`
// webhook and cancelling an old order.
const midtransClient = require("midtrans-client");
const {
  getFirestore,
  Timestamp,
  FieldValue,
  FieldPath,
} = require("firebase-admin/firestore");
const nodemailer = require("nodemailer");

admin.initializeApp();
// const logger = require("firebase-functions/logger");
const CryptoJS = require("crypto-js");
const firestore = admin.firestore();

// Every callable below is for logged-in ERM staff only: a Firebase Auth user
// that also has a users/{uid} document (created by an admin).
const requireStaff = async (context) => {
  if (!context?.auth?.uid) {
    throw new functions.https.HttpsError(
      "unauthenticated",
      "Silakan login ke ERM terlebih dahulu"
    );
  }
  const snap = await firestore.doc(`users/${context.auth.uid}`).get();
  if (!snap.exists) {
    throw new functions.https.HttpsError(
      "permission-denied",
      "Akun ini tidak terdaftar sebagai pengguna ERM"
    );
  }
  return snap.data();
};

const requireAdmin = async (context) => {
  const user = await requireStaff(context);
  if (user.rules !== "admin") {
    throw new functions.https.HttpsError(
      "permission-denied",
      "Hanya admin yang boleh melakukan ini"
    );
  }
  return user;
};

// Create and deploy your first functions
// https://firebase.google.com/docs/functions/get-started
// exports.getQuotation = jakartaFn.https.onCall(async (data, context) => {
//     try {
//         const SECRET = functions.config().secret.lalamove;
//         const time = new Date().getTime().toString(); // => `1545880607433`

//         const method = 'POST';
//         const path = '/v3/quotations';
//         const body = JSON.stringify({
//             data: {
//                 serviceType: data.serviceType,
//                 stops: data.coordinates,
//                 language: data.language
//             }
//         }); // => the whole body for '/v3/quotations'

//         const rawSignature = `${time}\r\n${method}\r\n${path}\r\n\r\n${body}`;
//         //const rawSignature = `${time}\r\n${method}\r\n${path}\r\n\r\n`; if the method is GET
//         // => '1546222219293\r\nPOST\r\n/v3/quotations\r\n\r\n{\n"data":{...}'

//         const SIGNATURE = CryptoJS.HmacSHA256(rawSignature, SECRET).toString();
//         const API_KEY = functions.config().apikey.lalamove
//         const TOKEN = `${API_KEY}:${time}:${SIGNATURE}`
//         console.log(data)
//         const response = await axios.post("/v3/quotations", {
//             data: {
//                 serviceType: data.serviceType,
//                 stops: data.coordinates,
//                 language: data.language
//             }
//         }, {
//             baseURL: 'https://rest.sandbox.lalamove.com',
//             headers: {
//                 'Authorization': `hmac ${TOKEN}`,
//                 'Market': 'ID'
//             }
//         });
//         // => '5133946c6a0ba25932cc18fa3aa1b5c3dfa2c7f99de0f8599b28c2da88ed9d42'
//         return {

//             items: response.data
//         };
//     } catch (e) {
//         throw new functions.https.HttpsError("internal", e.message)

//     }
// })

// exports.createOrderLalamove = jakartaFn.https.onCall(async (data, context) => {
//     try {
//         const SECRET = functions.config().secret.lalamove;
//         const time = new Date().getTime().toString(); // => `1545880607433`

//         const method = 'POST';
//         const path = '/v3/orders';
//         const body = JSON.stringify({
//             data: {
//                 quotationId: data.quotationId,
//                 sender: data.sender,
//                 recipients: data.recipients,
//                 metadata: {
//                     restaurantOrderId: "1234",
//                     restaurantName: "Charamics"
//                 }
//             }
//         }); // => the whole body for '/v3/orders'

//         const rawSignature = `${time}\r\n${method}\r\n${path}\r\n\r\n${body}`;
//         //const rawSignature = `${time}\r\n${method}\r\n${path}\r\n\r\n`; if the method is GET
//         // => '1546222219293\r\nPOST\r\n/v3/orders\r\n\r\n{\n"data":{...}'

//         const SIGNATURE = CryptoJS.HmacSHA256(rawSignature, SECRET).toString();
//         const API_KEY = functions.config().apikey.lalamove
//         const TOKEN = `${API_KEY}:${time}:${SIGNATURE}`
//         console.log(data)
//         const response = await axios.post("/v3/orders", {
//             data: {
//                 quotationId: data.quotationId,
//                 sender: data.sender,
//                 recipients: data.recipients,
//                 metadata: {
//                     restaurantOrderId: "1234",
//                     restaurantName: "Charamics"
//                 }
//             }
//         }, {
//             baseURL: 'https://rest.sandbox.lalamove.com',
//             headers: {
//                 'Authorization': `hmac ${TOKEN}`,
//                 'Market': 'ID'
//             }
//         });
//         // => '5133946c6a0ba25932cc18fa3aa1b5c3dfa2c7f99de0f8599b28c2da88ed9d42'
//         return {

//             items: response.data
//         };
//     } catch (e) {
//         throw new functions.https.HttpsError("internal", e.message)

//     }
// })

// exports.getKec = jakartaFn.https.onCall(async (data, context) => {
//     try {
//         if (!data.value) {
//             throw new functions.https.HttpsError("invalid-argument", "argumen tidak lengkap")
//         }
//         const apiKey = functions.config().api.key;
//         console.log(data)
//         const response = await axios.post("/pos_cash/get_destination_district", {
//             destination_district_name: data.value
//         }, {
//             baseURL: 'http://apisanbox.coresyssap.com/lapaksatria/',
//             headers: {
//                 api_key: apiKey,
//             }
//         });

//         return {

//             items: response.data
//         };
//     } catch (e) {

//         throw new functions.https.HttpsError("internal", e.message)
//     }

// });

// exports.getPrice = jakartaFn.https.onCall(async (data, context) => {
//     try {
//         if (!data.destination_district_code || !data.service_type_code) {
//             throw new functions.https.HttpsError("invalid-argument", "argumen tidak lengkap")
//         }
//         const apiKey = functions.config().api.key;
//         console.log(data)
//         const response = await axios.post("/pos_cash_v2/get_price_cash", {
//             counter_code: "DEV120",
//             destination_district_code: data.destination_district_code,
//             shipment_type_code: "SHTPC",
//             discount_id: 1,
//             discount_percentage: 0,
//             service_type_code: data.service_type_code,
//             kilo: [1],
//         }, {
//             baseURL: 'http://apisanbox.coresyssap.com/lapaksatria/',
//             headers: {
//                 api_key: apiKey,
//             }
//         });

//         return {

//             items: response.data
//         };
//     } catch (e) {

//         throw new functions.https.HttpsError("internal", e.message)
//     }

// });

// exports.getService = jakartaFn.https.onCall(async (data, context) => {
//     try {
//         if (!data.value) {
//             throw new functions.https.HttpsError("invalid-argument", "argumen tidak lengkap")
//         }
//         const apiKey = functions.config().api.key;
//         console.log(data)
//         const response = await axios.post("/pos_cash/get_service_type", {
//             product_code: data.value
//         }, {
//             baseURL: 'http://apisanbox.coresyssap.com/lapaksatria/',
//             headers: {
//                 api_key: apiKey,
//             }
//         });

//         return {

//             items: response.data
//         };
//     } catch (e) {

//         throw new functions.https.HttpsError("internal", e.message)
//     }

// });

exports.sumOrders = jakartaFn.https.onCall(async (data, context) => {
  await requireStaff(context);
  try {
    const snapshot = await firestore.collection("orders").get();

    let totalOrdersCount = 0; // Count of all items in orders arrays
    let settlementCount = 0; // Count of documents with status === 'settlement'
    let settlementPriceSum = 0; // Sum of price for documents with status === 'settlement'
    let settlementDeliveryFeeSum = 0; // Sum of delivery_fee for documents with status === 'settlement'

    snapshot.forEach((doc) => {
      const data = doc.data();

      // Task 1: Count all orders
      if (Array.isArray(data.orders)) {
        totalOrdersCount += data.orders.length;

        if (data.paymentStatus === "settlement") {
          data.orders.forEach((order) => {
            settlementCount += 1;
            // Handle delivery_fee as string or number
            const deliveryFee =
              typeof order.ongkir === "string"
                ? parseFloat(order.ongkir) // Convert string to number
                : order.ongkir;

            if (!isNaN(deliveryFee)) {
              settlementDeliveryFeeSum += deliveryFee;
            }
          });
        }
      }

      // Task 2 & 3: Filter by status === 'settlement' and sum price
      if (data.paymentStatus === "settlement") {
        // Task 3: Sum the price
        if (typeof data.totalHargaProduk === "number") {
          settlementPriceSum += data.totalHargaProduk;
        }
      }
    });

    return {
      totalOrdersCount: totalOrdersCount,
      settlementCount: settlementCount,
      settlementPriceSum: settlementPriceSum,
      settlementDeliveryFeeSum: settlementDeliveryFeeSum,
    };
  } catch (e) {
    throw new functions.https.HttpsError("internal", e.message);
  }
});

// Payment link for an order made in ERM (AddOrder). Xendit since 2026-12;
// the old Midtrans Snap code is in git history (commit adb4e77 and earlier).
// AddOrder writes orders/{id} first, then calls this. The amount is taken from
// that document, and the link is saved on it as `payment`.
// Returns { items: { redirect_url, token }, payment } so AddOrder keeps working.
exports.createOrder = functions
  .region("asia-southeast2")
  .runWith({ secrets: XENDIT_SECRETS })
  .https.onCall(async (data, context) => {
    await requireStaff(context);
    if (!data?.id) {
      throw new functions.https.HttpsError("invalid-argument", "argumen tidak lengkap");
    }
    const orderRef = firestore.doc(`orders/${data.id}`);
    const snap = await orderRef.get();
    if (!snap.exists) {
      throw new functions.https.HttpsError("not-found", `Order ${data.id} tidak ditemukan`);
    }
    const order = snap.data();
    if (order.paymentStatus && order.paymentStatus !== "pending") {
      throw new functions.https.HttpsError(
        "failed-precondition",
        `Order ${data.id} berstatus ${order.paymentStatus}, link pembayaran tidak dibuat`
      );
    }
    const amount = Number(order.totalAfterDiskonDanOngkir);
    if (data.amount != null && Number(data.amount) !== amount) {
      console.warn(`[createOrder] ${data.id}: amount dari browser ${data.amount} != total order ${amount}, pakai total order`);
    }
    try {
      const payment = await createPaymentLink({
        invoiceId: data.id,
        amount,
        description: `Pembayaran Carramica ${data.id}`,
      });
      await Promise.all([
        orderRef.set({ payment }, { merge: true }),
        firestore.doc(`orders-backup/${data.id}`).set({ payment }, { merge: true }),
      ]);
      return {
        items: { redirect_url: payment.url, token: payment.id },
        payment: {
          provider: payment.provider,
          id: payment.id,
          url: payment.url,
          expiresAt: payment.expiresAt.toDate().toISOString(),
        },
      };
    } catch (e) {
      console.error(`[createOrder] ${data.id}:`, e.message);
      throw new functions.https.HttpsError("internal", e.message);
    }
  });

exports.cekStatus = jakartaFn.https.onCall(async (data, context) => {
  await requireStaff(context);
  try {
    if (!data.order_id) {
      throw new functions.https.HttpsError(
        "invalid-argument",
        "argumen tidak lengkap"
      );
    }
    const apiKey = functions.config().midtrans.server.key;
    const clientKey = functions.config().midtrans.client.key;
    const status = functions.config().environment.status;

    let isProduction = false;
    if (status === "prod") {
      isProduction = true;
    }
    let snap = new midtransClient.Snap({
      isProduction: isProduction,
      serverKey: apiKey,
      clientKey: clientKey,
    });

    console.log(data);
    const response = await snap.transaction.status(data.order_id);
    return response;
  } catch (e) {
    throw new functions.https.HttpsError("internal", e.message);
  }
});

// cancel order (OrderList "Cancel", and "Delete"): make the payment link
// unpayable and mark the order cancel. Decided here, not in the browser, so
// an order that the customer paid a moment ago is never marked cancel.
// Returns { canceled: true } or { alreadyPaid: true }.
// Xendit orders: cancel the payment session. Older orders: Midtrans.
// "Delete" removes orders/{id} before calling this; then only the link is
// cancelled (found in orders-backup/{id}).
const midtransSnap = () => {
  const config = functions.config();
  return new midtransClient.Snap({
    isProduction: config.environment?.status === "prod",
    serverKey: config.midtrans?.server?.key,
    clientKey: config.midtrans?.client?.key,
  });
};

exports.cancelOrder = functions
  .region("asia-southeast2")
  .runWith({ secrets: [...QISCUS_SECRETS, ...XENDIT_SECRETS] })
  .https.onCall(async (data, context) => {
    const user = await requireStaff(context);
    if (!data?.id || String(data.id).includes("/")) {
      throw new functions.https.HttpsError("invalid-argument", "argumen tidak lengkap");
    }
    const orderRef = firestore.doc(`orders/${data.id}`);
    try {
      const snap = await orderRef.get();
      const order = snap.exists ? snap.data() : null;
      if (order?.paymentStatus === "settlement") return { alreadyPaid: true };
      const linkSource = order?.payment
        ? order
        : (await firestore.doc(`orders-backup/${data.id}`).get()).data() || order;

      if (linkSource?.payment?.provider === "xendit" && linkSource.payment.id) {
        const sessionId = linkSource.payment.id;
        const result = await cancelPaymentLink(sessionId);
        console.log(`[cancelOrder] ${data.id} Xendit ${sessionId}:`, JSON.stringify(result));
        if (!result.canceled) {
          // not ACTIVE any more: paid, expired or already cancelled
          const session = await getXenditSession(sessionId).catch(() => null);
          if (session?.status === "COMPLETED") {
            // paid just before the click: make sure ERM records the payment
            if (order) await handleXenditPaid(data.id, sessionId, null);
            return { alreadyPaid: true };
          }
        }
      } else if (linkSource) {
        // Older order with a Midtrans link
        const status = await midtransSnap()
          .transaction.status(`ORDER_${data.id}`)
          .catch(() => null);
        if (isMidtransPaid(status)) {
          // paid just before the click: make sure ERM records the payment
          const paidOrder = order ? await applyMidtransPaid(orderRef, status) : null;
          if (paidOrder) await sendPaymentReceivedWA(paidOrder, data.id, "midtrans");
          return { alreadyPaid: true };
        }
        await midtransSnap()
          .transaction.cancel(`ORDER_${data.id}`)
          .catch((e) => console.warn(`[cancelOrder] ${data.id} Midtrans:`, e.message));
      }

      if (!order) return { canceled: true, deleted: true };
      const outcome = await firestore.runTransaction(async (tx) => {
        const fresh = await tx.get(orderRef);
        if (!fresh.exists) return { canceled: true, deleted: true };
        if (fresh.data().paymentStatus === "settlement") return { alreadyPaid: true };
        const update = {
          paymentStatus: "cancel",
          orderStatus: "cancel",
          canceledAt: Timestamp.now(),
          canceledBy: context.auth.uid,
          canceledByName: [user.firstName, user.lastName].filter(Boolean).join(" "),
        };
        if (fresh.data().payment?.provider === "xendit") {
          update.payment = { status: "CANCELED" };
        }
        tx.set(orderRef, update, { merge: true });
        return { canceled: true };
      });
      if (outcome.canceled) {
        await firestore
          .doc(`orders-backup/${data.id}`)
          .set({ paymentStatus: "cancel", orderStatus: "cancel" }, { merge: true })
          .catch(() => {});
      }
      return outcome;
    } catch (e) {
      console.error(`[cancelOrder] ${data.id}:`, e.message);
      throw new functions.https.HttpsError("internal", e.message);
    }
  });

// delete payment linl
exports.deletePaymentLink = jakartaFn.https.onCall(async (data, context) => {
  await requireStaff(context);
  try {
    if (!data.id) {
      throw new functions.https.HttpsError(
        "invalid-argument",
        "argumen tidak lengkap"
      );
    }
    const apiKey = functions.config().server.key;
    const url = functions.config().midtrans.url;
    // const status = functions.config().environment.status;

    // console.log(data)
    const response = await axios.delete(
      `${url}/v1/payment-links/ORDER_${data.id}`,
      {
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          Authorization: `Basic ${apiKey}`,
        },
      }
    );
    return response;
    // const res = await snap.createTransaction(parameter);
    // const notif = await snap.transaction.status(`ORDER_${data.id}`);
    // const firestore = admin.firestore()
    // const orderDoc = firestore.doc(`orders/${data.id}`);
    // await orderDoc.set({
    //     status: notif
    // }, { merge: true })
  } catch (e) {
    throw new functions.https.HttpsError("internal", e.message);
  }
});
// WA "pembayaran diterima" (Qiscus) for the payment webhooks.
// Called AFTER the order is marked paid, and never throws: a WhatsApp outage
// must not stop paidDate / orderStatus / revenue counters from being saved.
const sendPaymentReceivedWA = async (dataOrder, orderId, source) => {
  try {
    const sent = await sendQiscusTemplate({
      to: dataOrder?.senderPhone,
      template: QISCUS_TEMPLATES.pembayaranDiterima,
      params: [
        dataOrder?.senderName,
        formatThousands(
          dataOrder?.totalAfterDiskonDanOngkir ??
            dataOrder?.totalHargaProduk + dataOrder?.totalOngkir
        ),
      ],
    });
    console.log(
      sent?.skipped
        ? `[${source}] WA pembayaran diterima dilewati (${sent.reason}): ${orderId}`
        : `[${source}] WA pembayaran diterima terkirim: ${orderId}`
    );
  } catch (error) {
    console.error(
      `[${source}] WA pembayaran diterima GAGAL (order tetap diproses): ${orderId}`,
      error.message
    );
  }
};

// after payment (Midtrans). Kept only for older orders whose Midtrans link is
// still open; new orders are paid through Xendit (xenditWebhook below).
// Midtrans: when is a notification a successful payment?
// - settlement: paid (bank transfer, e-wallet, QRIS, and cards one day later)
// - capture + fraud_status accept: a card payment that went through. Midtrans
//   sends "settlement" for it later (usually the next day), so a card order
//   would otherwise look unpaid until then.
const MIDTRANS_REFUND_STATUSES = ["refund", "partial_refund", "chargeback", "partial_chargeback"];
const isMidtransPaid = (n) =>
  n?.transaction_status === "settlement" ||
  (n?.transaction_status === "capture" && n?.fraud_status === "accept");
// An order counts as processed when this handler already ran the paid steps
// (midtransPaidAt), the Xendit webhook did (stockDeductedAt), or the code
// before it did (paidDate with settlement, or refunded afterwards in ERM).
const midtransAlreadyProcessed = (order) =>
  !!order?.midtransPaidAt ||
  !!order?.stockDeductedAt ||
  (!!order?.paidDate && ["settlement", "refund"].includes(order?.paymentStatus));

// Runs the paid steps for an order exactly once: status, stock, counters.
// Returns the order data when it ran now, null when it already ran before.
const applyMidtransPaid = async (orderDoc, notification) =>
  firestore.runTransaction(async (tx) => {
    const snap = await tx.get(orderDoc);
    const order = snap.data();
    if (!order || midtransAlreadyProcessed(order)) return null;
    const now = Timestamp.now();
    tx.set(
      orderDoc,
      {
        ...(order.kuitansi ? {} : { paymentStatus: "settlement" }),
        midtransRes: notification,
        paidDate: now,
        midtransPaidAt: now,
        orderStatus: "processing",
      },
      { merge: true }
    );
    const qtyByProduct = {};
    (order.orders || []).forEach((sub) =>
      (sub.products || []).forEach((prod) => {
        if (!prod?.id) return;
        qtyByProduct[prod.id] = (qtyByProduct[prod.id] || 0) + (Number(prod.quantity) || 0);
      })
    );
    Object.entries(qtyByProduct).forEach(([id, qty]) => {
      tx.set(
        firestore.doc(`product/${id}`),
        { updatedAt: now, stok: FieldValue.increment(-qty), qty_sold: FieldValue.increment(+qty) },
        { merge: true }
      );
    });
    tx.set(
      firestore.doc("settings/counter/orders/counter"),
      {
        revenue: FieldValue.increment(+parseInt(order?.totalAfterDiskonDanOngkir) || 0),
        paidOrder: FieldValue.increment(+(order?.orders?.length || 0)),
        totalOngkir: FieldValue.increment(+parseInt(order?.totalOngkir) || 0),
      },
      { merge: true }
    );
    return order;
  });

exports.notification = jakartaQiscusFn().https.onRequest(async (req, res) => {
  try {
    const notification = req.body;
    // sent wa

    const order_id = notification.order_id.split("_")[1];
    const order_id_customer = notification.order_id.split("_")[2];
    if (order_id && order_id !== "CUST") {
      const orderDoc = firestore.doc(`orders/${order_id}`);
      const findOrder = await orderDoc.get();
      const dataOrder = findOrder.data();
      if (!dataOrder) {
        console.warn(`[midtrans] order ${order_id} tidak ditemukan`);
        res.json({ status_code: 404 });
        return;
      }
      const status = notification.transaction_status;
      console.log(
        `[midtrans] ${order_id}: ${status}/${notification.fraud_status || "-"} (${notification.payment_type || "-"})`
      );

      if (isMidtransPaid(notification)) {
        const paidOrder = await applyMidtransPaid(orderDoc, notification);
        if (paidOrder) {
          // WA Qiscus: after the order is saved, failure is only logged
          await sendPaymentReceivedWA(paidOrder, order_id, "midtrans");
        } else {
          // e.g. the next-day settlement of a card payment already counted at
          // capture: keep the latest Midtrans data, count nothing twice.
          await orderDoc.set({ midtransRes: notification }, { merge: true });
          console.log(`[midtrans] ${order_id}: sudah diproses sebelumnya, stok/omzet/WA tidak diulang`);
        }
      } else if (midtransAlreadyProcessed(dataOrder) && !MIDTRANS_REFUND_STATUSES.includes(status)) {
        // A late or out-of-order notification (pending, deny, expire, ...)
        // must not turn a paid order back into unpaid.
        await orderDoc.set({ midtransLastNotification: notification }, { merge: true });
        console.warn(`[midtrans] ${order_id}: status ${status} diabaikan, order sudah lunas`);
      } else if (!dataOrder.kuitansi) {
        await orderDoc.set(
          {
            paymentStatus: status,
            midtransRes: notification,
          },
          { merge: true }
        );
      }
      res.json({ status_code: 200 });
    } else if (order_id === "CUST") {
      console.log(order_id_customer);
      const snapshot = await firestore
        .collectionGroup("orders")
        .where("order_id", "==", order_id_customer)
        .get();
      if (snapshot.empty) {
        throw new Error("Order not found");
      }
      const orderDoc = snapshot.docs[0];
      const dataOrder = orderDoc.data();
      console.log("676", dataOrder);
      await orderDoc.ref.set(
        {
          paymentStatus: notification.transaction_status,
          midtrans: { raw: notification },
        },
        { merge: true }
      );

      if (notification.transaction_status === "settlement") {
        await Promise.all(
          dataOrder.orders.map(async (data) => {
            await Promise.all(
              data.products.map(async (prod) => {
                await firestore.doc(`product/${prod.id}`).set(
                  {
                    updatedAt: Timestamp.now(),
                    stok: FieldValue.increment(-prod.quantity),
                    qty_sold: FieldValue.increment(+prod.quantity),
                  },
                  { merge: true }
                );
              })
            );
          })
        );
      }
      res.json({ status_code: 200 });
    }
  } catch (e) {
    console.log(e);
    res.json({ status_code: 400 });
  }
});


// ---------------------------------------------------------------------------
// Xendit webhook (Payment Sessions). Set this URL in the Xendit dashboard,
// Webhooks -> Payment Session:
//   https://asia-southeast2-<project>.cloudfunctions.net/xenditWebhook
// Events: payment_session.completed (paid), payment_session.expired.
//
// Paid is handled once per order in a transaction: paymentStatus
// "settlement", paidDate, orderStatus "processing", stock and counters, the
// same as the Midtrans `notification` webhook. Xendit retries a delivery that
// does not get a 2xx, so a repeat finds the order already paid and stops.
const handleXenditPaid = async (orderId, sessionId, event) => {
  const orderRef = firestore.doc(`orders/${orderId}`);
  // Cheap checks first, so an event for an unknown / old link is answered
  // with 200 and not retried by Xendit.
  const current = await orderRef.get();
  if (!current.exists) return { skipped: "order not found" };
  if (current.data().payment?.id !== sessionId) return { skipped: "not the current payment link of this order" };
  if (current.data().paymentStatus === "settlement") return { skipped: "already paid" };

  // Do not trust the webhook body alone: ask Xendit for the session.
  let session;
  try {
    session = await getXenditSession(sessionId);
  } catch (e) {
    if (e.status === 404) return { skipped: "session not found at Xendit", alert: true };
    throw e; // network / 5xx: answer non-2xx so Xendit retries
  }
  if (session?.status !== "COMPLETED") {
    return { skipped: `session status ${session?.status}` };
  }

  const result = await firestore.runTransaction(async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists) return { skipped: "order not found" };
    const order = snap.data();
    if (order.payment?.id !== sessionId) return { skipped: "not the current payment link of this order" };
    if (order.paymentStatus === "settlement") return { skipped: "already paid" };
    const total = Number(order.totalAfterDiskonDanOngkir);
    if (session.amount != null && Number(session.amount) !== total) {
      return { skipped: `amount mismatch: xendit ${session.amount}, order ${total}`, alert: true };
    }

    const now = Timestamp.now();
    tx.set(
      orderRef,
      {
        paymentStatus: "settlement",
        paidDate: now,
        orderStatus: "processing",
        // stock and counters below were applied; refundOrder reverses them
        stockDeductedAt: now,
        payment: {
          status: "COMPLETED",
          paidAt: now,
          paymentId: session.payment_id || event?.data?.payment_id || null,
          paymentRequestId:
            session.payment_request_id || event?.data?.payment_request_id || null,
        },
      },
      { merge: true }
    );
    // stock: the same writes as the Midtrans webhook
    const qtyByProduct = {};
    (order.orders || []).forEach((sub) =>
      (sub.products || []).forEach((prod) => {
        if (!prod?.id) return;
        qtyByProduct[prod.id] = (qtyByProduct[prod.id] || 0) + Number(prod.quantity || 0);
      })
    );
    Object.entries(qtyByProduct).forEach(([productId, qty]) => {
      tx.set(
        firestore.doc(`product/${productId}`),
        {
          updatedAt: now,
          stok: FieldValue.increment(-qty),
          qty_sold: FieldValue.increment(+qty),
        },
        { merge: true }
      );
    });
    tx.set(
      firestore.doc("settings/counter/orders/counter"),
      {
        revenue: FieldValue.increment(+parseInt(order.totalAfterDiskonDanOngkir) || 0),
        paidOrder: FieldValue.increment(+(order.orders?.length || 0)),
        totalOngkir: FieldValue.increment(+parseInt(order.totalOngkir) || 0),
      },
      { merge: true }
    );
    return { paid: true, order };
  });

  if (result.paid) {
    await firestore
      .doc(`orders-backup/${orderId}`)
      .set({ paymentStatus: "settlement", paidDate: Timestamp.now() }, { merge: true })
      .catch((e) => console.error(`[xenditWebhook] backup ${orderId}:`, e.message));
    // after the order is saved; a WhatsApp failure is only logged
    await sendPaymentReceivedWA(result.order, orderId, "xendit");
  }
  return result;
};

const handleXenditExpired = async (orderId, sessionId) => {
  const orderRef = firestore.doc(`orders/${orderId}`);
  return firestore.runTransaction(async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists) return { skipped: "order not found" };
    const order = snap.data();
    if (order.payment?.id !== sessionId) return { skipped: "not the current payment link of this order" };
    if (order.paymentStatus !== "pending") return { skipped: `paymentStatus ${order.paymentStatus}` };
    tx.set(
      orderRef,
      { paymentStatus: "expire", payment: { status: "EXPIRED" } },
      { merge: true }
    );
    return { expired: true };
  });
};

exports.xenditWebhook = functions
  .region("asia-southeast2")
  .runWith({ secrets: [...QISCUS_SECRETS, ...XENDIT_WEBHOOK_SECRETS] })
  .https.onRequest(async (req, res) => {
    if (req.method !== "POST") return res.status(405).json({ ok: false });
    if (!isValidCallbackToken(req.get("x-callback-token"))) {
      console.error("[xenditWebhook] token tidak valid, request ditolak");
      return res.status(401).json({ ok: false });
    }
    const event = req.body || {};
    // The API reference names the session id `payment_session_id`; the
    // dashboard's test events send it as `data.id`. Accept both.
    const sessionId = event.data?.payment_session_id || event.data?.id;
    if (typeof sessionId !== "string" || !sessionId.startsWith("ps-")) {
      console.warn(
        `[xenditWebhook] ${event.event}: tanpa id payment session, field data: ${Object.keys(event.data || {}).join(",")}`
      );
      return res.status(200).json({ ok: true, ignored: true });
    }
    try {
      // reference_id is the invoice id; if it is missing, find the order by
      // the link it holds
      let orderId = event.data?.reference_id;
      if (typeof orderId !== "string" || !orderId || orderId.includes("/")) {
        const found = await firestore
          .collection("orders")
          .where("payment.id", "==", sessionId)
          .limit(1)
          .get();
        orderId = found.empty ? null : found.docs[0].id;
      }
      if (!orderId) {
        console.warn(`[xenditWebhook] ${event.event} ${sessionId}: tidak ada order dengan link ini`);
        return res.status(200).json({ ok: true, ignored: true });
      }
      let result;
      if (event.event === "payment_session.completed") {
        result = await handleXenditPaid(orderId, sessionId, event);
      } else if (event.event === "payment_session.expired") {
        result = await handleXenditExpired(orderId, sessionId);
      } else {
        result = { ignored: event.event };
      }
      const log = result.alert ? console.error : console.log;
      // never log the order itself (customer name, phone, address)
      const { order: _order, ...summary } = result;
      log(`[xenditWebhook] ${event.event} ${orderId} ${sessionId}:`, JSON.stringify(summary));
      return res.status(200).json({ ok: true });
    } catch (e) {
      // non-2xx -> Xendit retries later
      console.error(`[xenditWebhook] ${event.event} ${sessionId} gagal:`, e.message);
      return res.status(500).json({ ok: false });
    }
  });

// ---------------------------------------------------------------------------
// Refund (OrderList "Refund", admin / Head Of Sales). The money itself is
// returned outside ERM: in the Xendit dashboard for cards / e-wallets, or by
// bank transfer (virtual account and Alfamart/Indomaret payments cannot be
// refunded through Xendit). This records the refund and reverses what the
// payment webhook did:
// - stock: back for every sub-order that was not shipped yet (no resi, not
//   sent / cancelled / refunded)
// - counters: revenue, paidOrder and totalOngkir go back down
// Both only when the webhook applied them (Xendit: stockDeductedAt or
// payment.status COMPLETED; Midtrans: midtransRes settlement). An order paid
// by kuitansi never touched stock or counters, so nothing is reversed.
const REFUND_ROLES = ["admin", "Head Of Sales"];

const webhookAppliedStock = (order) =>
  !!order.stockDeductedAt ||
  !!order.midtransPaidAt ||
  order.payment?.status === "COMPLETED" ||
  ["settlement", "capture"].includes(order.midtransRes?.transaction_status);

exports.refundOrder = jakartaFn.https.onCall(async (data, context) => {
  const user = await requireStaff(context);
  if (!REFUND_ROLES.includes(user.rules)) {
    throw new functions.https.HttpsError(
      "permission-denied",
      "Refund hanya untuk admin dan Head Of Sales"
    );
  }
  const id = String(data?.id || "");
  const note = String(data?.note || "").trim();
  const amount = Math.round(Number(data?.amount));
  if (!id || id.includes("/")) {
    throw new functions.https.HttpsError("invalid-argument", "nomor order wajib");
  }
  if (note.length < 5 || note.length > 500) {
    throw new functions.https.HttpsError(
      "invalid-argument",
      "Catatan refund wajib diisi (5-500 karakter), mis. ditransfer ke rekening mana"
    );
  }

  const orderRef = firestore.doc(`orders/${id}`);
  const result = await firestore.runTransaction(async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists) {
      throw new functions.https.HttpsError("not-found", `Order ${id} tidak ditemukan`);
    }
    const order = snap.data();
    if (order.paymentStatus !== "settlement") {
      throw new functions.https.HttpsError(
        "failed-precondition",
        order.paymentStatus === "refund"
          ? `Order ${id} sudah di-refund`
          : `Order ${id} belum lunas (status ${order.paymentStatus}), tidak bisa di-refund`
      );
    }
    const total = Number(order.totalAfterDiskonDanOngkir) || 0;
    if (!Number.isFinite(amount) || amount <= 0 || amount > total) {
      throw new functions.https.HttpsError(
        "invalid-argument",
        `Jumlah refund harus 1 - ${total}`
      );
    }

    const now = Timestamp.now();
    const applied = webhookAppliedStock(order);
    const notShipped = (sub) =>
      !sub?.resi && !["sent", "cancel", "refund"].includes(sub?.orderStatus);
    const stockBack = {};
    const shippedSubOrders = [];
    (order.orders || []).forEach((sub, i) => {
      if (!notShipped(sub)) {
        shippedSubOrders.push(sub?.orderId || sub?.ordId || `#${i + 1}`);
        return;
      }
      (sub.products || []).forEach((prod) => {
        if (!prod?.id) return;
        stockBack[prod.id] = (stockBack[prod.id] || 0) + Number(prod.quantity || 0);
      });
    });

    if (applied) {
      Object.entries(stockBack).forEach(([productId, qty]) => {
        if (qty <= 0) return;
        tx.set(
          firestore.doc(`product/${productId}`),
          {
            updatedAt: now,
            stok: FieldValue.increment(+qty),
            qty_sold: FieldValue.increment(-qty),
          },
          { merge: true }
        );
      });
      tx.set(
        firestore.doc("settings/counter/orders/counter"),
        {
          revenue: FieldValue.increment(-(parseInt(order.totalAfterDiskonDanOngkir) || 0)),
          paidOrder: FieldValue.increment(-(order.orders?.length || 0)),
          totalOngkir: FieldValue.increment(-(parseInt(order.totalOngkir) || 0)),
        },
        { merge: true }
      );
    }

    const refund = {
      at: now,
      byUid: context.auth.uid,
      byName: [user.firstName, user.lastName].filter(Boolean).join(" "),
      amount,
      full: amount === total,
      note,
      paymentProvider: order.payment?.provider || (order.midtrans ? "midtrans" : order.kuitansi ? "kuitansi" : null),
      stockReturned: applied
        ? Object.entries(stockBack).map(([productId, qty]) => ({ productId, qty }))
        : [],
      stockNotReturnedReason: applied ? null : "stok tidak dipotong saat pembayaran (mis. kuitansi)",
      shippedSubOrders,
      countersReversed: applied,
    };
    tx.set(
      orderRef,
      { paymentStatus: "refund", orderStatus: "refund", refund },
      { merge: true }
    );
    return { refunded: true, amount, stockReturned: refund.stockReturned, shippedSubOrders, countersReversed: applied };
  });

  await firestore
    .doc(`orders-backup/${id}`)
    .set({ paymentStatus: "refund", orderStatus: "refund" }, { merge: true })
    .catch(() => {});
  console.log(`[refundOrder] ${id} oleh ${context.auth.uid}:`, JSON.stringify(result));
  return result;
});

// add user
exports.createUser = jakartaFn.https.onCall(async (data, context) => {
  await requireAdmin(context);
  let isError = false;

  try {
    const createUser = await admin.auth().createUser({
      email: data.email,
      password: data.password,
    });
    return createUser;
  } catch (error) {
    switch (error.code) {
      case "auth/email-already-exists":
        message = `email ${data.email} sudah digunakan`;
        isError = true;
        break;
      default:
        message = `${data.email} - ${error.code}`;
        isError = true;
        break;
    }
  }

  if (isError) {
    throw new functions.https.HttpsError("already-exists", message);
    // return message;
  }
});
// delete user
exports.deleteUser = jakartaFn.https.onCall(async (data, context) => {
  await requireAdmin(context);
  if (data?.id && data.id === context.auth.uid) {
    throw new functions.https.HttpsError(
      "failed-precondition",
      "Tidak bisa menghapus akun sendiri"
    );
  }
  try {
    const deleteUser = await admin.auth().deleteUser(data.id);
    return deleteUser;
  } catch (error) {
    throw new functions.https.HttpsError("error", error.message);
  }
});
exports.getDistrict = jakartaFn.https.onCall(async (data, context) => {
  await requireStaff(context);
  try {
    if (!data.value) {
      throw new functions.https.HttpsError(
        "invalid-argument",
        "argumen tidak lengkap"
      );
    }
    const apiKey = functions.config().biteship.dev;
    // console.log(data)
    const response = await axios.get("/v1/maps/areas", {
      params: {
        countries: "ID",
        input: data.value,
        type: "single",
      },
      baseURL: "https://api.biteship.com",
      headers: {
        authorization: apiKey,
      },
    });

    return {
      items: response.data,
    };
  } catch (e) {
    throw new functions.https.HttpsError("internal", e.message);
  }
});

exports.getRates = jakartaFn.https.onCall(async (data, context) => {
  await requireStaff(context);
  try {
    if (
      !data.items ||
      !data.origin_latitude ||
      !data.origin_longitude ||
      !data.destination_latitude ||
      !data.destination_longitude
    ) {
      throw new functions.https.HttpsError(
        "invalid-argument",
        "argumen tidak lengkap"
      );
    }
    const apiKey = functions.config().biteship.dev;
    // console.log(data)
    const response = await axios.post(
      "/v1/rates/couriers",
      {
        origin_latitude: data.origin_latitude,
        origin_longitude: data.origin_longitude,
        destination_latitude: data.destination_latitude,
        destination_longitude: data.destination_longitude,
        couriers: "paxel,sap,lalamove",
        items: data.items,
      },
      {
        baseURL: "https://api.biteship.com",
        headers: {
          authorization: apiKey,
        },
      }
    );

    return {
      items: response.data,
    };
  } catch (e) {
    throw new functions.https.HttpsError("internal", e.message);
  }
});

// [QONTAK - dinonaktifkan, diganti Qiscus]
// Versi Qontak lama dari qontakSendWAToSender dan qontakGetRefreshToken.
// Pengganti Qiscus: exports.qontakSendWAToSender di bawah blok ini
// (nama sama, jadi frontend tidak perlu diubah).
// exports.qontakSendWAToSender = jakartaFn.https.onCall(async (data, context) => {
//   try {
//     const baseUrl = functions.config().qontak.baseurl;
//     const token = functions.config().qontak.token;
//     const templateresitoreceiver =
//       functions.config().qontak.templateresitoreceiver;
//     const templatepembayaran = functions.config().qontak.templatepembayaran;
//     const templateresitosender = functions.config().qontak.templateresitosender;
//     const channel = functions.config().qontak.channel;
//     // console.log(data)
//     if (data.type === "pembayaran") {
//       if (!data.no || !data.name || !data.price || !data.link) {
//         throw new functions.https.HttpsError(
//           "invalid-argument",
//           "argumen tidak lengkap"
//         );
//       }
//       const response = await axios.post(
//         baseUrl,
//         {
//           to_number: data.no,
//           to_name: data.name,
//           message_template_id: templatepembayaran,
//           channel_integration_id: channel,
//           language: {
//             code: "id",
//           },
//           parameters: {
//             body: [
//               {
//                 key: "1",
//                 value: "full_name",
//                 value_text: data.name,
//               },
//               {
//                 key: "2",
//                 value: "price",
//                 value_text: data.price,
//               },
//               {
//                 key: "3",
//                 value: "link",
//                 value_text: data.link,
//               },
//             ],
//           },
//         },
//         {
//           // baseURL: baseUrl,
//           headers: {
//             Authorization: `Bearer ${token}`,
//             // "Content-Type": "application/json"
//           },
//         }
//       );
//
//       return {
//         items: response.data,
//       };
//     } else if (data.type === "resi_to_sender") {
//       if (
//         !data.receiver ||
//         !data.name ||
//         !data.resi ||
//         !data.kurir ||
//         !data.no
//       ) {
//         throw new functions.https.HttpsError(
//           "invalid-argument",
//           "argumen tidak lengkap"
//         );
//       }
//       const response = await axios.post(
//         baseUrl,
//         {
//           to_number: data.no,
//           to_name: data.name,
//           message_template_id: templateresitosender,
//           channel_integration_id: channel,
//           language: {
//             code: "id",
//           },
//           parameters: {
//             body: [
//               {
//                 key: "1",
//                 value: "full_name",
//                 value_text: data.name,
//               },
//               {
//                 key: "2",
//                 value: "receiver",
//                 value_text: data.receiver,
//               },
//               {
//                 key: "3",
//                 value: "resi",
//                 value_text: data.resi,
//               },
//               {
//                 key: "4",
//                 value: "kurir",
//                 value_text: data.kurir,
//               },
//             ],
//           },
//         },
//         {
//           // baseURL: baseUrl,
//           headers: {
//             Authorization: `Bearer ${token}`,
//             // "Content-Type": "application/json"
//           },
//         }
//       );
//
//       return {
//         items: response.data,
//       };
//     } else if (data.type === "resi_to_receiver") {
//       if (
//         !data.no ||
//         !data.name ||
//         !data.sender ||
//         !data.id ||
//         !data.resi ||
//         !data.kurir
//       ) {
//         throw new functions.https.HttpsError(
//           "invalid-argument",
//           "argumen tidak lengkap"
//         );
//       }
//       const response = await axios.post(
//         baseUrl,
//         {
//           to_number: data.no,
//           to_name: data.name,
//           message_template_id: templateresitoreceiver,
//           channel_integration_id: channel,
//           language: {
//             code: "id",
//           },
//           parameters: {
//             body: [
//               {
//                 key: "1",
//                 value: "full_name",
//                 value_text: data.name,
//               },
//               {
//                 key: "2",
//                 value: "sender",
//                 value_text: data.sender,
//               },
//               {
//                 key: "3",
//                 value: "id",
//                 value_text: data.id,
//               },
//               {
//                 key: "4",
//                 value: "resi",
//                 value_text: data.resi,
//               },
//               {
//                 key: "5",
//                 value: "kurir",
//                 value_text: data.kurir,
//               },
//             ],
//           },
//         },
//         {
//           // baseURL: baseUrl,
//           headers: {
//             Authorization: `Bearer ${token}`,
//             // "Content-Type": "application/json"
//           },
//         }
//       );
//
//       return {
//         items: response.data,
//       };
//     } else if (data.type === "dp") {
//       if (!data.no || !data.name || !data.price) {
//         throw new functions.https.HttpsError(
//           "invalid-argument",
//           "argumen tidak lengkap"
//         );
//       }
//       const templatepaymentsuccess =
//         functions.config().qontak.templatepaymentsuccess;
//       const response = await axios.post(
//         baseUrl,
//         {
//           to_number: data.no,
//           to_name: data.name,
//           message_template_id: templatepaymentsuccess,
//           channel_integration_id: channel,
//           language: {
//             code: "id",
//           },
//           parameters: {
//             body: [
//               {
//                 key: "1",
//                 value: "name",
//                 value_text: data.name,
//               },
//               {
//                 key: "2",
//                 value: "price",
//                 value_text: data.price.toString(),
//               },
//             ],
//           },
//         },
//         {
//           // baseURL: baseUrl,
//           headers: {
//             Authorization: `Bearer ${token}`,
//             // "Content-Type": "application/json"
//           },
//         }
//       );
//       return {
//         items: response.data,
//       };
//     }
//   } catch (e) {
//     throw new functions.https.HttpsError("internal", e.message);
//   }
// });
//
// exports.qontakGetRefreshToken = jakartaFn.https.onCall(
//   async (data, context) => {
//     try {
//       const client_id = functions.config().qontak.client_id;
//       const client_secret = functions.config().qontak.client_secret;
//
//       // console.log(data)
//       const response = await axios.post(
//         "/oauth/token",
//         {
//           refresh_token: data.refresh_token,
//           grant_type: "refresh_token",
//           client_id: client_id,
//           client_secret: client_secret,
//         },
//         {
//           baseURL: "https://service-chat.qontak.com/api/open/v1",
//           // headers: {
//           //     authorization: apiKey,
//           // },
//         }
//       );
//
//       return {
//         items: response.data,
//       };
//     } catch (e) {
//       throw new functions.https.HttpsError("internal", e.message);
//     }
//   }
// );

// WhatsApp via Qiscus. The name stays "qontakSendWAToSender" so every frontend
// caller (AddOrder, DialogSendWA, DialogAddKuitansi, DialogRedirectToWA) keeps
// working unchanged: same `type` values, same parameters, same error behaviour
// (throws on failure, so the frontend only marks a WA as sent when it was sent).
exports.qontakSendWAToSender = jakartaQiscusFn().https.onCall(
  async (data, context) => {
  await requireStaff(context);
    const requireFields = (...fields) => {
      if (fields.some((field) => !data?.[field])) {
        throw new functions.https.HttpsError(
          "invalid-argument",
          "argumen tidak lengkap"
        );
      }
    };

    try {
      let message;
      if (data?.type === "pembayaran") {
        requireFields("no", "name", "price", "link");
        message = {
          to: data.no,
          template: QISCUS_TEMPLATES.linkPembayaran,
          // "Total pembayaran Kamu adalah {{2}}" -> "Rp9.535.000"
          params: [data.name, formatRupiah(data.price), data.link],
        };
      } else if (data?.type === "resi_to_sender") {
        requireFields("no", "name", "receiver", "resi", "kurir");
        message = {
          to: data.no,
          template: QISCUS_TEMPLATES.resiPengirim,
          params: [data.name, data.receiver, data.resi, data.kurir],
        };
      } else if (data?.type === "resi_to_receiver") {
        requireFields("no", "name", "sender", "id", "resi", "kurir");
        message = {
          to: data.no,
          template: QISCUS_TEMPLATES.resiPenerima,
          params: [data.name, data.sender, data.id, data.resi, data.kurir],
        };
      } else if (data?.type === "dp") {
        requireFields("no", "name", "price");
        message = {
          to: data.no,
          template: QISCUS_TEMPLATES.pembayaranDiterima,
          // "senilai Rp.{{2}}" -> "9.535.000"
          params: [data.name, formatThousands(data.price)],
        };
      } else {
        throw new functions.https.HttpsError(
          "invalid-argument",
          `type tidak dikenal: ${data?.type}`
        );
      }

      const response = await sendQiscusTemplate(message);
      return { items: response };
    } catch (e) {
      if (e instanceof functions.https.HttpsError) throw e;
      console.error(`qontakSendWAToSender (${data?.type}) gagal:`, e.message);
      throw new functions.https.HttpsError("internal", e.message);
    }
  }
);
// exports.addMessage = functions.https.onCall((data, context) => {
//     // ...
// });

// exports.createInvoice = jakartaFn.https.onCall(async (data, context) => {
//     try {
//         if (!data.id) {
//             throw new functions.https.HttpsError("invalid-argument", "argumen tidak lengkap")
//         }
//         const firestore = admin.firestore()

//         const orderDoc = firestore.doc(`orders/${data.id}`);

//         const findOrder = await orderDoc.get();
//         const dataOrder = findOrder.data();
//         let product = []
//         let discount = dataOrder.additionalDiscount
//         dataOrder.orders.map((ord) =>
//             ord.products.map((prod) => {

//                 product.push({
//                     description: prod.nama,
//                     item_id: prod.sku,
//                     price: prod.price,
//                     quantity: prod.quantity
//                 })
//                 if (prod.discount > 0) {
//                     discount += prod.discount
//                 }
//             })
//         );

//         const apiKey = functions.config().server.key;

//         const response = await axios.post("https://api.sandbox.midtrans.com/v1/invoices", {
//             "order_id": dataOrder.midtransRes.order_id,
//             "invoice_number": dataOrder.midtransRes.transaction_id,
//             "due_date": `${dataOrder.midtransRes.expiry_time} +0700`,
//             "invoice_date": `${dataOrder.midtransRes.transaction_time} +0700`,
//             "customer_details": {
//                 "name": dataOrder.senderName,
//                 "email": dataOrder.email,
//                 "phone": dataOrder.senderPhone
//             },
//             "payment_type": 'payment_link',
//             "item_details": product,
//             "amount": {
//                 "discount": discount,
//                 "shipping": dataOrder.totalOngkir
//             }
//         }, {
//             headers: {
//                 'Accept': 'application/json',
//                 'Content-Type': 'application/json',
//                 'Authorization': `Basic ${apiKey}`
//             }
//         });

//         await orderDoc.set({
//             invoice: response.data
//         }, { merge: true })

//         return {

//             items: response.data
//         };
//     } catch (e) {

//         throw new functions.https.HttpsError("internal", e.message)
//     }

// });

// Set up Nodemailer (using Gmail example)

// Function to send reminder email
const sendReminderEmail = async (email, link, reminderType) => {
  const subject =
    reminderType === "H+1"
      ? "Payment Reminder (H+1)"
      : "Final Payment Reminder (H+5)";
  const text =
    reminderType === "H+1"
      ? `Hi ka!\n
Barangkali lupa Mica mau mengingatkan untuk melakukan pembayaran link berikut ya.\n\n

${link}\n\n

Maaf ganggu & Thank you!`
      : `Hi ka!\n
Mau info bahwa link pembayaran untuk order kaka akan expired. segera lakukan payment ya kalau jadi order.\n\n 

${link}\n\n

Thank you:) `;
};

// Cloud Function to check for H+1 and H+5 reminders (runs every day)
// exports.sendPaymentReminders = jakartaFn.pubsub
//   .schedule("every 24 hours")
//   .onRun(async () => {
//     const now = admin.firestore.Timestamp.now();

//     try {
//       const ordersSnapshot = await firestore
//         .collection("orders")
//         .where("paymentStatus", "==", "pending") // Check only pending payments
//         .get();

//       for (const doc of ordersSnapshot.docs) {
//         const orderData = doc.data();
//         const createdAt = orderData.createdAt?.toDate();
//         const currentDate = now.toDate();

//         // Log dates for debugging
//         console.log("createdAt:", createdAt);
//         console.log("currentDate:", currentDate);

//         const daysSinceCreation = Math.floor(
//           (currentDate - createdAt) / (1000 * 60 * 60 * 24)
//         );

//         // Log daysSinceCreation for debugging
//         console.log("daysSinceCreation:", daysSinceCreation);

//         // Qontak API configuration
//         const baseUrl = functions.config().qontak.baseurl;
//         const token = functions.config().qontak.token;
//         const channel = functions.config().qontak.channel;
//         const reminderH1 = functions.config().qontak.reminder.h1;
//         const reminderH5 = functions.config().qontak.reminder.h5;

//         // Log reminder flags for debugging
//         console.log("reminders.day1:", orderData?.reminders?.day1);
//         console.log("reminders.day5:", orderData?.reminders?.day5);

//         // H+1 Day Reminder
//         if (daysSinceCreation === 1 && !orderData?.reminders?.day1) {
//           console.log(`Sending H+1 reminder for order: ${doc.id}`);

//           try {
//             await axios.post(
//               baseUrl,
//               {
//                 to_number: orderData.senderPhone,
//                 to_name: orderData.senderName,
//                 message_template_id: reminderH1,
//                 channel_integration_id: channel,
//                 language: {
//                   code: "id",
//                 },
//                 parameters: {
//                   body: [
//                     {
//                       key: "1",
//                       value: "link",
//                       value_text: orderData?.midtrans?.redirect_url,
//                     },
//                   ],
//                 },
//               },
//               {
//                 headers: {
//                   Authorization: `Bearer ${token}`,
//                 },
//               }
//             );

//             // Mark reminder as sent
//             await doc.ref.update({ "reminders.day1": true });
//             console.log(`H+1 reminder sent for order: ${doc.id}`);
//           } catch (error) {
//             console.error(
//               `Error sending H+1 reminder for order: ${doc.id}`,
//               error
//             );
//           }
//         }

//         // H+5 Day Reminder
//         if (daysSinceCreation === 5 && !orderData?.reminders?.day5) {
//           console.log(`Sending H+5 reminder for order: ${doc.id}`);

//           try {
//             await axios.post(
//               baseUrl,
//               {
//                 to_number: orderData.senderPhone,
//                 to_name: orderData.senderName,
//                 message_template_id: reminderH5,
//                 channel_integration_id: channel,
//                 language: {
//                   code: "id",
//                 },
//                 parameters: {
//                   body: [
//                     {
//                       key: "1",
//                       value: "link",
//                       value_text: orderData?.midtrans?.redirect_url,
//                     },
//                   ],
//                 },
//               },
//               {
//                 headers: {
//                   Authorization: `Bearer ${token}`,
//                 },
//               }
//             );

//             // Mark reminder as sent
//             await doc.ref.update({ "reminders.day5": true });
//             console.log(`H+5 reminder sent for order: ${doc.id}`);
//           } catch (error) {
//             console.error(
//               `Error sending H+5 reminder for order: ${doc.id}`,
//               error
//             );
//           }
//         }

//         // Add a delay between processing orders
//         await new Promise((resolve) => setTimeout(resolve, 5000));
//       }

//       console.log("Payment reminders sent successfully.");
//     } catch (error) {
//       console.error("Error in sendPaymentReminders function:", error);
//     }
//   });


// Payment reminders (follow up), counted in hours from order.createdAt.
// Each reminder is sent at most once, and ONLY inside its own window:
//   H+1:  24 - <72  jam
//   H+3:  72 - <120 jam
//   H+5: 120 - <168 jam (link pembayaran berlaku 7 hari, PAYMENT_LINK_DAYS)
// A reminder whose window has already passed (e.g. WhatsApp was down) is
// skipped, never sent late, so an order gets at most one reminder per run and
// orders older than 168 jam (7 hari) never get any reminder.
// Runs every 30 minutes from 05:00 to 22:30 WIB only, so the schedule itself is
// the quiet time: nothing is sent between 22:30 and 05:00 WIB; reminders that
// become due overnight go out at 05:00 (still inside their window).
// `params` must match the template's variables exactly ({{1}}, {{2}}, ...).
// Returns null when the order lacks data the template needs (order is skipped).
// The link is Xendit's (order.payment.url) or, for older orders, Midtrans'.
const nameAndLink = (order) => [order.senderName, paymentUrl(order)];
// [lama] carramica_reminder_h5 (Utility) only had {{1}} = link:
// const linkOnly = (order) => [order.midtrans.redirect_url];
// carramica_reminder_h5_new: {{1}} nama, {{2}} nomor pesanan,
// {{3}} total ("Rp{{3}}" -> "Rp9.535.000"), {{4}} link
const finalReminderParams = (order, orderId) => {
  const total = Number(
    order.totalAfterDiskonDanOngkir ?? order.totalHargaProduk + order.totalOngkir
  );
  if (!Number.isFinite(total) || total <= 0) return null;
  return [
    order.senderName,
    order.invoice_id || orderId,
    formatThousands(total),
    paymentUrl(order),
  ];
};
const REMINDER_STAGES = [
  { label: "H+1", flag: "day1", fromHours: 24, toHours: 72, template: QISCUS_TEMPLATES.reminderH1, params: nameAndLink },
  { label: "H+3", flag: "day3", fromHours: 72, toHours: 120, template: QISCUS_TEMPLATES.reminderH3, params: nameAndLink },
  // [dimatikan] carramica_reminder_h5_update (Marketing) used nameAndLink.
  { label: "H+5", flag: "day5", fromHours: 120, toHours: 168, template: QISCUS_TEMPLATES.reminderH5, params: finalReminderParams },
];
// A customer never gets two reminders less than 24 jam apart. Normally the gap
// is 48 jam anyway (24 -> 72 -> 120); this only matters after an outage, when a
// reminder was sent late. A reminder whose window closes while waiting is
// skipped.
const MIN_HOURS_BETWEEN_REMINDERS = 24;
// Safety net against mass sending: at most this many reminders per run (every
// 30 minutes). Orders not reached are checked again in the next run.
const MAX_REMINDERS_PER_RUN = 50;

// Latest reminders.dayXSentAt of an order, or null when none was sent yet.
const lastReminderSentAt = (reminders) => {
  const times = REMINDER_STAGES.map((s) => reminders?.[`${s.flag}SentAt`]?.toDate?.())
    .filter((d) => d && !Number.isNaN(d.getTime()));
  return times.length ? new Date(Math.max(...times.map((d) => d.getTime()))) : null;
};

// [lama] jakartaFn.runWith(...) mengubah builder bersama jakartaFn, sehingga
// function yang didefinisikan sesudahnya ikut mendapat timeout/secret ini.
// exports.sendPaymentReminders = jakartaFn
//   .runWith({ timeoutSeconds: 300, secrets: QISCUS_SECRETS })
exports.sendPaymentReminders = jakartaQiscusFn({ timeoutSeconds: 300 })
  // [lama] .pubsub.schedule("every 24 hours")
  .pubsub.schedule("*/30 5-22 * * *")
  .timeZone("Asia/Jakarta")
  .onRun(async () => {
    const now = admin.firestore.Timestamp.now();
    const currentDate = now.toDate();

    // [QONTAK - dinonaktifkan, diganti Qiscus: sendQiscusTemplate di bawah]
    // const qontakConfig = functions.config().qontak;
    // const {
    //   baseurl: baseUrl,
    //   token,
    //   channel,
    //   reminder: {
    //     h1: reminderH1,
    //     h5: reminderH5,
    //   },
    // } = qontakConfig;
    // ...
    // await axios.post(
    //   baseUrl,
    //   {
    //     to_number: orderData.senderPhone,
    //     to_name: orderData.senderName,
    //     message_template_id: reminderH1, // atau reminderH5
    //     channel_integration_id: channel,
    //     language: { code: "id" },
    //     parameters: {
    //       body: [
    //         {
    //           key: "1",
    //           value: "link",
    //           value_text: orderData.midtrans.redirect_url,
    //         },
    //       ],
    //     },
    //   },
    //   {
    //     headers: {
    //       Authorization: `Bearer ${token}`,
    //     },
    //     timeout: 15000,
    //   }
    // );

    console.log("Starting sendPaymentReminders");

    try {
      const ordersSnapshot = await firestore
        .collection("orders")
        .where("paymentStatus", "==", "pending")
        .get();

      console.log(
        `Found ${ordersSnapshot.size} pending orders`
      );

      let sentCount = 0;
      let skippedCount = 0;
      let errorCount = 0;

      for (const doc of ordersSnapshot.docs) {
        if (sentCount >= MAX_REMINDERS_PER_RUN) {
          console.error(
            `Batas ${MAX_REMINDERS_PER_RUN} reminder per run tercapai, ` +
              "order lainnya dicek lagi di run berikutnya"
          );
          break;
        }

        const orderData = doc.data();

        try {
          // Validate creation date
          const createdAt = orderData.createdAt?.toDate?.();

          if (!createdAt || Number.isNaN(createdAt.getTime())) {
            console.warn(
              `Skipping order ${doc.id}: invalid createdAt`
            );
            skippedCount++;
            continue;
          }

          const hoursSinceCreation =
            (currentDate.getTime() - createdAt.getTime()) / (1000 * 60 * 60);
          const age = `${hoursSinceCreation.toFixed(1)} jam`;

          // The one reminder whose window contains this order's age.
          // None -> younger than 24 jam or older than 168 jam: send nothing.
          const stage = REMINDER_STAGES.find(
            (s) => hoursSinceCreation >= s.fromHours && hoursSinceCreation < s.toHours
          );
          if (!stage) {
            skippedCount++;
            continue;
          }

          const reminders = orderData.reminders || {};
          if (reminders[stage.flag]) {
            skippedCount++; // this reminder was already sent
            continue;
          }

          // Wait until 24 jam after the previous reminder
          const lastSentAt = lastReminderSentAt(reminders);
          if (
            lastSentAt &&
            currentDate.getTime() - lastSentAt.getTime() <
              MIN_HOURS_BETWEEN_REMINDERS * 60 * 60 * 1000
          ) {
            skippedCount++;
            continue;
          }

          // Validate required recipient and payment link
          if (
            !orderData.senderPhone ||
            !orderData.senderName ||
            !paymentUrl(orderData)
          ) {
            console.warn(
              `Skipping order ${doc.id}: missing phone, name, or payment URL`
            );
            skippedCount++;
            continue;
          }

          // A Xendit link that has expired or was canceled can no longer be paid
          if (
            isPaymentLinkExpired(orderData, currentDate) ||
            ["EXPIRED", "CANCELED"].includes(orderData.payment?.status)
          ) {
            console.warn(`Skipping order ${doc.id}: link pembayaran sudah tidak berlaku`);
            skippedCount++;
            continue;
          }

          const params = stage.params(orderData, doc.id);
          if (!params) {
            console.warn(
              `Skipping ${stage.label} for order ${doc.id}: data template tidak lengkap (mis. total)`
            );
            skippedCount++;
            continue;
          }

          console.log(`Sending ${stage.label} reminder: ${doc.id} (umur ${age})`);

          await sendQiscusTemplate({
            to: orderData.senderPhone,
            template: stage.template,
            params,
          });

          await doc.ref.update({
            [`reminders.${stage.flag}`]: true,
            [`reminders.${stage.flag}SentAt`]:
              admin.firestore.FieldValue.serverTimestamp(),
          });

          sentCount++;
          console.log(`${stage.label} sent successfully: ${doc.id}`);
        } catch (error) {
          errorCount++;
          console.error(`Reminder error for order ${doc.id}:`, {
            message: error.message,
            status: error.response?.status,
            response: error.response?.data,
          });
        }
      }

      console.log("sendPaymentReminders completed", {
        totalOrders: ordersSnapshot.size,
        sentCount,
        skippedCount,
        errorCount,
      });
    } catch (error) {
      console.error("sendPaymentReminders failed:", error);
      throw error;
    }
  });


// API untuk carramica.com (API key) + halaman "Integrasi API" di ERM
const { ermApi, integrasiApiAdmin } = require("./src/api/ermApi");
exports.ermApi = ermApi;
exports.integrasiApiAdmin = integrasiApiAdmin;
