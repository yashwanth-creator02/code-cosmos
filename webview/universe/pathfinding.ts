/**
 * Finds the shortest path between two nodes in a directed graph using BFS.
 *
 * @param adj - Adjacency list of the graph.
 * @param from - Starting node ID.
 * @param to - Target node ID.
 * @returns The node IDs along the path, or null when no path exists.
 */
export function bfsPath(
  adj: Map<string, string[]>,
  from: string,
  to: string
): string[] | null {
  const visited = new Set<string>([from]);
  const queue: string[][] = [[from]];
  let safety = 0;
  while (queue.length > 0 && safety++ < 10000) {
    const path = queue.shift()!;
    const node = path[path.length - 1];
    for (const neighbor of adj.get(node) ?? []) {
      if (neighbor === to) {
        return [...path, neighbor];
      }
      if (!visited.has(neighbor)) {
        visited.add(neighbor);
        queue.push([...path, neighbor]);
      }
    }
  }
  return null;
}

/**
 * Finds the closest common reachable node of two nodes ("ancestor" in the
 * dependency graph where edges point from importer to imported file).
 *
 * @param adj - Adjacency list of the graph.
 * @param a - First node ID.
 * @param b - Second node ID.
 * @returns The closest common node ID, or null when none exists.
 */
export function findClosestCommonAncestor(
  adj: Map<string, string[]>,
  a: string,
  b: string
): string | null {
  const ancestorsA = new Set<string>();
  const dfsA = (node: string, depth: number): void => {
    if (depth > 20) {
      return;
    }
    for (const neighbor of adj.get(node) ?? []) {
      if (!ancestorsA.has(neighbor)) {
        ancestorsA.add(neighbor);
        dfsA(neighbor, depth + 1);
      }
    }
  };
  dfsA(a, 0);

  const queue = [b];
  const visited = new Set<string>([b]);
  let safety = 0;
  while (queue.length > 0 && safety++ < 5000) {
    const node = queue.shift()!;
    for (const neighbor of adj.get(node) ?? []) {
      if (ancestorsA.has(neighbor)) {
        return neighbor;
      }
      if (!visited.has(neighbor)) {
        visited.add(neighbor);
        queue.push(neighbor);
      }
    }
  }
  return null;
}
