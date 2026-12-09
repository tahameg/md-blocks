/**
 * The diagram engine, bundled on its own (dist/diagram.js, a few MB) and loaded only when a page
 * has a diagram: Mermaid draws, Visimer turns canvas gestures into minimal edits of the source.
 */
import mermaid from 'mermaid';
import { MermaidWysiwygEditor, bindTextPane, detectDiagramType } from '@visimer/core';
import { MermaidCanvasView } from '@visimer/dom';

const lib = { mermaid, MermaidWysiwygEditor, MermaidCanvasView, bindTextPane, detectDiagramType };
export type DiagramLib = typeof lib;
(window as unknown as { __mdbDiagramLib: DiagramLib }).__mdbDiagramLib = lib;
