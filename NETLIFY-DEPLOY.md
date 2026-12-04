# Deploy PONYX3 (Netlify / bolt.new)

Folder ini adalah aplikasi Vite + React PONYX3 yang berdiri sendiri. `package.json`,
`package-lock.json`, `index.html`, `src/` dan `vite.config.ts` ada di root.

## Netlify

Konfigurasi sudah ada di `netlify.toml`:

- Node.js 22.16.0 (`.nvmrc` + `NODE_VERSION`)
- Build command: `npm ci --no-audit --no-fund && npm run build`
- Publish directory: `dist`
- SPA fallback: `public/_redirects`

Cara paling andal: push folder ini ke repo GitHub, lalu *Add new site -> Import from Git*
di Netlify. Alternatif: jalankan `npm ci && npm run build` di komputer sendiri, lalu
drag-and-drop folder `dist/` ke Netlify Drop.

## bolt.new

1. Ekstrak ZIP lalu upload/import isi foldernya (root harus berisi `package.json`).
   Jika importer ZIP tidak tersedia, push ke GitHub dan import repo-nya ke bolt.new.
2. Bolt menjalankan `npm install` lalu `npm run dev` (Vite, port 8080).
3. Catatan: build memakai Tailwind v4 dan beberapa dependensi native. Jika install gagal
   di WebContainer, deploy lewat Netlify (build di server Linux biasa) lebih aman.

## API key

PONYX3 memakai Bring Your Own Key. Masukkan API key provider di **Settings** setelah situs
terbuka. Key disimpan di penyimpanan browser, tidak perlu diisi sebagai environment variable.
Key di browser dapat dilihat oleh pengguna browser tersebut; untuk layanan publik multi-user
gunakan proxy server-side. Provider harus mengizinkan CORS dari browser.

## Pengecekan lokal

```bash
npm ci
npm run lint
npm test
npm run build
npm run smoke:dist
```
