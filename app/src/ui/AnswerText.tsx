import * as Clipboard from 'expo-clipboard';
import { Fragment, useState } from 'react';
import { Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { fonts, makeStyles, radius, useColors } from './theme';

type Block = { kind: 'p' | 'h'; text: string } | { kind: 'li'; marker: string; text: string; depth: number } | { kind: 'code'; lang: string; text: string };

/** Text and fenced code, in turn: odd parts are code. A fence still being written counts. */
const FENCE = /(```[\s\S]*?(?:```|$))/;
const INLINE_CODE = /(```[\s\S]*?(?:```|$)|`[^`\n]+`)/;

/** Light Markdown for answers: paragraphs, headings, code, bullet and numbered lists, **bold**, `code`, and [n] citations. */
export function AnswerText({ text, streaming = false, onCite }: { text: string; streaming?: boolean; onCite?: (n: number) => void }) {
  const styles = useStyles();
  const blocks = toBlocks(text);
  if (!blocks.length && streaming) {
    return <Text style={styles.p}><Cursor /></Text>;
  }
  return (
    <View style={styles.wrap}>
      {blocks.map((b, i) => {
        const last = i === blocks.length - 1;
        if (b.kind === 'code') return <CodeBlock key={i} lang={b.lang} text={b.text} />;
        const inline = (
          <>
            {renderInline(b.text, styles, onCite)}
            {last && streaming ? <Cursor /> : null}
          </>
        );
        return b.kind === 'li' ? (
          <View key={i} style={[styles.li, b.depth > 0 && { marginLeft: b.depth * 18 }]}>
            <Text style={styles.marker}>{b.marker}</Text>
            <Text style={[styles.p, { flex: 1 }]}>{inline}</Text>
          </View>
        ) : (
          <Text key={i} style={[styles.p, b.kind === 'h' && styles.bold]}>
            {inline}
          </Text>
        );
      })}
    </View>
  );
}

function CodeBlock({ lang, text }: { lang: string; text: string }) {
  const styles = useStyles();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (!(await Clipboard.setStringAsync(text).catch(() => false))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <View style={styles.block}>
      <View style={styles.blockHead}>
        <Text style={styles.lang}>{lang || 'code'}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Copy code" onPress={() => void copy()} hitSlop={12} style={({ pressed }) => pressed && { opacity: 0.6 }}>
          <Text style={styles.copy}>{copied ? 'Copied' : 'Copy'}</Text>
        </Pressable>
      </View>
      <ScrollView horizontal contentContainerStyle={styles.blockBody}>
        <Text style={styles.mono}>{text}</Text>
      </ScrollView>
    </View>
  );
}

function Cursor() {
  const colors = useColors();
  return <Text style={{ color: colors.accentText }}> ▍</Text>;
}

/** Which source numbers the answer cites, in order of first use. */
export function citedNumbers(text: string): number[] {
  const seen: number[] = [];
  // Brackets in code aren't sources.
  const prose = text.split(INLINE_CODE).filter((_, i) => i % 2 === 0).join(' ');
  for (const m of splitCites(prose).matchAll(/\[(\d{1,2})\]/g)) {
    const n = Number(m[1]);
    if (!seen.includes(n)) seen.push(n);
  }
  return seen;
}

/** An answer to copy or share: no Markdown marks, and no source numbers, which mean nothing elsewhere. */
export function plainText(text: string): string {
  return text
    .split(INLINE_CODE)
    .map((part, i) =>
      i % 2
        ? part.replace(/^```[^\n]*\n?|\n?```$/g, '').replace(/^`|`$/g, '')
        : splitCites(part)
            .replace(/\s?\[\d{1,2}\]/g, '')
            .replace(/\*\*([^*]+)\*\*/g, '$1')
            .replace(/^#{1,6}\s+/gm, ''),
    )
    .join('')
    .trim();
}

function toBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    // Line breaks stay, as in a poem or a sign-off.
    if (para.length) blocks.push({ kind: 'p', text: para.join('\n') });
    para = [];
  };
  text.replace(/\r/g, '').split(FENCE).forEach((part, i) => {
    if (i % 2) {
      flush();
      const m = part.match(/^```([^\n]*)\n?([\s\S]*?)(?:\n?```)?$/);
      blocks.push({ kind: 'code', lang: (m?.[1] ?? '').trim(), text: (m?.[2] ?? '').replace(/\n$/, '') });
    } else prose(part);
  });
  flush();
  return blocks;

  function prose(part: string) {
  for (const raw of part.split('\n')) {
    const line = raw.trim();
    const depth = Math.min(2, Math.floor((raw.length - raw.trimStart().length) / 2));
    const bullet = line.match(/^[-*•]\s+(.*)$/);
    const numbered = line.match(/^(\d{1,2})[.)]\s+(.*)$/);
    if (!line) flush();
    else if (bullet) {
      flush();
      blocks.push({ kind: 'li', marker: '•', text: bullet[1], depth });
    } else if (numbered) {
      flush();
      blocks.push({ kind: 'li', marker: `${numbered[1]}.`, text: numbered[2], depth: depth > 1 ? 1 : 0 });
    } else if (/^#{1,6}\s+/.test(line)) {
      flush();
      blocks.push({ kind: 'h', text: line.replace(/^#{1,6}\s+/, '').replace(/\*\*/g, '') });
    } else if (/^(-{3,}|\*{3,})$/.test(line)) flush();
    else para.push(line);
  }
  }
}

/** Some models group citations as [1, 2]; show them as [1][2]. */
function splitCites(text: string): string {
  return text.replace(/\[(\d{1,2}(?:\s*,\s*\d{1,2})+)\]/g, (_, list: string) =>
    list.split(',').map((n) => `[${n.trim()}]`).join(''),
  );
}

function renderInline(text: string, styles: ReturnType<typeof useStyles>, onCite?: (n: number) => void) {
  const parts = splitCites(text).split(/(\*\*[^*]+\*\*|`[^`]+`|\[\d{1,2}\])/g).filter(Boolean);
  return parts.map((p, i) => {
    if (p.startsWith('**') && p.endsWith('**')) return <Text key={i} style={styles.bold}>{p.slice(2, -2)}</Text>;
    if (p.startsWith('`') && p.endsWith('`')) return <Text key={i} style={styles.code}>{p.slice(1, -1)}</Text>;
    if (/^\[\d{1,2}\]$/.test(p))
      return (
        <Text key={i} style={[styles.cite, onCite && styles.citeLink]} accessibilityRole={onCite ? 'link' : undefined} onPress={onCite ? () => onCite(Number(p.slice(1, -1))) : undefined}>
          {p}
        </Text>
      );
    return <Fragment key={i}>{p}</Fragment>;
  });
}

const useStyles = makeStyles((colors) => ({
  wrap: { gap: 10 },
  p: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 24, color: colors.text },
  li: { flexDirection: 'row', gap: 8, paddingLeft: 2 },
  marker: { fontFamily: fonts.medium, fontSize: 16, lineHeight: 24, color: colors.textSecondary, minWidth: 16 },
  block: { borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, overflow: 'hidden' },
  blockHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border },
  blockBody: { padding: 12 },
  lang: { fontFamily: fonts.medium, fontSize: 12, color: colors.textMuted },
  copy: { fontFamily: fonts.semibold, fontSize: 13, color: colors.accentText },
  mono: { fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', fontSize: 13, lineHeight: 19, color: colors.text },
  bold: { fontFamily: fonts.semibold },
  code: { fontFamily: fonts.medium, color: colors.accentBright },
  citeLink: { textDecorationLine: 'underline' },
  cite: { fontFamily: fonts.semibold, fontSize: 13, color: colors.accentText },
}));
