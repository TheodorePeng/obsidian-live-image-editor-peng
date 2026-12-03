import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { history, undo, redo } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { captionPaste } from "../src/figure-paste";
import { figureIndex } from "../src/figure-source";

const opener = '<!-- live-image-figure:v1 {"crop":{"x":0.1,"y":0.2,"width":0.5,"height":0.4}} -->';
const image = "![[photo.png|234]]";
const closer = "<!-- /live-image-figure -->";
const bullets = "- 大厦的\n\t- 大厦发的\n- 大势不可挡\n\t- 大厦能看到结局";

function note(prefix = "\t\t", caption = prefix) {
  const before = prefix ? ["- Root", "\t- Neighbor before.", "\t- 123"] : ["# Note"];
  const after = prefix ? ["\t- Neighbor after.", "- End root."] : ["", "Following paragraph."];
  return [...before, prefix + opener, prefix + image, "", caption, "", prefix + closer, ...after].join("\n");
}

function editor(doc: string, selection?: { anchor: number; head?: number }, isNote = true) {
  return EditorState.create({ doc, selection, extensions: [history(), captionPaste(() => isNote, () => {})] });
}

function paste(state: EditorState, input: string, userEvent = "input.paste") {
  return state.update(state.replaceSelection(input), { userEvent });
}

void test("native caption paste keeps paired nested bullet levels and is a single undo step", () => {
  const doc = note();
  const original = editor(doc, { anchor: doc.indexOf("\n\t\t\n") + 3 });
  const transaction = paste(original, bullets);
  const expected = note("\t\t", bullets.split("\n").map(line => "\t\t" + line).join("\n"));
  equal(transaction.newDoc.toString(), expected);
  const figure = figureIndex(transaction.newDoc).figures[0];
  equal(figure?.caption, bullets);
  equal(figure?.image.target, "photo.png");
  deepEqual(figure?.crop, [0.1, 0.2, 0.5, 0.4]);
  let state = transaction.state;
  const target = () => ({ state, dispatch: (change: typeof transaction) => { state = change.state; } });
  ok(undo(target()));
  equal(state.doc.toString(), doc);
  ok(state.selection.eq(original.selection));
  ok(redo(target()));
  equal(state.doc.toString(), expected);
});

void test("replaces existing captions from a partial prefix with blank rows, quotes and fenced code", () => {
  const prefix = "\t  ";
  const doc = note(prefix, prefix + "old");
  const at = doc.indexOf("old");
  const state = editor(doc, { anchor: at - 1, head: at + 3 });
  const payload = ["1. first", "   - child", "", "> quote  ", "", "```md", closer, "```"].join("\r\n");
  const next = paste(state, payload).newDoc;
  equal(figureIndex(next).figures[0]?.caption, payload.replaceAll("\r\n", "\n"));
  ok(next.toString().endsWith(prefix + closer + "\n\t- Neighbor after.\n- End root."));
});

void test("inline paste keeps existing text and a trailing newline keeps the suffix in the caption", () => {
  const doc = note("\t\t", "\t\tBefore after");
  const at = doc.indexOf("after");
  const next = paste(editor(doc, { anchor: at }), "added\n").newDoc;
  equal(figureIndex(next).figures[0]?.caption, "Before added\nafter");
});

void test("top-level paste and unscoped edits keep their native transaction", () => {
  const root = note("", "caption");
  const top = editor(root, { anchor: root.indexOf("caption") });
  const text = "- item\n- next\n";
  equal(paste(top, text).newDoc.toString(), top.update(top.replaceSelection(text)).newDoc.toString());
  const doc = note();
  const at = doc.indexOf("\n\t\t\n") + 3;
  const unsupported = [
    [editor(doc, { anchor: 0 }), bullets, "input.paste"],
    [editor(doc, { anchor: at }, false), bullets, "input.paste"],
    [editor(doc, { anchor: at, head: doc.indexOf(closer) }), bullets, "input.paste"],
    [editor(doc, { anchor: at }), bullets, "input.drop"],
    [editor(doc, { anchor: at }), "single line", "input.paste"]
  ] as const;
  for (const [state, input, event] of unsupported) {
    equal(paste(state, input, event).newDoc.toString(), state.update(state.replaceSelection(input)).newDoc.toString());
  }
});

void test("protects an intact caption from pasted figure markers", () => {
  const doc = note();
  const state = editor(doc, { anchor: doc.indexOf("\n\t\t\n") + 3 });
  const result = paste(state, [opener, image, closer].join("\n"));
  equal(result.docChanged, false);
  equal(result.effects.length, 1);
});
