/**
 * The task list as the tree its outline levels describe. Written back in order, an untouched tree
 * is the list as it was.
 */
import { raw, spans, type Span } from './xml.js';

export interface TaskNode {
  readonly uid: string;
  level: number;
  /** What stood between the previous task and this one. */
  gap: string;
  xml: string;
  parent: TaskNode | null;
  readonly children: TaskNode[];
  removed: boolean;
}

export interface Outline {
  readonly root: TaskNode;
  /** By UID. */
  readonly nodes: Map<string, TaskNode>;
  readonly tail: string;
}

export const newNode = (uid: string, xml: string, gap: string): TaskNode => ({
  uid,
  level: 0,
  gap,
  xml,
  parent: null,
  children: [],
  removed: false,
});

export function attach(node: TaskNode, parent: TaskNode): void {
  const old = node.parent;
  if (old !== null) old.children.splice(old.children.indexOf(node), 1);
  node.parent = parent;
  parent.children.push(node);
}

export function readOutline(text: string, tasks: Span): Outline {
  const root = newNode('', '', '');
  const nodes = new Map<string, TaskNode>();
  const above: TaskNode[] = [root];
  let at = tasks.innerStart;
  for (const task of tasks.children) {
    const xml = text.slice(task.start, task.end);
    const uid = raw(text, task, 'UID');
    const node = newNode(uid, xml, text.slice(at, task.start));
    at = task.end;
    nodes.set(uid, node);
    const blank = uid === '0' || raw(text, task, 'IsNull') === '1';
    node.level = Number(raw(text, task, 'OutlineLevel') || '1');
    while (!blank && above.length > 1 && (above.at(-1)?.level ?? 0) >= node.level) above.pop();
    attach(node, above.at(-1) ?? root);
    if (!blank && raw(text, task, 'Summary') === '1') above.push(node);
  }
  return { root, nodes, tail: text.slice(at, tasks.innerEnd) };
}

export function writeOutline({ root, tail }: Outline): string {
  const out: string[] = [];
  // No recursion: a file may indent every task under the one before.
  const waiting = [...root.children].reverse();
  for (let node = waiting.pop(); node !== undefined; node = waiting.pop()) {
    if (!node.removed) out.push(node.gap, node.xml);
    for (let i = node.children.length - 1; i >= 0; i -= 1) {
      const child = node.children[i];
      if (child !== undefined) waiting.push(child);
    }
  }
  return out.join('') + tail;
}

export const parseTask = (node: TaskNode): Span => spans(node.xml);
