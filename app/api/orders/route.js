import { NextResponse } from "next/server";
import dbConnect from "@/lib/db";
import Order from "@/models/Order";
import Event from "@/models/Event";
import { jwtVerify } from "jose";
import { nanoid } from "nanoid";
import { apiError } from "@/lib/api";
import { parseBody, orderCreateSchema } from "@/lib/schemas";
import { rateLimit, LIMITS } from "@/lib/rateLimit";

const ALLOWED_ROLES = ['fan'];

/** The signed-in user from the cookie, or null (no cookie, expired or tampered). */
async function readUser(req) {
    const token = req.cookies.get('token')?.value;
    if (!token) return null;
    try {
        const { payload } = await jwtVerify(token, new TextEncoder().encode(process.env.JWT_SECRET), { algorithms: ['HS256'] });
        return payload;
    } catch {
        return null;
    }
}

export async function POST(req) {
    try {
        const payload = await readUser(req);
        if (!payload) return NextResponse.json({ message: 'Please login to continue....' }, { status: 401 });

        if (!ALLOWED_ROLES.includes(payload.role)) {
            return NextResponse.json({ message: 'Ticket purchases are currently restricted to Fans only.' }, { status: 403 });
        }
        rateLimit(`order:${payload.userId}`, LIMITS.order);

        // (validated: real ids, a whole number of tickets from 1 to 10, a bounded name)
        const { eventId, ticketTierId, quantity, buyerName } = parseBody(orderCreateSchema, await req.json().catch(() => null));

        await dbConnect();
        const event = await Event.findById(eventId);
        if (!event) return NextResponse.json({ message: 'Event not found' }, { status: 404 });

        const tier = event.ticketTiers.id(ticketTierId);
        if (!tier) return NextResponse.json({ message: 'Ticket Tier not found' }, { status: 404 });

        if (tier.status !== 'Active') {
            return NextResponse.json({ message: 'Ticket Sales are unavaiable' }, { status: 400 });
        }

        const available = tier.capacity - tier.sold;
        if (quantity > available) {
            return NextResponse.json({ message: `Only ${available} tickets left!` }, { status: 400 });
        }

        tier.sold += quantity;
        if (tier.sold >= tier.capacity) tier.status = 'Sold Out';
        await event.save();

        const transactionId = `TRX-${nanoid(8).toUpperCase()}`;// e.g., TRX-9A2B3C4D
        const priceAtPurchase = tier.price;
        const totalAmount = priceAtPurchase * quantity;

        const newOrder = await Order.create({
            transactionId,
            eventId: event._id,
            buyerId: payload.userId,
            buyerName,
            items: [{
                tierName: tier.name,
                quantity,
                price: priceAtPurchase
            }],
            totalAmount,
            status: 'Paid',
            paymentMethod: 'Credit Card'
        });

        return NextResponse.json({
            success: true,
            message: 'Order Confirmed',
            orderId: newOrder._id,
            trxId: transactionId
        }, { status: 201 });
    } catch (error) {
        return apiError(error, '/api/orders');
    }
}
