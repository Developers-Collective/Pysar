import type { SequenceVocabulary } from '../../shared/sequences';
import { keyOf } from './score/editing/mmlLines';

const SUFFIXES = /_(?:if|r|v|t|tr|tv)$/;
/** The signature of the line's command from the platform's vocabulary, like "volume value · _if _r _v _t". */
export function commandHint(vocabulary: SequenceVocabulary | undefined, line: string) {
  const code = line.replace(/(?:;|(?:^|\s)#).*$/, '').trim();
  if (!vocabulary || !code || code.endsWith(':')) return '';
  let word = code.split(/[\s,]/)[0]!.toLowerCase();
  // Any command can carry these suffixes. Strip them one at a time until a command matches.
  for (;;) {
    const name = vocabulary.aliases[word] ?? word;
    const command = vocabulary.commands.find(item => item.name === name);
    const found = command ?? (keyOf(word) !== null ? { name: 'note', ...vocabulary.note } : null);
    if (found) return `${found.name}${found.arguments.length ? ` ${found.arguments.join(', ')}` : ''}${found.suffixes.length ? ` · ${found.suffixes.join(' ')}` : ''}`;
    if (!SUFFIXES.test(word)) return '';
    word = word.replace(SUFFIXES, '');
  }
}
