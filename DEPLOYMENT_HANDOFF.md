# Panduan Deployment untuk DevOps

Panduan ini menjelaskan deployment dari clone repository sampai aplikasi siap dipakai. Gunakan **Bagian A** untuk PostgreSQL di Compose, atau **Bagian B** untuk PostgreSQL managed/terpisah. Jangan jalankan kedua jalur sekaligus pada database yang sama.

## Ringkasan sistem

- Aplikasi: Node.js, Express, HTML/CSS/JavaScript. Tidak ada frontend build.
- Image dibuat dari `Containerfile` dan menggunakan Node.js 26.
- Database: PostgreSQL 16.
- Migrasi schema SQL berada di `migrations/` dan dicatat di tabel `schema_migrations`.
- Employee roster tidak disertakan di Git maupun image; organisasi perlu memasukkannya sendiri.
- Startup aplikasi menjalankan migrasi otomatis sebelum membuka HTTP port.
- Health check: `GET /healthz` dan `GET /readyz`.

## Pahami tiga jenis migrasi/impor data

1. **Migrasi schema** menjalankan file SQL di `migrations/` untuk menyiapkan tabel, kolom, index, constraint, sesi awal, dan pengaturan aplikasi. Jalankan dengan `npm run migrate`; startup juga menjalankannya otomatis. Proyek ini menggunakan SQL langsung, bukan ORM.
2. **Impor employee roster** mengisi atau memperbarui tabel peserta. Gunakan seed JSON atau Bulk Import pada dashboard. Seed mencocokkan data berdasarkan `badge_id`, memperbarui yang cocok, menambahkan yang baru, dan tidak menghapus employee yang tidak ada di file.
3. **Pemindahan database lama** diperlukan bila organisasi ingin membawa winner history, sesi, audit, atau pengaturan lama. Seed roster tidak membawa data tersebut. Gunakan backup/restore PostgreSQL jika skema sumber kompatibel, atau siapkan pemetaan data khusus dan uji pada salinan database terlebih dahulu.

Untuk deployment pertama, gunakan database khusus yang kosong. Jangan arahkan migrasi ke database produksi lama sebelum backup dan pemeriksaan skema.

### Jika data dipindah dari instalasi aplikasi lama

Repository clone **tidak** berisi employee roster maupun database. Jika sumbernya adalah database Spin Draw dengan skema yang kompatibel, proses umum yang aman adalah:

1. Jadwalkan cutover dan hentikan penulisan pada aplikasi sumber.
2. Buat backup PostgreSQL sumber dengan `pg_dump` format custom.
3. Restore backup ke database staging kosong, bukan langsung ke database produksi tujuan.
4. Jalankan image release baru dengan konfigurasi staging dan `npm run migrate`.
5. Verifikasi jumlah participant, winner, sesi, dan pengaturan. Bila benar, rencanakan restore/cutover ke database tujuan dan jalankan smoke check.

Contoh backup dan restore ke **database staging kosong**:

```bash
pg_dump --format=custom --no-owner --no-acl \
  --file=spin-draw-backup.dump "$SOURCE_DATABASE_URL"
createdb "$STAGING_DATABASE_NAME"
pg_restore --no-owner --no-acl \
  --dbname="$STAGING_DATABASE_URL" spin-draw-backup.dump
```

Sediakan connection string/credential melalui secret manager atau mekanisme PostgreSQL organisasi. Jangan gunakan opsi restore yang menghapus objek pada database tujuan. Untuk sumber dari aplikasi lain atau schema yang tidak kompatibel, backup/restore saja tidak mengubah struktur; DevOps perlu menyiapkan dan menguji pemetaan data. Jangan jalankan seed roster setelah full restore kecuali memang ingin memperbarui employee berdasarkan `badge_id`.

## Sebelum mulai

Siapkan:

- Akses repository dan tentukan tag/commit release.
- Podman + Podman Compose, Docker + Docker Compose, atau runtime container organisasi.
- PostgreSQL 16 yang dapat dijangkau dari container aplikasi.
- Database dan user aplikasi dengan izin membuat tabel, index, constraint, serta tabel migrasi pada schema target (umumnya `public`).
- `ADMIN_USER` dan `ADMIN_PASSWORD` rahasia. Password minimal 6 karakter; gunakan password unik dan lebih panjang untuk production.
- HTTPS reverse proxy/load balancer dan secret manager untuk deployment bersama.
- File roster organisasi melalui transfer privat bila menggunakan seed. File ini tidak tersedia setelah clone repo.

Jangan commit `.env`, roster employee, CA privat, atau password ke repository maupun image.

## Bagian A — Compose dengan PostgreSQL bawaan

Jalur ini menjalankan aplikasi dan PostgreSQL dalam Compose. Volume `pgdata` mempertahankan database saat container aplikasi dihentikan atau diperbarui.

### 1. Clone repository dan pilih release

```bash
git clone <URL-REPOSITORY>
cd <NAMA-DIREKTORI-REPOSITORY>
git checkout <TAG-ATAU-COMMIT-RELEASE>
```

### 2. Siapkan environment

```bash
cp .env.example .env
```

