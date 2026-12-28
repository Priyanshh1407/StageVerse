import { NextResponse } from 'next/server';
import { apiError } from '@/lib/api';
import dbConnect from '@/lib/db';
import Room from '@/models/Room';
import { parseBody, roomActionSchema } from '@/lib/schemas';
import { COUNTDOWN_MS, isCode, keyMatches, normaliseCode, publicRoom, startedExpiry } from '@/lib/room';

const gone = () => NextResponse.json({ error: 'This room has closed', message: 'This room has closed' }, { status: 404 });

async function findRoom(params, select = '') {
    const code = normaliseCode((await params).code);
    if (!isCode(code)) return null;
    await dbConnect();
    const room = await Room.findOne({ code }).select(select);
    // (the database removes a finished room within a minute of its time: until then, it is closed all the same)
    return room && room.expiresAt.getTime() > Date.now() ? room : null;
}

// What phones poll (every few seconds): status, song, start time and the server's clock. A second of cache at the CDN
// keeps many phones from each reaching the database.
export async function GET(_req, { params }) {
    try {
        const room = await findRoom(params);
        if (!room) return gone();
        return NextResponse.json(publicRoom(room), { headers: { 'Cache-Control': 'public, s-maxage=1, stale-while-revalidate=1' } });
    } catch (error) {
        return apiError(error, '/api/room/[code]');
    }
}

// The host: start the show (it begins after a short countdown, so every phone is in step) or close the room
export async function PUT(req, { params }) {
    try {
        const { hostKey, action } = parseBody(roomActionSchema, await req.json().catch(() => null));
        const room = await findRoom(params, '+keyHash');
        if (!room) return gone();
        if (!keyMatches(hostKey, room.keyHash)) {
            return NextResponse.json({ error: 'Not your room', message: 'Not your room' }, { status: 403 });
        }
        if (action === 'close') {
            await Room.deleteOne({ _id: room._id });
            return NextResponse.json({ closed: true });
        }
        if (room.status === 'started') return NextResponse.json(publicRoom(room)); // pressing twice changes nothing
        const now = Date.now();
        room.status = 'started';
        room.startAt = new Date(now + COUNTDOWN_MS);
        room.expiresAt = startedExpiry(room.startAt.getTime(), room.duration);
        await room.save();
        return NextResponse.json(publicRoom(room, now));
    } catch (error) {
        return apiError(error, '/api/room/[code]');
    }
}
