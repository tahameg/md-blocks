/**
 * Diagram blocks: a fenced code block whose language is `mermaid`. The Mermaid text in the fence is
 * the diagram; the visual editor only rewrites the part of it that changed.
 */

export const DIAGRAM_LANG = 'mermaid';

/** Starting points for a new diagram, by kind. */
export const DIAGRAM_TEMPLATES = {
  flowchart: `flowchart TD
    A[Start] --> B{Decision}
    B -- Yes --> C[Do it]
    B -- No --> D[Skip]`,
  sequence: `sequenceDiagram
    participant A as Alice
    participant B as Bob
    A->>B: Hello Bob
    B-->>A: Hi Alice`,
  class: `classDiagram
    class Animal {
        +String name
        +eat()
    }
    class Dog {
        +bark()
    }
    Animal <|-- Dog`,
  state: `stateDiagram-v2
    [*] --> Idle
    Idle --> Running: start
    Running --> Idle: stop
    Running --> [*]`,
  er: `erDiagram
    CUSTOMER ||--o{ ORDER : places
    ORDER ||--|{ LINE_ITEM : contains`,
  gantt: `gantt
    title Plan
    dateFormat YYYY-MM-DD
    section Work
        Design :a1, 2026-01-05, 5d
        Build  :a2, after a1, 10d`,
  mindmap: `mindmap
  root((Idea))
    First
      Detail
    Second`,
  pie: `pie title Share
    "A" : 50
    "B" : 30
    "C" : 20`,
} as const;

export type DiagramKind = keyof typeof DIAGRAM_TEMPLATES;

/** Is this fence info string a diagram? (`mermaid`, maybe followed by attributes) */
export function isDiagramInfo(info: string): boolean {
  return info.trim().split(/\s+/)[0]?.toLowerCase() === DIAGRAM_LANG;
}
