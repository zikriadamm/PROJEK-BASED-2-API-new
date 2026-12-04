# Untad Field Research & Travel Expense API

API untuk mencatat kegiatan riset lapangan dan pengeluaran perjalanan dinas di lingkungan Fakultas Teknik Universitas Tadulako. Proyek ini dibuat oleh Kelompok 2 TIC sebagai Proyek Akhir Rekayasa API (Sub-CPMK 5).

Server dibangun memakai modul bawaan Node.js (`node:http`) tanpa framework web, dengan satu dependensi tambahan yaitu `graphql`. Data disimpan dalam file JSON di folder `data/`, sementara kurs mata uang dan cuaca diambil dari ExchangeRate-API dan Open-Meteo (otomatis beralih ke data fallback jika koneksi internet terputus atau timeout).

## Tech Stack

| Lapisan | Teknologi yang Dipakai |
| :--- | :--- |
| Runtime & Server | Node.js 20+ (`node:http`, `node:fs`, `node:path`, `node:crypto`, tanpa framework web) |
| Gaya API | REST API (`/v1` legacy RFC 8594 & `/v2` berelasi) dan GraphQL (`graphql` `^16.15.0`) |
| Penyimpanan | File JSON lokal (`data/*.json`) dengan penulisan atomik & lock per-file |
| Keamanan | API Key (`x-api-key`), hash password `scrypt`, token HMAC-SHA256 (`HS256`), RBAC (`admin`, `mahasiswa`) |
| Public API Eksternal | ExchangeRate-API (konversi kurs ke IDR) dan Open-Meteo (cuaca lokasi) dengan cache 5 menit & fallback offline |
| Web Dashboard | HTML5, CSS3, Vanilla JavaScript (`public/`), GSAP `3.12.7` (CDN), Google Fonts (`Plus Jakarta Sans`, `Instrument Serif`) |
| Client CLI | Node.js `readline/promises` & `fetch` bawaan (`client.js`) |
| Dokumentasi & Testing | OpenAPI 3.0.3 (`openapi.yaml`), Postman Collection Runner (`postman/`), `node --test` (46 test case) |

## Prasyarat

- Node.js versi 20 atau lebih baru (diuji pada Node.js v24)
- npm

## Instalasi dan Menjalankan Server

```bash
git clone https://github.com/zikriadamm/Project-API-Based.git
cd Project-API-Based
npm install
```

Salin template konfigurasi ke `.env`:

```powershell
# Windows PowerShell
Copy-Item .env.example .env
```

```bash
# macOS / Linux / Git Bash
cp .env.example .env
```

### Menjalankan Backend (API Server)

Backend dan file statis frontend dilayani oleh satu server Node.js (`server.js`), jadi tidak perlu menjalankan server terpisah atau langkah build.

```bash
npm start
```

Saat terminal menampilkan `[Server Aktif] http://localhost:3000` dengan seluruh modul berstatus `ACTIVE`, backend sudah siap menerima request:

- `http://localhost:3000/api` untuk mengecek status server dan modul aktif
- `http://localhost:3000/v2/*` dan `/v1/*` untuk endpoint REST API
- `http://localhost:3000/graphql` untuk endpoint GraphQL
- `http://localhost:3000/openapi.yaml` untuk file spesifikasi OpenAPI 3.0.3

Jika ingin mencoba API lewat terminal, buka terminal kedua lalu jalankan `npm run client`.

### Menjalankan Frontend (Web Dashboard)

Frontend (`public/index.html`, `public/style.css`, `public/app.js`) otomatis aktif begitu backend dijalankan lewat `npm start`.

1. Pastikan `npm start` masih berjalan di terminal.
2. Buka `http://localhost:3000/` di browser.
3. Masukkan nilai `API_KEY` yang sesuai dengan file `.env` pada kolom `x-api-key` di pojok kanan atas (default template: `ganti-dengan-api-key-anda`), lalu tekan Enter.
4. Buka menu **Keamanan** di sidebar dan login memakai akun `admin` (`admin123`) atau `mahasiswa` (`mhs123`) untuk mencoba fitur tambah, ubah, dan hapus data.

Catatan: jangan membuka `public/index.html` langsung lewat `file://` karena browser akan memblokir pemanggilan API ke `http://localhost:3000`.

## Konfigurasi `.env`

| Variabel | Nilai Default di `.env.example` | Keterangan |
| :--- | :--- | :--- |
| `PORT` | `3000` | Port server HTTP |
| `API_KEY` | `ganti-dengan-api-key-anda` | Nilai yang wajib dikirim pada header `x-api-key` |
| `JWT_SECRET` | `ganti-dengan-rahasia-jwt-minimal-32-karakter` | Kunci rahasia untuk menandatangani token HMAC-SHA256 |
| `NODE_ENV` | `development` | Mode lingkungan aplikasi |

