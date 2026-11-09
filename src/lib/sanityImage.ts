import { createImageUrlBuilder, type SanityImageSource } from '@sanity/image-url';

const builder = createImageUrlBuilder({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || '',
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET || 'production',
});

export type SanityImageRef = SanityImageSource | null | undefined;

/**
 * Mendapatkan URL gambar dari berbagai format Sanity:
 * - string URL langsung
 * - object { asset: { url: "..." } }
 * - object { asset: { _ref: "..." } } atau raw SanityImageSource
 */
export function getSanityImageUrl(image: any): string | null {
  if (!image) return null;
  if (typeof image === 'string') return image;
  if (image?.asset?.url) return image.asset.url;
  if (image?.url && typeof image.url === 'string') return image.url;
  const ref = image?.asset?._ref || image?._ref;
  if (ref) {
    try {
      return builder.image(image as SanityImageSource).auto('format').quality(90).url();
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Crop sebuah gambar Sanity ke ukuran target dengan mengikuti hotspot + crop
 * yang diset editor di Studio. Ini WAJIB dipakai (bukan cuma object-position
 * CSS dari hotspot mentah) karena hotspot x/y disimpan relatif terhadap area
 * yang sudah di-crop, bukan terhadap file asli — kalau crop-nya tidak nol,
 * posisi hotspot jadi salah kalau dihitung manual di CSS. `fit=crop` +
 * `crop=focalpoint` di sini yang membiarkan Sanity menghitung sendiri secara
 * benar, lalu hasilnya otomatis diposisikan center oleh object-cover.
 */
export function sanityImageUrl(
  image: SanityImageRef,
  width: number,
  height: number,
  quality = 90
): string {
  const asset = (image as { asset?: { _ref?: string } } | null | undefined)?.asset;
  if (!asset?._ref) return '';
  return builder
    .image(image as SanityImageSource)
    .width(width)
    .height(height)
    .fit('crop')
    .crop('focalpoint')
    .quality(quality)
    .auto('format')
    .url();
}
