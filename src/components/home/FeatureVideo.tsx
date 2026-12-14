/** Video lebar 16:9 (bose.co.kr: 1300×731, YouTube autoplay tanpa suara, berulang). */
export default function FeatureVideo({ youtubeUrl, fileUrl, posterUrl }: { youtubeUrl?: string; fileUrl?: string; posterUrl?: string }) {
  const ytId = youtubeUrl?.match(/(?:youtu\.be\/|v=|embed\/|shorts\/)([\w-]{11})/)?.[1];
  if (!ytId && !fileUrl) return null;
  return (
    <section aria-label="Video" className="kr-ui bg-white pt-[40px] md:pt-[60px]">
      <div className="max-w-[1340px] mx-auto md:px-[20px]">
        <div className="relative w-full aspect-video bg-black overflow-hidden">
          {ytId ? (
            <iframe
              className="absolute inset-0 w-full h-full"
              src={`https://www.youtube-nocookie.com/embed/${ytId}?autoplay=1&mute=1&loop=1&playlist=${ytId}&controls=0&rel=0&playsinline=1&modestbranding=1`}
              title="Video Bose" allow="autoplay; encrypted-media; picture-in-picture" loading="lazy"
            />
          ) : (
            <video className="absolute inset-0 w-full h-full object-cover" src={fileUrl} poster={posterUrl?.startsWith('https://cdn.sanity.io/') ? `${posterUrl}?w=1300&fit=max&q=80&auto=format` : posterUrl} autoPlay muted loop playsInline preload="metadata" />
          )}
        </div>
      </div>
    </section>
  );
}