Edit `.env`. Berikut nama variabelnya; ganti semua placeholder dengan nilai nyata:

```dotenv
POSTGRES_USER=spindraw
POSTGRES_PASSWORD=<RAHASIA-DATABASE>
POSTGRES_DB=spindraw
DB_NAME=spindraw
DB_USER=spindraw
DB_PASSWORD=<RAHASIA-DATABASE-YANG-SAMA>
DB_SSL=false
ADMIN_USER=<USERNAME-ADMIN>
ADMIN_PASSWORD=<PASSWORD-ADMIN-MINIMAL-6-KARAKTER>
```

Untuk PostgreSQL Compose, `POSTGRES_PASSWORD` dan `DB_PASSWORD` harus sama. Compose menetapkan `DB_HOST=db` dan `DB_PORT=5432` di dalam jaringan Compose. Jangan set `DB_HOST=localhost`. Jangan commit `.env`.

### 3. Build image dan nyalakan database

Podman:

```bash
podman compose build app
podman compose up -d db
podman compose ps
```

Docker:

```bash
docker compose build app
docker compose up -d db
docker compose ps
```

Lanjut setelah service `db` berstatus `healthy`. Jika belum sehat, periksa `podman compose logs db` atau `docker compose logs db`.

### 4. Jalankan migrasi schema

Migrasi berjalan otomatis saat aplikasi startup. Untuk menjadikannya langkah deploy yang terlihat dan menghentikan proses bila migrasi gagal, jalankan sekali sebelum aplikasi:

```bash
podman compose run --rm app npm run migrate
```

Untuk Docker, ganti `podman compose` dengan `docker compose`. File yang tercatat di `schema_migrations` akan dilewati jika perintah dijalankan kembali.

### 5. Masukkan employee roster

Pilih salah satu cara.

**A. Seed JSON privat**

File harus berupa array JSON non-kosong. Setiap baris wajib memiliki `badge_id` dan `name`; `department`, `whatsapp_number`, dan `total_points` opsional. Nilai default `total_points` adalah `30`.

```json
[
  {
    "badge_id": "000001",
    "name": "Example Employee",
    "department": "Finance",
    "total_points": 30,
    "whatsapp_number": ""
  }
]
```

Simpan file roster secara privat di host, misalnya `/srv/secure/employees.json`, lalu jalankan:

```bash
podman compose run --rm \
  -v /srv/secure/employees.json:/run/seed/employees.json:ro \
  -e EMPLOYEE_SEED_FILE=/run/seed/employees.json \
  app npm run seed
```

Ganti `podman compose` dengan `docker compose` untuk Docker. Pada host Podman dengan SELinux enforcing, tambahkan `,Z` pada mount file, misalnya `...:/run/seed/employees.json:ro,Z`. Perintah seed juga menjalankan migrasi schema, lalu melakukan upsert berdasarkan `badge_id`. Jika menggunakan seed, langkah 4 boleh dilewati.

**B. Bulk Import**

Lewati seed dan lanjut ke langkah 6. Setelah aplikasi hidup, login lalu gunakan **Employee Management → Bulk Import** dengan satu employee per baris:

```text
badge_id|name|department|whatsapp_number
```

Jangan seed dan Bulk Import roster yang sama kecuali memang ingin memperbarui data.

### 6. Jalankan aplikasi

```bash
podman compose up -d app
podman compose ps
podman compose logs app
```

Ganti dengan `docker compose` untuk Docker. Periksa log `Database migration complete` dan `Spin Draw listening`. Startup tidak membuat roster contoh; dashboard tetap kosong sampai roster dimasukkan.

### 7. Verifikasi deployment

```bash
curl -f http://localhost:3000/healthz
curl -f http://localhost:3000/readyz
```

Keduanya harus mengembalikan HTTP 200. `readyz` juga memeriksa koneksi PostgreSQL. Buka:

- `http://localhost:3000/` — dashboard employee dan winner
- `http://localhost:3000/draw.html` — Draw Controls
- `http://localhost:3000/draw.html?display=1` — layar undian

Login dengan `ADMIN_USER` dan `ADMIN_PASSWORD`. Pastikan jumlah employee sesuai roster. Untuk deployment bersama, terbitkan aplikasi lewat HTTPS reverse proxy/load balancer, bukan HTTP publik langsung.

## Bagian B — PostgreSQL managed/terpisah

Gunakan jalur ini bila PostgreSQL dikelola organisasi atau berada di service/container berbeda. Compose bawaan menetapkan `DB_HOST=db` dan bergantung pada service database lokal; untuk database eksternal, jalankan container aplikasi terpisah atau gunakan konfigurasi Compose organisasi yang mengganti setting tersebut.

### 1. Siapkan database dan user

Buat database khusus dan user aplikasi dengan izin membuat objek schema yang dibutuhkan. Pastikan DNS, firewall, dan routing mengizinkan koneksi dari container ke PostgreSQL.

Jika memakai database lama, buat backup dan uji pada salinannya. Seed roster tidak memindahkan winner history, sesi, audit, atau pengaturan.

### 2. Clone repository dan build image

