import type { ConnectionProfile } from '../types/connection';
import { compareTurkish, matchesTurkishSearch } from './turkish';

export interface FolderTreeNode {
  /** Normalized slash-separated full path, e.g. "Üretim/İstanbul" */
  path: string;
  /** Display name of this single level, e.g. "İstanbul" */
  name: string;
  depth: number;
  children: FolderTreeNode[];
  connections: ConnectionProfile[];
  /** Recursive count of connections inside this folder and all subfolders */
  totalConnections: number;
}

export const DEFAULT_ROOT_GROUP = 'Genel';

/**
 * Normalizes a folder path like " Üretim / İstanbul \\ Web " -> "Üretim/İstanbul/Web".
 */
export function normalizeFolderPath(raw: string): string {
  return raw
    .replace(/\\/g, '/')
    .split('/')
    .map((segment) => segment.trim())
    .filter(Boolean)
    .join('/');
}

/**
 * Returns every ancestor path including the path itself.
 * e.g. "A/B/C" -> ["A", "A/B", "A/B/C"]
 */
export function expandFolderAncestors(rawPath: string): string[] {
  const normalized = normalizeFolderPath(rawPath);
  if (!normalized) return [];
  const parts = normalized.split('/');
  const result: string[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    result.push(parts.slice(0, i + 1).join('/'));
  }
  return result;
}

/**
 * Collects all normalized unique folder paths from explicit folders and connections.
 */
export function collectAllFolderPaths(
  explicitFolders: string[],
  connections: ConnectionProfile[]
): string[] {
  const set = new Set<string>();
  for (const f of explicitFolders) {
    for (const anc of expandFolderAncestors(f)) {
      set.add(anc);
    }
  }
  for (const c of connections) {
    for (const anc of expandFolderAncestors(c.group || DEFAULT_ROOT_GROUP)) {
      set.add(anc);
    }
  }
  return Array.from(set).sort(compareTurkish);
}

/**
 * Renames a folder path (and all nested subfolders & matching connections).
 */
export function renameFolderPath(
  oldPathRaw: string,
  newPathRaw: string,
  explicitFolders: string[],
  connections: ConnectionProfile[]
): { folders: string[]; connections: ConnectionProfile[]; nextPath: string } {
  const oldPath = normalizeFolderPath(oldPathRaw);
  const newPath = normalizeFolderPath(newPathRaw);
  if (!oldPath || !newPath || oldPath === newPath) {
    return { folders: explicitFolders, connections, nextPath: oldPath };
  }

  const remap = (value: string): string => {
    const norm = normalizeFolderPath(value);
    if (norm === oldPath) return newPath;
    if (norm.startsWith(`${oldPath}/`)) {
      return `${newPath}${norm.slice(oldPath.length)}`;
    }
    return norm;
  };

  const nextFolderSet = new Set<string>();
  for (const f of explicitFolders) {
    for (const anc of expandFolderAncestors(remap(f))) {
      nextFolderSet.add(anc);
    }
  }
  for (const anc of expandFolderAncestors(newPath)) {
    nextFolderSet.add(anc);
  }

  const nextConnections = connections.map((c) => {
    const currentNorm = normalizeFolderPath(c.group || DEFAULT_ROOT_GROUP);
    const updatedGroup = remap(currentNorm);
    if (updatedGroup === c.group) return c;
    return { ...c, group: updatedGroup, updatedAt: new Date().toISOString() };
  });

  return {
    folders: Array.from(nextFolderSet).sort(compareTurkish),
    connections: nextConnections,
    nextPath: newPath,
  };
}

/**
 * Deletes a folder path and removes/moves connections under it.
 */
export function isInFolderSubtree(itemPathRaw: string, folderPathRaw: string): boolean {
  const itemPath = normalizeFolderPath(itemPathRaw);
  const folderPath = normalizeFolderPath(folderPathRaw);
  if (!folderPath) return false;
  return itemPath === folderPath || itemPath.startsWith(`${folderPath}/`);
}

export function getFolderLeafName(folderPathRaw: string): string {
  const norm = normalizeFolderPath(folderPathRaw);
  if (!norm) return '';
  const idx = norm.lastIndexOf('/');
  return idx === -1 ? norm : norm.slice(idx + 1);
}

export function getFolderParentPath(folderPathRaw: string): string {
  const norm = normalizeFolderPath(folderPathRaw);
  if (!norm) return '';
  const idx = norm.lastIndexOf('/');
  return idx === -1 ? '' : norm.slice(0, idx);
}

/**
 * Checks whether moving `sourcePathRaw` into `targetParentRaw` (empty string = root) is valid.
 */
