// Decode and extract the luminance channel off the render thread.
async function build(zoom:number) {
  const n = 2 ** zoom, size = n * 256, canvas = new OffscreenCanvas(size, size), ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#000"; ctx.fillRect(0, 0, size, size);
  let cursor = 0, loaded = 0;
  const worker = async () => {
    while (cursor < n * n) {
      const i = cursor++, x = i % n, y = Math.floor(i / n);
      try {
        const r = await fetch(`https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_CityLights_2012/default/2012-01-01/GoogleMapsCompatible_Level8/${zoom}/${y}/${x}.jpg`, { signal: AbortSignal.timeout(20000) });
        if (!r.ok) continue;
        const image = await createImageBitmap(await r.blob());
        ctx.drawImage(image, x * 256, y * 256); image.close(); loaded++;
      } catch { /* tile stays dark */ }
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  if (loaded < n * n * 0.5) return null;
  const data = new Uint8Array(size * size);
  for (let row = 0; row < size; row += 256) {
    const strip = ctx.getImageData(0, row, size, 256).data;
    for (let i = 0, o = row * size; i < strip.length; i += 4, o++) {
      // The composite carries a dark blue land/ocean tint; keep only emitted warm light.
      data[o] = Math.max(0, Math.min(255, (strip[i] * 0.6 + strip[i + 1] * 0.5 - strip[i + 2] * 0.35 - 14) * 1.7));
    }
  }
  return data;
}
self.onmessage = async ({data}) => {
  const pixels = await build(data).catch(() => null);
  self.postMessage(pixels, {transfer: pixels ? [pixels.buffer] : []});
};
export {};
