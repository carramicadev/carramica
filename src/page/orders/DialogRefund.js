import { useEffect, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import Button from "react-bootstrap/Button";
import Modal from "react-bootstrap/Modal";
import { Form } from "react-bootstrap";
import { useSnackbar } from "notistack";
import { firestore, functions } from "../../FirebaseFrovider";
import { currency } from "../../formatter";

// Refund of a paid order. ERM records it and puts back stock / revenue
// counters (backend: refundOrder). The money itself is returned outside ERM.
const providerText = (order) => {
  if (order?.payment?.provider === "xendit") return "Xendit";
  if (order?.midtrans || order?.midtransRes) return "Midtrans";
  if (order?.kuitansi?.length) return "Kuitansi (pembayaran manual)";
  return "-";
};

export default function DialogRefund({ show, handleClose, onDone }) {
  const id = show?.id;
  const { enqueueSnackbar } = useSnackbar();
  const [order, setOrder] = useState(null);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!show?.open || !id) return;
    setOrder(null);
    setNote("");
    getDoc(doc(firestore, "orders", id)).then((snap) => {
      const data = snap.exists() ? snap.data() : null;
      setOrder(data);
      setAmount(String(Number(data?.totalAfterDiskonDanOngkir) || ""));
    });
  }, [show?.open, id]);

  const total = Number(order?.totalAfterDiskonDanOngkir) || 0;
  const subOrders = order?.orders || [];
  const shipped = subOrders.filter(
    (s) => s?.resi || ["sent", "cancel", "refund"].includes(s?.orderStatus)
  );
  const amountNum = Math.round(Number(amount));
  const valid =
    order?.paymentStatus === "settlement" &&
    amountNum > 0 &&
    amountNum <= total &&
    note.trim().length >= 5;

  const handleSave = async () => {
    if (!valid) return;
    setSaving(true);
    try {
      const refundOrder = httpsCallable(functions, "refundOrder");
      const { data } = await refundOrder({ id, amount: amountNum, note: note.trim() });
      const stockText = data?.stockReturned?.length
        ? `, stok ${data.stockReturned.length} produk dikembalikan`
        : "";
      enqueueSnackbar(`Refund ${id} tercatat${stockText}.`, { variant: "success" });
      onDone?.();
      handleClose();
    } catch (e) {
      enqueueSnackbar(`Refund gagal: ${e.message}`, { variant: "error" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal show={!!show?.open} onHide={handleClose} backdrop="static" keyboard={!saving}>
      <Modal.Header closeButton={!saving}>
        <Modal.Title>Refund {id}</Modal.Title>
      </Modal.Header>
      <Modal.Body>
        {!order ? (
          <p>Memuat order...</p>
        ) : order.paymentStatus !== "settlement" ? (
          <p>
            Order ini berstatus <b>{order.paymentStatus}</b>, hanya order lunas yang bisa di-refund.
          </p>
        ) : (
          <>
            <p style={{ fontSize: 14 }}>
              Pembeli: <b>{order.senderName}</b>
              <br />
              Total dibayar: <b>{currency(total)}</b> lewat <b>{providerText(order)}</b>
            </p>
            <div
              style={{
                fontSize: 13,
                background: "#fff7e6",
                border: "1px solid #f0d9a8",
                borderRadius: 6,
                padding: "8px 10px",
                marginBottom: 12,
              }}
            >
              ERM hanya <b>mencatat</b> refund. Uang dikembalikan di luar ERM: kartu kredit / e-wallet lewat
              dashboard Xendit, virtual account / Alfamart / Indomaret lewat transfer bank.
              <br />
              Stok produk yang belum dikirim akan dikembalikan, omzet dikurangi.
              {shipped.length > 0 && (
                <>
                  <br />
                  <b>{shipped.length} penerima sudah dikirim / dibatalkan</b>: stoknya tidak dikembalikan.
                </>
              )}
            </div>
            <Form.Group className="mb-3">
              <Form.Label>Jumlah dikembalikan (Rp)</Form.Label>
              <Form.Control
                type="number"
                min={1}
                max={total}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                disabled={saving}
              />
              {amountNum > total && <Form.Text className="text-danger">Maksimal {currency(total)}</Form.Text>}
            </Form.Group>
            <Form.Group>
              <Form.Label>Catatan (wajib)</Form.Label>
              <Form.Control
                as="textarea"
                rows={3}
                maxLength={500}
                placeholder="mis. ditransfer ke BCA 123xxx a.n. Budi tgl 12/12, alasan: stok habis"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                disabled={saving}
              />
            </Form.Group>
          </>
        )}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="secondary" onClick={handleClose} disabled={saving}>
          Batal
        </Button>
        <Button variant="danger" onClick={handleSave} disabled={!valid || saving}>
          {saving ? "Menyimpan..." : "Catat Refund"}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
