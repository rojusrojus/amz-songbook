// Listening, step 3: the words sung in a recording, each with its time, from a speech model (Whisper, small) that
// runs on this Mac (Transformers.js + ONNX Runtime). The model is downloaded once from Hugging Face into the app's
// own folder (~260 MB); the recording never leaves the Mac, and what was heard is not saved.
//
// Tests and the smoke run use a stand-in: AMZ_FAKE_WORDS=<file.json> returns those words without a model.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { HeardWord, WordsStatus } from '../shared/api';
import type { Language } from '../shared/model';

const MODEL = 'Xenova/whisper-small';
const SIZE_MB = 260;
const LANG: Record<Language, string> = { English: 'english', Lithuanian: 'lithuanian', Russian: 'russian' };

type Asr = (audio: Float32Array, opts: Record<string, unknown>) => Promise<{ text: string; chunks?: { text: string; timestamp: [number, number | null] }[] }>;
let loading: Promise<Asr> | null = null;
let busy = false;

function dirSize(p: string): number {
  if (!existsSync(p)) return 0;
  let n = 0;
  for (const f of readdirSync(p, { withFileTypes: true })) n += f.isDirectory() ? dirSize(join(p, f.name)) : statSync(join(p, f.name)).size;
  return n;
}

export function wordsStatus(modelDir: string): WordsStatus {
  if (process.env.AMZ_FAKE_WORDS) return { ready: true, sizeMb: 0, model: 'test stand-in' };
  const onnx = join(modelDir, MODEL, 'onnx');
  const ready = existsSync(join(onnx, 'encoder_model_quantized.onnx')) && existsSync(join(onnx, 'decoder_model_merged_quantized.onnx'));
  return { ready, sizeMb: ready ? Math.round(dirSize(join(modelDir, MODEL)) / 1e6) : SIZE_MB, model: 'Whisper small (OpenAI), run on this Mac' };
}

export type WordsProgress = { stage: 'download'; loadedMb: number; totalMb: number } | { stage: 'listening'; seconds: number };

async function load(modelDir: string, progress: (p: WordsProgress) => void): Promise<Asr> {
  const tf = await import('@huggingface/transformers');
  tf.env.cacheDir = modelDir;
  tf.env.allowLocalModels = false; // the files come from the cache folder or Hugging Face
  const files = new Map<string, { loaded: number; total: number }>();
  const asr = await tf.pipeline('automatic-speech-recognition', MODEL, {
    dtype: 'q8',
    progress_callback: (p: { status: string; file?: string; loaded?: number; total?: number }) => {
      if (p.status !== 'progress' || !p.file) return;
      files.set(p.file, { loaded: p.loaded ?? 0, total: p.total ?? 0 });
      let loaded = 0; let total = 0; for (const f of files.values()) { loaded += f.loaded; total += f.total; }
      progress({ stage: 'download', loadedMb: Math.round(loaded / 1e6), totalMb: Math.max(SIZE_MB, Math.round(total / 1e6)) });
    },
  });
  return asr as unknown as Asr;
}

/** Words of a recording (mono, 16 kHz), in order, with start and end in seconds. */
export async function transcribeWords(modelDir: string, samples: Float32Array, language: Language, progress: (p: WordsProgress) => void): Promise<HeardWord[]> {
  if (process.env.AMZ_FAKE_WORDS) return JSON.parse(readFileSync(process.env.AMZ_FAKE_WORDS, 'utf8')) as HeardWord[];
  if (busy) throw new Error('Already listening to a recording.');
  if (!(samples instanceof Float32Array) || samples.length < 16000 * 3) throw new Error('The recording is too short.');
  busy = true;
  try {
    loading ??= load(modelDir, progress).catch(e => { loading = null; throw e; });
    const asr = await loading;
    progress({ stage: 'listening', seconds: samples.length / 16000 });
    const out = await asr(samples, { return_timestamps: 'word', language: LANG[language] ?? 'english', task: 'transcribe', chunk_length_s: 30, stride_length_s: 5 });
    return (out.chunks ?? [])
      .map(c => ({ text: c.text.trim(), start: c.timestamp[0] ?? 0, end: c.timestamp[1] ?? c.timestamp[0] ?? 0 }))
      .filter(w => w.text && /[\p{L}\p{N}]/u.test(w.text));
  } finally { busy = false; }
}
