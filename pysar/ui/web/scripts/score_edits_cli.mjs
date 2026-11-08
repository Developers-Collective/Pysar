// Runs ScoreEditor (src/sequences/score/editing/scoreEdits.ts) for the host's tests in
// pysar/ui/tests/test_score_note_edits.py. Those check the results against pysar_core.
//
// stdin: { text, score, dialect, edits: [{ op, args }] }
// stdout: one Plan or refusal per edit. Plans also carry lineMap: each old line's new line by
// CodeMirror's mapping, or null when deleted.
//
// The modules import each other without extensions as Vite allows. test-hooks.mjs resolves them,
// so it must load before the dynamic import.
import { ChangeSet, Text } from "@codemirror/state";
import "../src/test-hooks.mjs";
const { ScoreEditor } = await import("../src/sequences/score/editing/scoreEdits.ts");

let input = "";
for await (const chunk of process.stdin) input += chunk;
const { text, score, dialect, edits } = JSON.parse(input);
// Pass end tick from the tempo map, same as scoreModel.ts tickAt.
const tempo = score.tempo?.length ? score.tempo : [{ tick: 0, at: 0, bpm: 120 }];
const change = [...tempo].reverse().find(each => each.at <= (score.seconds ?? 0)) ?? tempo[0];
const until = score.seconds ? change.tick + (score.seconds - change.at) * change.bpm * (score.timebase || 48) / 60 : null;
const editor = new ScoreEditor(text, { ...score, until }, dialect);
const doc = Text.of(text.split("\n"));
const answers = edits.map(({ op, args }) => {
  const plan = editor[op](...args);
  if (!plan.ok) return plan;
  const changes = ChangeSet.of(plan.changes, text.length);
  if (changes.apply(doc).toString() !== plan.text) throw new Error(`${op}: applying plan.changes doesn't produce plan.text`);
  const after = changes.apply(doc);
  const lineMap = [null];
  for (let line = 1; line <= doc.lines; line++) {
    const { from, to } = doc.line(line);
    const start = changes.mapPos(from, 1, 1), end = changes.mapPos(to, -1, 1);
    // A deleted or wholly replaced line maps to null.
    lineMap.push(start === null || end === null ? null : after.lineAt(start).number);
  }
  return { ...plan, lineMap };
});
process.stdout.write(JSON.stringify(answers));
