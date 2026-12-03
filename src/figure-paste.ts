import { isolateHistory } from "@codemirror/commands";
import { ChangeSet, EditorSelection, EditorState, Prec, StateEffect, Text, Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { figureBodyPrefix, leadingWhitespace, reindentFigureLine } from "./figure-indent";
import { columns, figureIndex, type Figure } from "./figure-source";

function alignCaptionText(doc: Text, figure: Figure, from: number, to: number, input: Text): string {
  const rows = input.toJSON();
  const line = doc.lineAt(from);
  const before = doc.sliceString(line.from, from);
  const existing = leadingWhitespace(before);
  const imagePrefix = figureBodyPrefix(doc, figure);
  const base = columns(imagePrefix) === figure.bodyIndent ? imagePrefix : " ".repeat(figure.bodyIndent);
  const prefix = columns(existing) >= figure.bodyIndent
    ? existing
    : base.startsWith(existing) ? base : existing + " ".repeat(figure.bodyIndent - columns(existing));

  // Keep an inline insertion inline. At the start of a line, count the
  // indentation already to the left of the cursor toward the first row.
  if (before === existing && rows[0].trim()) {
    rows[0] = (reindentFigureLine(rows[0], 0, prefix) ?? rows[0]).slice(existing.length);
  }
  for (let index = 1; index < rows.length; index++) {
    const row = rows[index];
    if (row.trim()) rows[index] = reindentFigureLine(row, 0, prefix) ?? row;
  }
  const last = rows.length - 1;
  const suffix = doc.sliceString(to, doc.lineAt(to).to);
  if (!rows[last].trim() && suffix.trim() &&
      columns(rows[last] + leadingWhitespace(suffix)) < columns(prefix)) {
    rows[last] = prefix + rows[last];
  }
  return rows.join("\n");
}

const rejectedPaste = StateEffect.define<null>();

function retainsFigure(doc: Text, figure: Figure, changes: ChangeSet): boolean {
  return figureIndex(doc).figures.some(candidate =>
    candidate.from === figure.from && candidate.to === changes.mapPos(figure.to) &&
    candidate.image.from === figure.image.from && candidate.image.to === figure.image.to &&
    candidate.closing.from === changes.mapPos(figure.closing.from, 1) &&
    candidate.owner.name === figure.owner.name && candidate.owner.from === figure.owner.from);
}

export function captionPaste(isNote: (state: EditorState) => boolean, notify: () => void) {
  const align = EditorState.transactionFilter.of((transaction: Transaction) => {
    const { startState, changes } = transaction;
    const { doc, selection } = startState;
    if (transaction.annotation(Transaction.userEvent) !== "input.paste" ||
        !transaction.docChanged || startState.readOnly || selection.ranges.length !== 1 || !isNote(startState)) return transaction;

    const { from, to } = selection.main;
    let pasted: { from: number; to: number; input: Text } | undefined;
    let changeCount = 0;
    changes.iterChanges((oldFrom, oldTo, newFrom, newTo, input) => {
      changeCount++;
      if (oldFrom === from && oldTo === to && input.lines > 1) pasted = { from: newFrom, to: newTo, input };
    });
    if (!pasted || changeCount !== 1) return transaction;

    const figure = figureIndex(doc).figures.find(candidate =>
      from > candidate.captionLines.from && to < candidate.captionLines.to);
    if (!figure) return transaction;

    const insert = alignCaptionText(doc, figure, from, to, pasted.input);
    if (insert !== pasted.input.toString()) {
      const correction = ChangeSet.of({ from: pasted.from, to: pasted.to, insert: Text.of(insert.split("\n")) },
        changes.newLength);
      if (retainsFigure(correction.apply(transaction.newDoc), figure, changes.compose(correction))) {
        return [transaction, {
          changes: correction,
          selection: EditorSelection.cursor(pasted.from + insert.length),
          annotations: isolateHistory.of("full"),
          sequential: true
        }];
      }
    }
    return retainsFigure(transaction.newDoc, figure, changes) ? transaction : { effects: rejectedPaste.of(null) };
  });
  return [Prec.lowest(align), EditorView.updateListener.of(update => {
    if (update.transactions.some(transaction => transaction.effects.some(effect => effect.is(rejectedPaste)))) notify();
  })];
}
