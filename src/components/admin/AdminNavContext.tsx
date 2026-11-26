"use client";

import { createContext, useContext } from 'react';
import type { NavGroup } from '@/lib/adminNav';

export const AdminNavContext = createContext<{ groups: NavGroup[]; userName: string; subtitle: string }>({ groups: [], userName: '', subtitle: '' });
export const useAdminNav = () => useContext(AdminNavContext);
