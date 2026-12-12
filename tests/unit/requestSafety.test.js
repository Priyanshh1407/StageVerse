import { describe, expect, it } from 'vitest';
import { contactSchema, orderCreateSchema, parseBody } from '@/lib/schemas';
import { LIMITS, rateLimit, resetRateLimits } from '@/lib/rateLimit';

const ID = '0123456789abcdef01234567';
const order = (patch) => ({ eventId: ID, ticketTierId: ID, quantity: 2, buyerName: 'Asha', ...patch });

describe('a ticket order', () => {
    it('accepts 1 to 10 whole tickets', () => {
        expect(parseBody(orderCreateSchema, order({})).quantity).toBe(2);
        expect(parseBody(orderCreateSchema, order({ quantity: '3' })).quantity).toBe(3);
        expect(parseBody(orderCreateSchema, order({ quantity: 10 })).quantity).toBe(10);
    });
    it('refuses a negative, zero, fractional, huge or missing quantity', () => {
        for (const quantity of [-50, 0, 1.5, 11, 1e9, 'lots', undefined, null]) {
            expect(() => parseBody(orderCreateSchema, order({ quantity }))).toThrow();
        }
    });
    it('refuses ids that are not ids and an empty or huge name', () => {
        expect(() => parseBody(orderCreateSchema, order({ eventId: { $gt: '' } }))).toThrow();
        expect(() => parseBody(orderCreateSchema, order({ ticketTierId: 'x' }))).toThrow();
        expect(() => parseBody(orderCreateSchema, order({ buyerName: '   ' }))).toThrow();
        expect(() => parseBody(orderCreateSchema, order({ buyerName: 'a'.repeat(101) }))).toThrow();
    });
    it('drops fields the client should not set', () => {
        const parsed = parseBody(orderCreateSchema, order({ totalAmount: -1, status: 'Paid', buyerId: ID }));
        expect(parsed).not.toHaveProperty('totalAmount');
        expect(parsed).not.toHaveProperty('buyerId');
    });
});

describe('the contact form', () => {
    const msg = (patch) => ({ name: 'Asha', email: 'asha@example.com', subject: 'Hi', message: 'Hello', ...patch });
    it('accepts a normal message and fills a missing subject', () => {
        expect(parseBody(contactSchema, msg({})).subject).toBe('Hi');
        expect(parseBody(contactSchema, msg({ subject: undefined })).subject).toBe('General');
    });
    it('refuses a bad email, objects and oversized text', () => {
        expect(() => parseBody(contactSchema, msg({ email: 'not-an-email' }))).toThrow();
        expect(() => parseBody(contactSchema, msg({ name: { $ne: null } }))).toThrow();
        expect(() => parseBody(contactSchema, msg({ message: 'x'.repeat(5001) }))).toThrow();
        expect(() => parseBody(contactSchema, msg({ message: '' }))).toThrow();
    });
    it('is rate limited per visitor (3, then 1 a minute)', () => {
        resetRateLimits();
        const now = 1_000_000;
        for (let i = 0; i < 3; i++) rateLimit('contact:1.2.3.4', LIMITS.contact, now);
        expect(() => rateLimit('contact:1.2.3.4', LIMITS.contact, now)).toThrow();
        expect(() => rateLimit('contact:5.6.7.8', LIMITS.contact, now)).not.toThrow();
        expect(() => rateLimit('contact:1.2.3.4', LIMITS.contact, now + 61_000)).not.toThrow();
    });
});