```bash
git clone <URL-REPOSITORY>
cd <NAMA-DIREKTORI-REPOSITORY>
git checkout <TAG-ATAU-COMMIT-RELEASE>
podman build -f Containerfile -t spin-draw:<RELEASE> .
```

Untuk Docker gunakan `docker build -f Containerfile -t spin-draw:<RELEASE> .`. Tidak perlu install Node.js di host atau membangun frontend.

### 3. Siapkan environment privat

Buat `app.env` privat di host/secret manager:

```dotenv
NODE_ENV=production
DB_HOST=<HOSTNAME-POSTGRES-YANG-DAPAT-DIAKSES-CONTAINER>
DB_PORT=5432
DB_NAME=<NAMA-DATABASE>
DB_USER=<USER-APLIKASI>
DB_PASSWORD=<RAHASIA-DATABASE>
DB_SSL=true
# DB_SSL_CA=/run/secrets/postgres-ca.pem
ADMIN_USER=<USERNAME-ADMIN>
ADMIN_PASSWORD=<PASSWORD-ADMIN-MINIMAL-6-KARAKTER>
PORT=3000
```

Set `DB_SSL=true` jika TLS diwajibkan database. Jika menggunakan CA privat, mount sertifikat read-only dan set `DB_SSL_CA` ke path di dalam container. Jika organisasi tidak memakai TLS, set `DB_SSL=false` sesuai kebijakan jaringan.

### 4. Jalankan migrasi schema

```bash
podman run --rm --env-file ./app.env spin-draw:<RELEASE> npm run migrate
```

Untuk Docker ganti `podman run` dengan `docker run`. Jika memakai CA privat, mount sertifikat pada perintah migrasi dan perintah aplikasi. Tunggu migrasi selesai sebelum lanjut. Migrasi menyiapkan schema, bukan roster employee.

### 5. Seed roster bila dipilih

```bash
podman run --rm --env-file ./app.env \
  -v /srv/secure/employees.json:/run/seed/employees.json:ro \
  -e EMPLOYEE_SEED_FILE=/run/seed/employees.json \
  spin-draw:<RELEASE> npm run seed
```

Seed juga menjalankan migrasi; file yang sudah tercatat akan dilewati. Jika tidak memakai seed, masukkan roster melalui Bulk Import setelah aplikasi berjalan.

### 6. Jalankan container aplikasi

Jika reverse proxy berjalan pada host yang sama, ikat port ke loopback agar tidak terbuka langsung ke jaringan:

```bash
podman run -d --name spin-draw --restart unless-stopped \
  --env-file ./app.env \
  -p 127.0.0.1:3000:3000 \
  spin-draw:<RELEASE>
```

Sesuaikan network dan port binding bila proxy berada di host lain. Konfigurasikan proxy HTTPS ke aplikasi, batasi akses admin, dan jangan expose PostgreSQL ke internet.

### 7. Verifikasi

```bash
curl -f http://127.0.0.1:3000/healthz
curl -f http://127.0.0.1:3000/readyz
podman logs spin-draw
```

Periksa HTTP 200, log startup, login admin, jumlah employee, dan akses melalui HTTPS reverse proxy.

## Operasi, update, dan rollback

- Gunakan `/healthz` sebagai liveness probe dan `/readyz` sebagai readiness probe.
- Persistensikan PostgreSQL. Atur backup terjadwal dan uji restore pada database terpisah; aplikasi tidak membuat backup otomatis.
- Sebelum update, backup database dan catat image/tag yang sedang digunakan.
- Build tag baru, jalankan migrasi menggunakan image baru, lalu deploy image tersebut.
- Rollback aplikasi tidak membatalkan migrasi schema. Periksa kompatibilitas versi lama atau pulihkan backup database bila diperlukan.
- Jangan hapus volume Compose untuk update. Menghapus volume menghapus employee, winner, sesi, audit, dan pengaturan audio.
- `Reset Drawing` memulai sesi undian baru, bukan mereset database.

## Troubleshooting

| Gejala | Pemeriksaan |
|---|---|
| Aplikasi gagal start/restart | Periksa log app; cari migrasi gagal, env wajib hilang, atau port bentrok. |
| PostgreSQL tidak `healthy` | Periksa log DB, password, volume, ruang disk, dan kesiapan service. |
| Host DB tidak resolve/timeout | Pastikan jaringan container menjangkau PostgreSQL; Compose bawaan memakai `db`. |
| Database authentication failed | Cocokkan `DB_USER`, `DB_PASSWORD`, dan role PostgreSQL. |
| Admin login ditolak | Cocokkan `ADMIN_USER` dan `ADMIN_PASSWORD`; production memerlukan keduanya. |
| Dashboard tidak memiliki employee | Import roster. Clone repository dan migrasi schema tidak mengisi roster. |
| Seed file tidak ditemukan | Periksa path host, mount read-only, akses file, dan `EMPLOYEE_SEED_FILE` di container. |
| Database lama gagal migrasi | Hentikan cutover, pulihkan backup/salinan, periksa struktur dan riwayat migrasi, lalu uji kompatibilitas. Jangan menandai migrasi manual tanpa rencana pemulihan. |
