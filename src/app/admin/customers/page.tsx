"use client";

import { useEffect, useState } from 'react';
import { db, auth } from '@/lib/firebase';
import { collection, getDocs } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { useRouter } from 'next/navigation';
import { Users, Search, User, Mail, Phone, Calendar } from 'lucide-react';

export default function AdminCustomers() {
  const [users, setUsers] = useState<any[]>([]);
  const [filteredUsers, setFilteredUsers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const router = useRouter();

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (!user) router.push('/admin/login');
      else fetchUsers();
    });
    return () => unsubscribe();
  }, []);

  const fetchUsers = async () => {
    try {
      const snapshot = await getDocs(collection(db, "users"));
      const usersList = snapshot.docs.map(doc => {
        const data = doc.data();
        return { 
          id: doc.id, 
          // Jika email di Firestore kosong, kita sediakan fallback teks
          email: data.email || 'Email Not Synced', 
          ...data 
        };
      });
      setUsers(usersList);
      setFilteredUsers(usersList);
    } catch (error) {
      console.error("Gagal mengambil data pelanggan:", error);
    } finally {
      setLoading(false);
    }
  };

  // Fungsi Filter Pencarian (Nama / Email)
  useEffect(() => {
    if (!searchTerm) {
      setFilteredUsers(users);
      return;
    }
    const lowercasedFilter = searchTerm.toLowerCase();
    const filteredData = users.filter(user => {
      return (
        (user.firstName && user.firstName.toLowerCase().includes(lowercasedFilter)) ||
        (user.lastName && user.lastName.toLowerCase().includes(lowercasedFilter)) ||
        (user.email && user.email.toLowerCase().includes(lowercasedFilter))
      );
    });
    setFilteredUsers(filteredData);
  }, [searchTerm, users]);

  if (loading) return <div className="p-10 font-bold animate-pulse text-gray-500">Menarik data pelanggan...</div>;

  return (
    <div className="pb-20">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-end mb-8 gap-4">
        <div>
          <h1 className="text-3xl font-black uppercase tracking-tighter">Customer Directory</h1>
          <p className="text-sm text-gray-500 font-medium mt-1">Kelola data keanggotaan My Bose.</p>
        </div>
        
        {/* Fitur Search */}
        <div className="relative w-full md:w-[350px]">
          <Search className="absolute left-3 top-3 text-gray-400" size={18} />
          <input 
            type="text" 
            placeholder="Search by Name or Email..." 
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-10 pr-4 py-2.5 border border-gray-200 rounded-lg text-sm font-medium outline-none focus:border-black focus:ring-1 focus:ring-black transition-all shadow-sm"
          />
        </div>
      </div>

      {/* Tabel Data Pelanggan */}
      <div className="bg-white border border-gray-200 rounded-xl shadow-sm overflow-hidden">
        <div className="flex items-center gap-2 p-5 bg-[#fcfcfc] border-b border-gray-200 text-sm font-bold text-gray-700">
          <Users size={18} /> Total Registered Users: {filteredUsers.length}
        </div>
        
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-200 text-[11px] uppercase tracking-widest text-gray-500">
                <th className="p-4 font-bold w-12 text-center">User</th>
                <th className="p-4 font-bold">Profile Name</th>
                <th className="p-4 font-bold">Contact Info</th>
                <th className="p-4 font-bold">Birthday</th>
                <th className="p-4 font-bold">UID (System ID)</th>
              </tr>
            </thead>
            <tbody className="text-sm">
              {filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-10 text-center text-gray-400 font-medium">
                    Tidak ada pelanggan yang cocok dengan pencarian "{searchTerm}".
                  </td>
                </tr>
              ) : (
                filteredUsers.map((user) => (
                  <tr key={user.id} className="border-b border-gray-100 hover:bg-gray-50 transition-colors">
                    
                    {/* Avatar Initials */}
                    <td className="p-4">
                      <div className="w-10 h-10 bg-gray-100 border border-gray-200 rounded-full flex items-center justify-center text-sm font-black text-gray-500 uppercase mx-auto">
                        {user.firstName ? user.firstName.charAt(0) : <User size={16}/>}
                      </div>
                    </td>

                    {/* Full Name */}
                    <td className="p-4">
                      <p className="font-bold text-[#131317]">{user.firstName || 'Guest'} {user.lastName || ''}</p>
                      {(!user.firstName && !user.lastName) && <span className="text-xs text-red-400 italic">Profile Incomplete</span>}
                    </td>

                    {/* Email & Phone */}
                    <td className="p-4">
                      <div className="flex flex-col gap-1.5">
                        <div className="flex items-center gap-2 text-gray-600 text-xs">
                          <Mail size={12} className="text-gray-400" />
                          <span className={`${user.email === 'Email Not Synced' ? 'italic text-red-400' : 'font-medium'}`}>{user.email}</span>
                        </div>
                        <div className="flex items-center gap-2 text-gray-600 text-xs">
                          <Phone size={12} className="text-gray-400" />
                          <span className="font-medium">{user.mobile || '-'}</span>
                        </div>
                      </div>
                    </td>

                    {/* Birthday */}
                    <td className="p-4 text-gray-600">
                      <div className="flex items-center gap-2 text-xs">
                        <Calendar size={12} className="text-gray-400" />
                        {user.birthday ? new Date(user.birthday).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }) : '-'}
                      </div>
                    </td>

                    {/* User ID */}
                    <td className="p-4">
                      <span className="bg-gray-100 text-gray-500 px-2 py-1 rounded text-[10px] font-mono tracking-wider">
                        {user.id}
                      </span>
                    </td>
                    
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}