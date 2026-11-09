'use client';

import { useState, useEffect } from 'react';
import Script from 'next/script';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '@/lib/firebase';

export default function TrackingScripts() {
  const [consent, setConsent] = useState({ analytics: true, marketing: false });

  // Default config dari env
  const [tagsConfig, setTagsConfig] = useState({
    gtmId: process.env.NEXT_PUBLIC_GTM_ID || 'GTM-MMKW7WQ4',
    gtmEnabled: true,
    gaId: process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID || 'G-YS0HYGZ8YG',
    gaEnabled: true,
    metaPixelId: process.env.NEXT_PUBLIC_META_PIXEL_ID || '',
    metaPixelEnabled: true,
    tiktokPixelId: '',
    tiktokPixelEnabled: true,
    googleAdsId: '',
    googleAdsEnabled: true,
  });

  // 1. Sinkronisasi preferensi Cookie Consent
  const loadConsent = () => {
    const saved = localStorage.getItem('bose_cookie_consent');
    if (!saved) return;
    try {
      const parsed = JSON.parse(saved);
      setConsent({
        analytics: parsed.analytics === true,
        marketing: parsed.marketing === true,
      });
    } catch {
      // malformed — ignore
    }
  };

  useEffect(() => {
    loadConsent();
    window.addEventListener('cookieConsentUpdated', loadConsent);
    return () => window.removeEventListener('cookieConsentUpdated', loadConsent);
  }, []);

  // 2. Realtime listener ke Firestore settings/marketing_tags
  // Memungkinkan admin mengubah atau mengaktifkan Pixel langsung dari web dashboard
  useEffect(() => {
    try {
      const unsub = onSnapshot(doc(db, 'settings', 'marketing_tags'), (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          setTagsConfig(prev => ({
            ...prev,
            gtmId: data.gtmId || prev.gtmId,
            gtmEnabled: data.gtmEnabled ?? true,
            gaId: data.gaId || prev.gaId,
            gaEnabled: data.gaEnabled ?? true,
            metaPixelId: data.metaPixelId ?? prev.metaPixelId,
            metaPixelEnabled: data.metaPixelEnabled ?? true,
            tiktokPixelId: data.tiktokPixelId ?? prev.tiktokPixelId,
            tiktokPixelEnabled: data.tiktokPixelEnabled ?? true,
            googleAdsId: data.googleAdsId ?? prev.googleAdsId,
            googleAdsEnabled: data.googleAdsEnabled ?? true,
          }));
        }
      });
      return () => unsub();
    } catch {
      // fallback ke nilai default env jika Firestore offline
    }
  }, []);

  // 3. Google Consent Mode v2 Update
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const w = window as any;
    if (!w.gtag) {
      w.dataLayer = w.dataLayer || [];
      w.gtag = function () {
        w.dataLayer.push(arguments);
      };
    }
    w.gtag('consent', 'update', {
      analytics_storage: consent.analytics ? 'granted' : 'denied',
      ad_storage: consent.marketing ? 'granted' : 'denied',
      ad_user_data: consent.marketing ? 'granted' : 'denied',
      ad_personalization: consent.marketing ? 'granted' : 'denied',
    });
  }, [consent.analytics, consent.marketing]);

  const GTM_ID = tagsConfig.gtmEnabled ? tagsConfig.gtmId : '';
  const GA_ID = tagsConfig.gaEnabled ? tagsConfig.gaId : '';
  const META_ID = tagsConfig.metaPixelEnabled ? tagsConfig.metaPixelId : '';
  const TIKTOK_ID = tagsConfig.tiktokPixelEnabled ? tagsConfig.tiktokPixelId : '';
  const GOOGLE_ADS_ID = tagsConfig.googleAdsEnabled ? tagsConfig.googleAdsId : '';

  return (
    <>
      {/* ========================================= */}
      {/* 1. GOOGLE TAG MANAGER (GTM) */}
      {/* ========================================= */}
      {GTM_ID && (
        <Script
          id="google-tag-manager"
          strategy="afterInteractive"
          dangerouslySetInnerHTML={{
            __html: `
              (function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':
              new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],
              j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src=
              'https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);
              })(window,document,'script','dataLayer','${GTM_ID}');
            `,
          }}
        />
      )}

      {/* ========================================= */}
      {/* 2. GOOGLE ANALYTICS 4 (gtag.js) */}
      {/* ========================================= */}
      {consent.analytics && GA_ID && (
        <>
          <Script
            strategy="afterInteractive"
            src={`https://www.googletagmanager.com/gtag/js?id=${GA_ID}`} 
          />
          <Script
            id="google-analytics"
            strategy="afterInteractive"
            dangerouslySetInnerHTML={{
              __html: `
                window.dataLayer = window.dataLayer || [];
                function gtag(){dataLayer.push(arguments);}
                gtag('js', new Date());
                gtag('config', '${GA_ID}', {
                  page_path: window.location.pathname,
                  cookie_domain: 'none',
                });
                ${GOOGLE_ADS_ID ? `gtag('config', '${GOOGLE_ADS_ID}');` : ''}
              `,
            }}
          />
        </>
      )}

      {/* ========================================= */}
      {/* 3. META (FACEBOOK) PIXEL */}
      {/* ========================================= */}
      {consent.marketing && META_ID && (
        <Script
          id="meta-pixel"
          strategy="afterInteractive"
          dangerouslySetInnerHTML={{
            __html: `
              !function(f,b,e,v,n,t,s)
              {if(f.fbq)return;n=f.fbq=function(){n.callMethod?
              n.callMethod.apply(n,arguments):n.queue.push(arguments)};
              if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
              n.queue=[];t=b.createElement(e);t.async=!0;
              t.src=v;s=b.getElementsByTagName(e)[0];
              s.parentNode.insertBefore(t,s)}(window, document,'script',
              'https://connect.facebook.net/en_US/fbevents.js');
              fbq('init', '${META_ID}'); 
              fbq('track', 'PageView');
            `,
          }}
        />
      )}

      {/* ========================================= */}
      {/* 4. TIKTOK PIXEL */}
      {/* ========================================= */}
      {consent.marketing && TIKTOK_ID && (
        <Script
          id="tiktok-pixel"
          strategy="afterInteractive"
          dangerouslySetInnerHTML={{
            __html: `
              !function (w, d, t) {
                w.TiktokAnalyticsObject=t;var ttq=w[t]=w[t]||[];ttq.methods=["page","track","identify","instances","debug","on","off","once","ready","alias","group","enableCookie","disableCookie"],ttq.setAndDefer=function(t,e){t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}};for(var i=0;i<ttq.methods.length;i++)ttq.setAndDefer(ttq,ttq.methods[i]);ttq.instance=function(t){for(var e=ttq._i[t]||[],n=0;n<ttq.methods.length;n++)ttq.setAndDefer(e,ttq.methods[n]);return e};ttq.load=function(e,n){var i="https://analytics.tiktok.com/i18n/pixel/events.js";ttq._i=ttq._i||{},ttq._i[e]=[],ttq._i[e]._u=i,ttq._t=ttq._t||{},ttq._t[e]=+new Date,ttq._o=ttq._o||{},ttq._o[e]=n||{};var o=document.createElement("script");o.type="text/javascript",o.async=!0,o.src=i+"?sdkid="+e+"&lib="+t;var a=document.getElementsByTagName("script")[0];a.parentNode.insertBefore(o,a)};
                ttq.load('${TIKTOK_ID}');
                ttq.page();
              }(window, document, 'ttq');
            `,
          }}
        />
      )}
    </>
  );
}