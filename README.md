# HK Ops

Dashboard housekeeping Mini Plaza dan Rumah Dinas. Frontend React/Vite dapat di-host di Cloudflare Pages; API berjalan di Cloudflare Workers dengan Cloudflare D1 dan R2.

## Struktur

```text
src/                  React dashboard, parser jadwal Excel, halaman Monitoring, kamera, dan cache lokal
worker/index.js       REST API Worker
worker/schema.sql     Skema D1, roster shift impor, dan contoh template tugas
public/_headers       Header keamanan/cache Cloudflare Pages
wrangler.toml         Binding Worker, D1, dan R2
```

## Jalankan lokal

1. Pasang Node.js 20+ dan dependensi: `npm install`.
2. Salin `.env.example` ke `.env.local` hanya jika ingin menunjuk frontend ke API terpisah. Untuk development lokal, biarkan `VITE_API_BASE` tidak diatur; proxy Vite meneruskan `/api` ke Worker di `http://127.0.0.1:8787`.
3. Jalankan `npm run dev`. Tanpa API, dashboard menggunakan cache/data preview lokal; login, upload, dan penyimpanan server memerlukan Worker aktif.
4. Di terminal kedua, sesudah membuat binding D1/R2 dan mengisi secret, jalankan `npx wrangler dev`.

## Buat resource Cloudflare

Jalankan dari root proyek:

```sh
npx wrangler d1 create hk-ops-db
npx wrangler r2 bucket create hk-ops-photos
```

Salin `database_id` dari keluaran perintah pertama ke `wrangler.toml`. Buat skema di D1:

```sh
npx wrangler d1 execute hk-ops-db --remote --file=worker/schema.sql
```

Jika D1 sudah pernah dibuat sebelum matriks akses ditambahkan, jalankan kembali perintah schema tersebut agar tabel `role_permissions` dan nilai default role terpasang.

File Worker mengharapkan binding D1 `DB` dan secret `SESSION_SECRET`, `PIN_PEPPER`, serta `BOOTSTRAP_SECRET`. Binding bucket R2 `PHOTOS` bersifat opsional untuk deployment awal; tanpa R2, fitur inti tetap aktif tetapi upload/lihat foto laporan memberi respons bahwa penyimpanan foto belum diaktifkan. Buat nilai acak terpisah (minimal 32 byte) untuk setiap secret; jangan commit nilainya.

```sh
npx wrangler secret put SESSION_SECRET
npx wrangler secret put PIN_PEPPER
npx wrangler secret put BOOTSTRAP_SECRET
```

Setelah R2 diaktifkan, buat bucket lalu tambahkan binding berikut ke `wrangler.toml` agar fitur foto laporan aktif kembali:

```sh
npx wrangler r2 bucket create hk-ops-photos
```

```toml
[[r2_buckets]]
binding = "PHOTOS"
bucket_name = "hk-ops-photos"
```

Atur `PAGES_ORIGIN` di `wrangler.toml` ke origin Pages yang persis, misalnya `https://hk-ops.pages.dev`, lalu deploy Worker:

```sh
npx wrangler deploy
```

Endpoint `POST /api/auth/bootstrap` hanya menerima `X-Bootstrap-Secret` dan otomatis menolak penggunaan kedua setelah Owner pertama tersimpan. Kirim lewat HTTPS, jangan masukkan secret ke frontend atau repository. Contoh PowerShell untuk bootstrap pertama:

```powershell
$headers = @{ 'X-Bootstrap-Secret' = $env:HK_BOOTSTRAP_SECRET }
$body = @{ name = 'Owner HK'; username = 'owner'; password = 'GANTI_PASSWORD_MINIMAL_5_KARAKTER' } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri 'https://hk-ops-api.YOUR_SUBDOMAIN.workers.dev/api/auth/bootstrap' -Headers $headers -ContentType 'application/json' -Body $body
```

Buat akun berikutnya setelah login Owner/Admin melalui `POST /api/accounts/activation-codes` dengan role `admin` atau `petugas`. Kode aktivasi tampil satu kali dan kedaluwarsa dalam 24 jam. Pengguna mengaktifkan akun di `POST /api/auth/activate`, kemudian login memakai username dan password fleksibel minimal 5 karakter.

## Deploy Pages

