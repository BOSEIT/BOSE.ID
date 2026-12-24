/** Wajib dipakai untuk setiap nilai dari database/pengguna yang masuk ke string HTML (SweetAlert `html`, document.write). */
export const escapeHtml = (v: unknown) => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
