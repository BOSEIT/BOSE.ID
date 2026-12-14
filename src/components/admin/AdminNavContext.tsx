"use client";

import { createContext, useContext } from 'react';
import type { NavGroup } from '@/lib/adminNav';

export const AdminNavContext = createContext<{ groups: NavGroup[]; userName: string; subtitle: string; replacementOn: boolean; viewerOnly: boolean }>({ groups: [], userName: '', subtitle: '', replacementOn: false, viewerOnly: false });
export const useAdminNav = () => useContext(AdminNavContext);
