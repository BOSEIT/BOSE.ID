import { NAV_QUERY } from '@/lib/navQuery';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import { getSanityClient } from '@/lib/sanityServer';
import { MessageCircle, Phone, Mail, MapPin } from 'lucide-react';

export default async function ContactUsPage() {
  const sanityClient = await getSanityClient();
  // Fetch data langsung di server
  const navData = await sanityClient.fetch(NAV_QUERY);

  return (
    <div className="w-full min-h-screen bg-white flex flex-col font-sans text-[#131317]">
      <Header navData={navData || { shopCategories: [] }} />

      <main className="flex-grow flex flex-col pb-32">
        {/* Header */}
        <div className="w-full bg-[#131317] text-white py-32 text-center px-4">
          <h1 className="text-4xl md:text-[60px] font-black tracking-tighter uppercase leading-[1.1] mb-6">
            Here to Help.
          </h1>
          <p className="text-gray-400 font-medium md:text-lg max-w-2xl mx-auto">
            Our audio specialists and support teams at PT Prima Audio Indonesia are ready to assist you with any questions regarding your Bose products.
          </p>
        </div>

        <div className="max-w-[1440px] mx-auto px-4 md:px-8 lg:px-12 w-full mt-16 md:mt-24 grid grid-cols-1 md:grid-cols-3 gap-8">
          
          {/* WhatsApp Support */}
          <div className="bg-[#fcfcfc] border border-gray-200 rounded-[24px] p-10 flex flex-col items-center text-center hover:shadow-lg transition-shadow">
            <div className="w-16 h-16 bg-[#25D366]/10 text-[#25D366] rounded-full flex items-center justify-center mb-6">
              <MessageCircle size={28} />
            </div>
            <h3 className="text-xl font-black uppercase tracking-tighter mb-4">WhatsApp Support</h3>
            <p className="text-gray-500 font-medium text-sm mb-8 flex-1">
              Chat instantly with our technical support team for fast troubleshooting and inquiries.
            </p>
            <a href="https://wa.me/628111000888" target="_blank" rel="noopener noreferrer" className="w-full bg-[#25D366] text-white py-3 font-bold uppercase tracking-widest text-[12px] rounded-lg hover:bg-[#1EBE5D] transition-colors">
              Start Chat
            </a>
          </div>

          {/* Phone Call */}
          <div className="bg-[#fcfcfc] border border-gray-200 rounded-[24px] p-10 flex flex-col items-center text-center hover:shadow-lg transition-shadow">
            <div className="w-16 h-16 bg-gray-100 text-black rounded-full flex items-center justify-center mb-6">
              <Phone size={28} />
            </div>
            <h3 className="text-xl font-black uppercase tracking-tighter mb-4">Call Center</h3>
            <p className="text-gray-500 font-medium text-sm mb-8 flex-1">
              Available Monday to Friday, <br/> 09:00 AM - 05:00 PM (WIB).
            </p>
            <a href="tel:+62211234567" className="w-full border-2 border-black text-black py-3 font-bold uppercase tracking-widest text-[12px] rounded-lg hover:bg-black hover:text-white transition-colors">
              Call Now
            </a>
          </div>

          {/* Email Support */}
          <div className="bg-[#fcfcfc] border border-gray-200 rounded-[24px] p-10 flex flex-col items-center text-center hover:shadow-lg transition-shadow">
            <div className="w-16 h-16 bg-gray-100 text-black rounded-full flex items-center justify-center mb-6">
              <Mail size={28} />
            </div>
            <h3 className="text-xl font-black uppercase tracking-tighter mb-4">Email Us</h3>
            <p className="text-gray-500 font-medium text-sm mb-8 flex-1">
              For business inquiries, partnerships, or detailed technical assistance.
            </p>
            <a href="mailto:support@primaaudio.co.id" className="w-full border-2 border-black text-black py-3 font-bold uppercase tracking-widest text-[12px] rounded-lg hover:bg-black hover:text-white transition-colors">
              Send Email
            </a>
          </div>

        </div>

        {/* Office Location */}
        <div className="max-w-[1440px] mx-auto px-4 md:px-8 lg:px-12 w-full mt-16 md:mt-24">
          <div className="bg-black text-white rounded-[24px] p-12 md:p-20 flex flex-col md:flex-row items-center justify-between gap-12">
            <div>
              <div className="flex items-center gap-3 mb-6">
                <MapPin size={24} className="text-gray-400" />
                <h3 className="text-2xl md:text-3xl font-black uppercase tracking-tighter">Headquarters</h3>
              </div>
              <p className="text-gray-400 font-medium text-lg max-w-md leading-relaxed">
                PT Prima Audio Indonesia<br/>
                Jakarta, Indonesia
              </p>
            </div>
            <a href="/stores" className="shrink-0 bg-white text-black px-8 py-4 font-bold uppercase tracking-widest text-[12px] rounded-lg hover:bg-gray-200 transition-colors">
              Find Retail Stores
            </a>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}