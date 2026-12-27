import URI from '@theia/core/lib/common/uri';

export function relativeAssetPath(folder: URI, asset: URI): string {
  let prefix = '';
  while (!folder.relative(asset)) {
    if (folder.isEqual(folder.parent)) throw new Error('Choose an asset on the same file system.');
    folder = folder.parent;
    prefix += '../';
  }
  return prefix + folder.relative(asset)!.toString();
}

function relocate(uri: URI, from: URI, to: URI): URI {
  const suffix = from.relative(uri);
  return suffix ? (suffix.toString() ? to.resolve(suffix) : to) : uri;
}

/** The file service reports successful moves, so the referring file is already at its new URI. */
export function assetPathRewriter(file: URI, from: URI, to: URI, workspaceRoot?: URI) {
  const oldBase = workspaceRoot ?? relocate(file, to, from).parent;
  const newBase = workspaceRoot ?? file.parent;
  return (path: string): string | undefined => {
    if (!path || /^(?:[\\/]|\w+:|\$\{)/u.test(path)) return undefined;
    const oldAsset = oldBase.resolve(path.replace(/\\/gu, '/')).normalizePath();
    const asset = relocate(oldAsset, from, to);
    if (asset.isEqual(oldAsset) && oldBase.isEqual(newBase)) return undefined;
    const next = relativeAssetPath(newBase, asset);
    if (next === relativeAssetPath(oldBase, oldAsset)) return undefined;
    return path.startsWith('./') && !next.startsWith('../') ? './' + next : next;
  };
}
