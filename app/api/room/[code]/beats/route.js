import { NextResponse } from 'next/server';
import { apiError } from '@/lib/api';
import dbConnect from '@/lib/db';
import Room from '@/models/Room';
import { isCode, normaliseCode } from '@/lib/room';

// An uploaded song's beats, read once by each phone (a demo song's come from its show file instead)
export async function GET(_req, { params }) {
    try {
        const code = normaliseCode((await params).code);
        if (!isCode(code)) return NextResponse.json({ error: 'Not found', message: 'Not found' }, { status: 404 });
        await dbConnect();
        const room = await Room.findOne({ code, expiresAt: { $gt: new Date() } }).select('+beats');
        if (!room) return NextResponse.json({ error: 'This room has closed', message: 'This room has closed' }, { status: 404 });
        return NextResponse.json({ beats: room.beats }, { headers: { 'Cache-Control': 'public, s-maxage=60' } });
    } catch (error) {
        return apiError(error, '/api/room/[code]/beats');
    }
}
