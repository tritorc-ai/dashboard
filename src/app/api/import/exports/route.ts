import fs from "node:fs";
import path from "node:path";
import { connection } from "next/server";
import { denyViewer } from "@/lib/server/role";

/**
 * Upload the YouTube Studio and Meta (Facebook / Instagram) export files from the Settings page, so the live site reads the
 * same files the project's data folder holds:
 *   YouTube Studio  "Table data.csv" (needed), "Chart data.csv" and "Totals.csv" from one Content export
 *                   -> data/youtube-exports/content_upload_<date>/   (earlier export folders move to the archive)
 *   Meta            instagram-…posts_….csv, facebook-…posts_….csv, instagram-audience-demographics….csv,
 *                   facebook-audience-demographics….csv  -> data/meta-exports/   (earlier files of that kind move to the archive)
 * Nothing is deleted: replaced files go to data/youtube-exports-archive/<date>/ or data/meta-exports-archive/<date>/.
 */
const ROOT = path.join(process.cwd(), "data");
const YT_DIR = path.join(ROOT, "youtube-exports");
const YT_ARCHIVE = path.join(ROOT, "youtube-exports-archive");
const META_DIR = path.join(ROOT, "meta-exports");
const META_ARCHIVE = path.join(ROOT, "meta-exports-archive");
const MAX_BYTES = 20 * 1024 * 1024;

const YT_FILES: Record<string, string> = { "table data.csv": "Table data.csv", "chart data.csv": "Chart data.csv", "totals.csv": "Totals.csv" };

const META_KINDS: { kind: string; test: RegExp }[] = [
  { kind: "Instagram posts", test: /^instagram-.*posts_.*\.csv$/i },
  { kind: "Facebook posts", test: /^facebook-.*posts_.*\.csv$/i },
  { kind: "Instagram audience", test: /^instagram-audience-demographics.*\.csv$/i },
  { kind: "Facebook audience", test: /^facebook-audience-demographics.*\.csv$/i },
];
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,150}$/;

/** Text of a CSV that may be UTF-8 or UTF-16 (Meta writes some of them as UTF-16). */
function textOf(buf: Buffer): string {
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.toString("utf16le");
  if (buf[0] === 0xfe && buf[1] === 0xff) return Buffer.from(buf).swap16().toString("utf16le");
  return buf.toString("utf8");
}

function archive(from: string, to: string) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.renameSync(from, to);
}

export async function POST(request: Request) {
  const denied = denyViewer(request);
  if (denied) return denied;
  await connection();
  try {
    const form = await request.formData();
    const files = form.getAll("files").filter((f): f is File => f instanceof File);
    if (!files.length) throw new Error("Choose at least one file");

    const stamp = new Date().toISOString().slice(0, 10);
    const saved: { name: string; as: string }[] = [];
    const skipped: { name: string; reason: string }[] = [];

    const yt: { name: string; as: string; buf: Buffer }[] = [];
    const meta: { name: string; kind: string; buf: Buffer }[] = [];
    for (const f of files) {
      const name = path.basename(f.name);
      if (f.size > MAX_BYTES) {
        skipped.push({ name, reason: "larger than 20 MB" });
        continue;
      }
      const buf = Buffer.from(await f.arrayBuffer());
      const ytName = YT_FILES[name.toLowerCase()];
      if (ytName) {
        yt.push({ name, as: ytName, buf });
        continue;
      }
      const kind = META_KINDS.find((k) => k.test.test(name));
      if (kind && SAFE_NAME.test(name)) {
        meta.push({ name, kind: kind.kind, buf });
        continue;
      }
      skipped.push({ name, reason: "not a YouTube Studio export (Table data.csv, Chart data.csv, Totals.csv) or a Facebook / Instagram posts or audience export" });
    }

    // YouTube: the three files belong together, so they replace the earlier export folders as one
    if (yt.length) {
      const table = yt.find((x) => x.as === "Table data.csv");
      const head = table ? textOf(table.buf).slice(0, 4000) : "";
      if (!table) {
        for (const x of yt) skipped.push({ name: x.name, reason: "send it together with Table data.csv from the same YouTube Studio export" });
      } else if (!/^﻿?"?Content"?,/m.test(head) || !/Video title/.test(head)) {
        for (const x of yt) skipped.push({ name: x.name, reason: "Table data.csv is not a YouTube Studio content export (no Content and Video title columns)" });
      } else {
        fs.mkdirSync(YT_DIR, { recursive: true });
        for (const e of fs.readdirSync(YT_DIR, { withFileTypes: true })) {
          if (e.isDirectory()) archive(path.join(YT_DIR, e.name), path.join(YT_ARCHIVE, stamp, e.name));
        }
        const dir = path.join(YT_DIR, `content_upload_${stamp}`);
        fs.mkdirSync(dir, { recursive: true });
        const seen = new Set<string>();
        for (const x of yt) {
          if (seen.has(x.as)) {
            skipped.push({ name: x.name, reason: "two files with this name in one upload" });
            continue;
          }
          seen.add(x.as);
          fs.writeFileSync(path.join(dir, x.as), x.buf);
          saved.push({ name: x.name, as: `YouTube · ${x.as}` });
        }
      }
    }

    // Meta: one file per kind (the biggest of an upload wins); earlier files of that kind move to the archive
    const bestMeta = new Map<string, { name: string; kind: string; buf: Buffer }>();
    for (const m of meta) {
      const prev = bestMeta.get(m.kind);
      if (!prev || m.buf.length >= prev.buf.length) {
        if (prev) skipped.push({ name: prev.name, reason: `a larger ${prev.kind} export was in the same upload` });
        bestMeta.set(m.kind, m);
      } else skipped.push({ name: m.name, reason: `a larger ${m.kind} export was in the same upload` });
    }
    for (const m of bestMeta.values()) {
      const test = META_KINDS.find((k) => k.kind === m.kind)!.test;
      fs.mkdirSync(META_DIR, { recursive: true });
      for (const old of fs.readdirSync(META_DIR)) {
        if (test.test(old)) archive(path.join(META_DIR, old), path.join(META_ARCHIVE, stamp, old));
      }
      fs.writeFileSync(path.join(META_DIR, m.name), m.buf);
      saved.push({ name: m.name, as: m.kind });
    }

    return Response.json({ saved, skipped });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Upload failed" }, { status: 400 });
  }
}
