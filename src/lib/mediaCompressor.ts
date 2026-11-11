/**
 * mediaCompressor.ts
 * Utilitas kompresi client-side hemat kuota & efisien untuk Service Center.
 * Mengutamakan kompresi instan di browser pelanggan & admin tanpa membebani server/Firebase.
 */

export interface ProcessMediaResult {
  file: File;
  type: 'image' | 'video' | 'document';
  originalSize: number;
  compressedSize: number;
}

const MAX_TARGET_VIDEO_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_FALLBACK_VIDEO_BYTES = 15 * 1024 * 1024; // 15 MB batas toleransi
const MAX_DOC_BYTES = 10 * 1024 * 1024; // 10 MB untuk dokumen
const MAX_VIDEO_DURATION_SECONDS = 90; // Rekomendasi maksimal 90 detik untuk bukti kendala

/**
 * Cek apakah file merupakan gambar
 */
export function isImageFile(file: File): boolean {
  return file.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(file.name);
}

/**
 * Cek apakah file merupakan video
 */
export function isVideoFile(file: File): boolean {
  return file.type.startsWith('video/') || /\.(mp4|mov|webm|m4v|3gp|avi|mkv)$/i.test(file.name);
}

/**
 * Cek apakah URL atau nama file adalah video
 */
export function isVideoUrl(url?: string | null, mimeType?: string | null): boolean {
  if (!url && !mimeType) return false;
  if (mimeType?.startsWith('video/')) return true;
  if (!url) return false;
  return /\.(mp4|mov|webm|m4v|3gp|avi|mkv)($|\?)/i.test(url);
}

/**
 * Kompresi gambar client-side via HTML5 Canvas
 * Menurunkan resolusi foto kamera HP (misal 4000x3000 -> 1600x1200) dan kualitas JPEG 0.8
 * Dari 8-15 MB menyusut menjadi ~300KB - 800KB dalam hitungan milidetik.
 */
export async function compressImage(
  file: File,
  maxWidth = 1600,
  maxHeight = 1600,
  quality = 0.8
): Promise<File> {
  // Jika file sudah sangat kecil (di bawah 400 KB), langsung kirim apa adanya
  if (file.size <= 400 * 1024) return file;

  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        let width = img.width;
        let height = img.height;

        if (width > height) {
          if (width > maxWidth) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          }
        } else {
          if (height > maxHeight) {
            width = Math.round((width * maxHeight) / height);
            height = maxHeight;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(file); // fallback jika canvas gagal

        ctx.drawImage(img, 0, 0, width, height);

        canvas.toBlob(
          (blob) => {
            if (!blob || blob.size >= file.size) {
              return resolve(file); // jika hasil kompresi malah lebih besar, pakai aslinya
            }
            const cleanName = file.name.replace(/\.[^/.]+$/, "") + ".jpg";
            const compressedFile = new File([blob], cleanName, {
              type: 'image/jpeg',
              lastModified: Date.now(),
            });
            resolve(compressedFile);
          },
          'image/jpeg',
          quality
        );
      };
      img.onerror = () => resolve(file);
      img.src = e.target?.result as string;
    };
    reader.onerror = () => resolve(file);
    reader.readAsDataURL(file);
  });
}

/**
 * Ambil metadata video (durasi, dimensi) di browser
 */
function getVideoMetadata(file: File): Promise<{ duration: number; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    const url = URL.createObjectURL(file);
    video.src = url;

    video.onloadedmetadata = () => {
      URL.revokeObjectURL(url);
      resolve({
        duration: video.duration || 0,
        width: video.videoWidth || 1280,
        height: video.videoHeight || 720,
      });
    };

    video.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Format video tidak didukung oleh browser."));
    };
  });
}

/**
 * Kompresi video di browser menggunakan Canvas + MediaRecorder
 * Mereduksi resolusi ke 720p dan bitrate yang disesuaikan dengan durasi video
 */
