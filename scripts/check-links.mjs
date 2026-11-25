// Link checker for Markdown files owned by this workstream.
// Checks relative links and #anchors. Missing image files are listed
// as warnings (images arrive in a separate branch) but do not cause failure.
import { readFileSync, existsSync } from 'fs';
import { resolve, dirname, join, extname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const FILES = [
  'README.md',
  'CHANGELOG.md',
  'CONTRIBUTING.md',
  'docs/kernel-contract.md',
  'docs/r-support.md',
  'docs/benchmarks.md',
  'docs/archive/README.md',
  'examples/README.md',
];

function headingToAnchor(text) {
  return text
    .toLowerCase()
    .replace(/[`*_~[\]]/g, '')
    .replace(/[^a-z0-9 -]/g, '')
    .replace(/ +/g, '-')
    .replace(/-+/g, '-')
    .trim();
}

function anchorExists(file, anchor) {
  const content = readFileSync(file, 'utf8');
  const headings = [...content.matchAll(/^#{1,6}\s+(.+)$/gm)].map((m) =>
    headingToAnchor(m[1]),
  );
  return headings.includes(anchor);
}

let errors = 0;
let warnings = 0;
const missingImages = [];

for (const relFile of FILES) {
  const absFile = join(ROOT, relFile);
  if (!existsSync(absFile)) {
    console.log(`SKIP (not found): ${relFile}`);
    continue;
  }
  const content = readFileSync(absFile, 'utf8');
  const fileDir = dirname(absFile);

  const mdLinks = [
    ...content.matchAll(/\[(?:[^\]]+)\]\(([^)#\s]+)(#[^)\s]*)?\)/g),
  ];
  const htmlLinks = [
    ...content.matchAll(/(?:href|src)="([^"#]+)(#[^"]*)?"/g),
  ];
  const allLinks = [
    ...mdLinks.map((m) => ({
      href: m[1],
      anchor: m[2]?.slice(1),
      raw: m[0],
    })),
    ...htmlLinks.map((m) => ({
      href: m[1],
      anchor: m[2]?.slice(1),
      raw: m[0],
    })),
  ];

  for (const { href, anchor, raw } of allLinks) {
    if (/^https?:/.test(href) || /^mailto:/.test(href)) continue;
    if (!href) {
      if (anchor && !anchorExists(absFile, anchor)) {
        console.log(
          `ERR (broken anchor #${anchor}): ${relFile} — ${raw.slice(0, 80)}`,
        );
        errors++;
      }
      continue;
    }
    const target = resolve(fileDir, href);
    const isImage = /\.(png|gif|jpg|jpeg|svg|webp)$/i.test(href);
    if (!existsSync(target)) {
      if (isImage) {
        missingImages.push(
          `WARN (image not yet present): ${relFile} → ${href}`,
        );
        warnings++;
      } else {
        console.log(`ERR (broken link): ${relFile} → ${href}`);
        errors++;
      }
      continue;
    }
    if (anchor) {
      if (extname(target) === '.md') {
        if (!anchorExists(target, anchor)) {
          console.log(
            `ERR (broken anchor #${anchor}): ${relFile} → ${href} — ${raw.slice(0, 80)}`,
          );
          errors++;
        }
      }
    }
  }
}

if (missingImages.length) {
  console.log(
    '\n--- Missing images (not failures — arriving in a separate branch) ---',
  );
  missingImages.forEach((m) => console.log(m));
}

console.log(
  `\n${errors} error(s), ${warnings} warning(s) (images not yet present).`,
);
process.exit(errors > 0 ? 1 : 0);
