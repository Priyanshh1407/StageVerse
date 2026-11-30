import { expect, test } from '@playwright/test';
import { ROLES, login } from './helpers';

// Every page fits a phone, a tablet and a laptop: nothing wider than the screen (no sideways scrolling). On a failure the
// elements that stick out are listed. Read-only, like the other browser tests.
const WIDTHS = [360, 768, 1280];
const PUBLIC = ['/', '/login', '/signup', '/about', '/contact', '/explore', '/explore-artist', '/privacy', '/terms'];

/** The elements wider than the screen, or sticking out past its right edge (the deepest ones only). */
async function overflow(page) {
    return page.evaluate(() => {
        const w = document.documentElement.clientWidth;
        const out = [];
        for (const el of document.querySelectorAll('body *')) {
            const r = el.getBoundingClientRect();
            if (r.width === 0 || r.height === 0) continue;
            const style = getComputedStyle(el);
            if (style.position === 'fixed' && r.left >= w) continue;
            // (inside something that scrolls or clips sideways on purpose: fine)
            let clipped = false;
            for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
                const o = getComputedStyle(p).overflowX;
                if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') { clipped = true; break; }
            }
            if (clipped) continue;
            if (r.right > w + 1 || r.left < -1) {
                const id = `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}.${String(el.className?.baseVal ?? el.className ?? '').split(' ').slice(0, 4).join('.')}`;
                out.push(`${id} [${Math.round(r.left)}..${Math.round(r.right)} of ${w}] "${(el.textContent ?? '').trim().slice(0, 40)}"`);
            }
        }
        // the deepest offenders: drop an element when one inside it is listed too
        return { scroll: document.documentElement.scrollWidth - w, elements: out.slice(-12) };
    });
}

async function check(page, path, width) {
    await page.setViewportSize({ width, height: width < 500 ? 780 : 900 });
    // (a page that redirects as it loads aborts the first navigation: try once more)
    try { await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 45000 }); } catch { await page.goto(path, { waitUntil: 'load', timeout: 45000 }); }
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(1500);
    const o = await overflow(page);
    expect(o.scroll, `${path} at ${width}px is ${o.scroll}px too wide:\n${o.elements.join('\n')}`).toBeLessThanOrEqual(1);
}

for (const width of WIDTHS) {
    test.describe(`${width} px wide`, () => {
        for (const path of PUBLIC) test(`public ${path}`, async ({ page }) => check(page, path, width));
        for (const [role, { pages }] of Object.entries(ROLES)) {
            test(`${role}'s pages`, async ({ page }) => {
                test.setTimeout(400000);
                await login(page, role);
                for (const path of pages) await check(page, path, width);
            });
        }
    });
}
