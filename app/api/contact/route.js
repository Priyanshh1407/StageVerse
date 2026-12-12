import { NextResponse } from 'next/server';
import { apiError } from '@/lib/api';
import dbConnect from '@/lib/db';
import Contact from '@/models/Contact';
import { parseBody, contactSchema } from '@/lib/schemas';
import { rateLimit, clientIp, LIMITS } from '@/lib/rateLimit';

// The public contact form: rate limited per visitor, every field checked (type, length, a real-looking email),
// and only a confirmation sent back (not the stored record)
export async function POST(req) {
    try {
        rateLimit(`contact:${clientIp(req)}`, LIMITS.contact);
        const { name, email, subject, message } = parseBody(contactSchema, await req.json().catch(() => null));
        await dbConnect();
        await Contact.create({ name, email, subject, message });
        return NextResponse.json({ success: true });
    } catch (error) {
        return apiError(error, '/api/contact');
    }
}
