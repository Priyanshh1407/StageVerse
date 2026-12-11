import { NextResponse } from 'next/server';
import { apiError } from '@/lib/api';
import dbConnect from '@/lib/db';
import Logistics from '@/models/Logistics';
import Task from '@/models/Task';
import { verifyAuth } from '@/lib/auth';
import { loadEventFor, EVENT_TEAM } from '@/lib/authz';

export async function GET(request, { params }) {
    try {
        await dbConnect();
        const user = await verifyAuth(request);
        const { id } = await params;
        const event = await loadEventFor(user, id, EVENT_TEAM);
        const eventId = event._id;
        const logistics = await Logistics.findOne({ eventId });
        const logisticsData = logistics || {
            phase: 'Pre-Production',
            crew: [],
            documents: []
        };
        const tasks = await Task.find({ eventId });
        const columns = [
            { id: 'preprod', title: 'Pre-Production', dotColor: 'bg-slate-400', cards: [] },
            { id: 'loadin', title: 'Load-In', dotColor: 'bg-amber-400', cards: [] },
            { id: 'show', title: 'Show', dotColor: 'bg-gradient-to-r from-[#ffb000] via-[#ff6a00] to-[#ff3d7a]', cards: [] }, // "Focus" in mock? Let's use Show
            { id: 'loadout', title: 'Load-Out', dotColor: 'bg-red-400', cards: [], isGhost: true },
            { id: 'other', title: 'Other / Backlog', dotColor: 'bg-slate-500', cards: [] }
        ];
        tasks.forEach(task => {
            const col = columns.find(c => c.id === task.columnId) || columns.find(c => c.id === 'other');

            if (col) {
                col.cards.push({
                    id: task._id.toString(),
                    title: task.title,
                    tag: task.tag || 'General',
                    tagColor: task.tagColor || 'bg-slate-500/10 text-slate-400',
                    date: task.dueDate || 'No Date',
                    urgent: task.urgent,
                    status: task.status,
                    assignee: task.assignee
                });
            }
        });
        columns.forEach(c => c.count = c.cards.length);
        const responseData = {
            id: eventId,
            showName: event.title,
            venue: event.city,
            phase: logisticsData.phase,
            crew: logisticsData.crew,
            docs: logisticsData.documents || [],
            kanban: columns
        };

        return NextResponse.json(responseData);

    } catch (error) {
        return apiError(error, '/api/production/logistics/[id]');
    }
}
