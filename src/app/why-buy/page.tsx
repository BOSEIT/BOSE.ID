import { redirect } from 'next/navigation';

// Digabung ke halaman Tentang PAI (bagian "Kenapa Beli di PAI").
export default function WhyBuyRedirect() {
  redirect('/about#kenapa-beli');
}
