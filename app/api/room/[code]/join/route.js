import { NextResponse } from 'next/server';
import { apiError } from '@/lib/api';
import dbConnect from '@/lib/db';
import Room from '@/models/Room';
import { parseBody, roomJoinSchema } from '@/lib/schemas';
import { rateLimit, clientIp, LIMITS } from '@/lib/rateLimit';
import { MAX_PHONES, isCode, normaliseCode, publicRoom } from '@/lib/room';

// A phone joins: its random id is added once (joining again, after a reload, adds nothing), and the count follows.
export async function POST(req, { params }) {
    try {
        rateLimit(`join:${clientIp(req)}`, LIMITS.roomJoin);
        const { id } = parseBody(roomJoinSchema, await req.json().catch(() => null));
        const code = normaliseCode((await params).code);
        await dbConnect();
        const live = { code, expiresAt: { $gt: new Date() } };
        // (an id already in the list changes nothing; a new one is added only while there is room for it)
        const added = isCode(code)
            ? await Room.findOneAndUpdate({ ...live, phones: { $ne: id }, [`phones.${MAX_PHONES - 1}`]: { $exists: false } }, { $push: { phones: id }, $inc: { phoneCount: 1 } }, { new: true })
            : null;
        const room = added ?? (isCode(code) ? await Room.findOne(live) : null);
        if (!room) return NextResponse.json({ error: 'This room has closed', message: 'This room has closed' }, { status: 404 });
        return NextResponse.json(publicRoom(room));
    } catch (error) {
        return apiError(error, '/api/room/[code]/join');
    }
}