export function canMoveFolderTo(sourcePathRaw: string, targetParentRaw: string): boolean {
  const source = normalizeFolderPath(sourcePathRaw);
  const targetParent = normalizeFolderPath(targetParentRaw);
  if (!source) return false;
  const currentParent = getFolderParentPath(source);
  if (currentParent === targetParent) return false;
  if (targetParent && isInFolderSubtree(targetParent, source)) return false;
  return true;
}

/**
 * Moves a folder (and all its nested subfolders & connections) under `targetParentRaw`
 * (pass empty string / null to move to root).
 */
export function moveFolderPath(
  sourcePathRaw: string,
  targetParentRaw: string | null,
  explicitFolders: string[],
  connections: ConnectionProfile[]
): { folders: string[]; connections: ConnectionProfile[]; nextPath: string; moved: boolean } {
  const source = normalizeFolderPath(sourcePathRaw);
  const targetParent = normalizeFolderPath(targetParentRaw || '');
  if (!canMoveFolderTo(source, targetParent)) {
    return { folders: explicitFolders, connections, nextPath: source, moved: false };
  }
  const leaf = getFolderLeafName(source);
  const nextPath = targetParent ? `${targetParent}/${leaf}` : leaf;
  const renamed = renameFolderPath(source, nextPath, explicitFolders, connections);
  return { ...renamed, moved: renamed.nextPath !== source };
}

/**
 * Builds a Turkish-sorted nested tree of folders and connections.
 */
export function buildFolderTree(
  explicitFolders: string[],
  connections: ConnectionProfile[],
  searchQuery: string,
  protocolFilter: 'all' | 'rdp' | 'ssh' | 'ftp'
): FolderTreeNode[] {
  const trimmedQuery = searchQuery.trim();
  const isFiltering = Boolean(trimmedQuery) || protocolFilter !== 'all';

  const matchingConnections = connections.filter((c) => {
    if (protocolFilter !== 'all' && c.protocol !== protocolFilter) return false;
    if (!trimmedQuery) return true;
    return (
      matchesTurkishSearch(c.name, trimmedQuery) ||
      matchesTurkishSearch(c.host, trimmedQuery) ||
      matchesTurkishSearch(c.group, trimmedQuery) ||
      matchesTurkishSearch(c.username, trimmedQuery) ||
      (c.description ? matchesTurkishSearch(c.description, trimmedQuery) : false) ||
      c.tags.some((t) => matchesTurkishSearch(t, trimmedQuery))
    );
  });

  const nodeMap = new Map<string, FolderTreeNode>();
  const roots: FolderTreeNode[] = [];

  const ensureNode = (rawPath: string): FolderTreeNode | null => {
    const normalized = normalizeFolderPath(rawPath);
    if (!normalized) return null;
    const existing = nodeMap.get(normalized);
    if (existing) return existing;

    const parts = normalized.split('/');
    let parent: FolderTreeNode | null = null;
    let builtPath = '';

    for (let i = 0; i < parts.length; i += 1) {
      builtPath = i === 0 ? parts[i] : `${builtPath}/${parts[i]}`;
      let node = nodeMap.get(builtPath);
      if (!node) {
        node = {
          path: builtPath,
          name: parts[i],
          depth: i,
          children: [],
          connections: [],
          totalConnections: 0,
        };
        nodeMap.set(builtPath, node);
        if (parent) {
          parent.children.push(node);
        } else {
          roots.push(node);
        }
      }
      parent = node;
    }

    return parent;
  };

  if (!isFiltering) {
    for (const f of explicitFolders) {
      ensureNode(f);
    }
  } else if (trimmedQuery) {
    // Also show folders whose own name matches the search query even if empty
    for (const f of explicitFolders) {
      const norm = normalizeFolderPath(f);
      if (norm && matchesTurkishSearch(norm, trimmedQuery)) {
        ensureNode(norm);
      }
    }
  }

  for (const conn of matchingConnections) {
    const groupPath = normalizeFolderPath(conn.group || DEFAULT_ROOT_GROUP) || DEFAULT_ROOT_GROUP;
    const node = ensureNode(groupPath);
    if (node) {
      node.connections.push(conn);
    }
  }

  const finalize = (nodes: FolderTreeNode[]): number => {
    nodes.sort((a, b) => compareTurkish(a.name, b.name));
    let sum = 0;
    for (const node of nodes) {
      node.connections.sort((a, b) => compareTurkish(a.name, b.name));
      const childTotal = finalize(node.children);
      node.totalConnections = node.connections.length + childTotal;
      sum += node.totalConnections;
    }
    return sum;
  };

  finalize(roots);
  return roots;
}

/**
 * Returns every connection inside a given folder and all of its nested subfolders.
 */
export function getConnectionsInFolder(
  folderPath: string,
  connections: ConnectionProfile[]
): ConnectionProfile[] {
  return connections
    .filter((c) => isInFolderSubtree(c.group || DEFAULT_ROOT_GROUP, folderPath))
    .sort((a, b) => compareTurkish(a.name, b.name));
}
