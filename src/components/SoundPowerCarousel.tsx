"use client";

import { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Play, ExternalLink } from 'lucide-react';

const getYouTubeId = (url: string) => {
  const match = url.match(/(?:youtu\.be\/|v\/|watch\?v=|embed\/)([^#&?]{11})/);
  return match ? match[1] : null;
};

const isDirectVideo = (url: string) => /\.(mp4|webm|mov|ogg)(\?.*)?$/i.test(url);

function VideoCard({ video }: { video: any }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [ytPlaying, setYtPlaying] = useState(false);

  const optimizedThumb = video.thumbnailUrl ? `${video.thumbnailUrl}?w=800&q=100&auto=format` : '';

  const fileUrl: string | null = video.videoFileUrl || null;
  const linkUrl: string | null = video.videoLinkUrl || null;
  const ytId = linkUrl ? getYouTubeId(linkUrl) : null;
  const isLink = !fileUrl && linkUrl && !isDirectVideo(linkUrl) && !ytId;

  const playableSrc: string | null = fileUrl || (linkUrl && isDirectVideo(linkUrl) ? linkUrl : null);
  const ytThumb = ytId ? `https://img.youtube.com/vi/${ytId}/maxresdefault.jpg` : null;
  const posterSrc = optimizedThumb || ytThumb || '';

  const wrapperClass = "relative w-[220px] md:w-[320px] aspect-[9/16] bg-gray-200 rounded-none overflow-hidden flex-shrink-0 snap-center cursor-pointer group shadow-[0_15px_40px_rgba(0,0,0,0.15)]";

  // YouTube: thumbnail → klik → inline iframe
  if (ytId) {
    return (
      <div className={wrapperClass} onClick={() => setYtPlaying(true)}>
        {ytPlaying ? (
          <iframe
            src={`https://www.youtube-nocookie.com/embed/${ytId}?autoplay=1&controls=1&modestbranding=1&rel=0`}
            className="absolute inset-0 w-full h-full border-0"
            allow="autoplay; encrypted-media; fullscreen"
            allowFullScreen
          />
        ) : (
          <>
            <img
              src={posterSrc}
              alt={video.caption || 'video'}
              className="absolute inset-0 w-full h-full object-cover transition-transform duration-700 group-hover:scale-105"
            />
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="w-16 h-16 bg-black/50 rounded-full flex items-center justify-center backdrop-blur-md group-hover:scale-110 transition-transform duration-300">
                <Play className="w-6 h-6 text-white ml-1" fill="currentColor" />
              </div>
            </div>
            {video.caption && (
              <div className="absolute bottom-0 left-0 w-full p-6 bg-gradient-to-t from-black/80 to-transparent pointer-events-none">
                <p className="text-white font-bold text-base leading-tight drop-shadow-md">{video.caption}</p>
              </div>
            )}
          </>
        )}
      </div>
    );
  }

  // File upload / direct video link
  if (playableSrc) {
    return (
      <div
        className={wrapperClass}
        onMouseEnter={() => { videoRef.current?.play().catch(() => {}); setIsPlaying(true); }}
        onMouseLeave={() => { if (videoRef.current) { videoRef.current.pause(); videoRef.current.currentTime = 0; } setIsPlaying(false); }}
        onClick={() => { if (isPlaying) { videoRef.current?.pause(); setIsPlaying(false); } else { videoRef.current?.play().catch(() => {}); setIsPlaying(true); } }}
      >
        <video
          ref={videoRef}
          src={playableSrc}
          className="absolute inset-0 w-full h-full object-cover transition-transform duration-700 group-hover:scale-105"
          muted loop playsInline poster={posterSrc}
        />
        <div className={`absolute inset-0 flex items-center justify-center transition-opacity duration-300 pointer-events-none ${isPlaying ? 'opacity-0' : 'opacity-100'}`}>
          <div className="w-16 h-16 bg-black/40 rounded-full flex items-center justify-center backdrop-blur-md">
            <Play className="w-6 h-6 text-white ml-1" fill="currentColor" />
          </div>
        </div>
        {video.caption && (
          <div className="absolute bottom-0 left-0 w-full p-6 bg-gradient-to-t from-black/80 to-transparent pointer-events-none">
            <p className="text-white font-bold text-base leading-tight drop-shadow-md">{video.caption}</p>
          </div>
        )}
      </div>
    );
  }

  // External link fallback
  if (isLink && linkUrl) {
    return (
      <a href={linkUrl} target="_blank" rel="noopener noreferrer" className={wrapperClass}>
        <img src={posterSrc} alt={video.caption || 'video'} className="absolute inset-0 w-full h-full object-cover" />
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="w-16 h-16 bg-black/40 rounded-full flex items-center justify-center backdrop-blur-md">
            <ExternalLink className="w-6 h-6 text-white" />
          </div>
        </div>
        {video.caption && (
          <div className="absolute bottom-0 left-0 w-full p-6 bg-gradient-to-t from-black/80 to-transparent pointer-events-none">
            <p className="text-white font-bold text-base leading-tight drop-shadow-md">{video.caption}</p>
          </div>
        )}
      </a>
    );
  }

  return null;
}

export default function SoundPowerCarousel({ data }: { data: any }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  
  if (!data || !data.videos || data.videos.length === 0) return null;

  const scroll = (direction: 'left' | 'right') => {
    if (scrollRef.current) {
      const amount = direction === 'left' ? -350 : 350;
      scrollRef.current.scrollBy({ left: amount, behavior: 'smooth' });
    }
  };

  return (
    <div className="py-24 bg-white border-t border-gray-200">
      <div className="max-w-[1440px] mx-auto px-4 md:px-8 lg:px-10 mb-10">
        <h2 className="text-4xl md:text-[56px] font-black tracking-tighter uppercase mb-4 text-[#131317]">{data.title || 'Sound is Power'}</h2>
        <p className="text-lg md:text-xl text-gray-700 font-medium">{data.subtitle}</p>
      </div>

      <div className="relative max-w-[1440px] mx-auto px-4 md:px-8 lg:px-10 group">
        <button 
          onClick={() => scroll('left')}
          className="absolute left-8 md:left-12 top-1/2 -translate-y-1/2 z-10 w-14 h-14 bg-white border border-gray-200 shadow-xl rounded-full flex items-center justify-center hover:bg-gray-100 hover:scale-105 active:scale-95 transition-all opacity-0 group-hover:opacity-100 hidden md:flex"
        >
          <ChevronLeft className="w-8 h-8 text-black" />
        </button>

        <div ref={scrollRef} className="flex gap-6 overflow-x-auto snap-x snap-mandatory hide-scrollbar pb-12 pt-4 -mx-4 px-4 md:mx-0 md:px-0">
          {data.videos.map((vid: any, idx: number) => (
            <VideoCard key={idx} video={vid} />
          ))}
        </div>

        <button 
          onClick={() => scroll('right')}
          className="absolute right-8 md:right-12 top-1/2 -translate-y-1/2 z-10 w-14 h-14 bg-white border border-gray-200 shadow-xl rounded-full flex items-center justify-center hover:bg-gray-100 hover:scale-105 active:scale-95 transition-all opacity-0 group-hover:opacity-100 hidden md:flex"
        >
          <ChevronRight className="w-8 h-8 text-black" />
        </button>
      </div>
    </div>
  );
}