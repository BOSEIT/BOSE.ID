import { requestPenawaranSession } from '@/lib/penawaranStaff';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export const POST = (request: Request) => requestPenawaranSession(request);
