"use client";

import React, { useEffect, useRef, useState } from 'react';
import { Sparkles, Clock, Headphones } from 'lucide-react';
import { getServiceOperatingHours, HUMAN_WAIT_TIMEOUT_MS } from '@/lib/serviceOperatingHours';
import { authHeaders } from '@/lib/ticketAccess';
import { isStaffModeArmed } from '@/lib/aiTimeoutGuard';

export interface ServiceChatModeBarProps {
  ticketId: string;
  pin: string;
  ticket: Record<string, unknown> | null | undefined;
  variant?: 'luxury' | 'minimal';
}

function toTimestampMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'string') {
    const ms = new Date(val).getTime();
    return Number.isNaN(ms) ? 0 : ms;
  }
  if (val instanceof Date) return val.getTime();
  if (typeof val === 'object') {
    const obj = val as { toMillis?: () => number; toDate?: () => Date; seconds?: number; _seconds?: number };
    if (typeof obj.toMillis === 'function') return obj.toMillis();
    if (typeof obj.toDate === 'function') return obj.toDate().getTime();
    if (typeof obj.seconds === 'number') return obj.seconds * 1000;
    if (typeof obj._seconds === 'number') return obj._seconds * 1000;
  }
  return 0;
}

/**
 * Toggle mode chat pelanggan (Asisten AI <-> Chat After Sales) yang tersinkronisasi realtime
 * dengan timer otomatis 10 menit dan jam operasional Service Center (Senin–Jumat 08.30–17.00 WIB).
 */
export default function ServiceChatModeBar({
  ticketId,
  pin,
  ticket,
  variant = 'luxury',
}: ServiceChatModeBarProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busyMode, setBusyMode] = useState<'ai' | 'human' | null>(null);
  const firedForReqRef = useRef<number>(0);

  const status = String(ticket?.status || '');
  const isFinished = ['Closed', 'Cancelled', 'Void'].includes(status);
  const rawHumanRequested = ticket?.humanRequested === true;
  const reqMs = toTimestampMs(ticket?.humanRequestedAt);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);

  // Auto-resume AI setelah 10 menit bila After Sales belum membalas
  useEffect(() => {
    if (isFinished || !rawHumanRequested || !reqMs || !ticketId) return;

    const fireTimeoutResume = async () => {
      if (firedForReqRef.current === reqMs) return;
      firedForReqRef.current = reqMs;
      try {
        await fetch('/api/service/consultation-bot', {
          method: 'POST',
          headers: await authHeaders(),
          body: JSON.stringify({ ticketId, pin, mode: 'human_timeout' }),
        });
      } catch {
        // retry on next remount / staff sweep if transient network error
      }
    };

    const delay = reqMs + HUMAN_WAIT_TIMEOUT_MS - Date.now();
    if (delay <= 0) {
      fireTimeoutResume();
      return;
    }

    const timer = setTimeout(fireTimeoutResume, delay + 300);
    return () => clearTimeout(timer);
  }, [isFinished, rawHumanRequested, reqMs, ticketId, pin]);

  if (!ticket || isFinished) return null;

  const expired10m = rawHumanRequested && reqMs > 0 && nowMs - reqMs >= HUMAN_WAIT_TIMEOUT_MS;
  const handledMs = toTimestampMs(ticket?.humanTimeoutHandledAt);
  const aiTookOver = rawHumanRequested && handledMs > 0 && handledMs >= reqMs;
  const isAfterSalesActive = rawHumanRequested && !expired10m && !aiTookOver;
  const remainingMins = reqMs > 0
    ? Math.max(1, Math.ceil((reqMs + HUMAN_WAIT_TIMEOUT_MS - nowMs) / 60_000))
    : 10;
  const opHours = getServiceOperatingHours(new Date(nowMs));
  // Tombol staf sudah ditekan, tapi belum ada pertanyaan: menunggu pelanggan mengetik.
  const isArmed = !isAfterSalesActive && isStaffModeArmed(toTimestampMs(ticket?.staffModeArmedAt), nowMs);
  const staffSelected = isAfterSalesActive || isArmed;

  const switchMode = async (target: 'ai' | 'human') => {
    if (busyMode) return;
    if (target === 'ai' && !staffSelected) return;
    if (target === 'human' && staffSelected) return;

    setBusyMode(target);
    try {
      await fetch('/api/service/cost-decision', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify(
          target === 'ai'
            ? { ticketId, pin, action: 'resume_ai' }
            : { ticketId, pin, action: 'request_human', reason: 'Pelanggan memilih chat langsung ke After Sales' }
        ),
      });
      setNowMs(Date.now());
    } finally {
      setBusyMode(null);
    }
  };

  const isLuxury = variant === 'luxury';

  return (
    <div
      className={
        isLuxury
          ? 'max-w-4xl mx-auto mb-2 flex flex-wrap items-center justify-between gap-2'
          : 'mb-2.5 flex flex-wrap items-center justify-between gap-2'
      }
    >
      <div
        role="group"
        aria-label="Mode Asisten Chat"
        className="inline-flex items-center p-0.5 rounded-full bg-gray-100 border border-black/10"
      >
        <button
          type="button"
          disabled={Boolean(busyMode)}
          onClick={() => switchMode('ai')}
          aria-pressed={!staffSelected}
          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold transition cursor-pointer disabled:opacity-60 ${
            !staffSelected
              ? 'bg-[#131317] text-white shadow-2xs'
              : 'text-gray-600 hover:text-black'
          }`}
        >
          <Sparkles size={12} />
          <span>{busyMode === 'ai' ? 'Beralih…' : 'Asisten AI'}</span>
        </button>

        <button
          type="button"
          disabled={Boolean(busyMode)}
          onClick={() => switchMode('human')}
          aria-pressed={staffSelected}
          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold transition cursor-pointer disabled:opacity-60 ${
            staffSelected
              ? 'bg-[#131317] text-white shadow-2xs'
              : 'text-gray-600 hover:text-black'
          }`}
        >
          <Headphones size={12} />
          <span>{busyMode === 'human' ? 'Menghubungkan…' : 'Minta Dijawab Staf'}</span>
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        {!staffSelected && !isLuxury && (
          <button
            type="button"
            disabled={Boolean(busyMode)}
            onClick={() => switchMode('human')}
            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white border border-black/15 hover:border-black text-[#131317] font-semibold transition cursor-pointer disabled:opacity-60"
          >
            <Headphones size={11} />
            <span>Minta Dijawab Staf →</span>
          </button>
        )}
        {isArmed ? (
          <span role="status" className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-900 font-semibold">
            <Headphones size={11} />
            Tulis pertanyaan Anda, pesan berikutnya diteruskan ke staf
          </span>
        ) : isAfterSalesActive ? (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-900 font-semibold">
            <Clock size={11} />
            Menunggu After Sales · otomatis balik ke AI dlm {remainingMins} mnt
          </span>
        ) : (
          <span className="hidden sm:inline text-gray-500 font-medium">
            {rawHumanRequested ? 'Asisten AI aktif · permintaan ke staf tetap menunggu dibalas' : 'Respon cepat Asisten AI aktif'}
          </span>
        )}

        {!opHours.isOpen && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-gray-100 border border-black/10 text-gray-700 font-medium">
            Di luar jam kerja (Senin–Jumat 08.30–17.00 WIB, Sabtu–Minggu libur)
          </span>
        )}
      </div>
    </div>
  );
}
