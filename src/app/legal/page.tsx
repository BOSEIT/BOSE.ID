import { NAV_QUERY } from '@/lib/navQuery';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import { getSanityClient } from '@/lib/sanityServer';
import Link from 'next/link';

export default async function LegalPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const resolvedParams = await searchParams;
  const activeTab = resolvedParams.tab || 'privacy'; // Tangkap state tab dari URL
  
  const sanityClient = await getSanityClient();
  const navData = await sanityClient.fetch(NAV_QUERY);

  return (
    <div className="w-full min-h-screen bg-white flex flex-col font-sans text-[#131317]">
      <Header navData={navData || { shopCategories: [] }} />

      <main className="flex-grow flex flex-col pb-32">
        <div className="w-full bg-[#f8f8f8] py-20 px-4 text-center border-b border-gray-200">
          <h1 className="text-4xl md:text-[56px] font-black tracking-tighter uppercase leading-[1.1] mb-4">
            Legal & Privacy
          </h1>
          <p className="text-gray-500 font-medium">Last updated: May 2026</p>
        </div>

        <div className="max-w-[1000px] mx-auto px-4 md:px-8 w-full mt-12 flex flex-col md:flex-row gap-12">
          
          {/* Sidebar Nav - Menggunakan Link mengubah URL parameter */}
          <div className="w-full md:w-[250px] shrink-0 flex flex-col gap-4 border-r border-gray-100 pr-4">
            <Link 
              href="/legal?tab=privacy" 
              className={`text-left font-bold uppercase tracking-widest text-[12px] py-2 transition-colors ${activeTab === 'privacy' ? 'text-black' : 'text-gray-400 hover:text-black'}`}
            >
              Privacy Policy
            </Link>
            <Link 
              href="/legal?tab=terms" 
              className={`text-left font-bold uppercase tracking-widest text-[12px] py-2 transition-colors ${activeTab === 'terms' ? 'text-black' : 'text-gray-400 hover:text-black'}`}
            >
              Terms of Use
            </Link>
            <Link 
              href="/legal?tab=sale" 
              className={`text-left font-bold uppercase tracking-widest text-[12px] py-2 transition-colors ${activeTab === 'sale' ? 'text-black' : 'text-gray-400 hover:text-black'}`}
            >
              Terms of Sale
            </Link>
          </div>

          {/* Content Area */}
          <div className="flex-1 text-gray-700 font-medium leading-relaxed space-y-8">
            
            {activeTab === 'privacy' && (
              <div className="animate-in fade-in duration-500">
                <h2 className="text-2xl font-black text-black uppercase tracking-tighter mb-6">Privacy Policy</h2>
                <p>
                  PT Prima Audio Indonesia ("PAI") respects your privacy and is committed to protecting your personal data. This privacy policy will inform you as to how we look after your personal data when you visit our website and tell you about your privacy rights.
                </p>
                <h3 className="text-lg font-bold text-black mt-8 mb-4">1. Information We Collect</h3>
                <p>
                  We may collect, use, store and transfer different kinds of personal data about you, including Identity Data, Contact Data, Financial Data, and Transaction Data when you purchase Bose products through our official channels.
                </p>
                <h3 className="text-lg font-bold text-black mt-8 mb-4">2. How We Use Your Data</h3>
                <p>
                  We will only use your personal data when the law allows us to. Most commonly, we will use your personal data to process your orders, manage your account, and provide you with premium customer support.
                </p>
              </div>
            )}

            {activeTab === 'terms' && (
              <div className="animate-in fade-in duration-500">
                <h2 className="text-2xl font-black text-black uppercase tracking-tighter mb-6">Terms of Use</h2>
                <p>
                  Welcome to the official website operated by PT Prima Audio Indonesia. By accessing this website, you agree to be bound by these Terms of Use.
                </p>
                <h3 className="text-lg font-bold text-black mt-8 mb-4">1. Intellectual Property</h3>
                <p>
                  All content included on this site, such as text, graphics, logos, images, and software, is the property of Bose Corporation or PT Prima Audio Indonesia and protected by international copyright laws.
                </p>
                <h3 className="text-lg font-bold text-black mt-8 mb-4">2. Use License</h3>
                <p>
                  Permission is granted to temporarily download one copy of the materials on PT Prima Audio Indonesia's website for personal, non-commercial transitory viewing only.
                </p>
              </div>
            )}

            {activeTab === 'sale' && (
              <div className="animate-in fade-in duration-500">
                <h2 className="text-2xl font-black text-black uppercase tracking-tighter mb-6">Terms of Sale</h2>
                <p>
                  These Terms of Sale govern the purchase of Bose products from PT Prima Audio Indonesia through this website.
                </p>
                <h3 className="text-lg font-bold text-black mt-8 mb-4">1. Pricing and Availability</h3>
                <p>
                  All prices are shown in Indonesian Rupiah (IDR). We reserve the right to change prices at any time without notice. All orders are subject to product availability.
                </p>
                <h3 className="text-lg font-bold text-black mt-8 mb-4">2. Warranty</h3>
                <p>
                  Products purchased directly from PT Prima Audio Indonesia are covered by the official Bose warranty. Retain your invoice as proof of purchase for all warranty claims at our authorized service centers.
                </p>
              </div>
            )}

          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}