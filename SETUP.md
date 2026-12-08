# Setup Lokal dan Podman Compose (Windows)

Panduan ini cocok untuk developer/DevOps yang ingin menjalankan clone repository di Windows dengan Podman Compose. Untuk server Linux, Docker, atau PostgreSQL managed/terpisah, ikuti [DEPLOYMENT_HANDOFF.md](DEPLOYMENT_HANDOFF.md).

## Alur singkat

1. Clone repository dan siapkan `.env`.
2. Nyalakan Podman Machine.
3. Build aplikasi dan jalankan PostgreSQL.
4. Jalankan migrasi schema.
5. Impor roster employee dengan seed JSON atau Bulk Import.
6. Jalankan aplikasi dan verifikasi.
7. Pasang HTTPS reverse proxy sebelum digunakan organisasi.

## Bedakan migrasi dan impor data

- **Migrasi schema** (`npm run migrate`) menjalankan file SQL di `migrations/` untuk membuat atau memperbarui struktur tabel. Aplikasi juga menjalankan migrasi otomatis saat startup. Proyek menggunakan SQL langsung, bukan ORM.
- **Seed employee** (`npm run seed`) mengisi atau memperbarui roster dari JSON berdasarkan `badge_id`. Seed tidak menghapus employee lain dan tidak memindahkan winner history.
- **Bulk Import** memasukkan roster lewat dashboard.
- **Pemindahan database lama** untuk membawa winner history, sesi, audit, atau pengaturan memerlukan backup/restore PostgreSQL yang kompatibel atau pemetaan data khusus. Jangan arahkan migrasi pertama ke database lama tanpa backup dan uji salinan.

File `data/employees.json` sengaja tidak ikut Git/image karena dapat berisi data pribadi. Organisasi yang clone repository perlu menyiapkan roster sendiri melalui file privat atau Bulk Import. Eligibility dihitung dari roster dan hasil draw sesi aktif; file employee tidak memerlukan kolom `eligible`.

## Langkah deployment Podman Compose

### 1. Clone repository dan pilih release

Buka PowerShell:

```powershell
git clone <URL-REPOSITORY>
cd <NAMA-DIREKTORI-REPOSITORY>
git checkout <TAG-ATAU-COMMIT-RELEASE>
```

Untuk eksperimen developer, checkout tag dapat dilewati. Deployment organisasi harus menggunakan tag/commit yang disetujui.

### 2. Buat dan isi `.env`

```powershell
Copy-Item .env.example .env
```

Edit `.env` dan ganti placeholder dengan nilai rahasia organisasi:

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

Untuk PostgreSQL Compose bawaan, `POSTGRES_PASSWORD` dan `DB_PASSWORD` harus sama. Compose mengatur `DB_HOST=db` di jaringan container; jangan ubah menjadi `localhost`. Jangan commit `.env`. Gunakan password unik dan lebih panjang untuk production. Production mewajibkan `ADMIN_USER` dan `ADMIN_PASSWORD`.

### 3. Nyalakan Podman Machine

```powershell
podman machine list
```

Jika machine belum berjalan:

```powershell
podman machine start podman-machine-default
```

Nama machine dapat berbeda. Pastikan `podman info` berhasil.

### 4. Build image dan mulai database

```powershell
podman compose build app
podman compose up -d db
podman compose ps
```

Lanjut setelah service `db` berstatus `healthy`. Bila belum sehat, lihat `podman compose logs db`. Untuk Docker Compose, ganti awalan `podman compose` menjadi `docker compose`.

### 5. Jalankan migrasi schema

Startup aplikasi otomatis menjalankan migrasi. Untuk membuat migrasi sebagai langkah deploy yang terpantau, jalankan sebelum app:

```powershell
podman compose run --rm app npm run migrate
```

File yang telah tercatat di `schema_migrations` akan dilewati jika perintah diulang. Bila menjalankan seed pada langkah berikut, `npm run seed` juga memanggil migrasi; langkah ini boleh dilewati.

### 6. Impor roster employee

Pilih A atau B.

#### A. Seed dengan file JSON privat

Siapkan file di host, misalnya `C:\secure\employees.json`. Isinya array JSON non-kosong; setiap baris perlu `badge_id` dan `name`. Field `department`, `whatsapp_number`, dan `total_points` opsional; `total_points` default `30`.

```json
[
  {
    "badge_id": "000001",
    "name": "Nama Employee",
    "department": "Finance",
    "total_points": 30,
    "whatsapp_number": ""
  }
]
```

