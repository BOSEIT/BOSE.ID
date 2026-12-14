"use client";

import AdminPageTitle from '@/components/admin/AdminPageTitle';
import { useEffect, useState, useMemo } from 'react';
import { PremiumAlert, PremiumConfirm } from '@/lib/premiumAlert';
import { db, auth } from '@/lib/firebase';
import { collection, getDocs, query, orderBy, getDoc, doc, where, setDoc } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { useRouter } from 'next/navigation';
import Link from '@/components/AppLink';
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

  if (loading) return <div className="max-w-[1360px] mx-auto py-16 text-sm text-neutral-400">Memuat ringkasan penjualan…</div>;

  const TAB_DEF = [
    { id: 'SALES', label: 'Penjualan', icon: <DollarSign size={13}/> },
    { id: 'WEB', label: 'Web Analytics', icon: <Globe size={13}/> },
    { id: 'OPERATIONS', label: 'Operasional', icon: <Settings size={13}/> },
  ];

  return (
    <div className="max-w-[1360px] mx-auto pb-20 text-black">

      {/* ── HEADER ──────────────────────────────────────────────────────── */}
      <div className="mb-7 flex flex-col xl:flex-row justify-between items-start xl:items-end gap-5">
        <AdminPageTitle eyebrow="Sales · Laporan" title="Ringkasan Penjualan" desc="Angka penjualan, performa produk, dan operasional cabang." />
        <div className="flex flex-wrap items-center gap-2.5 w-full xl:w-auto">
          <div className="flex items-center border border-black/15 bg-white divide-x divide-black/15 h-10">
            {([
              { id: 'today', label: 'Hari Ini' },
              { id: 'week',  label: 'Minggu Ini' },
              { id: 'month', label: 'Bulan Ini' },
              { id: 'year',  label: 'Tahun Ini' },
            ] as { id: typeof timeRange; label: string }[]).map(({ id, label }) => (
              <button
                key={id}
                onClick={() => { setTimeRange(id); setDateFrom(''); setDateTo(''); }}
                className={`px-3.5 h-full text-xs font-semibold transition-colors ${
                  timeRange === id ? 'bg-black text-white' : 'text-neutral-500 hover:text-black'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className={`flex items-center gap-2 px-3.5 h-10 border transition-colors ${
            timeRange === 'custom' ? 'bg-black border-black text-white' : 'bg-white border-black/15 hover:border-black'
          }`}>
            <Calendar size={13} className={timeRange === 'custom' ? 'text-white/60' : 'text-neutral-400'} />
            {timeRange !== 'custom' ? (
              <button
                onClick={() => {
                  setDateFrom(resolvedRange.from.toISOString().split('T')[0]);
                  setDateTo(resolvedRange.to.toISOString().split('T')[0]);
                  setTimeRange('custom');
                }}
                className="text-xs font-medium text-neutral-700 hover:text-black whitespace-nowrap tabular-nums"
              >
                {fmtD(resolvedRange.from)} — {fmtD(resolvedRange.to)}
              </button>
            ) : (
              <>
                <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} className="text-xs font-medium bg-transparent outline-none text-white w-[110px] cursor-pointer [color-scheme:dark]" />
                <span className="text-white/40 text-xs">—</span>
                <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} className="text-xs font-medium bg-transparent outline-none text-white w-[110px] cursor-pointer [color-scheme:dark]" />
                <button onClick={() => { setTimeRange('month'); setDateFrom(''); setDateTo(''); }} className="text-white/50 hover:text-white text-xs ml-1" title="Reset ke bulan ini">✕</button>
              </>
            )}
          </div>

          {userRole === 'SUPERADMIN' && (
            <>
              <div className="flex items-center bg-white border border-black/15 h-10 px-3 gap-2">
                <Store size={13} className="text-neutral-400 shrink-0" />
                <select
                  value={branchFilter}
                  onChange={e => setBranchFilter(e.target.value)}
                  className="text-xs font-semibold outline-none bg-transparent cursor-pointer text-black"
                >
                  <option value="ALL">Semua Cabang</option>
                  {Array.from(new Set(allOrders.map(o => o.storeId).filter(Boolean))).map(s => (
                    <option key={s as string} value={s as string}>{String(s).replace(/-/g, ' ')}</option>
                  ))}
                </select>
              </div>
              <button
                onClick={handleExportExcel}
                className="flex items-center gap-2 bg-black text-white px-4 h-10 text-xs font-semibold hover:bg-neutral-800 transition-colors"
              >
                <Download size={13} /> Export Excel
              </button>
            </>
          )}
        </div>
      </div>

      {/* ── SUB-TABS ────────────────────────────────────────────────────── */}
      <div className="flex items-center gap-7 mb-7 border-b border-black/10 overflow-x-auto">
        {TAB_DEF.map(tab => (
          <button key={tab.id} onClick={() => setDashboardTab(tab.id as any)}
            className={`flex items-center gap-2 pb-3 text-xs border-b-2 -mb-px whitespace-nowrap transition-colors cursor-pointer ${
              dashboardTab === tab.id ? 'border-black text-black font-semibold' : 'border-transparent text-neutral-400 hover:text-black font-medium'
            }`}>
            {tab.icon}{tab.label}
          </button>
        ))}
      </div>

      {/* ══════════════════════════════════════════════════════════════════
          TAB: PENJUALAN (SALES)
      ══════════════════════════════════════════════════════════════════ */}
      {dashboardTab === 'SALES' && (
        <div className="space-y-6">
          {/* KPI Strip Row 1 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-black/10 bg-white divide-y sm:divide-y-0 sm:divide-x divide-black/10">
            <div className="p-6">
              <div className="flex items-center justify-between">
                <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em]">Omzet Kotor</p>
                {analytics.pctRevChange !== null && (
                  <span className={`flex items-center gap-0.5 text-[11px] font-semibold tabular-nums ${analytics.pctRevChange >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                    {analytics.pctRevChange >= 0 ? <TrendingUp size={11}/> : <TrendingDown size={11}/>}
                    {Math.abs(analytics.pctRevChange).toFixed(1)}%
                  </span>
                )}
              </div>
              <p className="text-2xl font-bold tracking-[-0.02em] text-black tabular-nums mt-2.5">Rp {analytics.revenue.toLocaleString('id-ID')}</p>
            </div>
            <div className="p-6">
              <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em]">Produk Bersih</p>
              <p className="text-2xl font-bold tracking-[-0.02em] text-black tabular-nums mt-2.5">Rp {analytics.productOnlyRevenue.toLocaleString('id-ID')}</p>
              <p className="text-xs text-neutral-400 mt-1.5 tabular-nums">Ongkir: Rp {analytics.shippingRevenue.toLocaleString('id-ID')}</p>
            </div>
            <div className="p-6">
              <div className="flex items-center justify-between">
                <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em]">Transaksi</p>
                {analytics.pctOrderChange !== null && (
                  <span className={`flex items-center gap-0.5 text-[11px] font-semibold tabular-nums ${analytics.pctOrderChange >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                    {analytics.pctOrderChange >= 0 ? <TrendingUp size={11}/> : <TrendingDown size={11}/>}
                    {Math.abs(analytics.pctOrderChange).toFixed(1)}%
                  </span>
                )}
              </div>
              <p className="text-2xl font-bold tracking-[-0.02em] text-black tabular-nums mt-2.5">{analytics.totalOrders}</p>
            </div>
            <div className="p-6">
              <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em]">Rata-Rata Order (AOV)</p>
              <p className="text-2xl font-bold tracking-[-0.02em] text-black tabular-nums mt-2.5">Rp {analytics.aov.toLocaleString('id-ID')}</p>
            </div>
          </div>

          {/* KPI Strip Row 2 */}
          <div className="grid grid-cols-2 lg:grid-cols-4 border border-black/10 bg-white divide-y lg:divide-y-0 divide-x divide-black/10">
            <div className="p-5">
              <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em]">Unit / Transaksi</p>
              <p className="text-xl font-bold tabular-nums mt-1.5">{analytics.upt.toFixed(2)}</p>
            </div>
            <div className="p-5">
              <p className={`text-[10px] font-bold uppercase tracking-[0.14em] ${analytics.cancellationRate > 15 ? 'text-red-600' : 'text-neutral-400'}`}>Tingkat Batal</p>
              <p className={`text-xl font-bold tabular-nums mt-1.5 ${analytics.cancellationRate > 15 ? 'text-red-600' : 'text-black'}`}>{analytics.cancellationRate.toFixed(1)}%</p>
            </div>
            <div className="p-5">
              <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em]">Rata-Rata Proses</p>
              <p className="text-xl font-bold tabular-nums mt-1.5">{analytics.avgFulfillmentDays > 0 ? `${analytics.avgFulfillmentDays.toFixed(1)} hari` : '—'}</p>
            </div>
            <div className="p-5">
              <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em]">Total Diskon</p>
              <p className="text-xl font-bold tabular-nums mt-1.5">Rp {analytics.totalDiscountGiven.toLocaleString('id-ID')}</p>
            </div>
          </div>

          {/* Web & Tracking Intelligence Strip */}
          <div className="bg-white p-5 border border-black/10 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2.5 text-xs mb-1">
                <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700"><span className="w-1.5 h-1.5 rounded-full bg-emerald-600" /> Tracking Live</span>
                <span className="text-neutral-300">·</span>
                <span className="font-mono text-neutral-500">GTM {process.env.NEXT_PUBLIC_GTM_ID || 'GTM-MMKW7WQ4'}</span>
                <span className="font-mono text-neutral-500">GA4 {process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID || 'G-YS0HYGZ8YG'}</span>
              </div>
              <p className="text-sm font-semibold text-black">Google Tag Manager &amp; Analytics Hub</p>
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              <button onClick={() => setDashboardTab('WEB')} className="px-4 h-9 bg-white hover:border-black text-black text-xs font-semibold border border-black/15 transition-colors">
                Tab Web
              </button>
              <Link href="/admin9726/analytics" className="px-4 h-9 bg-black text-white hover:bg-neutral-800 text-xs font-semibold inline-flex items-center transition-colors">
                Analitik Lengkap →
              </Link>
            </div>
          </div>

          {/* Revenue Trajectory + Payment Methods */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 bg-white p-6 border border-black/10">
              <div className="flex items-center justify-between mb-6">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">Tren Pemasukan</p>
                  <h2 className="text-base font-bold tracking-tight text-black">Revenue Trajectory</h2>
                </div>
                {analytics.pctRevChange !== null && (
                  <span className={`text-xs font-semibold tabular-nums ${analytics.pctRevChange >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                    {analytics.pctRevChange >= 0 ? '+' : ''}{analytics.pctRevChange.toFixed(1)}% vs periode lalu
                  </span>
                )}
              </div>
              <div className="w-full h-[270px]">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={analytics.chartGrowth} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="colorRev" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#111111" stopOpacity={0.18}/>
                        <stop offset="95%" stopColor="#111111" stopOpacity={0}/>
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#ececec" />
                    <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#737373' }} dy={8} />
                    <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#737373' }} dx={-6} tickFormatter={(val) => `${(val/1000000).toFixed(1)}M`} />
                    <Tooltip cursor={{ stroke: '#111111', strokeWidth: 1, strokeDasharray: '3 3' }} contentStyle={{ borderRadius: '0px', border: '1px solid #d4d4d4', fontSize: 12 }} formatter={(val: any) => [`Rp ${Number(val).toLocaleString('id-ID')}`, 'Revenue']} />
                    <Area type="monotone" dataKey="Revenue" stroke="#111111" strokeWidth={2} fillOpacity={1} fill="url(#colorRev)" dot={false} activeDot={{ r: 4, fill: '#111111', strokeWidth: 0 }} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
            <div className="bg-white p-6 border border-black/10 flex flex-col">
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">Kanal Bayar</p>
              <h2 className="text-base font-bold tracking-tight mb-4">Payment Methods</h2>
              {analytics.chartPaymentMethods.length === 0 ? (
                <p className="text-xs text-neutral-400 text-center py-10">Belum ada data pembayaran.</p>
              ) : (
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={analytics.chartPaymentMethods} layout="vertical" margin={{ top: 0, right: 20, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#ececec" />
                    <XAxis type="number" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#737373' }} allowDecimals={false} />
                    <YAxis type="category" dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#111111', fontWeight: 600 }} width={80} />
                    <Tooltip contentStyle={{ borderRadius: '0px', border: '1px solid #d4d4d4', fontSize: 12 }} formatter={(v: any) => [`${v} orders`, '']} />
                    <Bar dataKey="value" fill="#111111" barSize={16} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          {/* Monthly Recap */}
          <div className="bg-white p-6 border border-black/10">
            <div className="mb-5">
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">Tahunan</p>
              <h2 className="text-base font-bold tracking-tight">Rekap Bulanan {new Date().getFullYear()}</h2>
            </div>
            <div className="w-full h-[220px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics.chartMonthly} margin={{ top: 5, right: 10, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#ececec" />
                  <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#737373' }} dy={8} />
                  <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#737373' }} tickFormatter={(v) => v >= 1000000 ? `${(v/1000000).toFixed(0)}M` : `${(v/1000).toFixed(0)}k`} />
                  <Tooltip cursor={{ fill: '#f5f5f5' }} contentStyle={{ borderRadius: '0px', border: '1px solid #d4d4d4', fontSize: 12 }} formatter={(val: any) => [`Rp ${Number(val).toLocaleString('id-ID')}`, 'Revenue']} />
                  <Bar dataKey="Revenue" fill="#111111" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Top Products + Branch Leaderboard */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="bg-white border border-black/10 p-6">
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">Produk</p>
              <h2 className="text-base font-bold tracking-tight mb-5">Top Performers</h2>
              {analytics.topProducts.length === 0 ? (
                <p className="text-xs text-neutral-400 text-center py-10">Belum ada data penjualan.</p>
              ) : (
                <div className="divide-y divide-black/10">
                  {analytics.topProducts.map((prod, idx) => (
                    <div key={idx} className="py-3 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="text-neutral-300 font-bold text-sm tabular-nums w-4">{idx + 1}</span>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-black truncate">{prod.name}</p>
                          <p className="text-[11px] text-neutral-400 tabular-nums">{prod.qty} unit terjual</p>
                        </div>
                      </div>
                      <span className="text-xs font-bold text-black tabular-nums shrink-0">Rp {prod.revenue.toLocaleString('id-ID')}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            {userRole === 'SUPERADMIN' ? (
              <div className="lg:col-span-2 bg-white border border-black/10 p-6">
                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">Cabang</p>
                <h2 className="text-base font-bold tracking-tight mb-5">Peringkat Penjualan Cabang</h2>
                <div className="divide-y divide-black/10">
                  {analytics.topStores.map((store, idx) => (
                    <div key={idx} className="py-3.5 flex items-center justify-between hover:bg-neutral-50 transition-colors">
                      <div className="flex items-center gap-4">
                        <span className="text-xs font-bold text-neutral-400 tabular-nums w-5">0{idx + 1}</span>
                        <span className="font-semibold text-sm uppercase tracking-wide">{store.name}</span>
                      </div>
                      <span className="font-bold text-sm tabular-nums">Rp {store.revenue.toLocaleString('id-ID')}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="lg:col-span-2 bg-white border border-black/10 p-6">
                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">Promosi</p>
                <h2 className="text-base font-bold tracking-tight mb-2">Promo Impact (Revenue)</h2>
                <div className="w-full h-[240px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={analytics.chartPromoImpact} cx="50%" cy="50%" innerRadius={60} outerRadius={85} paddingAngle={4} dataKey="value">
                        <Cell fill="#111111" />
                        <Cell fill="#e5e5e5" />
                      </Pie>
                      <Tooltip formatter={(value: any) => `Rp ${Number(value).toLocaleString('id-ID')}`} contentStyle={{ borderRadius: '0px', border: '1px solid #d4d4d4', fontSize: 12 }} />
                      <Legend verticalAlign="bottom" height={36} iconType="circle" wrapperStyle={{ fontSize: '11px', fontWeight: '600' }}/>
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}
          </div>

          {/* Top Spenders + Promo Impact (SUPERADMIN only) */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {userRole === 'SUPERADMIN' && (
              <div className="bg-white p-6 border border-black/10 flex flex-col">
                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">Promosi</p>
                <h2 className="text-base font-bold tracking-tight mb-2">Promo Impact</h2>
                <div className="w-full h-[240px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={analytics.chartPromoImpact} cx="50%" cy="50%" innerRadius={60} outerRadius={85} paddingAngle={4} dataKey="value">
                        <Cell fill="#111111" />
                        <Cell fill="#e5e5e5" />
                      </Pie>
                      <Tooltip formatter={(value: any) => `Rp ${Number(value).toLocaleString('id-ID')}`} contentStyle={{ borderRadius: '0px', border: '1px solid #d4d4d4', fontSize: 12 }} />
                      <Legend verticalAlign="bottom" height={36} iconType="circle" wrapperStyle={{ fontSize: '11px', fontWeight: '600' }}/>
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}
            <div className={`${userRole === 'SUPERADMIN' ? 'lg:col-span-2' : 'lg:col-span-3'} bg-white border border-black/10 p-6 overflow-x-auto`}>
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">Pelanggan</p>
              <h2 className="text-base font-bold tracking-tight mb-4">Top 10 Spenders</h2>
              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr className="border-b border-black/10 text-[10px] uppercase tracking-[0.14em] text-neutral-400">
                    <th className="py-3 px-2 font-semibold">Rank</th>
                    <th className="py-3 px-2 font-semibold">Customer</th>
                    <th className="py-3 px-2 font-semibold text-center">Orders</th>
                    <th className="py-3 px-2 font-semibold text-right">Total Spend</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/10">
                  {analytics.topSpenders.length === 0 ? (
                    <tr><td colSpan={4} className="text-center py-8 text-neutral-400">Belum ada data pelanggan.</td></tr>
                  ) : (
                    analytics.topSpenders.map((cust, idx) => (
                      <tr key={idx} className="hover:bg-neutral-50 transition-colors">
                        <td className="py-3 px-2 text-xs font-bold text-neutral-400 tabular-nums">#{idx + 1}</td>
                        <td className="py-3 px-2">
                          <p className="font-semibold text-black text-xs">{cust.name}</p>
                          <p className="text-[11px] text-neutral-400">{cust.email}</p>
                        </td>
                        <td className="py-3 px-2 text-center font-semibold text-neutral-700 tabular-nums">{cust.orders}</td>
                        <td className="py-3 px-2 text-right font-bold text-black tabular-nums">Rp {cust.rev.toLocaleString('id-ID')}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Bundle Performance */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="border border-black/10 bg-white divide-y divide-black/10 flex flex-col">
              <div className="bg-black text-white p-6 flex-1">
                <p className="text-[10px] font-bold text-white/50 uppercase tracking-[0.14em]">Bundle Orders</p>
                <p className="text-3xl font-bold tabular-nums mt-2">{analytics.totalBundleOrders}</p>
                <p className="text-xs text-white/60 mt-1">
                  {analytics.totalOrders > 0 ? `${((analytics.totalBundleOrders / analytics.totalOrders) * 100).toFixed(1)}% dari total transaksi` : 'Belum ada data'}
                </p>
              </div>
              <div className="p-6 flex-1">
                <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em]">Bundle Revenue</p>
                <p className="text-2xl font-bold tabular-nums text-black mt-2">Rp {analytics.totalBundleRevenue.toLocaleString('id-ID')}</p>
                <p className="text-xs text-neutral-400 mt-1 tabular-nums">
                  {analytics.revenue > 0 ? `${((analytics.totalBundleRevenue / analytics.revenue) * 100).toFixed(1)}% dari gross revenue` : ''}
                </p>
              </div>
            </div>
            <div className="lg:col-span-2 bg-white border border-black/10 p-6">
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">Paket Hemat</p>
              <h2 className="text-base font-bold tracking-tight mb-4">Bundle Performance</h2>
              {analytics.topBundles.length === 0 ? (
                <div className="py-10 text-center text-xs text-neutral-400">Belum ada bundle terjual pada periode ini.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-black/10 text-[10px] uppercase tracking-[0.14em] text-neutral-400">
                        <th className="py-2.5 px-2 font-semibold">Paket Bundle</th>
                        <th className="py-2.5 px-2 font-semibold text-center">Terjual</th>
                        <th className="py-2.5 px-2 font-semibold text-center">% Share</th>
                        <th className="py-2.5 px-2 font-semibold text-right">Revenue</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/10">
                      {analytics.topBundles.map((bundle, idx) => {
                        const sharePct = analytics.totalBundleOrders > 0 ? ((bundle.orders / analytics.totalBundleOrders) * 100).toFixed(0) : '0';
                        return (
                          <tr key={idx} className="hover:bg-neutral-50 transition-colors">
                            <td className="py-3 px-2 font-semibold text-xs text-black">{bundle.title}</td>
                            <td className="py-3 px-2 text-center font-bold text-xs tabular-nums">{bundle.orders}</td>
                            <td className="py-3 px-2 text-center">
                              <div className="flex items-center justify-center gap-2">
                                <div className="w-16 h-1.5 bg-neutral-100"><div className="h-full bg-black" style={{ width: `${sharePct}%` }} /></div>
                                <span className="text-xs tabular-nums">{sharePct}%</span>
                              </div>
                            </td>
                            <td className="py-3 px-2 text-right font-bold text-xs tabular-nums">Rp {bundle.revenue.toLocaleString('id-ID')}</td>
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
          <div className="bg-white border border-black/10 overflow-x-auto">
            <div className="px-6 py-4 border-b border-black/10 flex items-center justify-between">
              <h2 className="text-sm font-bold tracking-tight">Transaksi Terbaru</h2>
              <span className="text-xs text-neutral-400">5 terakhir</span>
            </div>
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-black/10 text-[10px] uppercase tracking-[0.14em] text-neutral-400">
                  <th className="py-3 px-6 font-semibold">Order ID</th>
                  <th className="py-3 px-4 font-semibold">Customer</th>
                  <th className="py-3 px-4 font-semibold text-right">Total</th>
                  <th className="py-3 px-6 font-semibold text-right">Status</th>
                </tr>
              </thead>
              <tbody className="text-sm divide-y divide-black/10">
                {analytics.recent.length === 0 ? (
                  <tr><td colSpan={4} className="text-center py-8 text-neutral-400">Belum ada transaksi.</td></tr>
                ) : (
                  analytics.recent.map((order) => (
                    <tr key={order.id} className="hover:bg-neutral-50 transition-colors">
                      <td className="py-3.5 px-6 font-mono font-bold text-xs text-black">{order.orderId}</td>
                      <td className="py-3.5 px-4 text-xs font-medium">{order.customerName}</td>
                      <td className="py-3.5 px-4 text-right font-semibold text-xs tabular-nums">Rp {order.totalAmount?.toLocaleString('id-ID')}</td>
                      <td className="py-3.5 px-6 text-right text-xs font-semibold">{order.status}</td>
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
        <div className="space-y-6">
          <AnalyticsChart />
          <div className="bg-white p-6 border border-black/10">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">Waktu Belanja</p>
            <h2 className="text-base font-bold tracking-tight mb-1">Peak Hours Traffic</h2>
            <p className="text-xs text-neutral-400 mb-5">Distribusi order berdasarkan jam dalam rentang waktu yang dipilih</p>
            <div className="w-full h-[280px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics.chartPeakHours} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#ececec" />
                  <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#737373' }} dy={8} />
                  <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#737373' }} allowDecimals={false} />
                  <Tooltip cursor={{ fill: '#f5f5f5' }} contentStyle={{ borderRadius: '0px', border: '1px solid #d4d4d4', fontSize: 12 }} />
                  <Bar dataKey="Orders" fill="#111111" barSize={20} />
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
        <div className="space-y-6">
          {(analytics.unroutedCount > 0 || analytics.stalePaidCount > 0 || analytics.activeShippedCount > 0) && (
            <div className="grid grid-cols-1 sm:grid-cols-3 border border-black/10 bg-white divide-y sm:divide-y-0 sm:divide-x divide-black/10">
              {analytics.unroutedCount > 0 && (
                <button onClick={() => router.push('/admin9726/orders')} className="p-5 text-left hover:bg-neutral-50 transition-colors cursor-pointer">
                  <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-amber-600">Perlu Routing</p>
                  <p className="text-2xl font-bold tabular-nums mt-1">{analytics.unroutedCount}</p>
                  <p className="text-xs text-neutral-500 mt-0.5">order belum diarahkan ke cabang</p>
                </button>
              )}
              {analytics.stalePaidCount > 0 && (
                <button onClick={() => router.push('/admin9726/orders')} className="p-5 text-left hover:bg-neutral-50 transition-colors cursor-pointer">
                  <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-red-600">PAID Lebih 24 Jam</p>
                  <p className="text-2xl font-bold tabular-nums mt-1">{analytics.stalePaidCount}</p>
                  <p className="text-xs text-neutral-500 mt-0.5">menunggu diproses &gt;24 jam</p>
                </button>
              )}
              {analytics.activeShippedCount > 0 && (
                <button onClick={() => router.push('/admin9726/orders')} className="p-5 text-left hover:bg-neutral-50 transition-colors cursor-pointer">
                  <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">Dalam Pengiriman</p>
                  <p className="text-2xl font-bold tabular-nums mt-1">{analytics.activeShippedCount}</p>
                  <p className="text-xs text-neutral-500 mt-0.5">paket aktif di kurir</p>
                </button>
              )}
            </div>
          )}

          {/* Operations KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 border border-black/10 bg-white divide-y lg:divide-y-0 divide-x divide-black/10">
            <div className="p-5">
              <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em]">Pending Orders</p>
              <p className="text-2xl font-bold tabular-nums mt-1.5">{analytics.pending}</p>
            </div>
            <div className="p-5">
              <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em]">Shipped</p>
              <p className="text-2xl font-bold tabular-nums mt-1.5">{analytics.shipped}</p>
            </div>
            <div className="p-5">
              <p className={`text-[10px] font-bold uppercase tracking-[0.14em] ${analytics.cancellationRate > 15 ? 'text-red-600' : 'text-neutral-400'}`}>Cancellation Rate</p>
              <p className={`text-2xl font-bold tabular-nums mt-1.5 ${analytics.cancellationRate > 15 ? 'text-red-600' : 'text-black'}`}>{analytics.cancellationRate.toFixed(1)}%</p>
            </div>
            <div className="p-5">
              <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em]">Avg. Fulfillment</p>
              <p className="text-2xl font-bold tabular-nums mt-1.5">{analytics.avgFulfillmentDays > 0 ? `${analytics.avgFulfillmentDays.toFixed(1)} hari` : '—'}</p>
            </div>
          </div>

          {/* Omnichannel + Recent Transactions */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="bg-white p-6 border border-black/10 flex flex-col">
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">Kanal</p>
              <h2 className="text-base font-bold tracking-tight mb-2">Omnichannel Share</h2>
              <div className="w-full h-[240px]">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={analytics.chartOmni} cx="50%" cy="50%" innerRadius={60} outerRadius={85} paddingAngle={4} dataKey="value">
                      <Cell fill="#111111" />
                      <Cell fill="#e5e5e5" />
                    </Pie>
                    <Tooltip formatter={(value: any) => `${value} Orders`} contentStyle={{ borderRadius: '0px', border: '1px solid #d4d4d4', fontSize: 12 }} />
                    <Legend verticalAlign="bottom" height={36} iconType="circle" wrapperStyle={{ fontSize: '11px', fontWeight: '600' }}/>
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </div>
            <div className="lg:col-span-2 bg-white border border-black/10 overflow-x-auto">
              <div className="px-6 py-4 border-b border-black/10">
                <h2 className="text-sm font-bold tracking-tight">Recent Transactions</h2>
              </div>
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-black/10 text-[10px] uppercase tracking-[0.14em] text-neutral-400">
                    <th className="py-3 px-6 font-semibold">Order ID</th>
                    <th className="py-3 px-4 font-semibold">Customer</th>
                    <th className="py-3 px-4 font-semibold text-right">Total</th>
                    <th className="py-3 px-6 font-semibold text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="text-sm divide-y divide-black/10">
                  {analytics.recent.length === 0 ? (
                    <tr><td colSpan={4} className="text-center py-8 text-neutral-400">Belum ada transaksi.</td></tr>
                  ) : (
                    analytics.recent.map((order) => (
                      <tr key={order.id} className="hover:bg-neutral-50 transition-colors">
                        <td className="py-3.5 px-6 font-mono font-bold text-xs text-black">{order.orderId}</td>
                        <td className="py-3.5 px-4 text-xs font-medium">{order.customerName}</td>
                        <td className="py-3.5 px-4 text-right font-semibold text-xs tabular-nums">Rp {order.totalAmount?.toLocaleString('id-ID')}</td>
                        <td className="py-3.5 px-6 text-right text-xs font-semibold">{order.status}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* SUPERADMIN Config */}
          {userRole === 'SUPERADMIN' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-white border border-black/10 p-6">
                <h2 className="text-sm font-bold tracking-tight mb-4">Subsidi Ongkir Online</h2>
                <div className="space-y-3">
                  <div className="flex items-center justify-between p-3.5 bg-neutral-50 border border-black/10">
                    <span className="text-xs font-semibold text-black">{subsidyEnabled ? '● Aktif' : '○ Nonaktif'}</span>
                    <button
                      onClick={() => setSubsidyEnabled(v => !v)}
                      className={`px-3.5 py-1.5 text-xs font-semibold transition-colors ${subsidyEnabled ? 'bg-black text-white' : 'bg-white border border-black/20 text-black hover:border-black'}`}
                    >
                      {subsidyEnabled ? 'Nonaktifkan' : 'Aktifkan'}
                    </button>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em]">Maks. Subsidi per Order (Rp)</label>
                    <input type="number" value={subsidyAmount} onChange={e => setSubsidyAmount(Number(e.target.value))} className="w-full mt-1 border border-black/15 px-3 py-2 text-xs font-semibold tabular-nums outline-none focus:border-black" />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em]">Mulai</label>
                      <input type="date" value={subsidyStartDate} onChange={e => setSubsidyStartDate(e.target.value)} className="w-full mt-1 border border-black/15 px-3 py-2 text-xs font-medium outline-none focus:border-black" />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em]">Sampai</label>
                      <input type="date" value={subsidyEndDate} onChange={e => setSubsidyEndDate(e.target.value)} className="w-full mt-1 border border-black/15 px-3 py-2 text-xs font-medium outline-none focus:border-black" />
                    </div>
                  </div>
                  <button onClick={handleSaveSubsidy} disabled={savingSubsidy} className="w-full bg-black text-white py-2.5 text-xs font-semibold hover:bg-neutral-800 transition-colors disabled:opacity-50">
                    {savingSubsidy ? 'Menyimpan...' : 'Simpan Subsidi Ongkir'}
                  </button>
                </div>
              </div>

              <div className="bg-white border border-black/10 p-6">
                <h2 className="text-sm font-bold tracking-tight mb-4">Pemakaian Subsidi Ongkir</h2>
                <div className="space-y-4">
                  <div className="p-4 bg-neutral-50 border border-black/10">
                    <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em]">Total Subsidi Dikeluarkan</p>
                    <p className="text-2xl font-bold tabular-nums text-black mt-1">Rp {(analytics.totalSubsidySpent || 0).toLocaleString('id-ID')}</p>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="p-4 border border-black/10">
                      <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em]">Order Bersubsidi</p>
                      <p className="text-xl font-bold tabular-nums text-black mt-1">{analytics.subsidyOrderCount || 0}</p>
                    </div>
                    <div className="p-4 border border-black/10">
                      <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em]">Rata-rata / Order</p>
                      <p className="text-xl font-bold tabular-nums text-black mt-1">
                        Rp {analytics.subsidyOrderCount > 0 ? Math.round((analytics.totalSubsidySpent || 0) / analytics.subsidyOrderCount).toLocaleString('id-ID') : '0'}
                      </p>
                    </div>
                  </div>
                  <p className="text-xs text-neutral-400">Sesuai filter periode &amp; cabang yang dipilih</p>
                </div>
              </div>
            </div>
          )}

          {userRole === 'SUPERADMIN' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="bg-white border border-black/10 p-6">
                <h2 className="text-sm font-bold tracking-tight mb-4">Payment Engine</h2>
                <div className="flex items-center justify-between p-4 bg-neutral-50 border border-black/10 gap-3">
                  <div>
                    <p className="font-bold text-xs text-black">{isLive ? '● LIVE MODE' : '○ SIMULASI MODE'}</p>
                    <p className="text-[11px] text-neutral-500 mt-0.5">{isLive ? 'Midtrans Production' : 'Midtrans Sandbox'}</p>
                  </div>
                  <button onClick={toggleLiveMode} className="px-3.5 py-2 text-xs font-semibold bg-black text-white hover:bg-neutral-800 transition-colors shrink-0">
                    {isLive ? 'Ke Simulasi' : 'Ke Live'}
                  </button>
                </div>
              </div>

              <div className="bg-white border border-black/10 p-6">
                <h2 className="text-sm font-bold tracking-tight mb-4">Accurate ERP</h2>
                <div className="space-y-3">
                  <div className="flex items-center justify-between p-4 bg-neutral-50 border border-black/10 gap-3">
                    <div>
                      <p className="font-bold text-xs text-black">{accurateEnabled ? '● AKTIF' : '○ NONAKTIF'}</p>
                      <p className="text-[11px] text-neutral-500 mt-0.5">{accurateEnabled ? 'Stok ikut gudang Accurate SIM' : 'Sinkron Accurate mati'}</p>
                    </div>
                    <button
                      onClick={toggleAccurate}
                      disabled={accurateStatus === 'testing'}
                      className="px-3.5 py-2 text-xs font-semibold bg-black text-white hover:bg-neutral-800 transition-colors disabled:opacity-50 shrink-0"
                    >
                      {accurateStatus === 'testing' ? 'Testing...' : accurateEnabled ? 'Matikan' : 'Aktifkan'}
                    </button>
                  </div>
                  {accurateStatus !== 'idle' && (
                    <p className={`text-xs font-medium ${accurateStatus === 'ok' ? 'text-emerald-700' : accurateStatus === 'error' ? 'text-red-600' : 'text-neutral-500'}`}>
                      {accurateStatus === 'testing' ? 'Mengecek koneksi...' : accurateMsg}
                    </p>
                  )}
                  {accurateEnabled && accurateStatus !== 'testing' && (
                    <button onClick={testAccurateConnection} className="w-full py-2 text-xs font-semibold border border-black/15 hover:border-black transition-colors">
                      Test Koneksi Ulang
                    </button>
                  )}
                </div>
              </div>

              <div className="bg-white border border-black/10 p-6">
                <h2 className="text-sm font-bold tracking-tight mb-4">Konfigurasi Global</h2>
                <div className="space-y-3">
                  <div>
                    <label className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em]">Silver Threshold (Rp)</label>
                    <input type="number" value={silverThreshold} onChange={e => setSilverThreshold(Number(e.target.value))} className="w-full mt-1 border border-black/15 px-3 py-2 text-xs font-semibold tabular-nums outline-none focus:border-black" />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em]">Platinum Threshold (Rp)</label>
                    <input type="number" value={platinumThreshold} onChange={e => setPlatinumThreshold(Number(e.target.value))} className="w-full mt-1 border border-black/15 px-3 py-2 text-xs font-semibold tabular-nums outline-none focus:border-black" />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em]">Tax Rate (%)</label>
                    <input type="number" value={taxRate} onChange={e => setTaxRate(Number(e.target.value))} className="w-full mt-1 border border-black/15 px-3 py-2 text-xs font-semibold tabular-nums outline-none focus:border-black" />
                  </div>
                  <button onClick={handleSaveMembershipConfig} disabled={savingConfig} className="w-full bg-black text-white py-2.5 text-xs font-semibold hover:bg-neutral-800 transition-colors disabled:opacity-50">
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