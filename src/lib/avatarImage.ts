/**
 * Foto profil: dipotong persegi & dikecilkan di browser (±20–40 KB), lalu disimpan
 * di dokumen users/{uid} — tidak perlu Storage atau perubahan rules.
 */
export async function toAvatarDataUrl(file: File, size = 256): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas tidak tersedia.');
  ctx.fillStyle = '#fff'; // PNG transparan tidak jadi hitam saat disimpan sebagai JPEG
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', 0.82);
}
