# BestLaundry Employee

Aplikasi frontend HTML/CSS/JavaScript untuk karyawan BestLaundry.

## Konfigurasi Vercel

Tambahkan Environment Variables berikut di project Vercel `bestlaundry-employe`:
- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `OWNER_APP_URL`
- `EMPLOYEE_APP_URL`

`build.js` akan otomatis membuat `config.js` saat deploy.

## Migrasi Database

Jalankan `supabase/migration-employee-app.sql` pada SQL Editor Supabase sebelum digunakan agar tabel `customers`, kolom `transactions.customer_id`, dan seluruh RLS policy karyawan aktif.