Jalankan seed dengan mount file:

```powershell
$employeeFile = (Resolve-Path -LiteralPath 'C:\secure\employees.json').Path
podman compose run --rm `
  -v "$($employeeFile):/run/seed/employees.json:ro" `
  -e EMPLOYEE_SEED_FILE=/run/seed/employees.json `
  app npm run seed
```

Seed melakukan upsert berdasarkan `badge_id`: data cocok diperbarui, data baru ditambahkan, dan baris yang tidak ada di file tetap tersimpan. Jalankan seed ulang hanya bila ingin menyinkronkan isi file lagi.

#### B. Bulk Import dari dashboard

Lewati seed. Setelah app berjalan, gunakan **Employee Management → Bulk Import**, satu baris per employee:

```text
badge_id|name|department|whatsapp_number
```

### 7. Jalankan aplikasi

```powershell
podman compose up -d app
podman compose ps
podman compose logs app
```

Periksa log startup untuk migrasi selesai dan server mulai listening. Jika seed tidak digunakan, roster harus dimasukkan melalui dashboard.

### 8. Verifikasi

```powershell
curl.exe -f http://localhost:3000/healthz
curl.exe -f http://localhost:3000/readyz
```

Keduanya harus mengembalikan HTTP 200; `readyz` juga memastikan koneksi database.

| URL | Fungsi |
|---|---|
| `http://localhost:3000/` | Dashboard employee dan winner |
| `http://localhost:3000/draw.html` | Draw Controls |
| `http://localhost:3000/draw.html?display=1` | Layar undian |

Login dengan kredensial admin dari `.env`, cocokkan jumlah employee, lalu lakukan draw percobaan sebelum acara. Untuk penggunaan organisasi, pasang reverse proxy HTTPS. Jangan expose HTTP aplikasi atau PostgreSQL ke internet.

## Operasional

Status dan log:

```powershell
podman compose ps
podman compose logs -f app
podman compose logs -f db
```

Tekan `Ctrl+C` untuk berhenti melihat log.

Restart app tanpa menghapus database:

```powershell
podman compose restart app
```

Hentikan container tanpa menghapus database:

```powershell
podman compose down
```

Jalankan lagi dengan volume database lama:

```powershell
podman compose up -d
```

### Update aplikasi

Backup database, lalu checkout release baru dan jalankan migrasi sebelum aplikasi:

```powershell
git fetch --tags
git checkout <TAG-ATAU-COMMIT-RELEASE-BARU>
podman compose build app
podman compose run --rm app npm run migrate
podman compose up -d app
podman compose logs app
```

Migrasi schema tidak melakukan rollback otomatis saat aplikasi di-downgrade ke image lama.

## Troubleshooting

### Aplikasi gagal start

```powershell
podman compose ps
podman compose logs app
```

Periksa error migrasi, env wajib yang kosong, kredensial database, atau port bentrok.

### Database belum `healthy`

```powershell
podman compose logs db
```

Periksa `POSTGRES_PASSWORD`, volume, ruang disk, dan status Podman Machine. Koneksi app ke PostgreSQL Compose menggunakan `DB_HOST=db`.

### Port 3000 sedang dipakai

Ubah mapping pada `compose.yml` dari `3000:3000` menjadi misalnya `3001:3000`, lalu jalankan `podman compose up --build -d`. Akses `http://localhost:3001`.

### Dashboard kosong

Clone dan migrasi schema tidak memasukkan roster. Jalankan seed dengan file privat atau gunakan Bulk Import.

### Database lama gagal dimigrasi

Hentikan cutover, pulihkan salinan backup, dan periksa schema serta tabel `schema_migrations`. Jangan menghapus tabel/volume untuk mengatasi kegagalan.

## Reset database (destruktif)

Menghapus volume PostgreSQL menghapus employee, winner history, sesi, audit, dan pengaturan. Jangan lakukan untuk update biasa. Pastikan backup dapat dipulihkan sebelum reset yang disetujui organisasi:

```powershell
podman compose down
podman volume ls
podman volume rm <NAMA-VOLUME-PGDATA>
podman compose up --build -d
```

Pilih nama volume yang benar dari `podman volume ls`. Roster harus dimasukkan kembali setelah database baru siap.

Untuk Linux, Docker, PostgreSQL managed/terpisah, atau container tanpa Compose, ikuti [DEPLOYMENT_HANDOFF.md](DEPLOYMENT_HANDOFF.md).
