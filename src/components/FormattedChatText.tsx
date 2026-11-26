import React from 'react';

const BOLD_SEGMENT_RE = /(\*[^\s*\n](?:[^*\n]*?[^\s*\n])?\*)/g;

/**
 * Merender teks chat yang memakai format *tebal* menjadi elemen <strong>
 * tanpa merusak baris baru (whitespace-pre-wrap) atau bullet biasa.
 */
export function FormattedChatText({ text }: { text: string }) {
  if (!text) return null;
  const segments = text.split(BOLD_SEGMENT_RE);
  return (
    <>
      {segments.map((seg, i) => {
        if (seg.length >= 3 && seg.startsWith('*') && seg.endsWith('*')) {
          return (
            <strong key={i} className="font-bold">
              {seg.slice(1, -1)}
            </strong>
          );
        }
        return <React.Fragment key={i}>{seg}</React.Fragment>;
      })}
    </>
  );
}
