import { NextResponse } from 'next/server';
import { BetaAnalyticsDataClient } from '@google-analytics/data';
import { verifyAdminRequest } from '@/lib/firebaseAdmin';

export async function GET(request: Request) {
  // Data traffic situs hanya untuk staf.
  if (!(await verifyAdminRequest(request))) return NextResponse.json({ error: 'Akses ditolak.' }, { status: 401 });
  try {
    const propertyId = process.env.GA4_PROPERTY_ID;
    const clientEmail = process.env.GA4_CLIENT_EMAIL;
    const privateKey = process.env.GA4_PRIVATE_KEY;
    const projectId = process.env.GA4_PROJECT_ID;

    // 1. INISIALISASI KLIEN GA4 (Mode Kompatibilitas Next.js)
    const analyticsDataClient = new BetaAnalyticsDataClient({
      credentials: {
        client_email: clientEmail,
        private_key: privateKey?.replace(/\\n/g, '\n'),
      },
      projectId: projectId, 
      fallback: true,
    });

    // 2. TARIK SEMUA DATA ANALYTICS & REALTIME DARI GOOGLE
    const [trafficResponse, deviceResponse, pagesResponse, cityResponse, channelResponse, realtimeResponse] = await Promise.all([
      // A. Trafik 30 Hari
      analyticsDataClient.runReport({
        property: `properties/${propertyId}`,
        dateRanges: [{ startDate: '30daysAgo', endDate: 'today' }],
        dimensions: [{ name: 'date' }],
        metrics: [{ name: 'activeUsers' }, { name: 'screenPageViews' }],
      }),
      // B. Kategori Perangkat
      analyticsDataClient.runReport({
        property: `properties/${propertyId}`,
        dateRanges: [{ startDate: '30daysAgo', endDate: 'today' }],
        dimensions: [{ name: 'deviceCategory' }],
        metrics: [{ name: 'activeUsers' }],
      }),
      // C. Top 8 Halaman Terpopuler
      analyticsDataClient.runReport({
        property: `properties/${propertyId}`,
        dateRanges: [{ startDate: '30daysAgo', endDate: 'today' }],
        dimensions: [{ name: 'pagePath' }],
        metrics: [{ name: 'screenPageViews' }],
        limit: 8,
      }),
      // D. Demografi / Kota Pengunjung (Indonesia)
      analyticsDataClient.runReport({
        property: `properties/${propertyId}`,
        dateRanges: [{ startDate: '30daysAgo', endDate: 'today' }],
        dimensions: [{ name: 'city' }],
        metrics: [{ name: 'activeUsers' }],
        limit: 8,
      }),
      // E. Saluran Sumber Trafik (Direct, Organic, Social, dll)
      analyticsDataClient.runReport({
        property: `properties/${propertyId}`,
        dateRanges: [{ startDate: '30daysAgo', endDate: 'today' }],
        dimensions: [{ name: 'sessionDefaultChannelGroup' }],
        metrics: [{ name: 'sessions' }, { name: 'activeUsers' }],
        limit: 8,
      }),
      // F. Realtime Aktif (30 Menit Terakhir)
      analyticsDataClient.runRealtimeReport({
        property: `properties/${propertyId}`,
        metrics: [{ name: 'activeUsers' }],
      }).catch(() => [{ rows: [] }])
    ]);

    // 3. FORMAT DATA
    const trafficData = trafficResponse[0].rows?.map((row) => ({
      date: row.dimensionValues?.[0].value?.replace(/(\d{4})(\d{2})(\d{2})/, '$3/$2'),
      users: parseInt(row.metricValues?.[0].value || '0', 10),
      views: parseInt(row.metricValues?.[1].value || '0', 10),
    })).sort((a: any, b: any) => a.date.localeCompare(b.date)) || [];

    const deviceData = deviceResponse[0].rows?.map((row) => ({
      name: row.dimensionValues?.[0].value || 'Unknown',
      value: parseInt(row.metricValues?.[0].value || '0', 10),
    })) || [];

    const topPagesData = pagesResponse[0].rows?.map((row) => ({
      path: row.dimensionValues?.[0].value || '/',
      views: parseInt(row.metricValues?.[0].value || '0', 10),
    })) || [];

    const citiesData = cityResponse[0].rows?.map((row) => ({
      city: row.dimensionValues?.[0].value || 'Unknown',
      users: parseInt(row.metricValues?.[0].value || '0', 10),
    })) || [];

    const channelsData = channelResponse[0].rows?.map((row) => ({
      channel: row.dimensionValues?.[0].value || 'Direct',
      sessions: parseInt(row.metricValues?.[0].value || '0', 10),
      users: parseInt(row.metricValues?.[1].value || '0', 10),
    })) || [];

    const realtimeUsers = parseInt(realtimeResponse[0].rows?.[0]?.metricValues?.[0]?.value || '0', 10);
    const totalUsers = deviceData.reduce((acc, curr) => acc + curr.value, 0);
    const totalViews = trafficData.reduce((acc, curr) => acc + curr.views, 0);

    return NextResponse.json({ 
      data: {
        traffic: trafficData,
        devices: deviceData,
        topPages: topPagesData,
        cities: citiesData,
        channels: channelsData,
        realtime: { activeUsers: realtimeUsers },
        summary: { totalUsers, totalViews, realtimeUsers }
      } 
    });

  } catch (error: any) {
    console.error('❌ GOOGLE API ERROR DETAILS:', error);
    return NextResponse.json({ error: "Gagal menarik data dari Google Analytics API." }, { status: 500 });
  }
}