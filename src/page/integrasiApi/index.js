import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Form, Modal, Spinner, Tab, Table, Tabs } from "react-bootstrap";
import { Clipboard, Download, KeyFill, Plus, Trash } from "react-bootstrap-icons";
import { httpsCallable } from "firebase/functions";
import { useSnackbar } from "notistack";
import Layout from "../../components/Layout";
import { functions } from "../../FirebaseFrovider";
import { useAuth } from "../../AuthContext";
import { API_SCOPES, INTEGRASI_API_OWNER } from "./constants";
import { buildApiDocs } from "./apiDocs";
import MarkdownView from "./MarkdownView";

const callAdmin = (data) => httpsCallable(functions, "integrasiApiAdmin")(data).then((r) => r.data);

const formatDate = (iso) =>
  iso
    ? new Date(iso).toLocaleString("id-ID", {
        timeZone: "Asia/Jakarta",
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "-";

const copyText = async (text) => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (e) {
    const area = document.createElement("textarea");
    area.value = text;
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  }
};

const cardStyle = { padding: 24, marginBottom: 20, borderRadius: 12, border: "none" };

export default function IntegrasiApi() {
  const { currentUser } = useAuth();
  const { enqueueSnackbar } = useSnackbar();
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);

  const [keyName, setKeyName] = useState("");
  const [keyScopes, setKeyScopes] = useState(API_SCOPES.map((s) => s.value));
  const [newKey, setNewKey] = useState(null);

  const [whitelist, setWhitelist] = useState([]);
  const [whitelistDirty, setWhitelistDirty] = useState(false);

  const isOwner = currentUser?.email === INTEGRASI_API_OWNER;

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const data = await callAdmin({ action: "overview" });
      setOverview(data);
      setWhitelist(data.waWhitelist || []);
      setWhitelistDirty(false);
    } catch (e) {
      setLoadError(
        e?.code === "functions/not-found"
          ? "Function integrasiApiAdmin belum di-deploy ke project ini."
          : e?.message || "Gagal memuat data"
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOwner) load();
    else setLoading(false);
  }, [isOwner, load]);

  const docs = useMemo(
    () =>
      buildApiDocs({
        limits: overview?.limits,
        maxAutoDiscountPercent: overview?.maxAutoDiscountPercent,
      }),
    [overview]
  );

  if (!isOwner) {
    return (
      <Layout>
        <div className="container">
          <Alert variant="danger" style={{ marginTop: 20 }}>
            Halaman ini hanya untuk akun pemilik.
          </Alert>
        </div>
      </Layout>
    );
  }

  const isLive = overview?.env === "live";

  const handleCreateKey = async (e) => {
    e.preventDefault();
    if (!keyName.trim()) {
      enqueueSnackbar("Isi nama key dulu, mis. 'Website carramica.com'", { variant: "warning" });
      return;
    }
    setBusy(true);
    try {
      const result = await callAdmin({ action: "createKey", name: keyName.trim(), scopes: keyScopes });
      setNewKey(result);
      setKeyName("");
      await load();
    } catch (err) {
      enqueueSnackbar(err?.message || "Gagal membuat key", { variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (key) => {
    if (
      !window.confirm(
        `Cabut key "${key.name}" (${key.prefix}…${key.last4})?\n\nWebsite yang memakai key ini akan langsung ditolak (401). Tidak bisa dibatalkan.`
      )
    )
      return;
    setBusy(true);
    try {
      await callAdmin({ action: "revokeKey", id: key.id });
      enqueueSnackbar("Key dicabut", { variant: "success" });
      await load();
    } catch (err) {
      enqueueSnackbar(err?.message || "Gagal mencabut key", { variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  const updateWhitelist = (index, field, value) => {
    setWhitelist((list) => list.map((item, i) => (i === index ? { ...item, [field]: value } : item)));
    setWhitelistDirty(true);
  };

  const handleSaveWhitelist = async () => {
    setBusy(true);
    try {
      const rows = whitelist.filter((w) => String(w.number || "").trim());
      const result = await callAdmin({ action: "saveWhitelist", numbers: rows });
      setWhitelist(result.waWhitelist);
      setWhitelistDirty(false);
      enqueueSnackbar("Whitelist WhatsApp testing disimpan", { variant: "success" });
    } catch (err) {
      enqueueSnackbar(err?.message || "Gagal menyimpan whitelist", { variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  const handleCopyDocs = async () => {
    const ok = await copyText(docs);
    enqueueSnackbar(ok ? "Dokumentasi disalin. Tempel ke Claude." : "Gagal menyalin", {
      variant: ok ? "success" : "error",
    });
  };

  const handleDownloadDocs = () => {
    const blob = new Blob([docs], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "erm-api-docs.md";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Layout>
      <div className="container">
        <div style={{ margin: "20px 0 24px", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <div>
            <h2 style={{ fontWeight: "bold", marginBottom: 4 }}>Integrasi API</h2>
            <p style={{ color: "#888", margin: 0, fontSize: 14 }}>
              API key untuk carramica.com dan dokumentasi cara memakainya
            </p>
          </div>
          {overview && (
            <Badge bg={isLive ? "success" : "warning"} text={isLive ? undefined : "dark"} style={{ fontSize: 13 }}>
              {isLive ? "LIVE" : "TEST"} · {overview.projectId}
            </Badge>
          )}
        </div>

        <Tabs defaultActiveKey="keys" className="mb-3">
          <Tab eventKey="keys" title="API Key">
            {loading && (
              <div style={{ padding: 40, textAlign: "center" }}>
                <Spinner animation="border" />
              </div>
            )}
            {!loading && loadError && (
              <Alert variant="danger">
                {loadError}{" "}
                <Button size="sm" variant="outline-danger" onClick={load}>
                  Coba lagi
                </Button>
              </Alert>
            )}
            {!loading && overview && (
              <>
                <div className="card shadow-sm" style={cardStyle}>
                  <h5 style={{ fontWeight: "bold" }}>Lingkungan</h5>
                  <p style={{ fontSize: 14, marginBottom: 8 }}>
                    {isLive ? (
                      <>
                        Ini ERM <strong>production</strong>. Key dari halaman ini (<code>erm_live_</code>) membuat order dan
                        link Midtrans <strong>sungguhan</strong> dan mengirim WhatsApp ke pembeli.
                      </>
                    ) : (
                      <>
                        Ini ERM <strong>testing</strong>. Key dari halaman ini (<code>erm_test_</code>) memakai Midtrans
                        sandbox, dan WhatsApp hanya dikirim ke nomor di whitelist di bawah.
                      </>
                    )}
                  </p>
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <span style={{ fontSize: 13, color: "#666" }}>Base URL:</span>
                    <code style={{ fontSize: 13 }}>{overview.baseUrl}</code>
                    <Button
                      size="sm"
                      variant="outline-secondary"
                      onClick={async () => enqueueSnackbar((await copyText(overview.baseUrl)) ? "Disalin" : "Gagal menyalin")}
                    >
                      <Clipboard size={12} />
                    </Button>
                  </div>
                </div>

                <div className="card shadow-sm" style={cardStyle}>
                  <h5 style={{ fontWeight: "bold" }}>Buat API Key</h5>
                  <Form onSubmit={handleCreateKey}>
                    <div className="row g-3 align-items-end">
                      <div className="col-md-5">
                        <Form.Label style={{ fontSize: 14 }}>Nama key</Form.Label>
                        <Form.Control
                          value={keyName}
                          maxLength={60}
                          placeholder="mis. Website carramica.com"
                          onChange={(e) => setKeyName(e.target.value)}
                        />
                      </div>
                      <div className="col-md-5">
                        <Form.Label style={{ fontSize: 14 }}>Izin</Form.Label>
                        <div>
                          {API_SCOPES.map((s) => (
                            <Form.Check
                              inline
                              key={s.value}
                              id={`scope-${s.value}`}
                              label={s.label}
                              checked={keyScopes.includes(s.value)}
                              onChange={(e) =>
                                setKeyScopes((list) =>
                                  e.target.checked ? [...list, s.value] : list.filter((x) => x !== s.value)
                                )
                              }
                            />
                          ))}
                        </div>
                      </div>
                      <div className="col-md-2">
                        <Button type="submit" disabled={busy || !keyScopes.length} style={{ width: "100%" }}>
                          <KeyFill size={14} /> Buat
                        </Button>
                      </div>
                    </div>
                  </Form>

                  <h6 style={{ fontWeight: "bold", marginTop: 24 }}>Daftar key</h6>
                  <div className="table-responsive">
                    <Table size="sm" hover style={{ fontSize: 13 }}>
                      <thead className="table-light">
                        <tr>
                          <th>Nama</th>
                          <th>Key</th>
                          <th>Izin</th>
                          <th>Status</th>
                          <th>Dibuat</th>
                          <th>Terakhir dipakai</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {overview.keys.length === 0 && (
                          <tr>
                            <td colSpan={7} style={{ color: "#888" }}>
                              Belum ada key.
                            </td>
                          </tr>
                        )}
                        {overview.keys.map((k) => (
                          <tr key={k.id}>
                            <td>{k.name}</td>
                            <td>
                              <code>
                                {k.prefix}…{k.last4}
                              </code>
                            </td>
                            <td>{k.scopes.join(", ")}</td>
                            <td>
                              {k.status === "active" ? (
                                <Badge bg="success">aktif</Badge>
                              ) : (
                                <Badge bg="secondary">dicabut {formatDate(k.revokedAt)}</Badge>
                              )}
                            </td>
                            <td>{formatDate(k.createdAt)}</td>
                            <td>{formatDate(k.lastUsedAt)}</td>
                            <td>
                              {k.status === "active" && (
                                <Button size="sm" variant="outline-danger" disabled={busy} onClick={() => handleRevoke(k)}>
                                  Cabut
                                </Button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  </div>
                </div>

                {!isLive && (
                  <div className="card shadow-sm" style={cardStyle}>
                    <h5 style={{ fontWeight: "bold" }}>Nomor WhatsApp Testing</h5>
                    <p style={{ fontSize: 14, color: "#555" }}>
                      Di ERM testing, <strong>semua</strong> WhatsApp (link pembayaran, reminder, resi) hanya dikirim ke nomor
                      ini. Nomor lain dilewati. Di production daftar ini tidak dipakai.
                      {whitelist.length === 0 && (
                        <strong style={{ color: "#b02a37" }}>
                          {" "}Daftar masih kosong: saat ini tidak ada WhatsApp yang dikirim di testing.
                        </strong>
                      )}
                    </p>
                    {whitelist.map((w, i) => (
                      <div key={i} className="row g-2 mb-2">
                        <div className="col-md-4">
                          <Form.Control
                            value={w.number}
                            placeholder="628xxxxxxxxxx"
                            onChange={(e) => updateWhitelist(i, "number", e.target.value)}
                          />
                        </div>
                        <div className="col-md-4">
                          <Form.Control
                            value={w.name || ""}
                            placeholder="Nama"
                            onChange={(e) => updateWhitelist(i, "name", e.target.value)}
                          />
                        </div>
                        <div className="col-md-1">
                          <Button
                            variant="outline-danger"
                            onClick={() => {
                              setWhitelist((list) => list.filter((_, j) => j !== i));
                              setWhitelistDirty(true);
                            }}
                          >
                            <Trash size={14} />
                          </Button>
                        </div>
                      </div>
                    ))}
                    <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                      <Button
                        variant="outline-secondary"
                        size="sm"
                        onClick={() => {
                          setWhitelist((list) => [...list, { number: "", name: "" }]);
                          setWhitelistDirty(true);
                        }}
                      >
                        <Plus size={14} /> Tambah nomor
                      </Button>
                      <Button size="sm" disabled={busy || !whitelistDirty} onClick={handleSaveWhitelist}>
                        Simpan whitelist
                      </Button>
                    </div>
                  </div>
                )}

                <div className="card shadow-sm" style={cardStyle}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <h5 style={{ fontWeight: "bold", margin: 0 }}>Log request terakhir</h5>
                    <Button size="sm" variant="outline-secondary" onClick={load} disabled={loading}>
                      Muat ulang
                    </Button>
                  </div>
                  <p style={{ fontSize: 13, color: "#888" }}>50 request terakhir. Tanpa data pribadi pembeli.</p>
                  <div className="table-responsive">
                    <Table size="sm" style={{ fontSize: 12.5 }}>
                      <thead className="table-light">
                        <tr>
                          <th>Waktu (WIB)</th>
                          <th>Endpoint</th>
                          <th>Status</th>
                          <th>Kode</th>
                          <th>Key</th>
                          <th>Order</th>
                          <th>ms</th>
                        </tr>
                      </thead>
                      <tbody>
                        {overview.logs.length === 0 && (
                          <tr>
                            <td colSpan={7} style={{ color: "#888" }}>
                              Belum ada request.
                            </td>
                          </tr>
                        )}
                        {overview.logs.map((l) => (
                          <tr key={l.id}>
                            <td>{formatDate(l.at)}</td>
                            <td>
                              <code>{l.route === "unknown" ? `${l.method} ?` : l.route}</code>
                            </td>
                            <td>
                              <Badge bg={l.status < 300 ? "success" : l.status < 500 ? "warning" : "danger"} text={l.status >= 300 && l.status < 500 ? "dark" : undefined}>
                                {l.status}
                              </Badge>
                            </td>
                            <td>{l.code || ""}</td>
                            <td>{l.keyPrefix ? <code>{l.keyPrefix}…</code> : "-"}</td>
                            <td>{l.orderId || ""}</td>
                            <td>{l.ms}</td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  </div>
                </div>
              </>
            )}
          </Tab>

          <Tab eventKey="docs" title="Dokumentasi">
            <div className="card shadow-sm" style={cardStyle}>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
                <Button onClick={handleCopyDocs}>
                  <Clipboard size={14} /> Salin untuk Claude
                </Button>
                <Button variant="outline-secondary" onClick={handleDownloadDocs}>
                  <Download size={14} /> Unduh .md
                </Button>
              </div>
              <Alert variant="info" style={{ fontSize: 13 }}>
                Tombol <strong>Salin untuk Claude</strong> menyalin seluruh dokumentasi dalam format Markdown. Tempel ke
                Claude bersama permintaan, mis. <em>"Hubungkan checkout carramica.com ke API ERM sesuai dokumen ini"</em>.
                Dokumentasi tidak berisi API key. Berikan key lewat secret server (<code>ERM_API_KEY</code>), jangan
                ditempel ke chat.
              </Alert>
              <MarkdownView markdown={docs} />
            </div>
          </Tab>
        </Tabs>

        <Modal show={!!newKey} backdrop="static" onHide={() => setNewKey(null)} size="lg">
          <Modal.Header closeButton>
            <Modal.Title>API key baru</Modal.Title>
          </Modal.Header>
          <Modal.Body>
            <Alert variant="warning" style={{ fontSize: 14 }}>
              Salin sekarang. Key ini <strong>hanya ditampilkan sekali</strong>; ERM hanya menyimpan sidik jarinya. Jika
              hilang, cabut dan buat key baru.
            </Alert>
            <div
              style={{
                background: "#f1f3f5",
                padding: 12,
                borderRadius: 8,
                fontFamily: "monospace",
                wordBreak: "break-all",
                fontSize: 14,
              }}
            >
              {newKey?.key}
            </div>
            <p style={{ fontSize: 13, color: "#666", marginTop: 12, marginBottom: 0 }}>
              Simpan sebagai secret di server website: <code>ERM_API_KEY</code> = key di atas,{" "}
              <code>ERM_API_BASE_URL</code> = <code>{newKey?.baseUrl}</code>. Jangan simpan di kode frontend atau git.
            </p>
          </Modal.Body>
          <Modal.Footer>
            <Button
              variant="primary"
              onClick={async () => enqueueSnackbar((await copyText(newKey?.key || "")) ? "Key disalin" : "Gagal menyalin")}
            >
              <Clipboard size={14} /> Salin key
            </Button>
            <Button variant="secondary" onClick={() => setNewKey(null)}>
              Sudah saya simpan
            </Button>
          </Modal.Footer>
        </Modal>
      </div>
    </Layout>
  );
}
