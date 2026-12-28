// Hanya akun ini yang melihat menu "Integrasi API".
// Server (Cloud Function integrasiApiAdmin) juga memeriksa email yang sama.
export const INTEGRASI_API_OWNER = "carramicadev@gmail.com";

export const API_BASE_URLS = {
  test: "https://asia-southeast2-charamica-8bb03.cloudfunctions.net/ermApi",
  live: "https://asia-southeast2-carramica-prod.cloudfunctions.net/ermApi",
};

export const API_SCOPES = [
  { value: "products:read", label: "Baca produk" },
  { value: "orders:write", label: "Buat order" },
  { value: "orders:read", label: "Cek status order" },
];
