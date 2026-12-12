// Child process of image.ts: image bytes on stdin → [4-byte length][OCR PNG][thumbnail PNG] on stdout. A crash here is contained.
const { createCanvas, loadImage } = require("canvas-decoder");

const chunks = [];
process.stdin.on("data", (d) => chunks.push(d));
process.stdin.on("end", async () => {
  try {
    const img = await loadImage(Buffer.concat(chunks));
    if (!img.width || !img.height || img.width * img.height > Number(process.argv[2])) process.exit(3);
    const render = (max) => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = createCanvas(Math.max(1, Math.round(img.width * s)), Math.max(1, Math.round(img.height * s)));
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      return c.toBuffer("image/png");
    };
    const png = render(2000), thumb = render(300), head = Buffer.alloc(4);
    head.writeUInt32BE(png.length);
    process.stdout.write(Buffer.concat([head, png, thumb]), () => process.exit(0));
  } catch {
    process.exit(2);
  }
});
