import { NextResponse } from 'next/server';

const BODY = `Contact: mailto:it@intiberkatjaya.com
Expires: 2027-12-31T23:59:59.000Z
Preferred-Languages: id, en
Canonical: https://bose.id/.well-known/security.txt
`;

export async function GET() {
  return new NextResponse(BODY, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
