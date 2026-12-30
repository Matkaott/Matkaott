import { db, saveEmbedding, titlesToEmbed } from "@matka/database";
import { readModelFile } from "./model.ts";

export type Embed = (text: string) => Promise<number[]>;

// The length the model was trained on, counting its start and end marks.
const maxTokens = 128;

// Its libraries load here, so a worker without the model never needs them.
export async function loadModel(folder: string): Promise<Embed> {
  const { Tokenizer } = await import("@huggingface/tokenizers");
  const { InferenceSession, Tensor } = await import("onnxruntime-node");
  const json = async (file: "tokenizer.json" | "tokenizer_config.json") =>
    JSON.parse((await readModelFile(folder, file)).toString("utf8"));
  const tokenizer = new Tokenizer(await json("tokenizer.json"), await json("tokenizer_config.json"));
  const session = await InferenceSession.create(await readModelFile(folder, "onnx/model_quantized.onnx"), {
    intraOpNumThreads: 2,
  });
  return async (text) => {
    const all = tokenizer.encode(text).ids;
    const ids = all.length > maxTokens ? [...all.slice(0, maxTokens - 1), all[all.length - 1]] : all;
    const tensor = (values: number[]) => new Tensor("int64", BigInt64Array.from(values, BigInt), [1, ids.length]);
    const { last_hidden_state: output } = await session.run({
      input_ids: tensor(ids),
      attention_mask: tensor(ids.map(() => 1)),
      token_type_ids: tensor(ids.map(() => 0)),
    });
    // The average over the tokens, scaled to length one.
    const vector = new Array<number>(output.dims[2]).fill(0);
    (output.data as Float32Array).forEach((value, i) => { vector[i % vector.length] += value; });
    const length = Math.hypot(...vector);
    return vector.map((value) => value / length);
  };
}

// The story says most about a title, so it goes first. The cut leaves room for the name and
// genres. Cast and languages made matches worse when tried.
export function embeddingText({ name, synopsis, genres }: { name: string; synopsis: string | null; genres: string[] }) {
  return `${(synopsis ?? "").slice(0, 300)} ${name}. ${genres.join(", ")}`.trim();
}

let model: Embed | null = null;
let retryAt = 0;

// Embeds a few released titles that are new or changed. Off until MATKA_MODEL_DIR is set. After
// a failure it waits five minutes.
export async function runTitleEmbedding(embed: Embed | null = null) {
  const folder = process.env.MATKA_MODEL_DIR;
  if ((!embed && !folder) || Date.now() < retryAt) return;
  const titles = await titlesToEmbed(db);
  if (!titles.length) return;
  const failed = (detail: object) => {
    retryAt = Date.now() + 5 * 60_000;
    console.error(JSON.stringify({ event: "title.embed.failed", ...detail }));
  };
  try {
    // Loaded only when there is work, because it stays in memory from then on.
    if (!embed) embed = model ??= await loadModel(folder as string);
  } catch {
    return failed({ reason: "model" });
  }
  // One failure does not hold back the rest.
  for (const title of titles) {
    try {
      await saveEmbedding(db, title.id, title.revision, await embed(embeddingText(title)));
    } catch {
      failed({ titleId: title.id });
    }
  }
}
