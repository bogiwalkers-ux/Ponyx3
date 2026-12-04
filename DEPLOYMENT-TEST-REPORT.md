# PONYX3 V1 — Laporan pemeriksaan

## Sudah diverifikasi (offline, di lingkungan packaging)

- 155 file TS/TSX/JS/MJS: **0 error sintaks** (TypeScript parser).
- Semua import lokal/alias `@/` mengarah ke file yang ada (9 temuan hanya string fixture di file test).
- `package.json` dan `package-lock.json` konsisten (syarat `npm ci` di Netlify).
- Aset yang dirujuk `index.html` (`logo.svg`, `logo.png`) ada.
- Logika perbaikan baru (fallback `AbortSignal.any/timeout`, fallback `crypto.randomUUID`)
  diuji dengan `tsx`: 10/10 skenario lolos, termasuk simulasi browser lama dan konteks non-HTTPS.

## Bug yang diperbaiki

1. `public/logo.png` hilang padahal dirujuk apple-touch-icon, og:image, twitter:image -> dibuat (512x512 dari logo.svg).
2. Meta `theme-color` duplikat di `index.html` -> dihapus satu.
3. `AbortSignal.any` / `AbortSignal.timeout` tidak ada di browser/WebView lama, membuat run agent error -> fallback manual (batas 5 menit tetap berlaku).
4. `crypto.randomUUID()` tidak ada di konteks non-aman (HTTP via IP LAN) sehingga pembuatan ID gagal -> fallback UUID v4.
5. Teks Settings dan README menyebut "Replit Secrets" -> diganti netral.

## BELUM terverifikasi (tidak bisa dijalankan di lingkungan ini)

Jaringan ke registry npm diblokir (DNS), sehingga dependensi tidak bisa dipasang. Karena itu
**belum dijalankan**: `npm ci`, `tsc --noEmit` penuh (type-check), `vitest`, `vite build`, dan uji browser/Android nyata.
Jalankan `npm ci && npm run lint && npm test && npm run build` sekali sebelum merilis;
Netlify akan menjalankan `npm ci` + `build` otomatis saat deploy.

## Catatan paket

Folder `src-tauri/gen/` (scaffold mobile yang bisa dibuat ulang dengan `tauri android/ios init`)
dan `docs/images/` (gambar README ~5 MB) tidak disertakan agar paket kecil untuk upload web.

## Perbaikan tambahan (4 Des 2026)

1. Panel Chat menampilkan percakapan Build saat tab lain aktif -> selalu terikat ke percakapan Chat.
2. Drag-and-drop gambar ditangkap panel Build dan Chat sekaligus -> hanya panel yang terlihat.
3. Export Project di Tools diam saja bila provider AI belum diatur -> tetap bisa mengunduh.
4. "Kirim ke Build" diam saja bila provider belum diatur -> membuka Settings.
5. /new, /fork, dan Fork di sidebar tidak membuka percakapan baru -> sekarang dibuka.
6. Menghapus percakapan Build/Chat aktif membuat tab kosong -> dipulihkan otomatis.
7. Pencatat console memperbarui state React secara langsung (bisa terjadi saat render) -> ditunda.

Status uji: perbaikan UI di atas diperiksa lewat pembacaan kode dan type-check parsial saja.
`npm ci`, type-check penuh, `vite build`, dan uji browser masih BELUM dijalankan.
