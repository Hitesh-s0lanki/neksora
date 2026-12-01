import { mkdir, writeFile, copyFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import sharp from "sharp";

const root = fileURLToPath(new URL("../", import.meta.url));
const dir = `${root}public/brand`;
await mkdir(dir, { recursive: true });
const primary = "#4f46e5";
// A continuous N: two ascending columns joined by a diagonal signal.
const mark = (color) =>
  `<path d="M18 66V22a4 4 0 0 1 4-4h8l36 40V22a4 4 0 0 1 4-4h8v44a4 4 0 0 1-4 4h-8L30 26v36a4 4 0 0 1-4 4Z" fill="${color}"/>`;
const svg = (w, h, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="Neksora">${body}</svg>`;
const sources = {};
for (const [name, color] of [
  ["primary", primary],
  ["dark", "#182230"],
  ["white", "#ffffff"],
]) {
  sources[`mark-${name}.svg`] = svg(96, 84, mark(color));
  sources[`logo-${name}.svg`] = svg(
    320,
    84,
    `${mark(color)}<text x="96" y="60" fill="${color}" font-family="Arial,Helvetica,sans-serif" font-size="55" font-weight="700" letter-spacing="-2.3">neksora</text>`,
  );
  sources[`logo-stacked-${name}.svg`] = svg(
    320,
    220,
    `<g transform="translate(112 25)">${mark(color)}</g><text x="160" y="176" text-anchor="middle" fill="${color}" font-family="Arial,Helvetica,sans-serif" font-size="52" font-weight="700" letter-spacing="-2">neksora</text>`,
  );
}
sources["app-icon.svg"] = svg(
  128,
  128,
  `<rect width="128" height="128" rx="30" fill="${primary}"/><g transform="translate(16 22)">${mark("#ffffff")}</g>`,
);
sources["social-preview.svg"] = svg(
  1200,
  630,
  `<rect width="1200" height="630" fill="#f8fafc"/><path d="M0 525H1200M0 105H1200M105 0V630M1095 0V630" stroke="#e4e7ec"/><rect x="476" y="115" width="248" height="248" rx="56" fill="${primary}"/><g transform="translate(508 158) scale(1.92)">${mark("#ffffff")}</g><text x="600" y="465" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-size="82" font-weight="700" letter-spacing="-4" fill="#182230">neksora</text><text x="600" y="505" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-size="20" fill="#667085">Customer intelligence starts here.</text>`,
);
for (const [name, source] of Object.entries(sources)) {
  await writeFile(`${dir}/${name}`, source);
  if (name !== "app-icon.svg")
    await sharp(Buffer.from(source))
      .resize({
        width:
          name === "social-preview.svg"
            ? 1200
            : name.startsWith("mark")
              ? 512
              : 1280,
      })
      .png()
      .toFile(`${dir}/${name.replace(".svg", ".png")}`);
}
for (const size of [16, 32, 48, 180, 192, 512, 1024]) {
  await sharp(Buffer.from(sources["app-icon.svg"]))
    .resize(size, size)
    .png()
    .toFile(`${dir}/app-icon-${size}.png`);
}
// ICO stores a PNG payload with a standard single-image directory.
const png = await sharp(Buffer.from(sources["app-icon.svg"]))
  .resize(32, 32)
  .png()
  .toBuffer();
const header = Buffer.alloc(22);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(1, 4);
header[6] = 32;
header[7] = 32;
header.writeUInt16LE(1, 10);
header.writeUInt16LE(32, 12);
header.writeUInt32LE(png.length, 14);
header.writeUInt32LE(22, 18);
await writeFile(`${dir}/favicon.ico`, Buffer.concat([header, png]));
await copyFile(`${dir}/favicon.ico`, `${root}app/favicon.ico`);
await copyFile(`${dir}/app-icon.svg`, `${root}app/icon.svg`);
await copyFile(`${dir}/app-icon-180.png`, `${root}app/apple-icon.png`);
await copyFile(`${dir}/social-preview.png`, `${root}app/opengraph-image.png`);
await writeFile(
  `${dir}/README.txt`,
  `NEKSORA BRAND KIT\n\nPrimary: #4F46E5\nPrimary hover: #4338CA\nInk: #182230\nCanvas: #F8FAFC\n\nUse logo-dark on light backgrounds and logo-white on dark backgrounds.\nUse logo-primary for a full-color signature. All logo PNGs have transparent backgrounds.\nThe app icon has an opaque indigo background.\n\nHorizontal and stacked logos: SVG and high-resolution PNG.\nMarks: SVG and transparent 512px-wide PNG.\nApp icons: SVG; 16, 32, 48, 180, 192, 512 and 1024px PNG.\nFavicon: ICO. Social preview: SVG and 1200x630 PNG.\n\nKeep at least one stem width of clear space around the mark.\nDo not stretch, rotate, or add shadows to the logo. Minimum mark width: 24px.\nWordmark typography: Arial Bold with Helvetica/sans-serif fallback.\nThe N mark is custom vector artwork; no external image service is required.\n\nRegenerate: node apps/dashboard/scripts/generate-brand.mjs\n`,
);
const files = (await readdir(dir)).filter(
  (file) => file !== "neksora-brand-kit.zip",
);
execFileSync("zip", [
  "-q",
  "-j",
  `${dir}/neksora-brand-kit.zip`,
  ...files.map((file) => `${dir}/${file}`),
]);
console.log(`Generated ${files.length} brand files and a ZIP kit.`);
