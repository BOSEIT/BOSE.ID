"use client";

import { useEffect, useState, useMemo } from 'react';
import { PremiumAlert, PremiumConfirm } from '@/lib/premiumAlert';
import { db, auth } from '@/lib/firebase';
import { collection, getDocs, query, orderBy, getDoc, doc, where, setDoc } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { DollarSign, ShoppingBag, Truck, Clock, TrendingUp, TrendingDown, Power, Filter, Trophy, Store, Calendar, Download, Layers, Tag, User, AlertTriangle, Activity, Zap, XCircle, Gift, Globe, Settings } from 'lucide-react';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, BarChart, Bar, PieChart, Pie, Cell, Legend } from 'recharts';
import * as XLSX from 'xlsx';
import { formatIndoDateTime } from '@/lib/ticketExportHelper';
import AnalyticsChart from '../AnalyticsChart';
import AccurateStockPanel from '../AccurateStockPanel';


export default function AdminDashboard() {
  const [loading, setLoading] = useState(true);
  const [userRole, setUserRole] = useState('ADMIN');
  const [isLive, setIsLive] = useState(false);
  const [accurateEnabled, setAccurateEnabled] = useState(false);
  const [accurateStatus, setAccurateStatus] = useState<'idle' | 'testing' | 'ok' | 'error'>('idle');
  const [accurateMsg, setAccurateMsg] = useState('');

  // --- STATE DINAMIS CONFIG MEMBERSHIP & PAJAK ---
  const [silverThreshold, setSilverThreshold] = useState(10000000);
  const [platinumThreshold, setPlatinumThreshold] = useState(30000000);
  const [taxRate, setTaxRate] = useState(11);
  const [savingConfig, setSavingConfig] = useState(false);

  // --- STATE SUBSIDI ONGKIR ---
  const [subsidyEnabled, setSubsidyEnabled] = useState(false);
  const [subsidyAmount, setSubsidyAmount] = useState(50000);
  const [subsidyStartDate, setSubsidyStartDate] = useState('');
  const [subsidyEndDate, setSubsidyEndDate] = useState('');
  const [savingSubsidy, setSavingSubsidy] = useState(false);
  const [dashboardTab, setDashboardTab] = useState<'SALES' | 'WEB' | 'OPERATIONS'>('SALES');

  // RAW DATA
  const [allOrders, setAllOrders] = useState<any[]>([]);
  
  // FILTER STATES (BI DASHBOARD)
  const [timeRange, setTimeRange] = useState<'today' | 'week' | 'month' | 'year' | 'custom'>('month');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [branchFilter, setBranchFilter] = useState('ALL');

  const router = useRouter();

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (!user) router.push('/admin9726/login');
      else fetchDashboardData(user.uid);
    });
    return () => unsubscribe();
  }, []);

  const fetchDashboardData = async (uid: string) => {
    try {
      // Lihat catatan senada di admin9726/layout.tsx — di browser yang beneran baru,
      // query Firestore pertama abis login bisa nembak sebelum token auth fresh
      // ke-attach ke koneksinya, diam-diam gagal & dashboard nongol kosong.
      await auth.currentUser?.getIdToken();
      const userDoc = await getDoc(doc(db, "users", uid));
      const userData = userDoc.data();
      const role = userData?.role || '';
      setUserRole(role);

      if (role === 'SUPERADMIN') {
        const configRef = doc(db, "settings", "global_config");
        const configDoc = await getDoc(configRef);
        if (configDoc.exists()) {
          const cData = configDoc.data();
          setIsLive(cData.isLive || false);
          setAccurateEnabled(cData.accurateEnabled || false);
          setSilverThreshold(cData.silverThreshold || 10000000);
          setPlatinumThreshold(cData.platinumThreshold || 30000000);
          setTaxRate(cData.taxRate || 11);
        } else {
          await setDoc(configRef, { isLive: false, silverThreshold: 10000000, platinumThreshold: 30000000 }, { merge: true });
          setIsLive(false);
        }

        const shippingSnap = await getDoc(doc(db, "settings", "shipping"));
        if (shippingSnap.exists()) {
          const s = shippingSnap.data();
          setSubsidyEnabled(s.subsidyEnabled || false);
          setSubsidyAmount(s.subsidyAmount || 50000);
          setSubsidyStartDate(s.subsidyStartDate || '');
          setSubsidyEndDate(s.subsidyEndDate || '');
        }
      }

      let q;
      if (role === 'ADMIN') {
        // [+] FIX: Berikan nilai default 'gudang-utama' jika storeId milik admin tersebut belum ada di database
        q = query(collection(db, "orders"), where("storeId", "==", userData?.storeId || "gudang-utama"), orderBy("createdAt", "asc"));
      } else {
        q = query(collection(db, "orders"), orderBy("createdAt", "asc"));
      }

      const snapshot = await getDocs(q);
      const ordersData = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      
      setAllOrders(ordersData);
    } catch (error) {
      console.error("Gagal memuat dashboard:", error);
    } finally {
      setLoading(false);
    }
  };

  const toggleLiveMode = async () => {
    const newStatus = !isLive;
    const result = await PremiumConfirm.fire({
      title: 'Ubah Mode Engine?',
      text: `Anda yakin ingin merubah sistem ke mode ${newStatus ? 'LIVE' : 'SIMULASI'}?`,
      icon: 'question',
      confirmButtonText: 'Ya, Ubah Mode'
    });

    if (result.isConfirmed) {
      try {
        await setDoc(doc(db, "settings", "global_config"), { isLive: newStatus }, { merge: true });
        setIsLive(newStatus);
        PremiumAlert.fire({ title: 'Berhasil', text: `Sistem sekarang berada di mode: ${newStatus ? 'LIVE' : 'SIMULASI'}`, icon: 'success' });
      } catch (error) {
        PremiumAlert.fire({ title: 'Gagal', text: 'Gagal merubah status Live Mode.', icon: 'error' });
      }
    }
  };

  const toggleAccurate = async () => {
    const newStatus = !accurateEnabled;

    if (newStatus) {
      // Test connection before enabling
      setAccurateStatus('testing');
      setAccurateMsg('');
      try {
        await setDoc(doc(db, "settings", "global_config"), { accurateEnabled: true }, { merge: true });
        setAccurateEnabled(true);
        const res = await fetch('/api/accurate', { headers: { Authorization: `Bearer ${await auth.currentUser?.getIdToken()}` } });
        const data = await res.json();
        if (data.connected) {
          setAccurateStatus('ok');
          setAccurateMsg(data.message || 'Terhubung ke Accurate.');
        } else {
          setAccurateStatus('error');
          setAccurateMsg(data.reason || data.error || 'Koneksi gagal.');
          // Rollback if test fails
          await setDoc(doc(db, "settings", "global_config"), { accurateEnabled: false }, { merge: true });
          setAccurateEnabled(false);
        }
      } catch (e: any) {
        setAccurateStatus('error');
        setAccurateMsg('Gagal menghubungi endpoint Accurate.');
        await setDoc(doc(db, "settings", "global_config"), { accurateEnabled: false }, { merge: true });
        setAccurateEnabled(false);
      }
    } else {
      await setDoc(doc(db, "settings", "global_config"), { accurateEnabled: false }, { merge: true });
      setAccurateEnabled(false);
      setAccurateStatus('idle');
      setAccurateMsg('');
    }
  };

  const testAccurateConnection = async () => {
    setAccurateStatus('testing');
    setAccurateMsg('');
    try {
      const res = await fetch('/api/accurate', { headers: { Authorization: `Bearer ${await auth.currentUser?.getIdToken()}` } });
      const data = await res.json();
      if (data.connected) {
        setAccurateStatus('ok');
        setAccurateMsg(data.message || 'Terhubung ke Accurate.');
      } else {
        setAccurateStatus('error');
        setAccurateMsg(data.reason || data.error || 'Koneksi gagal.');
      }
    } catch {
      setAccurateStatus('error');
      setAccurateMsg('Gagal menghubungi endpoint Accurate.');
    }
  };

  const handleSaveMembershipConfig = async () => {
    setSavingConfig(true);
    try {
      await setDoc(doc(db, "settings", "global_config"), {
        silverThreshold: Number(silverThreshold),
        platinumThreshold: Number(platinumThreshold),
        taxRate: Number(taxRate) 
      }, { merge: true });
      PremiumAlert.fire({ title: 'Tersimpan', text: 'Batas minimal belanja membership & pajak berhasil diperbarui secara global!', icon: 'success' });
    } catch (error) {
      PremiumAlert.fire({ title: 'Error', text: 'Gagal menyimpan konfigurasi.', icon: 'error' });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleSaveSubsidy = async () => {
    setSavingSubsidy(true);
    try {
      await setDoc(doc(db, "settings", "shipping"), {
        subsidyEnabled,
        subsidyAmount: Number(subsidyAmount),
        subsidyStartDate: subsidyStartDate || null,
        subsidyEndDate: subsidyEndDate || null,
      }, { merge: true });
      PremiumAlert.fire({ title: 'Tersimpan', text: 'Konfigurasi subsidi ongkir berhasil diperbarui!', icon: 'success' });
    } catch {
      PremiumAlert.fire({ title: 'Error', text: 'Gagal menyimpan konfigurasi subsidi.', icon: 'error' });
    } finally {
      setSavingSubsidy(false);
    }
  };

  // ==========================================
  // ENTERPRISE B.I ANALYTICS ENGINE
  // ==========================================
  const analytics = useMemo(() => {
    const now = new Date();
    let start = new Date(0);
    let end = new Date();

    // 1. FILTER WAKTU (Time Range Presets)
    if (timeRange === 'today') {
      start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    } else if (timeRange === 'week') {
      const firstDay = now.getDate() - now.getDay();
      start = new Date(now.getFullYear(), now.getMonth(), firstDay);
    } else if (timeRange === 'month') {
      start = new Date(now.getFullYear(), now.getMonth(), 1);
    } else if (timeRange === 'year') {
      start = new Date(now.getFullYear(), 0, 1);
    } else if (timeRange === 'custom' && dateFrom && dateTo) {
      start = new Date(dateFrom);
      end = new Date(dateTo);
      end.setHours(23, 59, 59, 999);
    }

    // 2. FILTER DATA UTAMA
    const filtered = allOrders.filter(o => {
      const oDate = new Date(o.createdAt);
      const isTimeMatch = oDate >= start && oDate <= end;
      const isBranchMatch = branchFilter === 'ALL' || o.storeId === branchFilter;
      return isTimeMatch && isBranchMatch;
    });

    let revenue = 0, netRevenue = 0, productOnlyRevenue = 0, shippingRevenue = 0, pending = 0, shipped = 0, totalItemsSold = 0;
    let totalSubsidySpent = 0, subsidyOrderCount = 0;
    const revenueByDate: Record<string, number> = {};
    const peakHours: Record<string, number> = {};
    const productSales: Record<string, { name: string, qty: number, revenue: number }> = {};
    const storeSales: Record<string, number> = {};
    let onlineCount = 0;
    let offlineCount = 0;
    let promoRevenue = 0;
    let organicRevenue = 0;
    const customerSales: Record<string, { name: string, email: string, rev: number, orders: number }> = {};

    // Inisialisasi Peak Hours (Jam 09:00 - 22:00)
    for (let i = 9; i <= 22; i++) peakHours[`${i}:00`] = 0;

    filtered.forEach((o) => {
      const isPaidOrCompleted = ['PAID', 'SHIPPED', 'COMPLETED'].includes(o.status);
      
      if (isPaidOrCompleted) {
        // Ambil data biaya pendukung dengan proteksi fallback angka 0
        const oShipping = o.shippingCost || 0;
        const oTax = o.taxAmount || 0;
        
        // Gross Revenue tetap menghitung uang masuk total ke rekening perusahaan
        revenue += o.totalAmount || 0;

        // Subsidi ongkir
        if (o.shippingSubsidy > 0) {
          totalSubsidySpent += o.shippingSubsidy;
          subsidyOrderCount++;
        }

        // [+] ISOLASI KETAT SINKRONISASI ANGKA ANALYTIC BERSIH
        shippingRevenue += oShipping;
        productOnlyRevenue += (o.totalAmount || 0) - oShipping - oTax; // Bersih produk saja tanpa gangguan ongkir & pajak
        netRevenue += (o.totalAmount || 0) - oShipping; // Total Uang dari Produk + Pajak murni diluar ongkir

        // Items & UPT Logic
        const orderItemsCount = o.items?.reduce((sum: number, i: any) => sum + i.quantity, 0) || 0;
        totalItemsSold += orderItemsCount;

        // Peak Hours Logic
        const oDate = new Date(o.createdAt);
        const hourLabel = `${oDate.getHours()}:00`;
        if (peakHours[hourLabel] !== undefined) peakHours[hourLabel]++;

        // Growth Trajectory Logic: RE-CONFIGURED agar murni menampilkan angka Produk + Pajak saja, diluar Ongkir!
        const formatLabel = timeRange === 'today' ? hourLabel : oDate.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
        const isolatedProductGraphValue = (o.totalAmount || 0) - oShipping;
        revenueByDate[formatLabel] = (revenueByDate[formatLabel] || 0) + isolatedProductGraphValue;

        // Omnichannel Logic
        if (o.type === 'OFFLINE_POS' || o.paymentMethod?.includes('POS')) offlineCount++;
        else onlineCount++;

        // Promo vs Organic Impact
        if (o.discount && o.discount > 0) {
          promoRevenue += (o.totalAmount || 0);
        } else {
          organicRevenue += (o.totalAmount || 0);
        }

        // Customer Analytics
        const cKey = o.customerEmail || o.customerName || 'Guest';
        if (!customerSales[cKey]) {
          customerSales[cKey] = { name: o.customerName || 'Guest', email: o.customerEmail || '-', rev: 0, orders: 0 };
        }
        customerSales[cKey].rev += (o.totalAmount || 0);
        customerSales[cKey].orders += 1;

        // Store Leaderboard
        const branch = o.storeId || 'gudang-utama';
        storeSales[branch] = (storeSales[branch] || 0) + (o.totalAmount || 0);

        // Product Leaderboard
        o.items?.forEach((item: any) => {
          const key = `${item.name} (${item.color || 'Std'})`;
          if (!productSales[key]) productSales[key] = { name: key, qty: 0, revenue: 0 };
          productSales[key].qty += item.quantity;
          productSales[key].revenue += (item.price * item.quantity);
        });
      }

      if (['PENDING', 'PAID'].includes(o.status)) pending++;
      if (o.status === 'SHIPPED') shipped++;
    });

    const validOrdersCount = onlineCount + offlineCount;
    const aov = validOrdersCount > 0 ? revenue / validOrdersCount : 0;
    const upt = validOrdersCount > 0 ? totalItemsSold / validOrdersCount : 0;

    // --- Previous Period Comparison ---
    let prevStart = new Date(0);
    let prevEnd = new Date(start.getTime() - 1);
    if (timeRange === 'today') {
      prevStart = new Date(start.getTime() - 24 * 60 * 60 * 1000);
    } else if (timeRange === 'week') {
      prevStart = new Date(start.getTime() - 7 * 24 * 60 * 60 * 1000);
    } else if (timeRange === 'month') {
      prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      prevEnd = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
    } else if (timeRange === 'year') {
      prevStart = new Date(now.getFullYear() - 1, 0, 1);
      prevEnd = new Date(now.getFullYear() - 1, 11, 31, 23, 59, 59, 999);
    }
    const prevFiltered = timeRange !== 'custom' ? allOrders.filter(o => {
      const oDate = new Date(o.createdAt);
      const isBranchMatch = branchFilter === 'ALL' || o.storeId === branchFilter;
      return oDate >= prevStart && oDate <= prevEnd && isBranchMatch && ['PAID', 'SHIPPED', 'COMPLETED'].includes(o.status);
    }) : [];
    const prevRevenue = prevFiltered.reduce((s, o) => s + (o.totalAmount || 0), 0);
    const prevOrderCount = prevFiltered.length;
    const pctRevChange = prevRevenue > 0 ? ((revenue - prevRevenue) / prevRevenue * 100) : null;
    const pctOrderChange = prevOrderCount > 0 ? ((validOrdersCount - prevOrderCount) / prevOrderCount * 100) : null;

    // --- Cancellation Rate ---
    const cancelledCount = filtered.filter(o => o.status === 'CANCELLED').length;
    const cancellationRate = filtered.length > 0 ? (cancelledCount / filtered.length * 100) : 0;

    // --- Total Discount Given ---
    const totalDiscountGiven = filtered.filter(o => ['PAID', 'SHIPPED', 'COMPLETED'].includes(o.status))
      .reduce((s, o) => s + (o.discount || 0), 0);

    // --- Bundle Performance Analytics ---
    const bundleOrderIds = new Set<string>();
    const bundleMap: Record<string, { title: string; orders: number; revenue: number }> = {};

    filtered.forEach((o) => {
      if (!['PAID', 'SHIPPED', 'COMPLETED'].includes(o.status)) return;
      const bundleItems = (o.items || []).filter((item: any) =>
        item.bundleTitle ||
        (typeof item.id === 'string' && (item.id.endsWith('-main') || item.id.endsWith('-bundle')))
      );
      if (bundleItems.length === 0) return;

      const key = o.orderId || o.id;
      bundleOrderIds.add(key);

      const title = bundleItems.find((i: any) => i.bundleTitle)?.bundleTitle || 'Bundle';
      if (!bundleMap[title]) bundleMap[title] = { title, orders: 0, revenue: 0 };
      bundleMap[title].orders += 1;
      bundleMap[title].revenue += bundleItems.reduce(
        (s: number, item: any) => s + (item.price || 0) * (item.quantity || 1), 0
      );
    });

    const totalBundleOrders = bundleOrderIds.size;
    const topBundles = Object.values(bundleMap).sort((a, b) => b.orders - a.orders);
    const totalBundleRevenue = topBundles.reduce((s, b) => s + b.revenue, 0);

    // --- Avg Fulfillment Days (estimasi dari warrantyExpiry — 1 tahun = completedAt) ---
    const completedWithWarranty = filtered.filter(o => o.status === 'COMPLETED' && o.warrantyExpiry);
    const avgFulfillmentDays = completedWithWarranty.length > 0
      ? completedWithWarranty.reduce((sum, o) => {
          const completedAt = new Date(o.warrantyExpiry).getTime() - 365 * 24 * 60 * 60 * 1000;
          return sum + (completedAt - new Date(o.createdAt).getTime()) / (1000 * 60 * 60 * 24);
        }, 0) / completedWithWarranty.length
      : 0;

    // --- Operational Alerts (dari allOrders, bukan filtered) ---
    const unroutedCount = allOrders.filter(o =>
      ['PENDING', 'PAID'].includes(o.status) &&
      o.type !== 'OFFLINE_POS' &&
      o.address?.street !== 'AMBIL DI TOKO' &&
      !(o.isRouted || !!o.storeId)
    ).length;
    const now24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const stalePaidCount = allOrders.filter(o => o.status === 'PAID' && new Date(o.createdAt) < now24h).length;
    const activeShippedCount = allOrders.filter(o => o.status === 'SHIPPED').length;

    // --- Payment Method Breakdown ---
    const paymentMethods: Record<string, number> = {};
    filtered.filter(o => ['PAID', 'SHIPPED', 'COMPLETED'].includes(o.status)).forEach(o => {
      const pm = o.type === 'OFFLINE_POS' ? 'POS / Cash'
        : o.paymentMethod?.includes('bank') ? 'Bank Transfer'
        : o.paymentMethod?.includes('credit') ? 'Credit Card'
        : (o.paymentMethod?.includes('gopay') || o.paymentMethod?.includes('dana') || o.paymentMethod?.includes('ovo')) ? 'E-Wallet'
        : o.paymentMethod?.includes('qris') ? 'QRIS'
        : 'Midtrans';
      paymentMethods[pm] = (paymentMethods[pm] || 0) + 1;
    });
    const chartPaymentMethods = Object.entries(paymentMethods)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);

    // --- Monthly Recap (12 bulan tahun berjalan) ---
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const monthlyMap: Record<string, { revenue: number; orders: number }> = {};
    monthNames.forEach(m => (monthlyMap[m] = { revenue: 0, orders: 0 }));
    allOrders.filter(o => {
      const isBranchMatch = branchFilter === 'ALL' || o.storeId === branchFilter;
      return ['PAID', 'SHIPPED', 'COMPLETED'].includes(o.status) &&
        new Date(o.createdAt).getFullYear() === now.getFullYear() &&
        isBranchMatch;
    }).forEach(o => {
      const m = monthNames[new Date(o.createdAt).getMonth()];
      monthlyMap[m].revenue += o.totalAmount || 0;
      monthlyMap[m].orders += 1;
    });
    const chartMonthly = monthNames.map(m => ({ name: m, Revenue: monthlyMap[m].revenue, Orders: monthlyMap[m].orders }));

    const chartGrowth = Object.keys(revenueByDate).map(date => ({ name: date, Revenue: revenueByDate[date] }));
    const chartPeakHours = Object.keys(peakHours).map(hour => ({ name: hour, Orders: peakHours[hour] }));
    const chartOmni = [
      { name: 'Online (Web)', value: onlineCount },
      { name: 'In-Store (POS)', value: offlineCount }
    ];

    const topProducts = Object.values(productSales).sort((a, b) => b.qty - a.qty).slice(0, 5);
    const topStores = Object.keys(storeSales).map(store => ({
      name: store.replace(/-/g, ' ').toUpperCase(),
      revenue: storeSales[store]
    })).sort((a, b) => b.revenue - a.revenue);

    return {
      revenue, netRevenue, productOnlyRevenue, shippingRevenue,
      totalOrders: validOrdersCount, aov, upt, pending, shipped,
      pctRevChange, pctOrderChange,
      cancellationRate, totalDiscountGiven, avgFulfillmentDays,
      unroutedCount, stalePaidCount, activeShippedCount,
      chartPaymentMethods, chartMonthly,
      rawOrders: filtered,
      recent: [...filtered].reverse().slice(0, 5),
      chartGrowth: chartGrowth.length ? chartGrowth : [{ name: 'No Data', Revenue: 0 }],
      chartPeakHours,
      chartOmni,
      chartPromoImpact: [
        { name: 'With Promo Code', value: promoRevenue },
        { name: 'Organic (No Promo)', value: organicRevenue }
      ],
      topSpenders: Object.values(customerSales).sort((a, b) => b.rev - a.rev).slice(0, 10),
      topProducts, topStores,
      totalBundleOrders, topBundles, totalBundleRevenue,
      totalSubsidySpent, subsidyOrderCount,
    };
  }, [allOrders, timeRange, dateFrom, dateTo, branchFilter]);

  // [+] FUNGSI EXPORT MULTI-SHEET EXCEL
  const handleExportExcel = () => {
    const wb = XLSX.utils.book_new();

    // 1. Executive Summary Sheet
    const summaryData = [
      { Metric: "Report Period", Value: timeRange.toUpperCase() },
      { Metric: "Gross Revenue (Rp)", Value: analytics.revenue },
      { Metric: "Total Successful Orders", Value: analytics.totalOrders },
      { Metric: "Average Order Value (Rp)", Value: Math.round(analytics.aov) },
      { Metric: "Units Per Transaction", Value: Number(analytics.upt.toFixed(2)) },
    ];
    const wsSummary = XLSX.utils.json_to_sheet(summaryData);
    XLSX.utils.book_append_sheet(wb, wsSummary, "Executive Summary");

    // 2. Raw Orders Sheet
    const ordersData = analytics.rawOrders.map(o => ({
      "Order ID": o.orderId,
      "Date": formatIndoDateTime(o.createdAt),
      "Customer Name": o.customerName,
      "Email": o.customerEmail,
      "Store Branch": o.storeId || "Gudang Utama",
      "Type": o.type || "ONLINE",
      "Payment Method": o.paymentMethod || "Midtrans",
      "Total Amount (Rp)": o.totalAmount,
      "Status": o.status
    }));
    const wsOrders = XLSX.utils.json_to_sheet(ordersData);
    XLSX.utils.book_append_sheet(wb, wsOrders, "All Transactions");

    // 3. Top Products Sheet
    const wsProducts = XLSX.utils.json_to_sheet(analytics.topProducts);
    XLSX.utils.book_append_sheet(wb, wsProducts, "Top Products");

    // Eksekusi Download
    XLSX.writeFile(wb, `Bose_BI_Report_${timeRange.toUpperCase()}.xlsx`);
  };

  // Resolved date range for the active filter — always accurate regardless of preset
  const resolvedRange = useMemo(() => {
    const now = new Date();
    const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59);
    if (timeRange === 'today') {
      return { from: new Date(now.getFullYear(), now.getMonth(), now.getDate()), to: todayEnd };
    } else if (timeRange === 'week') {
      return { from: new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay()), to: todayEnd };
    } else if (timeRange === 'month') {
      return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: todayEnd };
    } else if (timeRange === 'year') {
      return { from: new Date(now.getFullYear(), 0, 1), to: todayEnd };
    } else if (dateFrom && dateTo) {
      const to = new Date(dateTo); to.setHours(23, 59, 59);
      return { from: new Date(dateFrom), to };
    }
    return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: todayEnd };
  }, [timeRange, dateFrom, dateTo]);

  const fmtD = (d: Date) => d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });

  if (loading) return <div className="p-10 font-bold animate-pulse text-gray-500">Generating Enterprise BI Data...</div>;

  const TAB_DEF = [
    { id: 'SALES', label: 'Penjualan', icon: <DollarSign size={13}/> },
    { id: 'WEB', label: 'Web Analytics', icon: <Globe size={13}/> },
    { id: 'OPERATIONS', label: 'Operasional', icon: <Settings size={13}/> },
  ];

  return (
    <div className="pb-20 font-sans text-[#131317]">

      {/* ── HEADER ──────────────────────────────────────────────────────── */}
      <div className="mb-6 flex flex-col xl:flex-row justify-between items-start xl:items-end gap-6">
        <div>
          <h1 className="text-4xl font-black uppercase tracking-tighter text-[#131317]">Command Center</h1>
          <p className="text-sm text-gray-500 font-medium mt-1">Enterprise Business Intelligence & Sales Analytics.</p>
        </div>
        <div className="flex flex-col md:flex-row items-start md:items-center gap-3 flex-wrap w-full xl:w-auto">

          {/* ── Quick Preset Pills ── */}
          <div className="flex items-center bg-gray-100 p-1 rounded-2xl gap-0.5">
            {([
              { id: 'today', label: 'Hari Ini' },
              { id: 'week',  label: 'Minggu Ini' },
              { id: 'month', label: 'Bulan Ini' },
              { id: 'year',  label: 'Tahun Ini' },
            ] as { id: typeof timeRange; label: string }[]).map(({ id, label }) => (
              <button
                key={id}
                onClick={() => { setTimeRange(id); setDateFrom(''); setDateTo(''); }}
                className={`px-3.5 py-1.5 text-[11px] font-black uppercase tracking-widest rounded-xl transition-all duration-200 ${
                  timeRange === id ? 'bg-white text-[#131317] shadow-sm' : 'text-gray-400 hover:text-gray-700'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* ── Date Range Chip — always visible, dark when custom ── */}
          <div className={`flex items-center gap-2.5 px-4 py-2.5 rounded-2xl border transition-all duration-200 ${
            timeRange === 'custom'
              ? 'bg-[#131317] border-[#131317] shadow-lg'
              : 'bg-white border-gray-200 hover:border-gray-400 shadow-sm'
          }`}>
            <Calendar size={13} className={`shrink-0 ${timeRange === 'custom' ? 'text-white/40' : 'text-gray-400'}`} />

            {timeRange !== 'custom' ? (
              <button
                onClick={() => {
                  setDateFrom(resolvedRange.from.toISOString().split('T')[0]);
                  setDateTo(resolvedRange.to.toISOString().split('T')[0]);
                  setTimeRange('custom');
                }}
                className="text-[12px] font-bold text-gray-700 hover:text-black transition-colors whitespace-nowrap"
              >
                {fmtD(resolvedRange.from)}
                <span className="text-gray-300 mx-1.5">—</span>
                {fmtD(resolvedRange.to)}
              </button>
            ) : (
              <>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={e => setDateFrom(e.target.value)}
                  className="text-[12px] font-bold bg-transparent outline-none text-white w-[105px] cursor-pointer [color-scheme:dark]"
                />
                <span className="text-white/25 font-bold text-xs shrink-0">—</span>
                <input
                  type="date"
                  value={dateTo}
                  onChange={e => setDateTo(e.target.value)}
                  className="text-[12px] font-bold bg-transparent outline-none text-white w-[105px] cursor-pointer [color-scheme:dark]"
                />
                <button
                  onClick={() => { setTimeRange('month'); setDateFrom(''); setDateTo(''); }}
                  className="text-white/30 hover:text-white transition-colors font-black text-xs shrink-0 ml-0.5"
                  title="Reset ke bulan ini"
                >
                  ✕
                </button>
              </>
            )}
          </div>

          {/* ── Branch Filter + Export (SUPERADMIN only) ── */}
          {userRole === 'SUPERADMIN' && (
            <div className="flex items-center gap-3 flex-wrap">
              <div className="flex items-center bg-white border border-gray-200 rounded-2xl shadow-sm px-4 py-2.5 gap-2">
                <Store size={13} className="text-gray-400 shrink-0" />
                <select
                  value={branchFilter}
                  onChange={e => setBranchFilter(e.target.value)}
                  className="text-[11px] font-bold uppercase tracking-widest outline-none bg-transparent cursor-pointer text-[#131317]"
                >
                  <option value="ALL">All Branches</option>
                  {Array.from(new Set(allOrders.map(o => o.storeId).filter(Boolean))).map(s => (
                    <option key={s as string} value={s as string}>{String(s).replace(/-/g, ' ')}</option>
                  ))}
                </select>
              </div>
              <button
                onClick={handleExportExcel}
                className="flex items-center gap-2 bg-[#131317] text-white px-5 py-2.5 rounded-2xl font-bold text-[11px] uppercase tracking-widest hover:bg-black transition-all hover:-translate-y-0.5 shadow-md"
              >
                <Download size={13} /> Export Excel
              </button>
            </div>
          )}

        </div>
      </div>

      {/* ── SUB-TABS ────────────────────────────────────────────────────── */}
      <div className="flex items-center gap-1 mb-8 bg-black/5 p-1.5 rounded-2xl w-fit">
        {TAB_DEF.map(tab => (
          <button key={tab.id} onClick={() => setDashboardTab(tab.id as any)}
            className={`flex items-center gap-2 px-5 py-2 text-[11px] font-black uppercase tracking-widest rounded-xl transition-all duration-200 ${dashboardTab === tab.id ? 'bg-white text-[#131317] shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>
            {tab.icon}{tab.label}
          </button>
        ))}
      </div>

      {/* ══════════════════════════════════════════════════════════════════
          TAB: PENJUALAN (SALES)
      ══════════════════════════════════════════════════════════════════ */}
      {dashboardTab === 'SALES' && (
        <div>
          {/* KPI Row 1 */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-3">
            <div className="bg-white p-5 rounded-[20px] border border-gray-100 shadow-sm flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <div className="w-8 h-8 bg-gray-50 text-black rounded-full flex items-center justify-center border border-gray-100"><DollarSign size={16} /></div>
                {analytics.pctRevChange !== null && (
                  <span className={`flex items-center gap-0.5 text-[10px] font-black px-1.5 py-0.5 rounded-lg ${analytics.pctRevChange >= 0 ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-600'}`}>
                    {analytics.pctRevChange >= 0 ? <TrendingUp size={10}/> : <TrendingDown size={10}/>}
                    {Math.abs(analytics.pctRevChange).toFixed(1)}%
                  </span>
                )}
              </div>
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-0.5">Gross Revenue</p>
              <p className="text-lg font-black tracking-tighter text-[#131317] break-all">Rp {analytics.revenue.toLocaleString('id-ID')}</p>
            </div>
            <div className="bg-gradient-to-br from-emerald-50 to-green-100 p-5 rounded-[20px] border border-green-200 shadow-sm flex flex-col gap-2">
              <div className="w-8 h-8 bg-white text-green-700 rounded-full flex items-center justify-center border border-green-200"><DollarSign size={16} /></div>
              <p className="text-[10px] font-bold text-green-600 uppercase tracking-widest mb-0.5">Net Product (Bersih)</p>
              <p className="text-lg font-black tracking-tighter text-green-800 break-all">Rp {analytics.productOnlyRevenue.toLocaleString('id-ID')}</p>
              <p className="text-[10px] text-green-600">Ongkir: Rp {analytics.shippingRevenue.toLocaleString('id-ID')}</p>
            </div>
            <div className="bg-white p-5 rounded-[20px] border border-gray-100 shadow-sm flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <div className="w-8 h-8 bg-gray-50 text-black rounded-full flex items-center justify-center border border-gray-100"><ShoppingBag size={16} /></div>
                {analytics.pctOrderChange !== null && (
                  <span className={`flex items-center gap-0.5 text-[10px] font-black px-1.5 py-0.5 rounded-lg ${analytics.pctOrderChange >= 0 ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-600'}`}>
                    {analytics.pctOrderChange >= 0 ? <TrendingUp size={10}/> : <TrendingDown size={10}/>}
                    {Math.abs(analytics.pctOrderChange).toFixed(1)}%
                  </span>
                )}
              </div>
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-0.5">Transactions</p>
              <p className="text-2xl font-black tracking-tighter text-[#131317]">{analytics.totalOrders}</p>
            </div>
            <div className="bg-white p-5 rounded-[20px] border border-gray-100 shadow-sm flex flex-col gap-2">
              <div className="w-8 h-8 bg-gray-50 text-black rounded-full flex items-center justify-center border border-gray-100"><TrendingUp size={16} /></div>
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-0.5">Avg. Order (AOV)</p>
              <p className="text-lg font-black tracking-tighter text-[#131317] break-all">Rp {analytics.aov.toLocaleString('id-ID')}</p>
            </div>
          </div>

          {/* KPI Row 2 */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
            <div className="bg-white p-5 rounded-[20px] border border-gray-100 shadow-sm flex flex-col gap-2">
              <div className="w-8 h-8 bg-gray-50 text-black rounded-full flex items-center justify-center border border-gray-100"><Layers size={16} /></div>
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-0.5">Units / Trans. (UPT)</p>
              <p className="text-2xl font-black tracking-tighter text-[#131317]">{analytics.upt.toFixed(2)}</p>
            </div>
            <div className={`p-5 rounded-[20px] border shadow-sm flex flex-col gap-2 ${analytics.cancellationRate > 15 ? 'bg-red-50 border-red-200' : 'bg-white border-gray-100'}`}>
              <div className={`w-8 h-8 rounded-full flex items-center justify-center border ${analytics.cancellationRate > 15 ? 'bg-red-100 text-red-600 border-red-200' : 'bg-gray-50 text-gray-500 border-gray-100'}`}><XCircle size={16} /></div>
              <p className={`text-[10px] font-bold uppercase tracking-widest mb-0.5 ${analytics.cancellationRate > 15 ? 'text-red-500' : 'text-gray-400'}`}>Cancellation Rate</p>
              <p className={`text-2xl font-black tracking-tighter ${analytics.cancellationRate > 15 ? 'text-red-700' : 'text-[#131317]'}`}>{analytics.cancellationRate.toFixed(1)}%</p>
            </div>
            <div className="bg-white p-5 rounded-[20px] border border-gray-100 shadow-sm flex flex-col gap-2">
              <div className="w-8 h-8 bg-gray-50 text-indigo-600 rounded-full flex items-center justify-center border border-gray-100"><Activity size={16} /></div>
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-0.5">Avg. Fulfillment</p>
              <p className="text-2xl font-black tracking-tighter text-[#131317]">{analytics.avgFulfillmentDays > 0 ? `${analytics.avgFulfillmentDays.toFixed(1)}d` : '—'}</p>
              <p className="text-[10px] text-gray-400">hari order → selesai</p>
            </div>
            <div className="bg-white p-5 rounded-[20px] border border-gray-100 shadow-sm flex flex-col gap-2">
              <div className="w-8 h-8 bg-gray-50 text-orange-500 rounded-full flex items-center justify-center border border-gray-100"><Tag size={16} /></div>
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-0.5">Total Diskon</p>
              <p className="text-lg font-black tracking-tighter text-[#131317] break-all">Rp {analytics.totalDiscountGiven.toLocaleString('id-ID')}</p>
            </div>
          </div>

          {/* ── Web & Tracking Intelligence Summary Card ── */}
          <div className="bg-gradient-to-r from-[#131317] via-[#1f1f26] to-[#131317] text-white p-5 md:p-6 rounded-[22px] shadow-lg mb-8 border border-white/10 flex flex-col md:flex-row items-start md:items-center justify-between gap-5">
            <div className="flex items-start sm:items-center gap-4">
              <div className="w-11 h-11 rounded-2xl bg-white/10 border border-white/15 flex items-center justify-center shrink-0 text-emerald-400">
                <Globe size={22} />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2 mb-1">
                  <span className="flex h-2 w-2 relative">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                  </span>
                  <span className="text-[10px] font-black uppercase tracking-widest text-emerald-400">Tracking Engine Live</span>
                  <span className="text-white/20 hidden sm:inline">•</span>
                  <span className="text-[10px] font-mono text-gray-300 bg-white/10 px-2 py-0.5 rounded">GTM: {process.env.NEXT_PUBLIC_GTM_ID || 'GTM-MMKW7WQ4'}</span>
                  <span className="text-[10px] font-mono text-gray-300 bg-white/10 px-2 py-0.5 rounded">GA4: {process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID || 'G-YS0HYGZ8YG'}</span>
                </div>
                <h3 className="text-base md:text-lg font-black tracking-tight text-white">Google Tag Manager &amp; Analytics Hub</h3>
                <p className="text-xs text-gray-400 mt-0.5">Pantauan data traffic pengunjung, event konversi e-commerce, dan compliance privasi live.</p>
              </div>
            </div>

            <div className="flex items-center gap-2.5 w-full md:w-auto justify-end shrink-0">
              <button
                onClick={() => setDashboardTab('WEB')}
                className="px-4 py-2.5 bg-white/10 hover:bg-white/15 text-white rounded-xl text-[11px] font-bold uppercase tracking-wider transition border border-white/10"
              >
                Tab Web
              </button>
              <Link
                href="/admin9726/analytics"
                className="flex items-center gap-1.5 px-4 py-2.5 bg-white text-[#131317] hover:bg-gray-100 rounded-xl text-[11px] font-black uppercase tracking-wider transition shadow-md hover:-translate-y-0.5"
              >
                Dashboard Lengkap →
              </Link>
            </div>
          </div>

          {/* Revenue Trajectory + Payment Methods */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-8">
            <div className="lg:col-span-2 bg-white p-6 rounded-[20px] border border-gray-100 shadow-sm">
              <div className="flex items-center justify-between mb-6">
                <h2 className="text-[13px] font-bold uppercase tracking-widest flex items-center gap-2"><TrendingUp size={16} className="text-indigo-500"/> Revenue Trajectory</h2>
                {analytics.pctRevChange !== null && (
                  <span className={`flex items-center gap-1 text-[11px] font-black px-2 py-1 rounded-xl ${analytics.pctRevChange >= 0 ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-600'}`}>
                    {analytics.pctRevChange >= 0 ? <TrendingUp size={11}/> : <TrendingDown size={11}/>}
                    {analytics.pctRevChange >= 0 ? '+' : ''}{analytics.pctRevChange.toFixed(1)}% vs periode sebelumnya
                  </span>
                )}
              </div>
              <div className="w-full h-[280px]">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={analytics.chartGrowth} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="colorRev" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#6366f1" stopOpacity={0.4}/>
                        <stop offset="95%" stopColor="#6366f1" stopOpacity={0}/>
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f0f0f0" />
                    <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#888' }} dy={10} />
                    <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#888' }} dx={-10} tickFormatter={(val) => `${(val/1000000).toFixed(1)}M`} />
                    <Tooltip cursor={{ stroke: '#c7d2fe', strokeWidth: 1, strokeDasharray: '3 3' }} contentStyle={{ borderRadius: '12px', border: '1px solid #e0e7ff', boxShadow: '0 8px 24px rgba(99,102,241,0.12)', fontSize: 12 }} formatter={(val: any) => [`Rp ${Number(val).toLocaleString('id-ID')}`, 'Revenue']} />
                    <Area type="monotone" dataKey="Revenue" stroke="#6366f1" strokeWidth={2.5} fillOpacity={1} fill="url(#colorRev)" dot={false} activeDot={{ r: 5, fill: '#6366f1', strokeWidth: 0 }} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
            <div className="bg-white p-6 rounded-[20px] border border-gray-100 shadow-sm flex flex-col">
              <h2 className="text-[13px] font-bold uppercase tracking-widest mb-4 flex items-center gap-2"><Zap size={16} className="text-yellow-500"/> Payment Methods</h2>
              {analytics.chartPaymentMethods.length === 0 ? (
                <p className="text-xs text-gray-400 font-medium text-center py-10">Belum ada data pembayaran.</p>
              ) : (
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={analytics.chartPaymentMethods} layout="vertical" margin={{ top: 0, right: 20, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#f0f0f0" />
                    <XAxis type="number" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#aaa' }} allowDecimals={false} />
                    <YAxis type="category" dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#555', fontWeight: 600 }} width={80} />
                    <Tooltip contentStyle={{ borderRadius: '12px', border: '1px solid #f0f0f0', boxShadow: '0 8px 24px rgba(0,0,0,0.08)', fontSize: 12 }} formatter={(v: any) => [`${v} orders`, '']} />
                    <Bar dataKey="value" radius={[0, 6, 6, 0]} fill="#131317" barSize={18} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          {/* Monthly Recap */}
          <div className="bg-white p-6 rounded-[20px] border border-gray-100 shadow-sm mb-8">
            <div className="mb-6">
              <h2 className="text-[13px] font-bold uppercase tracking-widest flex items-center gap-2"><Calendar size={16} className="text-indigo-500"/> Monthly Recap {new Date().getFullYear()}</h2>
              <p className="text-[11px] text-gray-400 font-medium mt-0.5">Revenue per bulan tahun berjalan (semua status berhasil)</p>
            </div>
            <div className="w-full h-[220px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics.chartMonthly} margin={{ top: 5, right: 10, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="barGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#6366f1" stopOpacity={1}/>
                      <stop offset="100%" stopColor="#8b5cf6" stopOpacity={0.7}/>
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f0f0f0" />
                  <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#888' }} dy={8} />
                  <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#aaa' }} tickFormatter={(v) => v >= 1000000 ? `${(v/1000000).toFixed(0)}M` : `${(v/1000).toFixed(0)}k`} />
                  <Tooltip cursor={{ fill: '#f5f3ff', radius: 4 }} contentStyle={{ borderRadius: '12px', border: '1px solid #e0e7ff', boxShadow: '0 10px 30px rgba(0,0,0,0.08)', fontSize: 12 }} formatter={(val: any) => [`Rp ${Number(val).toLocaleString('id-ID')}`, 'Revenue']} />
                  <Bar dataKey="Revenue" radius={[6, 6, 0, 0]} fill="url(#barGrad)" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Top Products + Branch Leaderboard */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-8">
            <div className="bg-white border border-gray-100 rounded-[20px] shadow-sm p-6">
              <h2 className="text-[13px] font-bold uppercase tracking-widest mb-6 flex items-center gap-2"><Trophy size={16} className="text-yellow-500"/> Top Performers</h2>
              {analytics.topProducts.length === 0 ? (
                <p className="text-xs text-gray-400 font-medium text-center py-10">Belum ada data penjualan.</p>
              ) : (
                <div className="space-y-5">
                  {analytics.topProducts.map((prod, idx) => (
                    <div key={idx} className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <span className="text-gray-300 font-black text-lg w-4">{idx + 1}</span>
                        <div>
                          <p className="text-[12px] font-bold text-[#131317] line-clamp-1 leading-snug">{prod.name}</p>
                          <p className="text-[10px] text-gray-500 font-bold uppercase tracking-widest mt-0.5">{prod.qty} Units Sold</p>
                        </div>
                      </div>
                      <span className="text-[11px] font-black text-green-600 text-right shrink-0 ml-2">Rp {prod.revenue.toLocaleString('id-ID')}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            {userRole === 'SUPERADMIN' ? (
              <div className="lg:col-span-2 bg-white border border-gray-100 rounded-[20px] shadow-sm p-6">
                <h2 className="text-[13px] font-bold uppercase tracking-widest mb-6 flex items-center gap-2"><Trophy size={16} className="text-yellow-500"/> Branch Leaderboard</h2>
                <div className="space-y-4">
                  {analytics.topStores.map((store, idx) => (
                    <div key={idx} className="flex items-center justify-between p-3 border-b border-gray-50 last:border-0 hover:bg-gray-50 rounded-lg transition-colors">
                      <div className="flex items-center gap-4">
                        <span className={`w-6 h-6 flex items-center justify-center rounded-full text-[10px] font-black ${idx === 0 ? 'bg-yellow-100 text-yellow-700' : idx === 1 ? 'bg-gray-200 text-gray-700' : idx === 2 ? 'bg-orange-100 text-orange-700' : 'text-gray-400'}`}>{idx + 1}</span>
                        <span className="font-bold text-[13px] uppercase tracking-wide">{store.name}</span>
                      </div>
                      <span className="font-black text-[13px]">Rp {store.revenue.toLocaleString('id-ID')}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="lg:col-span-2 bg-white border border-gray-100 rounded-[20px] shadow-sm p-6">
                <h2 className="text-[13px] font-bold uppercase tracking-widest mb-2 flex items-center gap-2"><Tag size={16} className="text-gray-400"/> Promo Impact (Revenue)</h2>
                <div className="w-full h-[250px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={analytics.chartPromoImpact} cx="50%" cy="50%" innerRadius={60} outerRadius={85} paddingAngle={5} dataKey="value">
                        <Cell fill="#10b981" />
                        <Cell fill="#f3f4f6" />
                      </Pie>
                      <Tooltip formatter={(value: any) => `Rp ${Number(value).toLocaleString('id-ID')}`} contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 20px rgba(0,0,0,0.1)' }} />
                      <Legend verticalAlign="bottom" height={36} iconType="circle" wrapperStyle={{ fontSize: '11px', fontWeight: 'bold' }}/>
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}
          </div>

          {/* Top Spenders + Promo Impact (SUPERADMIN only) */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-8">
            {userRole === 'SUPERADMIN' && (
              <div className="bg-white p-6 rounded-[20px] border border-gray-100 shadow-sm flex flex-col">
                <h2 className="text-[13px] font-bold uppercase tracking-widest mb-2 flex items-center gap-2"><Tag size={16} className="text-gray-400"/> Promo Impact</h2>
                <div className="w-full h-[250px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={analytics.chartPromoImpact} cx="50%" cy="50%" innerRadius={60} outerRadius={85} paddingAngle={5} dataKey="value">
                        <Cell fill="#10b981" />
                        <Cell fill="#f3f4f6" />
                      </Pie>
                      <Tooltip formatter={(value: any) => `Rp ${Number(value).toLocaleString('id-ID')}`} contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 20px rgba(0,0,0,0.1)' }} />
                      <Legend verticalAlign="bottom" height={36} iconType="circle" wrapperStyle={{ fontSize: '11px', fontWeight: 'bold' }}/>
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}
            <div className={`${userRole === 'SUPERADMIN' ? 'lg:col-span-2' : 'lg:col-span-3'} bg-white border border-gray-100 rounded-[20px] shadow-sm p-6 overflow-hidden`}>
              <h2 className="text-[13px] font-bold uppercase tracking-widest mb-6 flex items-center gap-2"><User size={16} className="text-blue-500"/> Top 10 Spenders</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm border-collapse">
                  <thead>
                    <tr className="bg-gray-50/50 border-b border-gray-100 text-[10px] uppercase tracking-widest text-gray-500">
                      <th className="py-3 px-2 font-bold">Rank</th>
                      <th className="py-3 px-2 font-bold">Customer</th>
                      <th className="py-3 px-2 font-bold text-center">Orders</th>
                      <th className="py-3 px-2 font-bold text-right">Total Spend</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analytics.topSpenders.length === 0 ? (
                      <tr><td colSpan={4} className="text-center p-8 text-gray-400 font-medium">Belum ada data pelanggan.</td></tr>
                    ) : (
                      analytics.topSpenders.map((cust, idx) => (
                        <tr key={idx} className="border-b border-gray-50 hover:bg-[#fafafa] transition-colors">
                          <td className="py-3 px-2">
                            <span className={`w-6 h-6 flex items-center justify-center rounded-md text-[10px] font-black ${idx === 0 ? 'bg-yellow-100 text-yellow-700' : idx === 1 ? 'bg-gray-200 text-gray-700' : idx === 2 ? 'bg-orange-100 text-orange-700' : 'text-gray-400'}`}>#{idx + 1}</span>
                          </td>
                          <td className="py-3 px-2">
                            <p className="font-bold text-[#131317] text-[13px]">{cust.name}</p>
                            <p className="text-[10px] text-gray-500 mt-0.5">{cust.email}</p>
                          </td>
                          <td className="py-3 px-2 text-center font-bold text-gray-600">{cust.orders}</td>
                          <td className="py-3 px-2 text-right font-black text-blue-700">Rp {cust.rev.toLocaleString('id-ID')}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Bundle Performance */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="flex flex-col gap-4">
              <div className="bg-[#131317] p-5 rounded-[20px] flex flex-col gap-2">
                <div className="w-8 h-8 bg-white/10 text-white rounded-full flex items-center justify-center"><Gift size={16} /></div>
                <p className="text-[10px] font-bold text-white/40 uppercase tracking-widest mb-0.5">Bundle Orders</p>
                <p className="text-3xl font-black tracking-tighter text-white">{analytics.totalBundleOrders}</p>
                <p className="text-[10px] text-white/30 mt-0.5 font-medium">
                  {analytics.totalOrders > 0 ? `${((analytics.totalBundleOrders / analytics.totalOrders) * 100).toFixed(1)}% dari total transaksi` : 'Belum ada data'}
                </p>
              </div>
              <div className="bg-white border border-gray-100 p-5 rounded-[20px] shadow-sm flex flex-col gap-2">
                <div className="w-8 h-8 bg-gray-50 text-emerald-600 rounded-full flex items-center justify-center border border-gray-100"><DollarSign size={16} /></div>
                <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-0.5">Bundle Revenue</p>
                <p className="text-lg font-black tracking-tighter text-[#131317] break-all">Rp {analytics.totalBundleRevenue.toLocaleString('id-ID')}</p>
                <p className="text-[10px] text-gray-400">
                  {analytics.revenue > 0 ? `${((analytics.totalBundleRevenue / analytics.revenue) * 100).toFixed(1)}% dari gross revenue` : ''}
                </p>
              </div>
            </div>
            <div className="lg:col-span-2 bg-white border border-gray-100 rounded-[20px] shadow-sm p-6">
              <h2 className="text-[13px] font-bold uppercase tracking-widest mb-5 flex items-center gap-2"><Gift size={16} className="text-[#131317]"/> Bundle Performance</h2>
              {analytics.topBundles.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-10 text-center">
                  <Gift size={28} className="text-gray-200 mb-3" />
                  <p className="text-sm font-bold text-gray-400">Belum ada bundle terjual</p>
                  <p className="text-[11px] text-gray-300 font-medium mt-1">Data muncul setelah ada transaksi bundle yang berhasil</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-gray-100 text-[10px] uppercase tracking-widest text-gray-400">
                        <th className="py-2 px-2 font-bold">Paket Bundle</th>
                        <th className="py-2 px-2 font-bold text-center">Terjual</th>
                        <th className="py-2 px-2 font-bold text-center">% Share</th>
                        <th className="py-2 px-2 font-bold text-right">Revenue</th>
                      </tr>
                    </thead>
                    <tbody>
                      {analytics.topBundles.map((bundle, idx) => {
                        const sharePct = analytics.totalBundleOrders > 0 ? ((bundle.orders / analytics.totalBundleOrders) * 100).toFixed(0) : '0';
                        return (
                          <tr key={idx} className="border-b border-gray-50 hover:bg-[#fafafa] transition-colors">
                            <td className="py-3 px-2">
                              <div className="flex items-center gap-2">
                                <span className={`w-5 h-5 flex items-center justify-center rounded-md text-[9px] font-black shrink-0 ${idx === 0 ? 'bg-yellow-100 text-yellow-700' : idx === 1 ? 'bg-gray-200 text-gray-700' : idx === 2 ? 'bg-orange-100 text-orange-700' : 'bg-gray-50 text-gray-400'}`}>{idx + 1}</span>
                                <p className="font-bold text-[13px] text-[#131317] line-clamp-1">{bundle.title}</p>
                              </div>
                            </td>
                            <td className="py-3 px-2 text-center">
                              <span className="font-black text-[14px] text-[#131317]">{bundle.orders}</span>
                              <span className="text-[10px] text-gray-400 font-medium ml-1">order</span>
                            </td>
                            <td className="py-3 px-2 text-center">
                              <div className="flex flex-col items-center gap-1">
                                <span className="font-black text-[11px] text-[#131317]">{sharePct}%</span>
                                <div className="w-16 h-1 bg-gray-100 rounded-full overflow-hidden">
                                  <div className="h-full bg-[#131317] rounded-full" style={{ width: `${sharePct}%` }} />
                                </div>
                              </div>
                            </td>
                            <td className="py-3 px-2 text-right">
                              <span className="font-black text-[13px] text-emerald-600">Rp {bundle.revenue.toLocaleString('id-ID')}</span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* Recent Transactions strip */}
          <div className="mt-6 bg-white border border-gray-100 rounded-[20px] shadow-sm overflow-hidden">
            <div className="p-5 border-b border-gray-50 flex items-center justify-between">
              <h2 className="text-[13px] font-bold uppercase tracking-widest">Recent Transactions</h2>
              <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">5 Terakhir</span>
            </div>
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#fcfcfc] border-b border-gray-100 text-[10px] uppercase tracking-widest text-gray-400">
                  <th className="p-4 pl-6 font-bold">Order ID</th>
                  <th className="p-4 font-bold">Customer</th>
                  <th className="p-4 font-bold">Total</th>
                  <th className="p-4 pr-6 font-bold text-right">Status</th>
                </tr>
              </thead>
              <tbody className="text-sm">
                {analytics.recent.length === 0 ? (
                  <tr><td colSpan={4} className="text-center p-8 text-gray-400 font-medium">Belum ada transaksi.</td></tr>
                ) : (
                  analytics.recent.map((order) => (
                    <tr key={order.id} className="border-b border-gray-50 hover:bg-[#fafafa] transition-colors">
                      <td className="p-4 pl-6 font-black text-[#131317]">{order.orderId}</td>
                      <td className="p-4 font-medium text-[13px]">{order.customerName}</td>
                      <td className="p-4 font-bold text-gray-600 text-[13px]">Rp {order.totalAmount?.toLocaleString('id-ID')}</td>
                      <td className="p-4 pr-6 text-right">
                        <span className={`px-2 py-1 text-[9px] font-black uppercase tracking-widest rounded ${order.status === 'SHIPPED' ? 'bg-green-100 text-green-700' : order.status === 'COMPLETED' ? 'bg-indigo-100 text-indigo-700' : order.status === 'PAID' ? 'bg-blue-100 text-blue-700' : 'bg-yellow-100 text-yellow-700'}`}>
                          {order.status}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════
          TAB: WEB ANALYTICS
      ══════════════════════════════════════════════════════════════════ */}
      {dashboardTab === 'WEB' && (
        <div>
          <div className="mb-8">
            <AnalyticsChart />
          </div>
          <div className="bg-white p-6 rounded-[20px] border border-gray-100 shadow-sm">
            <h2 className="text-[13px] font-bold uppercase tracking-widest mb-6 flex items-center gap-2"><Clock size={16} className="text-amber-500"/> Peak Hours Traffic</h2>
            <p className="text-[11px] text-gray-400 font-medium mb-4">Distribusi order berdasarkan jam dalam rentang waktu yang dipilih</p>
            <div className="w-full h-[300px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics.chartPeakHours} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f9f9f9" />
                  <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#aaa' }} dy={10} />
                  <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#aaa' }} allowDecimals={false} />
                  <Tooltip cursor={{ fill: '#fffbeb' }} contentStyle={{ borderRadius: '12px', border: '1px solid #fde68a', boxShadow: '0 10px 30px rgba(0,0,0,0.08)', fontSize: 12 }} />
                  <Bar dataKey="Orders" radius={[5, 5, 0, 0]} barSize={22}>
                    {analytics.chartPeakHours.map((entry, idx) => {
                      const max = Math.max(...analytics.chartPeakHours.map(e => e.Orders), 1);
                      const ratio = entry.Orders / max;
                      const r = Math.round(251 - (251 - 245) * ratio);
                      const g = Math.round(191 - (191 - 158) * ratio);
                      const b = Math.round(36 - (36 - 11) * ratio);
                      return <Cell key={idx} fill={`rgb(${r},${g},${b})`} />;
                    })}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════
          TAB: OPERASIONAL
      ══════════════════════════════════════════════════════════════════ */}
      {dashboardTab === 'OPERATIONS' && (
        <div>
          {/* Operational Alerts */}
          {(analytics.unroutedCount > 0 || analytics.stalePaidCount > 0 || analytics.activeShippedCount > 0) && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-8">
              {analytics.unroutedCount > 0 && (
                <button onClick={() => router.push('/admin9726/orders')} className="bg-orange-50 border border-orange-200 rounded-2xl p-4 flex items-center gap-4 text-left hover:bg-orange-100 transition-colors w-full cursor-pointer">
                  <div className="w-10 h-10 bg-orange-100 text-orange-600 rounded-xl flex items-center justify-center shrink-0"><AlertTriangle size={18} /></div>
                  <div>
                    <p className="text-[11px] font-black uppercase tracking-widest text-orange-700">Perlu Routing</p>
                    <p className="text-2xl font-black text-orange-800">{analytics.unroutedCount}</p>
                    <p className="text-[10px] text-orange-600 font-medium">order belum diarahkan ke cabang</p>
                  </div>
                </button>
              )}
              {analytics.stalePaidCount > 0 && (
                <button onClick={() => router.push('/admin9726/orders')} className="bg-red-50 border border-red-200 rounded-2xl p-4 flex items-center gap-4 text-left hover:bg-red-100 transition-colors w-full cursor-pointer">
                  <div className="w-10 h-10 bg-red-100 text-red-600 rounded-xl flex items-center justify-center shrink-0"><Clock size={18} /></div>
                  <div>
                    <p className="text-[11px] font-black uppercase tracking-widest text-red-700">PAID Lebih 24 Jam</p>
                    <p className="text-2xl font-black text-red-800">{analytics.stalePaidCount}</p>
                    <p className="text-[10px] text-red-600 font-medium">order menunggu diproses &gt;24 jam</p>
                  </div>
                </button>
              )}
              {analytics.activeShippedCount > 0 && (
                <button onClick={() => router.push('/admin9726/orders')} className="bg-indigo-50 border border-indigo-200 rounded-2xl p-4 flex items-center gap-4 text-left hover:bg-indigo-100 transition-colors w-full cursor-pointer">
                  <div className="w-10 h-10 bg-indigo-100 text-indigo-600 rounded-xl flex items-center justify-center shrink-0"><Truck size={18} /></div>
                  <div>
                    <p className="text-[11px] font-black uppercase tracking-widest text-indigo-700">Dalam Pengiriman</p>
                    <p className="text-2xl font-black text-indigo-800">{analytics.activeShippedCount}</p>
                    <p className="text-[10px] text-indigo-600 font-medium">paket aktif di kurir</p>
                  </div>
                </button>
              )}
            </div>
          )}

          {/* Operations KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
            <div className="bg-white p-5 rounded-[20px] border border-gray-100 shadow-sm flex flex-col gap-2">
              <div className="w-8 h-8 bg-gray-50 text-black rounded-full flex items-center justify-center border border-gray-100"><ShoppingBag size={16} /></div>
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Pending Orders</p>
              <p className="text-2xl font-black text-[#131317]">{analytics.pending}</p>
            </div>
            <div className="bg-white p-5 rounded-[20px] border border-gray-100 shadow-sm flex flex-col gap-2">
              <div className="w-8 h-8 bg-gray-50 text-indigo-600 rounded-full flex items-center justify-center border border-gray-100"><Truck size={16} /></div>
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Shipped</p>
              <p className="text-2xl font-black text-[#131317]">{analytics.shipped}</p>
            </div>
            <div className={`p-5 rounded-[20px] border shadow-sm flex flex-col gap-2 ${analytics.cancellationRate > 15 ? 'bg-red-50 border-red-200' : 'bg-white border-gray-100'}`}>
              <div className={`w-8 h-8 rounded-full flex items-center justify-center border ${analytics.cancellationRate > 15 ? 'bg-red-100 text-red-600 border-red-200' : 'bg-gray-50 text-gray-500 border-gray-100'}`}><XCircle size={16} /></div>
              <p className={`text-[10px] font-bold uppercase tracking-widest ${analytics.cancellationRate > 15 ? 'text-red-500' : 'text-gray-400'}`}>Cancellation Rate</p>
              <p className={`text-2xl font-black ${analytics.cancellationRate > 15 ? 'text-red-700' : 'text-[#131317]'}`}>{analytics.cancellationRate.toFixed(1)}%</p>
            </div>
            <div className="bg-white p-5 rounded-[20px] border border-gray-100 shadow-sm flex flex-col gap-2">
              <div className="w-8 h-8 bg-gray-50 text-indigo-600 rounded-full flex items-center justify-center border border-gray-100"><Activity size={16} /></div>
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Avg. Fulfillment</p>
              <p className="text-2xl font-black text-[#131317]">{analytics.avgFulfillmentDays > 0 ? `${analytics.avgFulfillmentDays.toFixed(1)}d` : '—'}</p>
              <p className="text-[10px] text-gray-400">hari order → selesai</p>
            </div>
          </div>

          {/* Omnichannel + Recent Transactions */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-8">
            <div className="bg-white p-6 rounded-[20px] border border-gray-100 shadow-sm flex flex-col">
              <h2 className="text-[13px] font-bold uppercase tracking-widest mb-2 flex items-center gap-2"><Store size={16} className="text-gray-400"/> Omnichannel Share</h2>
              <div className="w-full h-[250px]">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={analytics.chartOmni} cx="50%" cy="50%" innerRadius={60} outerRadius={85} paddingAngle={5} dataKey="value">
                      <Cell fill="#6366f1" />
                      <Cell fill="#e5e7eb" />
                    </Pie>
                    <Tooltip formatter={(value: any) => `${value} Orders`} contentStyle={{ borderRadius: '12px', border: '1px solid #e0e7ff', boxShadow: '0 8px 24px rgba(0,0,0,0.08)', fontSize: 12 }} />
                    <Legend verticalAlign="bottom" height={36} iconType="circle" wrapperStyle={{ fontSize: '11px', fontWeight: 'bold' }}/>
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </div>
            <div className="lg:col-span-2 bg-white border border-gray-100 rounded-[20px] shadow-sm overflow-hidden">
              <div className="p-6 border-b border-gray-50">
                <h2 className="text-[13px] font-bold uppercase tracking-widest">Recent Transactions</h2>
              </div>
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#fcfcfc] border-b border-gray-100 text-[10px] uppercase tracking-widest text-gray-400">
                    <th className="p-4 pl-6 font-bold">Order ID</th>
                    <th className="p-4 font-bold">Customer</th>
                    <th className="p-4 font-bold">Total</th>
                    <th className="p-4 pr-6 font-bold text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="text-sm">
                  {analytics.recent.length === 0 ? (
                    <tr><td colSpan={4} className="text-center p-8 text-gray-400 font-medium">Belum ada transaksi.</td></tr>
                  ) : (
                    analytics.recent.map((order) => (
                      <tr key={order.id} className="border-b border-gray-50 hover:bg-[#fafafa] transition-colors">
                        <td className="p-4 pl-6 font-black text-[#131317]">{order.orderId}</td>
                        <td className="p-4 font-medium text-[13px]">{order.customerName}</td>
                        <td className="p-4 font-bold text-gray-600 text-[13px]">Rp {order.totalAmount?.toLocaleString('id-ID')}</td>
                        <td className="p-4 pr-6 text-right">
                          <span className={`px-2 py-1 text-[9px] font-black uppercase tracking-widest rounded ${order.status === 'SHIPPED' ? 'bg-green-100 text-green-700' : order.status === 'COMPLETED' ? 'bg-indigo-100 text-indigo-700' : order.status === 'PAID' ? 'bg-blue-100 text-blue-700' : 'bg-yellow-100 text-yellow-700'}`}>
                            {order.status}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* SUPERADMIN Config */}
          {userRole === 'SUPERADMIN' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
              {/* Subsidi Ongkir Settings */}
              <div className="bg-white border border-gray-100 rounded-[20px] shadow-sm p-6">
                <h2 className="text-[13px] font-bold uppercase tracking-widest mb-4 flex items-center gap-2">
                  <Truck size={16} className={subsidyEnabled ? 'text-green-500' : 'text-gray-400'}/> Subsidi Ongkir Online
                </h2>
                <div className="space-y-3">
                  <div className="flex items-center justify-between p-3 bg-gray-50 rounded-xl">
                    <span className="text-[13px] font-bold text-[#131317]">{subsidyEnabled ? '🟢 Aktif' : '⚫ Nonaktif'}</span>
                    <button
                      onClick={() => setSubsidyEnabled(v => !v)}
                      className={`px-4 py-2 text-[11px] font-black uppercase tracking-widest rounded-xl transition-all ${subsidyEnabled ? 'bg-red-500 hover:bg-red-600 text-white' : 'bg-green-500 hover:bg-green-600 text-white'}`}
                    >
                      {subsidyEnabled ? 'Nonaktifkan' : 'Aktifkan'}
                    </button>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Maks. Subsidi per Order (Rp)</label>
                    <input type="number" value={subsidyAmount} onChange={e => setSubsidyAmount(Number(e.target.value))} className="w-full mt-1 border border-gray-200 rounded-xl px-3 py-2 text-[13px] font-bold outline-none focus:border-green-300" />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Mulai</label>
                      <input type="date" value={subsidyStartDate} onChange={e => setSubsidyStartDate(e.target.value)} className="w-full mt-1 border border-gray-200 rounded-xl px-3 py-2 text-[12px] font-bold outline-none focus:border-green-300" />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Sampai</label>
                      <input type="date" value={subsidyEndDate} onChange={e => setSubsidyEndDate(e.target.value)} className="w-full mt-1 border border-gray-200 rounded-xl px-3 py-2 text-[12px] font-bold outline-none focus:border-green-300" />
                    </div>
                  </div>
                  {subsidyStartDate && subsidyEndDate && (() => {
                    const t = new Date().toISOString().split('T')[0];
                    const status = !subsidyEnabled ? '⚫ Nonaktif (toggle off)' : t < subsidyStartDate ? '🕐 Belum mulai' : t > subsidyEndDate ? '🔴 Sudah berakhir' : '🟢 Sedang aktif';
                    return <p className="text-[11px] font-bold text-gray-500 text-center">{status}</p>;
                  })()}
                  <button onClick={handleSaveSubsidy} disabled={savingSubsidy} className="w-full mt-1 bg-[#131317] text-white py-2.5 rounded-xl font-black text-[11px] uppercase tracking-widest hover:opacity-80 transition disabled:opacity-50">
                    {savingSubsidy ? 'Menyimpan...' : 'Simpan Subsidi Ongkir'}
                  </button>
                </div>
              </div>

              {/* Subsidi Analytics */}
              <div className="bg-white border border-gray-100 rounded-[20px] shadow-sm p-6">
                <h2 className="text-[13px] font-bold uppercase tracking-widest mb-4 flex items-center gap-2">
                  <Gift size={16} className="text-green-500"/> Pemakaian Subsidi Ongkir
                </h2>
                <div className="space-y-4">
                  <div className="p-4 bg-green-50 rounded-2xl">
                    <p className="text-[11px] font-bold text-green-600 uppercase tracking-widest">Total Subsidi Dikeluarkan</p>
                    <p className="text-2xl font-black text-green-700 mt-1">Rp {(analytics.totalSubsidySpent || 0).toLocaleString('id-ID')}</p>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="p-4 bg-gray-50 rounded-2xl">
                      <p className="text-[11px] font-bold text-gray-500 uppercase tracking-widest">Order Bersubsidi</p>
                      <p className="text-xl font-black text-[#131317] mt-1">{analytics.subsidyOrderCount || 0}</p>
                    </div>
                    <div className="p-4 bg-gray-50 rounded-2xl">
                      <p className="text-[11px] font-bold text-gray-500 uppercase tracking-widest">Rata-rata / Order</p>
                      <p className="text-xl font-black text-[#131317] mt-1">
                        Rp {analytics.subsidyOrderCount > 0 ? Math.round((analytics.totalSubsidySpent || 0) / analytics.subsidyOrderCount).toLocaleString('id-ID') : '0'}
                      </p>
                    </div>
                  </div>
                  <p className="text-[10px] text-gray-400 text-center">Data sesuai filter periode & cabang yang dipilih</p>
                </div>
              </div>
            </div>
          )}

          {userRole === 'SUPERADMIN' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="bg-white border border-gray-100 rounded-[20px] shadow-sm p-6">
                <h2 className="text-[13px] font-bold uppercase tracking-widest mb-4 flex items-center gap-2">
                  <Power size={16} className={isLive ? 'text-green-500' : 'text-gray-400'}/> Payment Engine
                </h2>
                <div className="flex items-center justify-between p-4 bg-gray-50 rounded-2xl">
                  <div>
                    <p className="font-black text-[14px] text-[#131317]">{isLive ? '🟢 LIVE MODE' : '🔴 SIMULASI MODE'}</p>
                    <p className="text-[11px] text-gray-500 mt-0.5">{isLive ? 'Transaksi nyata aktif di Midtrans Production' : 'Transaksi berjalan di Midtrans Sandbox'}</p>
                  </div>
                  <button onClick={toggleLiveMode} className={`px-4 py-2 text-[11px] font-black uppercase tracking-widest rounded-xl transition-all ${isLive ? 'bg-red-500 hover:bg-red-600 text-white' : 'bg-green-500 hover:bg-green-600 text-white'}`}>
                    {isLive ? 'Switch ke Simulasi' : 'Switch ke Live'}
                  </button>
                </div>
              </div>

              {/* Accurate ERP Integration */}
              <div className="bg-white border border-gray-100 rounded-[20px] shadow-sm p-6">
                <h2 className="text-[13px] font-bold uppercase tracking-widest mb-4 flex items-center gap-2">
                  <Activity size={16} className={accurateEnabled ? 'text-blue-500' : 'text-gray-400'}/> Accurate ERP
                </h2>
                <div className="space-y-3">
                  <div className="flex items-center justify-between p-4 bg-gray-50 rounded-2xl">
                    <div>
                      <p className="font-black text-[14px] text-[#131317]">
                        {accurateEnabled ? '🔵 AKTIF' : '⚫ NONAKTIF'}
                      </p>
                      <p className="text-[11px] text-gray-500 mt-0.5">
                        {accurateEnabled ? 'Stok web mengikuti gudang Accurate SIM' : 'Sinkron Accurate dimatikan'}
                      </p>
                    </div>
                    <button
                      onClick={toggleAccurate}
                      disabled={accurateStatus === 'testing'}
                      className={`px-4 py-2 text-[11px] font-black uppercase tracking-widest rounded-xl transition-all disabled:opacity-50 ${
                        accurateEnabled ? 'bg-red-500 hover:bg-red-600 text-white' : 'bg-blue-500 hover:bg-blue-600 text-white'
                      }`}
                    >
                      {accurateStatus === 'testing' ? 'Testing...' : accurateEnabled ? 'Nonaktifkan' : 'Aktifkan'}
                    </button>
                  </div>

                  {/* Status indicator */}
                  {accurateStatus !== 'idle' && (
                    <div className={`p-3 rounded-xl text-[11px] font-bold flex items-center gap-2 ${
                      accurateStatus === 'testing' ? 'bg-blue-50 text-blue-600' :
                      accurateStatus === 'ok' ? 'bg-green-50 text-green-700' :
                      'bg-red-50 text-red-700'
                    }`}>
                      {accurateStatus === 'testing' && <span className="animate-spin">⏳</span>}
                      {accurateStatus === 'ok' && '✅'}
                      {accurateStatus === 'error' && '❌'}
                      <span>{accurateStatus === 'testing' ? 'Mengecek koneksi...' : accurateMsg}</span>
                    </div>
                  )}

                  {accurateEnabled && accurateStatus !== 'testing' && (
                    <button
                      onClick={testAccurateConnection}
                      className="w-full py-2 text-[11px] font-black uppercase tracking-widest rounded-xl border border-blue-200 text-blue-600 hover:bg-blue-50 transition"
                    >
                      Test Koneksi Ulang
                    </button>
                  )}
                </div>
              </div>
              <div className="bg-white border border-gray-100 rounded-[20px] shadow-sm p-6">
                <h2 className="text-[13px] font-bold uppercase tracking-widest mb-4 flex items-center gap-2"><Settings size={14} className="text-gray-400"/> Konfigurasi Global</h2>
                <div className="space-y-3">
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Silver Threshold (Rp)</label>
                    <input type="number" value={silverThreshold} onChange={e => setSilverThreshold(Number(e.target.value))} className="w-full mt-1 border border-gray-200 rounded-xl px-3 py-2 text-[13px] font-bold outline-none focus:border-indigo-300" />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Platinum Threshold (Rp)</label>
                    <input type="number" value={platinumThreshold} onChange={e => setPlatinumThreshold(Number(e.target.value))} className="w-full mt-1 border border-gray-200 rounded-xl px-3 py-2 text-[13px] font-bold outline-none focus:border-indigo-300" />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Tax Rate (%)</label>
                    <input type="number" value={taxRate} onChange={e => setTaxRate(Number(e.target.value))} className="w-full mt-1 border border-gray-200 rounded-xl px-3 py-2 text-[13px] font-bold outline-none focus:border-indigo-300" />
                  </div>
                  <button onClick={handleSaveMembershipConfig} disabled={savingConfig} className="w-full mt-2 bg-[#131317] text-white py-2.5 rounded-xl font-black text-[11px] uppercase tracking-widest hover:opacity-80 transition disabled:opacity-50">
                    {savingConfig ? 'Menyimpan...' : 'Simpan Konfigurasi'}
                  </button>
                </div>
              </div>
            </div>
          )}
          {userRole === 'SUPERADMIN' && accurateEnabled && <AccurateStockPanel />}
        </div>
      )}

    </div>
  );
}