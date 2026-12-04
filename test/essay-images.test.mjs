import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import domino from "@mixmark-io/domino";
import sharp from "sharp";

const project = path.resolve(import.meta.dirname, "..");
const modules = path.join(project, "node_modules");
const component = (file) =>
  JSON.stringify(path.join(project, "src/components", file));

const page = `---
import Picture from ${component("Picture.astro")};
import FeaturedPost from ${component("FeaturedPost.astro")};
import Highlight from ${component("Highlight.astro")};
import Figure from ${component("content/Figure.astro")};
import Gallery from ${component("content/Gallery.astro")};
import cover from "./cover.jpg";
import diagram from "./diagram.jpg";
import transparent from "./transparent.png";
import gif from "./animation.gif";
const post = { cover, featuredImageAlt: "Cover alt", date: "2026-01-01", title: "Essay", body: "Essay body", url: "/essay/", categories: [], tags: [], excerpt: "Essay excerpt" };
---
<div id="cover"><Picture src={cover} alt="Cover alt" sizes="688px" priority caption={'<a href="https://example.com/cover">Cover credit</a>'} /></div>
<div id="card"><FeaturedPost post={post} /></div>
<Highlight post={post} />
<Gallery><Figure src={diagram} alt="Diagram alt"><a href="https://example.com/diagram">Diagram credit</a></Figure></Gallery>
<div id="transparent"><Figure src={transparent} alt="Transparent figure" /></div>
<div id="animation"><Figure src={gif} alt="GIF figure" /></div>
`;

const srcset = (element) =>
  element
    .getAttribute("srcset")
    .split(",")
    .map((candidate) => candidate.trim().split(/\s+/));

function checkPicture(
  picture,
  { alt, widths, height, loading, format = "avif", fallback = "jpg" },
) {
  const sources = Array.from(picture.querySelectorAll("source"));
  const img = picture.querySelector("img");
  assert.deepEqual(
    sources.map((source) => source.type),
    [`image/${format}`],
  );
  assert.equal(img.alt, alt);
  assert.equal(img.getAttribute("loading"), loading);
  assert.equal(img.getAttribute("width"), String(widths.at(-1)));
  assert.equal(img.getAttribute("height"), String(height));
  for (const element of [...sources, img]) {
    assert.deepEqual(
      srcset(element).map(([, width]) => width),
      widths.map((width) => `${width}w`),
    );
    assert.equal(element.getAttribute("sizes"), img.getAttribute("sizes"));
  }
  assert.equal(path.extname(img.getAttribute("src")), `.${fallback}`);
  assert.ok(srcset(img).every(([url]) => path.extname(url) === `.${fallback}`));
  assert.equal(srcset(img).at(-1)[0], img.getAttribute("src"));
  return img;
}

test(
  "essay covers, cards and gallery figures emit shared, source-capped responsive assets",
  { timeout: 30000 },
  async (t) => {
    const root = await mkdtemp(path.join(os.tmpdir(), "essay-images-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    await mkdir(path.join(root, "src/pages"), { recursive: true });
    await mkdir(path.join(root, "node_modules"));
    for (const name of ["astro", "tailwind-merge"]) {
      await symlink(
        path.join(modules, name),
        path.join(root, "node_modules", name),
        "dir",
      );
    }
    await writeFile(path.join(root, "package.json"), '{"type":"module"}');
    await writeFile(path.join(root, "src/pages/index.astro"), page);
    for (const [file, width, height] of [
      ["cover.jpg", 1600, 900],
      ["diagram.jpg", 512, 640],
    ]) {
      const create = { width, height, channels: 3, background: "gray" };
      await sharp({ create })
        .jpeg()
        .toFile(path.join(root, "src/pages", file));
    }
    const transparentPixel = { r: 0, g: 0, b: 0, alpha: 0.5 };
    await sharp({
      create: {
        width: 512,
        height: 640,
        channels: 4,
        background: transparentPixel,
      },
    })
      .png()
      .toFile(path.join(root, "src/pages/transparent.png"));
    await sharp({
      create: {
        width: 512,
        height: 1280,
        pageHeight: 640,
        channels: 3,
        background: "gray",
      },
    })
      .gif({ delay: [100, 100], keepDuplicateFrames: true })
      .toFile(path.join(root, "src/pages/animation.gif"));
    execFileSync(
      process.execPath,
      [path.join(modules, "astro/bin/astro.mjs"), "build"],
      { cwd: root, timeout: 25000 },
    );
    const doc = domino.createDocument(
      await readFile(path.join(root, "dist/index.html"), "utf8"),
    );
    const cover = doc.querySelector("#cover picture");
    const card = doc.querySelector("#card picture");
    const highlight = doc.querySelector("#highlight picture");
    const figure = doc.querySelector(".content-gallery picture");
    const coverProps = {
      alt: "Cover alt",
      widths: [384, 768, 1160, 1376],
      height: 774,
      loading: "eager",
    };
    const coverImg = checkPicture(cover, coverProps);
    checkPicture(highlight, {
      ...coverProps,
      widths: [384, 580, 768, 1160, 1376],
    });
    const cardImg = checkPicture(card, { ...coverProps, loading: "lazy" });
    const figureImg = checkPicture(figure, {
      alt: "Diagram alt",
      widths: [384, 512],
      height: 640,
      loading: "lazy",
    });
    const transparentImg = checkPicture(
      doc.querySelector("#transparent picture"),
      {
        alt: "Transparent figure",
        widths: [384, 512],
        height: 640,
        loading: "lazy",
        fallback: "png",
      },
    );
    assert.equal(
      (
        await sharp(
          path.join(root, "dist", transparentImg.getAttribute("src")),
        ).metadata()
      ).hasAlpha,
      true,
    );
    checkPicture(doc.querySelector("#animation picture"), {
      alt: "GIF figure",
      widths: [384, 512],
      height: 640,
      loading: "lazy",
      format: "webp",
      fallback: "gif",
    });
    assert.equal(coverImg.getAttribute("fetchpriority"), "high");
    assert.match(figureImg.getAttribute("style"), /--figure-ratio: 512 \/ 640/);
    for (const img of [cardImg, figureImg])
      assert.match(img.getAttribute("sizes"), /^auto, /);
    assert.deepEqual(
      Array.from(card.children, srcset),
      Array.from(cover.children, srcset),
    );
    assert.equal(
      doc.querySelector("#cover figcaption a").href,
      "https://example.com/cover",
    );
    assert.equal(
      doc.querySelector(".content-gallery figcaption a").href,
      "https://example.com/diagram",
    );
  },
);