Jangan commit file `.env` ke repositori. Jika kamu mengganti `API_KEY` di `.env`, samakan juga nilainya pada header request, Web Dashboard, dan environment Postman.

## Akun Bawaan

Data akun tersimpan di `data/users.json` dengan password yang di-hash memakai `scrypt`.

| Username | Password | Role | Hak Akses |
| :--- | :--- | :--- | :--- |
| `admin` | `admin123` | `admin` | Akses penuh semua endpoint REST dan mutation GraphQL |
| `mahasiswa` | `mhs123` | `mahasiswa` | Melihat data, menambah dan mengubah pengeluaran; mendapat `403` saat mengubah kegiatan atau menghapus pengeluaran |

## Contoh Pemakaian Cepat

Semua endpoint di bawah `/v1`, `/v2`, dan `/graphql` memerlukan header `x-api-key`. Endpoint yang mengubah atau membaca data terproteksi juga memerlukan header `Authorization: Bearer <token>`.

### 1. Login untuk mendapatkan token

```bash
curl -X POST http://localhost:3000/v2/auth/login \
  -H "Content-Type: application/json" \
  -H "x-api-key: ganti-dengan-api-key-anda" \
  -d "{\"username\":\"admin\",\"password\":\"admin123\"}"
```

Salin nilai `token` dari respons untuk endpoint yang membutuhkan autentikasi (`POST`, `PUT`, `DELETE`, dan mutation GraphQL).

### 2. Melihat daftar kegiatan riset

```bash
curl http://localhost:3000/v2/activities \
  -H "x-api-key: ganti-dengan-api-key-anda"
```

Setiap kegiatan sudah dilengkapi ringkasan keuangan dan prakiraan cuaca dari Open-Meteo.

### 3. Menambahkan pengeluaran baru

Pada versi v2, setiap pengeluaran wajib terhubung ke kegiatan yang valid melalui `activityId`. Kategori yang diterima: `akomodasi`, `transportasi`, `konsumsi`, `belanja`, `hiburan`, `lainnya`.

```bash
curl -X POST http://localhost:3000/v2/expenses \
  -H "Content-Type: application/json" \
  -H "x-api-key: ganti-dengan-api-key-anda" \
  -H "Authorization: Bearer <TOKEN>" \
  -d "{\"activityId\":1,\"title\":\"Sewa kendaraan survei Palu-Donggala\",\"category\":\"transportasi\",\"amount\":450000,\"currency\":\"IDR\",\"date\":\"2026-05-10\"}"
```

Jika `currency` diisi mata uang asing (`USD`, `JPY`, `EUR`, `SGD`, `MYR`, `GBP`, atau `AUD`), server otomatis mengonversinya ke `IDR` memakai ExchangeRate-API.

### 4. Query melalui GraphQL

```bash
curl -X POST http://localhost:3000/graphql \
  -H "Content-Type: application/json" \
  -H "x-api-key: ganti-dengan-api-key-anda" \
  -d "{\"query\":\"{ activities { id title location currentWeather { condition temperature } expenses { id title cost { formattedIDR } } } }\"}"
```

*(Untuk mutation seperti `createExpense` atau `deleteExpense`, tambahkan header `Authorization: Bearer <TOKEN>`.)*

### 5. Mengecek endpoint legacy v1

```bash
curl -i http://localhost:3000/v1/expenses \
  -H "x-api-key: ganti-dengan-api-key-anda"
```

Endpoint `/v1` hanya menerima `GET` dan menyertakan header `Deprecation`, `Sunset`, serta `Link` menuju `/v2/expenses`. Metode selain `GET` mengembalikan status `410 Gone`.

## Daftar Endpoint

