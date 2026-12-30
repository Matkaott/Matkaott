import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// paraphrase-multilingual-MiniLM-L12-v2 (Apache-2.0) by sentence-transformers, in Xenova's
// compressed ONNX build. The revision and checksums pin the exact files.
const source =
  "https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2/resolve/2c4055b12046f11709e9df2c122e59ffbdc2f900";
const files = {
  "tokenizer.json": "b60b6b43406a48bf3638526314f3d232d97058bc93472ff2de930d43686fa441",
  "tokenizer_config.json": "3f5961b9ac86288cccdb97f32fb848d6187c78e1603958c53f3ea1f296b7d8a2",
  "onnx/model_quantized.onnx": "66fc00f5f29afcaff34092e1bdd20008ca3918265a82fb9695a551e510cc4ebc",
};
export type ModelFile = keyof typeof files;

function verified(file: ModelFile, bytes: Buffer) {
  if (createHash("sha256").update(bytes).digest("hex") !== files[file])
    throw new Error(`${file} is not the expected model file`);
  return bytes;
}

export async function readModelFile(folder: string, file: ModelFile) {
  return verified(file, await readFile(join(folder, file)));
}

// Run once per machine or image build. The worker itself never downloads anything.
export async function downloadModel(folder: string) {
  await mkdir(join(folder, "onnx"), { recursive: true });
  for (const file of Object.keys(files) as ModelFile[]) {
    if (await readModelFile(folder, file).catch(() => null)) continue;
    const response = await fetch(`${source}/${file}`);
    if (!response.ok) throw new Error(`Could not download ${file} (${response.status})`);
    await writeFile(join(folder, file), verified(file, Buffer.from(await response.arrayBuffer())));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const folder = process.env.MATKA_MODEL_DIR;
  if (!folder) throw new Error("Set MATKA_MODEL_DIR to the folder for the model files");
  await downloadModel(folder);
  console.log(JSON.stringify({ event: "model.ready" }));
}
