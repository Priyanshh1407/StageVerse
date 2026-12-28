import { NextResponse } from 'next/server';
import { apiError } from '@/lib/api';
import dbConnect from '@/lib/db';
import Room from '@/models/Room';
import { parseBody, roomCreateSchema } from '@/lib/schemas';
import { rateLimit, clientIp, LIMITS } from '@/lib/rateLimit';
import { cleanBeats, cleanColor, hashKey, lobbyExpiry, makeCode, makeHostKey } from '@/lib/room';

// Open a phone room (docs/phone-strobes.md). No login: whoever opens it gets a host key, kept on their page only.
export async function POST(req) {
    try {
        rateLimit(`room:${clientIp(req)}`, LIMITS.roomCreate);
        // (a song's beats are a few KB: anything much bigger is not one)
        if (Number(req.headers.get('content-length') ?? 0) > 64 * 1024) {
            return NextResponse.json({ error: 'Too large', message: 'Too large' }, { status: 413 });
        }
        const body = parseBody(roomCreateSchema, await req.json().catch(() => null));
        await dbConnect();
        const hostKey = makeHostKey();
        // a demo song's phones read the beats from its show file; an uploaded song's come with the room
        const beats = body.slug ? [] : cleanBeats(body.beats, body.duration);
        if (!body.slug && beats.length < 8) {
            return NextResponse.json({ error: 'The song needs its beats', message: 'The song needs its beats' }, { status: 400 });
        }
        for (let attempt = 0; attempt < 5; attempt++) {
            try {
                const room = await Room.create({
                    code: makeCode(),
                    keyHash: hashKey(hostKey),
                    title: body.title,
                    artist: body.artist ?? '',
                    slug: body.slug ?? null,
                    duration: body.duration,
                    beats,
                    colorA: cleanColor(body.colorA, '#19d9ff'),
                    colorB: cleanColor(body.colorB, '#ff2fd0'),
                    expiresAt: lobbyExpiry(Date.now()),
                });
                return NextResponse.json({ code: room.code, hostKey }, { status: 201 });
            } catch (error) {
                if (error?.code !== 11000) throw error; // a code that already exists: try another
            }
        }
        return NextResponse.json({ error: 'Try again', message: 'Try again' }, { status: 503 });
    } catch (error) {
        return apiError(error, '/api/room');
    }
}