1. Buat proyek Cloudflare Pages dengan build command `npm run build` dan output directory `dist` (Node.js 20+).
2. Set build environment variable `VITE_API_BASE=https://hk-ops-api.YOUR_SUBDOMAIN.workers.dev/api` di pengaturan Pages. Nilai ini masuk ke bundle publik, jadi jangan simpan secret di sini.
3. Deploy melalui integrasi Git atau `npx wrangler pages deploy dist --project-name hk-ops`.
4. Perbarui `PAGES_ORIGIN` menjadi origin Pages yang sebenarnya, lalu jalankan `npx wrangler deploy` ulang.

`public/_headers` membatasi fitur browser kamera/lokasi ke origin sendiri. Situs harus menggunakan HTTPS agar kamera dan geolokasi tersedia di perangkat.

## Alur fitur

- **Role & autentikasi:** Owner, Admin, dan Petugas; password memakai SHA-256 dengan salt acak per akun dan pepper Worker. Token sesi ditandatangani HMAC-SHA-256, berlaku 12 jam. Login dibatasi setelah 8 kegagalan per jendela 15 menit.
- **Akun & hak akses:** Owner mengelola checkbox izin per role melalui `GET /api/settings/permissions` dan `PUT /api/settings/permissions/admin|petugas`. Worker memeriksa izin tersebut di setiap endpoint. Daftar akun memakai `GET /api/accounts?limit=50&before=...`; perubahan data/status melalui `PATCH /api/accounts/:id`. Kode aktivasi hanya ditampilkan sekali.
- **Pengumuman:** `GET/POST /api/announcements`, `PUT/PATCH/DELETE /api/announcements/:id`; pembuatan/perubahan hanya Owner/Admin. Prioritas: `mendesak`, `utama`, `hari_ini`, `info_umum`; target: `semua`, `mini_plaza`, `rumah_dinas`, `grup_a`, `grup_b`.
- **Jadwal:** `GET/POST /api/schedules`. Simpan tanggal, jam shift, dan assignments berisi `accountId`, `group` (`A`/`B`), serta `area` (`mini_plaza`/`rumah_dinas`). Istirahat dikunci Grup A pukul 12.00 dan Grup B pukul 13.00. Tugas aktif dibagi round-robin per area.
- **Jadwal Excel bulanan:** SPV dapat mengunggah `.xlsx` dari menu Jadwal shift. Parser membaca blok jadwal bulanan berbentuk matriks nama x tanggal, memetakan `P` (09.00–17.00), `S` (13.00–21.00), `M` (11.00–19.00), serta kode libur/cuti. Sistem menampilkan pratinjau, mencocokkan nama dengan akun aktif, lalu mempublikasikan roster harian melalui `POST /api/schedule-imports`. Jalankan kembali schema D1 setelah tabel impor ditambahkan.
- **Tugas:** `GET /api/tasks?date=YYYY-MM-DD&limit=50`; petugas hanya melihat tugasnya sendiri. `PATCH /api/tasks/:id` menerima status `Dikerjakan`, `Selesai`, atau `Tidak dikerjakan`.
- **Monitoring:** `GET /api/monitoring` merangkum tugas belum selesai, staf terjadwal, progres, dan inspeksi terakhir; `POST /api/area-checks` merekam skor kebersihan 0–100 beserta catatan.
- **Laporan:** `POST /api/reports` menerima multipart `photo`, `taskId`, dan `location`. Worker memvalidasi tugas/role, menyimpan JPEG ke R2, merekam hash SHA-256, lokasi dan metadata di D1, lalu menandai tugas selesai. Maksimum upload 8 MB. Foto hanya dapat dibaca pengguna berwenang lewat `GET /api/reports/:id/photo`; galeri memakai `GET /api/reports?limit=24&before=...`.
- **Performa:** Data dashboard disajikan dari `localStorage` dahulu dan disegarkan dari API. Foto diperkecil ke maksimum 1600 px, dikompres JPEG, dan diberi watermark di browser sebelum upload.

## Catatan keamanan

Password pendek seperti `admin` tidak ideal sebagai kredensial jangka panjang. Gunakan password yang lebih panjang dan unik, rotasi `PIN_PEPPER` dengan prosedur migrasi, wajibkan HTTPS, dan lindungi `BOOTSTRAP_SECRET`. Rate-limit login ini berlaku per username di D1; tambahkan Cloudflare rate limiting/WAF per IP sebelum membuka layanan ke publik. Foto yang dihapus dari catatan D1 perlu dihapus dari R2 secara terpisah.
