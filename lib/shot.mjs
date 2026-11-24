// Full-page screenshot that also works on very tall pages (20 000 px phone pages) or when memory is short:
// one capture first; if the browser refuses it, the page is scrolled slice by slice (the window made 1 500 px
// tall), each slice photographed as the window shows it, then stitched in the page (OffscreenCanvas).
// (A clipped full-page capture cannot be used: past ~16 000 px Chrome returns the top of the page again.)
// Inlined in the generated browser scripts (compare, widths): `${SHOT}` defines `fullShot(p)` → Buffer.
export const SHOT = `
  const fullShot = async (p) => {
    // past ~15 000 px, Chrome silently repeats the top of the page in a full-page capture: slices then
    // and a zoomed page (designWidth) is drawn wrong by a full-page capture: slices, as a visitor sees it
    const tall = await p.evaluate(() => document.documentElement.scrollHeight > 15000 || (parseFloat(getComputedStyle(document.body).zoom) || 1) !== 1);
    try { if (tall) throw new Error('tall'); return await p.screenshot({ fullPage: true }); } catch (e) {
      const vp = p.viewportSize(), S = 1500;
      // capped: a canvas cannot be taller than 32 767 px (a broken source can be 100 000 px tall)
      const H = Math.min(32000, await p.evaluate(() => document.documentElement.scrollHeight)), W = vp.width;
      await p.setViewportSize({ width: W, height: S });
      const parts = []; let proto = null;
      for (let y = 0; y < H; y += S) {
        const top = Math.min(y, Math.max(0, H - S));
        await p.evaluate((t) => scrollTo(0, t), top); await p.waitForTimeout(150);
        const b = await p.screenshot(); proto = b;
        parts.push({ y: top, b64: b.toString('base64') });
      }
      await p.evaluate(() => scrollTo(0, 0)); await p.setViewportSize(vp);
      const b64 = await p.evaluate(async ({ parts, W, H }) => {
        const c = new OffscreenCanvas(W, H), g = c.getContext('2d');
        for (const pt of parts) g.drawImage(await createImageBitmap(await (await fetch('data:image/png;base64,' + pt.b64)).blob()), 0, pt.y);
        const ab = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
        let s = ''; for (let i = 0; i < ab.length; i += 0x8000) s += String.fromCharCode(...ab.subarray(i, i + 0x8000));
        return btoa(s);
      }, { parts, W, H });
      return proto.constructor.from(b64, 'base64');
    }
  };`;
