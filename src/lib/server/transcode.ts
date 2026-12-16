import "server-only";
import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

/**
 * Converts video the browser can't play (e.g. Matroska with FFV1 16-bit depth
 * frames from robot head cameras) into H.264 MP4 with ffmpeg. Depth video is
 * windowed to the scene's actual range so it's visible, not near-black.
 * ffmpeg runs with an argument array (no shell) on a private temp copy.
 */

export const TRANSCODE_EXT = /\.(mkv|avi|wmv|flv|mpg|mpeg|ts|m2ts|3gp)$/i;
export const TRANSCODE_MAX_BYTES = 2 * 1024 * 1024 * 1024;

const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const FFPROBE = process.env.FFPROBE_PATH || "ffprobe";

/**
 * Input options for every ffmpeg/ffprobe call. A file can claim to be a
 * playlist (HLS, concat) that makes ffmpeg open URLs or other local files;
 * these allow only the plain local file and real video containers.
 */
const SAFE_INPUT = [
  "-protocol_whitelist", "file",
  "-format_whitelist", "matroska,mov,avi,asf,flv,mpeg,mpegts,mpegvideo,h264,hevc,m4v",
];

/** Longest one ffmpeg step may run before it is killed. */
const STEP_TIMEOUT_MS = 10 * 60_000;

function run(cmd: string, args: string[], stdout?: (b: Buffer) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], timeout: STEP_TIMEOUT_MS, killSignal: "SIGKILL" });
    let out = "";
    let err = "";
    p.stdout.on("data", (b: Buffer) => (stdout ? stdout(b) : (out += b.toString())));
    p.stderr.on("data", (b: Buffer) => (err = (err + b.toString()).slice(-2000)));
    p.on("error", (e) => reject(new Error(`${cmd} is not available: ${e.message}`)));
    p.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(`${cmd} failed (${code}): ${err.trim().split("\n").pop()}`))));
  });
}

/** 1st and 99th percentile of non-zero samples in one 16-bit frame (0 = no depth reading). */
async function depthWindow(src: string): Promise<[number, number]> {
  const chunks: Buffer[] = [];
  await run(FFMPEG, ["-v", "error", ...SAFE_INPUT, "-ss", "1", "-i", src, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray16le", "-"], (b) => chunks.push(b));
  const buf = Buffer.concat(chunks);
  const vals: number[] = [];
  for (let i = 0; i + 1 < buf.length; i += 2) {
    const v = buf.readUInt16LE(i);
    if (v) vals.push(v);
  }
  if (vals.length < 100) return [0, 65535];
  vals.sort((a, b) => a - b);
  return [vals[Math.floor(vals.length * 0.01)], vals[Math.floor(vals.length * 0.99)]];
}

export type Transcoded = { mp4: Buffer; poster: Buffer | null; depth: boolean };

export async function transcodeToMp4(body: ReadableStream<Uint8Array>): Promise<Transcoded> {
  const dir = await mkdtemp(join(tmpdir(), "ethara-tx-"));
  try {
    const src = join(dir, "in.bin");
    const out = join(dir, "out.mp4");
    const poster = join(dir, "poster.jpg");
    await pipeline(Readable.fromWeb(body as never), createWriteStream(src));
    const probe = await run(FFPROBE, ["-v", "error", ...SAFE_INPUT, "-select_streams", "v:0", "-show_entries", "stream=pix_fmt", "-of", "csv=p=0", src]);
    const pix = probe.trim();
    const depth = /^gray1[0-6]/.test(pix);
    const filters: string[] = [];
    if (depth) {
      const [p1, p99] = await depthWindow(src);
      // Headroom below the near percentile so close objects (hands) keep detail.
      const lo = Math.max(0, Math.floor(p1 * 0.6));
      const hi = Math.max(lo + 1, p99);
      // Near = bright, far = dim; pixels with no depth reading (0) stay black.
      filters.push("format=gray16le", `geq=lum='if(p(X\\,Y)\\,clip((${hi}-p(X\\,Y))*65535/${hi - lo}\\,4096\\,65535)\\,0)'`, "format=gray");
    }
    filters.push("scale=trunc(iw/2)*2:trunc(ih/2)*2", "format=yuv420p");
    await run(FFMPEG, ["-v", "error", ...SAFE_INPUT, "-y", "-i", src, "-map", "0:v:0", "-map", "0:a:0?", "-vf", filters.join(","), "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-c:a", "aac", "-movflags", "+faststart", out]);
    let posterBuf: Buffer | null = null;
    try {
      await run(FFMPEG, ["-v", "error", ...SAFE_INPUT, "-y", "-ss", "2", "-i", out, "-frames:v", "1", "-vf", "scale=480:-2", poster]);
      posterBuf = await readFile(poster);
    } catch {
      // A poster is optional.
    }
    return { mp4: await readFile(out), poster: posterBuf, depth };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