| Method | Path | Akses | Fungsi |
| :--- | :--- | :--- | :--- |
| `GET` | `/` | Publik | Web Dashboard |
| `GET` | `/api` | Publik | Ringkasan server dan status modul |
| `GET` | `/openapi.yaml` | Publik | Spesifikasi OpenAPI 3.0.3 |
| `POST` | `/v2/auth/login` | API Key | Login dan menghasilkan token Bearer |
| `POST` | `/v2/auth/logout` | API Key + Token | Mencabut token aktif |
| `GET` | `/v2/auth/me` | API Key + Token | Menampilkan profil pengguna aktif |
| `GET` | `/v2/activities` | API Key | Daftar kegiatan (mendukung filter `?status=ACTIVE`) |
| `GET` | `/v2/activities/:id` | API Key | Detail kegiatan beserta pengeluaran terkait |
| `POST` | `/v2/activities` | `admin` | Membuat kegiatan baru |
| `PUT` | `/v2/activities/:id` | `admin` | Memperbarui data kegiatan |
| `DELETE` | `/v2/activities/:id` | `admin` | Menghapus kegiatan (`409` jika masih memiliki pengeluaran) |
| `GET` | `/v2/expenses` | API Key | Daftar pengeluaran (mendukung `?activityId=`) |
| `GET` | `/v2/expenses/summary` | API Key | Ringkasan anggaran, rekap kategori, dan cuaca Untad |
| `GET` | `/v2/expenses/:id` | API Key | Detail satu pengeluaran |
| `POST` | `/v2/expenses` | `admin`, `mahasiswa` | Menambah pengeluaran (wajib `activityId`) |
| `PUT` | `/v2/expenses/:id` | `admin`, `mahasiswa` | Memperbarui pengeluaran |
| `DELETE` | `/v2/expenses/:id` | `admin` | Menghapus pengeluaran |
| `GET` | `/v1/expenses` | API Key | Daftar pengeluaran format lama (deprecated) |
| `GET` | `/v1/expenses/:id` | API Key | Detail pengeluaran format lama (deprecated) |
| `POST` | `/graphql` | API Key (+ Token untuk mutation) | Query berelasi dan mutation CRUD |

## Cara Lain Mencoba API

### Web Dashboard

Buka `http://localhost:3000/` di browser setelah menjalankan `npm start`. Masukkan nilai `x-api-key` yang sesuai dengan `.env`, lalu login memakai akun `admin` atau `mahasiswa`. Dashboard ini menyediakan manajemen kegiatan, pencatatan pengeluaran, konsol GraphQL, pengujian header `/v1`, serta panel keamanan RBAC.

### Client Console CLI

Jalankan di terminal terpisah saat server aktif:

```bash
npm run client
```

Menu interaktif di terminal memungkinkan kamu login, melihat kegiatan dan pengeluaran, membuat data baru, menjalankan query GraphQL, serta menguji header `Sunset` pada `/v1`.

### Postman Collection Runner

Impor kedua file berikut ke Postman:

- `postman/PBL2_Untad_Research_Expense_API.postman_collection.json`
- `postman/PBL2_Untad_Local.postman_environment.json`

Pilih environment **PBL2 Untad Local Environment**, sesuaikan variabel `apiKey` jika kamu mengubah `.env`, lalu jalankan **Run collection**. Koleksi ini berisi 15 skenario uji (positif dan negatif), menyimpan token secara otomatis, dan membersihkan data uji yang dibuatnya sehingga aman dijalankan berulang kali.

### Dokumentasi OpenAPI (Swagger)

Buka `openapi.yaml` di https://editor.swagger.io/ atau gunakan URL mentah dari repositori ini untuk melihat seluruh skema request, response, dan status error.

## Menjalankan Pengujian Otomatis

```bash
npm test
```

Perintah ini menjalankan seluruh suite pengujian bawaan `node --test` (46 test case mencakup autentikasi, RBAC, rate limit login, Public API fallback, REST v1, REST v2, konkurensi simpan JSON, GraphQL, Web Dashboard, OpenAPI, Postman, dan CLI).

## Struktur Proyek

```text
.
├── server.js          # Entry point HTTP server dan routing utama
├── client.js          # Client console CLI interaktif
├── openapi.yaml       # Spesifikasi OpenAPI 3.0.3
├── .env.example       # Template variabel lingkungan
├── src/               # Modul config, storage, validator, auth, public API, router v1/v2, GraphQL
├── data/              # Penyimpanan JSON (activities.json, expenses.json, users.json)
├── public/            # File statis Web Dashboard (HTML, CSS, JS)
├── postman/           # Koleksi dan environment Postman
└── test/              # Unit test dan integration test (node --test)
```

## Tim Pengembang

Kelompok 2 TIC, S1 Teknik Informatika, Fakultas Teknik Universitas Tadulako:

| Nama | NIM | Kontribusi |
| :--- | :--- | :--- |
| Muhammad Zikri Adam | F5512530117 | Autentikasi & RBAC, GraphQL, Web Dashboard |
| Lidiya | F5512530118 | REST API v2 berelasi |
| Tabita Creaselia Belicia Theona | F5512520086 | Integrasi Public API dan REST v1 legacy |
| Trista Sheryl Lambei | F5512530106 | Spesifikasi OpenAPI, Client CLI, Postman Collection Runner |