async function compressVideoInBrowser(
  file: File,
  metadata: { duration: number; width: number; height: number },
  onProgress?: (text: string) => void
): Promise<File> {
  const duration = metadata.duration;
  // Hitung target bitrate dinamis agar total file selalu sekitar 6-8 MB (di bawah limit 10 MB)
  const targetBytes = 7.5 * 1024 * 1024;
  const calculatedBitrate = Math.floor((targetBytes * 8) / Math.max(duration, 5));
  // Batasi bitrate antara 600 kbps s/d 2.5 Mbps
  const videoBitrate = Math.min(2_500_000, Math.max(600_000, calculatedBitrate));

  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.src = URL.createObjectURL(file);
    video.muted = true;
    video.playsInline = true;

    // Tentukan ukuran downscale (maksimal 720p)
    let targetWidth = metadata.width;
    let targetHeight = metadata.height;
    const maxDim = 1280;

    if (targetWidth > targetHeight) {
      if (targetWidth > maxDim) {
        targetHeight = Math.round((targetHeight * maxDim) / targetWidth);
        targetWidth = maxDim;
      }
    } else {
      if (targetHeight > maxDim) {
        targetWidth = Math.round((targetWidth * maxDim) / targetHeight);
        targetHeight = maxDim;
      }
    }

    // Pastikan dimensi genap untuk encoder
    targetWidth = Math.floor(targetWidth / 2) * 2;
    targetHeight = Math.floor(targetHeight / 2) * 2;

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');

    if (!ctx) {
      URL.revokeObjectURL(video.src);
      return reject(new Error("Canvas context gagal dimuat"));
    }

    // Cari format MediaRecorder yang didukung browser
    const mimeTypes = [
      'video/mp4;codecs=avc1',
      'video/mp4',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm'
    ];
    let selectedMime = '';
    for (const mime of mimeTypes) {
      if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mime)) {
        selectedMime = mime;
        break;
      }
    }

    if (!selectedMime) {
      URL.revokeObjectURL(video.src);
      return reject(new Error("MediaRecorder video tidak didukung di browser ini"));
    }

    const stream = canvas.captureStream(24);
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, {
        mimeType: selectedMime,
        videoBitsPerSecond: videoBitrate,
      });
    } catch {
      URL.revokeObjectURL(video.src);
      return reject(new Error("Gagal menginisialisasi video recorder"));
    }

    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    recorder.onstop = () => {
      URL.revokeObjectURL(video.src);
      const outputBlob = new Blob(chunks, { type: selectedMime.split(';')[0] });
      const ext = selectedMime.includes('mp4') ? '.mp4' : '.webm';
      const cleanName = file.name.replace(/\.[^/.]+$/, "") + ext;
      const compressedFile = new File([outputBlob], cleanName, {
        type: selectedMime.split(';')[0],
        lastModified: Date.now(),
      });
      resolve(compressedFile);
    };

    let animationId: number;
    const drawFrame = () => {
      if (video.paused || video.ended) return;
      ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
      
      if (onProgress && duration > 0) {
        const percent = Math.min(99, Math.round((video.currentTime / duration) * 100));
        onProgress(`Mengoptimalkan video... ${percent}%`);
      }

      animationId = requestAnimationFrame(drawFrame);
    };

    video.oncanplay = () => {
      // Jalankan playback lebih cepat (1.5x) agar proses kompresi lebih cepat selesai
      video.playbackRate = 1.5;
      recorder.start(100);
      video.play().catch(reject);
      drawFrame();
    };

    video.onended = () => {
      cancelAnimationFrame(animationId);
      if (recorder.state !== 'inactive') {
        recorder.stop();
      }
    };

    video.onerror = () => {
      cancelAnimationFrame(animationId);
      URL.revokeObjectURL(video.src);
      reject(new Error("Gagal membaca file video"));
    };
  });
}

/**
 * Fungsi utama untuk memproses media sebelum diunggah ke Firebase Storage.
 * - Gambar: Dikonversi ke JPEG berkualitas tinggi namun sangat ringan (< 1MB).
 * - Video:
 *   - Cek durasi (maksimal 90 detik).
 *   - Jika ukuran sudah <= 10MB, langsung dipakai tanpa kompresi berat.
 *   - Jika > 10MB, dikompresi otomatis via Canvas + MediaRecorder ke resolusi 720p & target < 10MB.
 * - Dokumen: Batas maksimal 10MB.
 */
export async function processMediaForUpload(
  file: File,
  onProgress?: (statusText: string) => void
): Promise<ProcessMediaResult> {
  const originalSize = file.size;

  // 1. Gambar
  if (isImageFile(file)) {
    if (onProgress) onProgress("Mengoptimalkan foto...");
    const compressed = await compressImage(file);
    return {
      file: compressed,
      type: 'image',
      originalSize,
      compressedSize: compressed.size,
    };
  }

  // 2. Video
  if (isVideoFile(file)) {
    if (onProgress) onProgress("Memeriksa video...");
    let metadata;
    try {
      metadata = await getVideoMetadata(file);
    } catch {
      // Jika browser tidak bisa baca metadata, gunakan file aslinya bila <= 10MB
      if (file.size <= MAX_TARGET_VIDEO_BYTES) {
        return { file, type: 'video', originalSize, compressedSize: file.size };
      }
      throw new Error("Format video tidak dapat diproses. Mohon gunakan format MP4, WebM, atau MOV.");
    }

    if (metadata.duration > MAX_VIDEO_DURATION_SECONDS) {
      throw new Error(
        `Durasi video (${Math.round(metadata.duration)} detik) terlalu panjang. Mohon kirimkan rekaman kendala maksimal 90 detik agar cepat diproses.`
      );
    }

    // Jika video sudah di bawah batas 10MB, tidak perlu kompresi ulang agar kualitas 100% terjaga
    if (file.size <= MAX_TARGET_VIDEO_BYTES) {
      return {
        file,
        type: 'video',
        originalSize,
        compressedSize: file.size,
      };
    }

    // Jika ukuran video di atas 10MB, lakukan kompresi client-side
    try {
      if (onProgress) onProgress("Mengoptimalkan ukuran video...");
      const compressed = await compressVideoInBrowser(file, metadata, onProgress);

      // Cek apakah hasilnya memenuhi syarat (dengan toleransi aman s/d 15MB)
      if (compressed.size <= MAX_FALLBACK_VIDEO_BYTES) {
        return {
          file: compressed,
          type: 'video',
          originalSize,
          compressedSize: compressed.size,
        };
      }

      // Jika kompresi selesai tapi masih di atas batas
      throw new Error(
        `Ukuran video setelah dioptimalkan masih ${Math.round(compressed.size / (1024 * 1024))}MB. Mohon perpendek durasi video atau turunkan resolusi rekaman kamera.`
      );
    } catch (err: any) {
      // Jika browser tidak mendukung kompresi (misal Safari lama)
      if (file.size <= MAX_FALLBACK_VIDEO_BYTES) {
        // Masih masuk toleransi toleran 15MB
        return { file, type: 'video', originalSize, compressedSize: file.size };
      }
      throw new Error(
        err.message || "Ukuran video melebihi batas 10MB. Mohon kirimkan video dengan durasi lebih pendek atau ukuran lebih kecil."
      );
    }
  }

  // 3. Dokumen lain (PDF, DOC, DOCX, dll.)
  if (file.size > MAX_DOC_BYTES) {
    throw new Error("Maksimal ukuran dokumen adalah 10MB.");
  }

  return {
    file,
    type: 'document',
    originalSize,
    compressedSize: file.size,
  };
}
