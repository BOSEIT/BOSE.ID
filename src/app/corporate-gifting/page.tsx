import { NAV_QUERY } from '@/lib/navQuery';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import { getSanityClient } from '@/lib/sanityServer';
import { Gift, Briefcase, Headphones } from 'lucide-react';

export default async function CorporateGiftingPage() {
  const sanityClient = await getSanityClient();
  const navData = await sanityClient.fetch(NAV_QUERY);

  return (
    <div className="w-full min-h-screen bg-white flex flex-col font-sans text-[#131317]">
      <Header navData={navData || { shopCategories: [] }} />

      <main className="flex-grow flex flex-col pb-32">
        {/* HEADER B2B */}
        <div className="w-full py-24 md:py-32 px-4 border-b border-gray-100 text-center">
          <h1 className="text-4xl md:text-[60px] font-black tracking-tighter uppercase leading-[1.1] mb-6">
            Corporate Gifting
          </h1>
          <p className="text-gray-500 font-medium md:text-lg max-w-2xl mx-auto">
            Reward your top performers, thank your best clients, and elevate your brand with premium audio solutions from Bose.
          </p>
        </div>

        <div className="max-w-[1440px] mx-auto px-4 md:px-8 lg:px-12 w-full mt-24 grid grid-cols-1 lg:grid-cols-2 gap-16 lg:gap-32">
          
          {/* KOLOM KIRI: VALUE PROPOSITION */}
          <div className="flex flex-col gap-12">
            <div>
              <h2 className="text-2xl font-black uppercase tracking-tighter mb-4">Why Choose Bose for Business?</h2>
              <p className="text-gray-600 leading-relaxed font-medium">
                When you give Bose, you give more than a product. You give an experience. Our corporate team is ready to help you curate the perfect selection for your enterprise needs with exclusive volume pricing.
              </p>
            </div>

            <div className="space-y-8">
              <div className="flex gap-4">
                <div className="w-12 h-12 bg-gray-50 border border-gray-100 rounded-full flex items-center justify-center shrink-0">
                  <Gift size={20} />
                </div>
                <div>
                  <h3 className="font-bold uppercase tracking-widest text-[13px] mb-2">Premium Recognition</h3>
                  <p className="text-sm text-gray-500">Show appreciation with gifts that are globally recognized for excellence.</p>
                </div>
              </div>
              <div className="flex gap-4">
                <div className="w-12 h-12 bg-gray-50 border border-gray-100 rounded-full flex items-center justify-center shrink-0">
                  <Briefcase size={20} />
                </div>
                <div>
                  <h3 className="font-bold uppercase tracking-widest text-[13px] mb-2">Volume Pricing</h3>
                  <p className="text-sm text-gray-500">Access exclusive tier-based discounts for bulk corporate orders.</p>
                </div>
              </div>
              <div className="flex gap-4">
                <div className="w-12 h-12 bg-gray-50 border border-gray-100 rounded-full flex items-center justify-center shrink-0">
                  <Headphones size={20} />
                </div>
                <div>
                  <h3 className="font-bold uppercase tracking-widest text-[13px] mb-2">Dedicated Account Manager</h3>
                  <p className="text-sm text-gray-500">Get end-to-end support from selection to deployment and logistics.</p>
                </div>
              </div>
            </div>
          </div>

          {/* KOLOM KANAN: INQUIRY FORM */}
          <div className="bg-[#fcfcfc] p-8 md:p-12 border border-gray-200 rounded-[24px]">
            <h3 className="text-xl font-black uppercase tracking-tighter mb-8 border-b border-gray-200 pb-4">Request a Quote</h3>
            
            <form className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="flex flex-col gap-2">
                  <label className="text-[10px] font-bold text-gray-400 uppercase">First Name</label>
                  <input className="bg-transparent border-b border-gray-300 py-2 outline-none focus:border-black text-sm" placeholder="John" />
                </div>
                <div className="flex flex-col gap-2">
                  <label className="text-[10px] font-bold text-gray-400 uppercase">Last Name</label>
                  <input className="bg-transparent border-b border-gray-300 py-2 outline-none focus:border-black text-sm" placeholder="Doe" />
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <label className="text-[10px] font-bold text-gray-400 uppercase">Company Name</label>
                <input className="bg-transparent border-b border-gray-300 py-2 outline-none focus:border-black text-sm" placeholder="Your Enterprise Inc." />
              </div>

              <div className="flex flex-col gap-2">
                <label className="text-[10px] font-bold text-gray-400 uppercase">Work Email</label>
                <input type="email" className="bg-transparent border-b border-gray-300 py-2 outline-none focus:border-black text-sm" placeholder="john@company.com" />
              </div>

              <div className="flex flex-col gap-2">
                <label className="text-[10px] font-bold text-gray-400 uppercase">Estimated Quantity</label>
                <select className="bg-transparent border-b border-gray-300 py-2 outline-none focus:border-black text-sm">
                  <option>10 - 49 Units</option>
                  <option>50 - 199 Units</option>
                  <option>200+ Units</option>
                </select>
              </div>

              <button type="button" className="w-full mt-6 bg-[#131317] text-white py-4 font-bold tracking-[0.2em] text-[12px] uppercase hover:bg-black hover:shadow-lg transition-all">
                Submit Inquiry
              </button>
            </form>
          </div>

        </div>
      </main>
      <Footer />
    </div>
  );
}