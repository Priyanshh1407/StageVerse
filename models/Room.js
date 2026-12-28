import mongoose from 'mongoose';

// A phone room: the host's lobby and show, and the phones that joined (no personal data: a random id each).
// The record deletes itself at `expiresAt` (a TTL index): the song's length plus five minutes after it starts.
const RoomSchema = new mongoose.Schema({
    code: { type: String, required: true, unique: true },
    keyHash: { type: String, required: true, select: false },
    status: { type: String, enum: ['lobby', 'started'], default: 'lobby' },
    title: { type: String, required: true },
    artist: { type: String, default: '' },
    slug: { type: String, default: null },      // a demo song: the phones read its show file; an uploaded song has no slug
    duration: { type: Number, required: true },  // seconds
    beats: { type: [Number], default: [], select: false }, // an uploaded song's beats (demo songs: from the show file)
    colorA: { type: String, default: '#19d9ff' },
    colorB: { type: String, default: '#ff2fd0' },
    startAt: { type: Date, default: null },
    phones: { type: [String], default: [], select: false },
    phoneCount: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
}, { timestamps: true });

export default mongoose.models.Room || mongoose.model('Room', RoomSchema);
