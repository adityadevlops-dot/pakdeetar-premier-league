// Unit tests for player photo preparation helpers (HEIC handling).
// Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import {
  isHeicFile,
  PHOTO_TYPES,
  MAX_PHOTO_BYTES,
  PhotoError,
  preparePhoto,
  resolveHeicConverter,
} from "./photo.ts";

test("HEIC/HEIF photos are recognised by type and by name", () => {
  assert.equal(isHeicFile({ type: "image/heic", name: "IMG_0001.HEIC" }), true);
  assert.equal(isHeicFile({ type: "image/heif", name: "photo.heif" }), true);
  assert.equal(isHeicFile({ type: "image/heic-sequence", name: "a" }), true);
  assert.equal(isHeicFile({ type: "image/heif-sequence", name: "a" }), true);
  // iPhone gallery picks sometimes arrive with an empty type.
  assert.equal(isHeicFile({ type: "", name: "IMG_0002.HEIC" }), true);
  assert.equal(isHeicFile({ type: null, name: "IMG_0003.heic" }), true);
  assert.equal(isHeicFile({ type: "IMAGE/HEIC", name: "x" }), true);
});

test("normal photos are not treated as HEIC", () => {
  assert.equal(isHeicFile({ type: "image/jpeg", name: "photo.jpg" }), false);
  assert.equal(isHeicFile({ type: "image/png", name: "photo.png" }), false);
  assert.equal(isHeicFile({ type: "image/webp", name: "photo.webp" }), false);
  assert.equal(isHeicFile({ type: "", name: "" }), false);
});

test("ready photo types map to file extensions", () => {
  assert.deepEqual(PHOTO_TYPES, {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/avif": "avif",
  });
});

test("a ready photo over 5 MB is refused before any conversion", async () => {
  const big = new File([new Uint8Array(8)], "big.jpg", { type: "image/jpeg" });
  Object.defineProperty(big, "size", { value: MAX_PHOTO_BYTES + 1 });
  await assert.rejects(preparePhoto(big), (err) => {
    assert.ok(err instanceof PhotoError);
    assert.equal(err.problem, "too-big");
    return true;
  });
});

test("the HEIC converter function is found whatever the bundler export shape is", () => {
  const fn = async () => new Blob();
  assert.equal(resolveHeicConverter(fn), fn);
  assert.equal(resolveHeicConverter({ default: fn }), fn);
  assert.equal(resolveHeicConverter({ default: { default: fn } }), fn);
  assert.equal(resolveHeicConverter({}), null);
  assert.equal(resolveHeicConverter(null), null);
  assert.equal(resolveHeicConverter("not a function"), null);
});

test("a ready photo under 5 MB is passed through untouched", async () => {
  const small = new File([new Uint8Array(8)], "small.jpg", { type: "image/jpeg" });
  assert.equal(await preparePhoto(small), small);
});
