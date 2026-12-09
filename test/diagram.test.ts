import { describe, expect, it } from 'vitest';
import { parseDoc, serializeDoc } from '../src/shared/blocks';
import { blockText, codeLang, convertSrc, newBlockSrc, setBlockText } from '../src/shared/codec';
import { DIAGRAM_TEMPLATES, isDiagramInfo } from '../src/shared/diagram';

const types = (s: string) => parseDoc(s).blocks.map((b) => b.type);

describe('diagram blocks', () => {
  it('a ```mermaid fence is a diagram, other fences stay code', () => {
    const s = '# T\n\n```mermaid\nflowchart TD\n  A --> B\n```\n\n```js\nx\n```\n\n~~~ Mermaid theme=dark\ngraph LR\n~~~\n';
    expect(types(s)).toEqual(['h1', 'diagram', 'code', 'diagram']);
    expect(serializeDoc(parseDoc(s))).toBe(s);
  });

  it('fence info', () => {
    expect(isDiagramInfo('mermaid')).toBe(true);
    expect(isDiagramInfo(' mermaid {x}')).toBe(true);
    expect(isDiagramInfo('mermaidx')).toBe(false);
    expect(isDiagramInfo('')).toBe(false);
  });

  it('the text is the Mermaid code; edits keep the fence', () => {
    const b = parseDoc('~~~~mermaid\nflowchart TD\n  A --> B\n~~~~').blocks[0]!;
    expect(blockText(b)).toBe('flowchart TD\n  A --> B');
    const src = setBlockText(b, 'flowchart TD\n  A --> B\n  B --> C');
    expect(src).toBe('~~~~mermaid\nflowchart TD\n  A --> B\n  B --> C\n~~~~');
    expect(types(src)).toEqual(['diagram']);
  });

  it('new diagrams start from a template of the chosen kind', () => {
    for (const kind of Object.keys(DIAGRAM_TEMPLATES) as (keyof typeof DIAGRAM_TEMPLATES)[]) {
      const src = newBlockSrc('diagram', '', { diagram: kind });
      expect(types(src), kind).toEqual(['diagram']);
      const b = parseDoc(src).blocks[0]!;
      expect(blockText(b)).toBe(DIAGRAM_TEMPLATES[kind]);
      expect(codeLang(b)).toBe('mermaid');
    }
    expect(newBlockSrc('diagram')).toContain('flowchart TD');
  });

  it('a template survives a fence inside it', () => {
    const src = newBlockSrc('diagram', 'flowchart TD\n```\nA');
    expect(types(src)).toEqual(['diagram']);
    expect(blockText(parseDoc(src).blocks[0]!)).toBe('flowchart TD\n```\nA');
  });

  it('turning a block into a diagram starts a new one', () => {
    expect(convertSrc({ id: 'x', type: 'paragraph', src: 'hi' }, 'diagram')).toContain('```mermaid');
  });
});
