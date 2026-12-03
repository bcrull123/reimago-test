import assert from "node:assert/strict";
import { test } from "node:test";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import { MAX_EDGE, prepareUploadedImage, isPrepareFail, safeImageName, sniffImageType, jpegOrientation } from "./request-image.ts";

function jpegOf(width: number, height: number, quality = 90): Buffer {
  const data = Buffer.alloc(width * height * 4, 200);
  for (let i = 0; i < data.length; i += 4) data[i + 3] = 255;
  return Buffer.from(jpeg.encode({ data, width, height }, quality).data);
}

function pngOf(width: number, height: number): Buffer {
  const png = new PNG({ width, height });
  png.data.fill(200);
  for (let i = 3; i < png.data.length; i += 4) png.data[i] = 255;
  return PNG.sync.write(png);
}

test("rejects non-images", () => {
  const r = prepareUploadedImage({ name: "notes.txt", type: "text/plain", bytes: Buffer.from("hello world") });
  assert.equal(isPrepareFail(r), true);
  if (isPrepareFail(r)) assert.match(r.error, /photo/i);
});

test("rejects a file whose magic is not an image even if the type says jpeg", () => {
  const r = prepareUploadedImage({ name: "trick.jpg", type: "image/jpeg", bytes: Buffer.from("%PDF-1.4 fake") });
  assert.equal(isPrepareFail(r), true);
});

test("resizes a large JPEG to a 1600px edge and compresses it", () => {
  const src = jpegOf(2400, 1800, 95);
  assert.ok(src.length > 10_000);
  const out = prepareUploadedImage({ name: "RocketSalsa-Jar.JPG", type: "image/jpeg", bytes: src });
  assert.equal(isPrepareFail(out), false);
  if (isPrepareFail(out)) return;
  assert.equal(out.type, "image/jpeg");
  assert.equal(out.name, "rocketsalsa-jar.jpg");
  assert.equal(out.width, 1600);
  assert.equal(out.height, 1200);
  assert.ok(out.bytes.length < src.length);
  assert.equal(sniffImageType(out.bytes), "image/jpeg");
});

test("keeps a PNG as a PNG and scales the long edge", () => {
  const src = pngOf(2000, 1000);
  const out = prepareUploadedImage({ name: "jar.png", type: "image/png", bytes: src });
  assert.equal(isPrepareFail(out), false);
  if (isPrepareFail(out)) return;
  assert.equal(out.type, "image/png");
  assert.equal(out.width, MAX_EDGE);
  assert.equal(out.height, 800);
});

test("safeImageName strips paths and odd characters", () => {
  assert.equal(safeImageName("../../Rocket Salsa Jar 2.PNG", "image/png"), "rocket-salsa-jar-2.png");
});

/** Inject a little-endian EXIF Orientation tag into a jpeg-js JPEG. */
function withOrientation(jpegBytes: Buffer, orientation: number): Buffer {
  const app1 = Buffer.alloc(2 + 2 + 6 + 8 + 2 + 12 + 4);
  let i = 0;
  app1[i++] = 0xff; app1[i++] = 0xe1;
  const lenPos = i;
  i += 2;
  app1.write("Exif\0\0", i, "binary"); // wrong - do manually
  i = 4;
  app1[i++] = 0x45; app1[i++] = 0x78; app1[i++] = 0x69; app1[i++] = 0x66; app1[i++] = 0; app1[i++] = 0;
  // TIFF LE
  app1[i++] = 0x49; app1[i++] = 0x49; app1[i++] = 0x2a; app1[i++] = 0x00;
  // IFD0 offset = 8
  app1[i++] = 0x08; app1[i++] = 0; app1[i++] = 0; app1[i++] = 0;
  // 1 entry
  app1[i++] = 0x01; app1[i++] = 0;
  // tag 0x0112, type SHORT (3), count 1, value orientation
  app1[i++] = 0x12; app1[i++] = 0x01;
  app1[i++] = 0x03; app1[i++] = 0;
  app1[i++] = 0x01; app1[i++] = 0; app1[i++] = 0; app1[i++] = 0;
  app1[i++] = orientation & 0xff; app1[i++] = 0; app1[i++] = 0; app1[i++] = 0;
  // next IFD
  app1[i++] = 0; app1[i++] = 0; app1[i++] = 0; app1[i++] = 0;
  const payloadLen = i - 2; // from length bytes? APP1 length is size after marker, including length itself
  // marker is 2 bytes, length covers remaining
  app1[2] = (i - 2) >> 8;
  app1[3] = (i - 2) & 0xff;
  const body = app1.subarray(0, i);
  // insert after SOI
  return Buffer.concat([jpegBytes.subarray(0, 2), body, jpegBytes.subarray(2)]);
}

test("applies EXIF orientation 6 so a sideways phone photo is upright", () => {
  const width = 20;
  const height = 10;
  const data = Buffer.alloc(width * height * 4, 0);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      // left half red, right half blue (sensor space)
      if (x < width / 2) { data[i] = 220; data[i + 1] = 20; data[i + 2] = 20; }
      else { data[i] = 20; data[i + 1] = 20; data[i + 2] = 220; }
      data[i + 3] = 255;
    }
  }
  const raw = Buffer.from(jpeg.encode({ data, width, height }, 100).data);
  const tagged = withOrientation(raw, 6);
  assert.equal(jpegOrientation(tagged), 6);
  const out = prepareUploadedImage({ name: "phone-jar.jpg", type: "image/jpeg", bytes: tagged });
  assert.equal(isPrepareFail(out), false);
  if (isPrepareFail(out)) return;
  // 20x10 with orientation 6 becomes 10x20 (portrait)
  assert.equal(out.width, 10);
  assert.equal(out.height, 20);
  const dec = jpeg.decode(out.bytes, { useTArray: true });
  assert.equal(dec.width, 10);
  assert.equal(dec.height, 20);
  // After 90° CW, the former left (red) is at the top, right (blue) at the bottom.
  const top = (0 * dec.width + 5) * 4;
  const bot = ((dec.height - 1) * dec.width + 5) * 4;
  assert.ok(dec.data[top] > 150 && dec.data[top + 2] < 80, "top should be red");
  assert.ok(dec.data[bot] < 80 && dec.data[bot + 2] > 150, "bottom should be blue");
});
